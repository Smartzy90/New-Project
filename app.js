const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const DB_NAME = 'sonora-notes';
const STORE = 'notes';
let db = null;
let notes = [];
let currentView = 'home';
let filter = 'all';
let folderFilter = '';
let query = '';
let sortMode = 'updated';
let storageState = 'loading';
let recording = null;
let mediaStream = null;
let audioChunks = [];
let recordingStartedAt = 0;
let elapsedMs = 0;
let timer = null;
let recognition = null;
let transcript = '';
let editingId = null;
let editorAudioURL = null;
let focusBeforeEditor = null;
let isStartingRecording = false;
let isSavingRecording = false;

const makeId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

function notify(message) {
  const toast = $('#toast');
  if (!toast) { console.info(message); return; }
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(notify.timeout);
  notify.timeout = setTimeout(() => toast.classList.remove('show'), 3000);
}

function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('IndexedDB is unavailable'));
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error('Could not open notes database'));
    request.onblocked = () => reject(new Error('Notes storage is blocked by another open Sonora tab. Close the other tab and reload.'));
  });
}

function storeRequest(mode, operation) {
  return new Promise((resolve, reject) => {
    if (!db) return reject(new Error('Notes database is not ready'));
    let result;
    let settled = false;
    try {
      const transaction = db.transaction(STORE, mode);
      const request = operation(transaction.objectStore(STORE));
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => {
        if (!settled) { settled = true; reject(request.error || new Error('Notes storage request failed')); }
      };
      transaction.oncomplete = () => {
        if (!settled) { settled = true; resolve(result); }
      };
      transaction.onerror = () => {
        if (!settled) { settled = true; reject(transaction.error || new Error('Notes storage transaction failed')); }
      };
      transaction.onabort = () => {
        if (!settled) { settled = true; reject(transaction.error || new Error('Notes storage transaction was aborted')); }
      };
    } catch (error) {
      reject(error);
    }
  });
}

async function loadNotes() {
  try {
    notes = (await storeRequest('readonly', store => store.getAll())).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    storageState = 'ready';
  } catch (error) {
    console.error('Loading notes failed:', error);
    storageState = 'error';
  }
  render();
}

async function saveNote(note) {
  const saved = { ...note, updatedAt: Date.now() };
  if (!saved.createdAt) saved.createdAt = saved.updatedAt;
  await storeRequest('readwrite', store => store.put(saved));
  await loadNotes();
}

function showView(view) {
  if (!['home', 'notes', 'studio'].includes(view)) view = 'home';
  currentView = view;
  const ids = { home: '#homeView', notes: '#notesView', studio: '#studioView' };
  for (const [name, selector] of Object.entries(ids)) {
    const element = $(selector);
    if (element) element.hidden = name !== view;
  }
  const crumb = $('#crumb');
  if (crumb) crumb.textContent = view === 'home' ? 'Home' : view === 'notes' ? libraryHeading() : 'Recording studio';
  $$('[data-view]').forEach(button => {
    const active = button.dataset.view === view && !(view === 'notes' && (filter !== 'all' || folderFilter));
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  window.scrollTo?.(0, 0);
}

function libraryHeading() {
  if (folderFilter) return folderFilter;
  if (filter === 'favorites') return 'Favourites';
  if (filter === 'recordings') return 'Recordings';
  return 'Notes';
}

function noteMatches(note) {
  const text = [note.title, note.transcript, note.summary, note.folder, note.actions, ...(note.tags || [])].join(' ').toLowerCase();
  if (query && !text.includes(query.toLowerCase())) return false;
  if (folderFilter && note.folder !== folderFilter) return false;
  if (filter === 'favorites' && !note.favorite) return false;
  if (filter === 'recordings' && note.type !== 'recording') return false;
  if (filter === 'written' && note.type === 'recording') return false;
  return true;
}

function sortedNotes(list) {
  return [...list].sort((a, b) => sortMode === 'title'
    ? (a.title || '').localeCompare(b.title || '')
    : (b.updatedAt || 0) - (a.updatedAt || 0));
}

function renderActivity() {
  const chart = $('#activityChart');
  if (!chart) return;
  const today = new Date();
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (6 - index));
    const count = notes.filter(note => {
      const created = new Date(note.createdAt || note.updatedAt || 0);
      return created.getFullYear() === date.getFullYear() && created.getMonth() === date.getMonth() && created.getDate() === date.getDate();
    }).length;
    return { label: date.toLocaleDateString(undefined, { weekday: 'short' }), count, today: index === 6 };
  });
  const max = Math.max(1, ...days.map(day => day.count));
  chart.innerHTML = days.map(day => `<div class="chart-day" aria-label="${escapeHTML(day.label)}: ${day.count} note${day.count === 1 ? '' : 's'}"><span class="chart-bar${day.today ? ' today' : ''}" style="height:${Math.max(4, day.count / max * 48)}px"></span><small>${escapeHTML(day.label)}</small></div>`).join('');
}

function render() {
  const filtered = sortedNotes(notes.filter(noteMatches));
  const count = $('#noteCount');
  if (count) count.textContent = String(notes.length);
  const total = $('#totalNotes');
  if (total) total.textContent = String(notes.length);
  const recordings = notes.filter(note => note.type === 'recording');
  const totalRecordings = $('#totalRecordings');
  if (totalRecordings) totalRecordings.textContent = String(recordings.length);
  const recordingMinutes = $('#recordingMinutes');
  if (recordingMinutes) recordingMinutes.textContent = `${Math.floor(recordings.reduce((sum, note) => sum + (Number(note.duration) || 0), 0) / 60)} min`;
  const recent = $('#recentNotes');
  if (recent) recent.innerHTML = sortedNotes(notes.filter(noteMatches)).slice(0, 3).map(noteCard).join('');
  const library = $('#libraryNotes');
  if (library) {
    library.innerHTML = filtered.length
      ? filtered.map(noteCard).join('')
      : `<div class="library-empty" role="status"><span aria-hidden="true">▤</span><h2>${storageState === 'error' ? 'Notes could not be loaded' : query || filter !== 'all' || folderFilter ? 'No matching notes' : 'No notes yet'}</h2><p>${storageState === 'error' ? 'Reload the page and check that this browser allows local storage.' : query || filter !== 'all' || folderFilter ? 'Try another search or filter.' : 'Create a note or record your first thought.'}</p>${storageState === 'ready' && !query && filter === 'all' && !folderFilter ? '<button class="primary-button" data-create-note>Create a note</button>' : ''}</div>`;
  }
  const emptyHome = $('#emptyHome');
  if (emptyHome) emptyHome.hidden = notes.length !== 0 || storageState !== 'ready';
  const status = $('#storageStatus');
  if (status) {
    status.hidden = storageState === 'ready';
    status.textContent = storageState === 'loading' ? 'Loading your notes…' : storageState === 'error' ? 'Notes could not be loaded. Your saved data has not been changed; reload the page or check browser storage permissions.' : '';
    status.classList.toggle('error', storageState === 'error');
  }
  const folderList = $('#folderList');
  if (folderList) {
    const folders = [...new Set(notes.map(note => note.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    folderList.innerHTML = folders.length
      ? folders.map(folder => `<button class="folder-link${folderFilter === folder ? ' active' : ''}" data-folder="${escapeHTML(folder)}">▰ ${escapeHTML(folder)}</button>`).join('')
      : '<small>Your folders appear here</small>';
  }
  const greeting = $('#greeting');
  if (greeting && !greeting.dataset.ready) {
    const hour = new Date().getHours();
    greeting.innerHTML = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}<span class="wave" aria-hidden="true">✳</span>`;
    greeting.dataset.ready = '1';
  }
  const title = $('#libraryTitle');
  if (title) title.textContent = libraryHeading();
  const crumb = $('#crumb');
  if (crumb && currentView === 'notes') crumb.textContent = libraryHeading();
  $$('[data-filter]').forEach(button => {
    const active = currentView === 'notes' && button.dataset.filter === filter && !folderFilter;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $$('[data-library-filter]').forEach(button => {
    const active = button.dataset.libraryFilter === filter && !folderFilter;
    button.classList.toggle('selected', active);
    button.setAttribute('aria-pressed', String(active));
  });
  renderActivity();
}

function noteCard(note) {
  const text = note.summary || note.transcript || 'No note content yet. Click to add your thoughts.';
  return `<article class="note-card" data-open="${escapeHTML(note.id)}" tabindex="0" aria-label="Open note: ${escapeHTML(note.title || 'Untitled note')}"><div class="note-card-top"><span class="note-type">${note.type === 'recording' ? '◉ Recording' : '▤ Written note'}</span><button class="note-menu" data-menu="${escapeHTML(note.id)}" aria-label="Actions for ${escapeHTML(note.title || 'Untitled note')}">•••</button></div><h3>${escapeHTML(note.title || 'Untitled note')}${note.favorite ? ' <span class="favorite-mark" aria-label="Favourite">★</span>' : ''}</h3><p>${escapeHTML(text.slice(0, 180))}</p><div class="note-meta"><span>${note.updatedAt ? new Date(note.updatedAt).toLocaleDateString() : ''}</span>${note.audio ? '<span aria-label="Audio attached">♫ Audio</span>' : ''}</div></article>`;
}

function openEditor(note = {}) {
  closeEditor(false);
  editingId = note.id || null;
  focusBeforeEditor = document.activeElement;
  const root = $('#modalRoot');
  if (!root) return;
  editorAudioURL = note.audio ? URL.createObjectURL(note.audio) : null;
  root.innerHTML = `<div class="modal-backdrop" id="editorBackdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="editorHeading" tabindex="-1"><div class="modal-head"><h2 id="editorHeading">${editingId ? 'Edit note' : 'A fresh page'}</h2><button class="close-modal" id="closeEditor" aria-label="Close editor">×</button></div><label class="sr-only" for="noteTitle">Note title</label><input id="noteTitle" class="note-title-input" maxlength="120" placeholder="Give this note a title…" value="${escapeHTML(note.title || '')}"><label class="sr-only" for="noteBody">Note text</label><textarea id="noteBody" class="note-editor" placeholder="Start writing…">${escapeHTML(note.transcript || '')}</textarea>${editorAudioURL ? `<audio class="audio-player" controls preload="metadata" aria-label="Recording playback" src="${editorAudioURL}"></audio>` : ''}<div id="aiResult" class="ai-result">${note.summary ? escapeHTML(note.summary) : ''}</div><div class="modal-footer"><button class="secondary-button" id="exportNote">Export</button><button class="primary-button" id="saveNote">Save note</button></div></section></div>`;
  $('#closeEditor').onclick = () => closeEditor();
  $('#editorBackdrop').onclick = event => { if (event.target.id === 'editorBackdrop') closeEditor(); };
  $('#saveNote').onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    const title = $('#noteTitle').value.trim() || 'Untitled note';
    const body = $('#noteBody').value.trim();
    const previous = notes.find(item => item.id === editingId) || {};
    try {
      await saveNote({ ...previous, id: editingId || makeId(), title, transcript: body, summary: previous.summary || '', type: previous.type || 'written', tags: previous.tags || [], favorite: previous.favorite || false, folder: previous.folder || '', duration: previous.duration || 0, audio: previous.audio || null });
      closeEditor();
      notify('Note saved on this device.');
    } catch (error) {
      console.error('Saving note failed:', error);
      notify('Could not save your note. Check available browser storage and try again.');
      button.disabled = false;
    }
  };
  $('#exportNote').onclick = () => exportText($('#noteTitle').value, $('#noteBody').value);
  $('#modalRoot .modal').focus();
  $('#noteTitle').focus();
}

function closeEditor(restoreFocus = true) {
  const root = $('#modalRoot');
  if (root) root.innerHTML = '';
  if (editorAudioURL) URL.revokeObjectURL(editorAudioURL);
  editorAudioURL = null;
  editingId = null;
  if (restoreFocus && focusBeforeEditor?.isConnected) focusBeforeEditor.focus();
  focusBeforeEditor = null;
}

function editNote(id) {
  const note = notes.find(item => item.id === id);
  if (note) openEditor(note);
}

function noteMenu(id) {
  const note = notes.find(item => item.id === id);
  if (!note) return;
  const action = prompt('Type: favorite, folder, duplicate, delete, export');
  if (!action) return;
  if (action === 'favorite') {
    saveNote({ ...note, favorite: !note.favorite }).catch(error => { console.error(error); notify('Could not update note.'); });
  } else if (action === 'folder') {
    const folder = prompt('Folder name (leave blank to remove):', note.folder || '');
    if (folder !== null) saveNote({ ...note, folder: folder.trim() }).catch(error => { console.error(error); notify('Could not update note.'); });
  } else if (action === 'duplicate') {
    saveNote({ ...note, id: makeId(), title: `${note.title || 'Untitled note'} (copy)`, createdAt: Date.now() }).catch(error => { console.error(error); notify('Could not duplicate note.'); });
  } else if (action === 'delete' && confirm(`Delete “${note.title}”?`)) {
    storeRequest('readwrite', store => store.delete(id)).then(loadNotes).catch(error => { console.error(error); notify('Could not delete note.'); });
  } else if (action === 'export') {
    exportText(note.title, note.transcript || note.summary || '');
  }
}

function exportText(title, text) {
  const anchor = document.createElement('a');
  const url = URL.createObjectURL(new Blob([`# ${title || 'Note'}\n\n${text || ''}`], { type: 'text/markdown' }));
  anchor.href = url;
  anchor.download = `${(title || 'note').replace(/[^a-z0-9-_ ]/gi, '').trim() || 'note'}.md`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function setRecordingControls(active, paused = false) {
  const start = $('#beginRecording');
  const pause = $('#pauseRecording');
  const stop = $('#stopRecording');
  const cancel = $('#cancelRecording');
  if (start) start.disabled = active || isStartingRecording || isSavingRecording;
  if (pause) {
    pause.disabled = !active;
    pause.innerHTML = paused ? '▶ <span>Resume</span>' : 'Ⅱ <span>Pause</span>';
    pause.setAttribute('aria-label', paused ? 'Resume recording' : 'Pause recording');
    pause.setAttribute('aria-pressed', String(paused));
  }
  if (stop) stop.disabled = !active;
  if (cancel) cancel.disabled = !active;
}

function startStudio() {
  if (recording || isStartingRecording) {
    showView('studio');
    return;
  }
  showView('studio');
  transcript = '';
  audioChunks = [];
  elapsedMs = 0;
  const live = $('#liveTranscript');
  if (live) live.textContent = 'Your words will appear here as you speak…';
  const timerEl = $('#timer');
  if (timerEl) timerEl.textContent = '0:00';
  const status = $('#recordStatus');
  if (status) {
    status.textContent = 'Ready when you are';
    status.classList.remove('recording', 'paused');
  }
  const waveform = $('#waveform');
  if (waveform) {
    waveform.innerHTML = Array.from({ length: 32 }, (_, index) => {
      const height = 8 + Math.round((Math.sin(index * 0.8) + 1) * 15);
      return `<span class="wave-bar" style="--h:${height}px;--delay:${(index % 8) * 70}ms"></span>`;
    }).join('');
    waveform.classList.remove('active', 'paused');
  }
  setRecordingControls(false);
}

function updateTimer() {
  const runningMs = recordingStartedAt ? Date.now() - recordingStartedAt : 0;
  const seconds = Math.floor((elapsedMs + runningMs) / 1000);
  const timerEl = $('#timer');
  if (timerEl) timerEl.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

async function beginRecording() {
  if (recording || isStartingRecording) return;
  isStartingRecording = true;
  setRecordingControls(false);
  const status = $('#recordStatus');
  if (status) status.textContent = 'Waiting for microphone permission…';
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Recording requires a supported browser and HTTPS or localhost.');
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    transcript = '';
    elapsedMs = 0;
    recordingStartedAt = Date.now();
    recording = new MediaRecorder(mediaStream);
    recording.ondataavailable = event => { if (event.data.size) audioChunks.push(event.data); };
    recording.onstop = () => { void saveRecording(); };
    recording.onerror = event => {
      console.error('Audio recording failed:', event.error);
      notify('Recording failed. You can try again.');
      stopRecording(true);
    };
    recording.start();
    if (status) {
      status.textContent = 'Recording in progress';
      status.classList.add('recording');
      status.classList.remove('paused');
    }
    $('#waveform')?.classList.add('active');
    $('#waveform')?.classList.remove('paused');
    setRecordingControls(true);
    timer = setInterval(updateTimer, 500);
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (Speech) {
      recognition = new Speech();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = event => {
        let interim = '';
        for (let index = event.resultIndex; index < event.results.length; index++) {
          const part = event.results[index][0].transcript;
          if (event.results[index].isFinal) transcript += `${part} `;
          else interim += part;
        }
        const live = $('#liveTranscript');
        if (live) live.textContent = transcript + interim;
      };
      recognition.onerror = event => {
        if (event.error !== 'no-speech' && event.error !== 'aborted') {
          const hint = $('#studioHint');
          if (hint) hint.textContent = 'Audio is recording; live transcription is unavailable right now.';
        }
      };
      try { recognition.start(); } catch (error) { console.info('Speech recognition could not start:', error); }
    } else {
      const hint = $('#studioHint');
      if (hint) hint.textContent = 'Audio is recording. Live transcription is not supported in this browser.';
    }
    notify('Recording started.');
  } catch (error) {
    console.error('Starting recording failed:', error);
    mediaStream?.getTracks().forEach(track => track.stop());
    mediaStream = null;
    recording = null;
    if (status) status.textContent = 'Microphone unavailable';
    status?.classList.remove('recording', 'paused');
    $('#waveform')?.classList.remove('active', 'paused');
    notify(error.message || 'Could not access the microphone. Check browser permission.');
  } finally {
    isStartingRecording = false;
    setRecordingControls(Boolean(recording), recording?.state === 'paused');
  }
}

function stopRecording(discard = false) {
  if (!recording) {
    if (discard) showView('home');
    return;
  }
  recording.discard = Boolean(recording.discard || discard);
  if (recording.state === 'recording' && recordingStartedAt) elapsedMs += Date.now() - recordingStartedAt;
  recordingStartedAt = 0;
  updateTimer();
  clearInterval(timer);
  timer = null;
  try { recognition?.stop(); } catch (error) { console.info('Speech recognition stop:', error); }
  isSavingRecording = true;
  if ($('#recordStatus')) $('#recordStatus').textContent = recording.discard ? 'Discarding recording…' : 'Saving recording…';
  $('#recordStatus')?.classList.remove('recording', 'paused');
  $('#waveform')?.classList.remove('active', 'paused');
  setRecordingControls(false);
  try {
    if (recording.state !== 'inactive') recording.stop();
  } catch (error) {
    console.error('Stopping recording failed:', error);
    recording = null;
    isSavingRecording = false;
    setRecordingControls(false);
    mediaStream?.getTracks().forEach(track => track.stop());
    mediaStream = null;
    notify('Could not finish the recording. Please try again.');
  }
}

async function saveRecording() {
  const rec = recording;
  const chunks = audioChunks;
  recording = null;
  isSavingRecording = true;
  audioChunks = [];
  try { recognition?.stop(); } catch (error) { console.info('Speech recognition cleanup:', error); }
  recognition = null;
  $('#waveform')?.classList.remove('active', 'paused');
  $('#recordStatus')?.classList.remove('recording', 'paused');
  mediaStream?.getTracks().forEach(track => track.stop());
  mediaStream = null;
  if (!rec || rec.discard) {
    isSavingRecording = false;
    setRecordingControls(false);
    if ($('#recordStatus')) $('#recordStatus').textContent = 'Recording discarded';
    showView('home');
    if (rec) notify('Recording discarded.');
    return;
  }
  const duration = Math.max(0, Math.floor(elapsedMs / 1000));
  const blob = new Blob(chunks, { type: rec.mimeType || chunks[0]?.type || 'audio/webm' });
  const note = { id: makeId(), title: `Recording · ${new Date().toLocaleString()}`, transcript: transcript.trim(), summary: '', type: 'recording', tags: [], createdAt: Date.now(), updatedAt: Date.now(), duration, favorite: false, folder: '', audio: blob };
  try {
    await saveNote(note);
    isSavingRecording = false;
    setRecordingControls(false);
    showView('home');
    notify('Recording saved on this device.');
  } catch (error) {
    console.error('Saving recording failed:', error);
    isSavingRecording = false;
    setRecordingControls(false);
    if ($('#recordStatus')) $('#recordStatus').textContent = 'Could not save recording';
    notify('Could not save recording. Check available browser storage before recording again.');
  }
}

function uploadAudio(file) {
  if (!file) return;
  const note = { id: makeId(), title: file.name.replace(/\.[^.]+$/, '') || 'Uploaded audio', transcript: '', summary: '', type: 'recording', tags: ['uploaded'], createdAt: Date.now(), updatedAt: Date.now(), duration: 0, favorite: false, folder: '', audio: file };
  saveNote(note).then(() => notify('Audio saved.')).catch(error => {
    console.error('Uploading audio failed:', error);
    notify('Could not save the audio file. Check available browser storage.');
  });
}

function openSearch() {
  const panel = $('#searchPanel');
  const button = $('#searchButton');
  if (!panel) return;
  panel.hidden = false;
  button?.setAttribute('aria-expanded', 'true');
  $('#searchInput')?.focus();
}

function closeSearch() {
  const panel = $('#searchPanel');
  if (panel) panel.hidden = true;
  $('#searchButton')?.setAttribute('aria-expanded', 'false');
}

function bind(selector, event, handler) {
  $$(selector).forEach(element => element.addEventListener(event, handler));
}

function setup() {
  bind('[data-view]', 'click', event => {
    const view = event.currentTarget.dataset.view;
    if (view) {
      folderFilter = '';
      if (view === 'notes') filter = 'all';
      showView(view);
      render();
    }
  });
  bind('[data-filter]', 'click', event => {
    filter = event.currentTarget.dataset.filter || 'all';
    folderFilter = '';
    showView('notes');
    render();
  });
  bind('[data-library-filter]', 'click', event => {
    filter = event.currentTarget.dataset.libraryFilter || 'all';
    folderFilter = '';
    showView('notes');
    render();
  });
  bind('#startRecording, #quickRecord, #emptyRecord, #mobileRecord', 'click', startStudio);
  bind('#quickStudy', 'click', () => { window.location.href = 'study.html'; });
  bind('#createNote, #emptyCreate, #libraryCreate, #libraryEmptyCreate, #emptyLibraryCreate', 'click', () => openEditor());
  bind('#quickUpload, #uploadAudio', 'click', () => $('#audioFile')?.click());
  bind('#audioFile', 'change', event => { uploadAudio(event.target.files?.[0]); event.target.value = ''; });
  bind('#beginRecording', 'click', beginRecording);
  bind('#pauseRecording', 'click', event => {
    event.preventDefault();
    if (!recording) return;
    if (recording.state === 'recording') {
      recording.pause();
      if (recordingStartedAt) elapsedMs += Date.now() - recordingStartedAt;
      recordingStartedAt = 0;
      clearInterval(timer);
      timer = null;
      try { recognition?.stop(); } catch (error) { console.info('Speech recognition pause:', error); }
      if ($('#recordStatus')) $('#recordStatus').textContent = 'Recording paused';
      $('#recordStatus')?.classList.remove('recording');
      $('#recordStatus')?.classList.add('paused');
      $('#waveform')?.classList.add('paused');
      setRecordingControls(true, true);
      updateTimer();
    } else if (recording.state === 'paused') {
      recording.resume();
      recordingStartedAt = Date.now();
      timer = setInterval(updateTimer, 500);
      try { recognition?.start(); } catch (error) { console.info('Speech recognition resume:', error); }
      if ($('#recordStatus')) $('#recordStatus').textContent = 'Recording in progress';
      $('#recordStatus')?.classList.add('recording');
      $('#recordStatus')?.classList.remove('paused');
      $('#waveform')?.classList.remove('paused');
      setRecordingControls(true);
    }
  });
  bind('#stopRecording', 'click', () => stopRecording(false));
  bind('#cancelRecording', 'click', () => {
    if (recording && !confirm('Discard this recording?')) return;
    stopRecording(true);
  });
  bind('#studioBack', 'click', () => {
    if (recording || isStartingRecording) { notify('Finish or discard your recording before leaving.'); return; }
    showView('home');
  });
  bind('#searchInput', 'input', event => {
    query = event.target.value.trim();
    if (query) showView('notes');
    render();
  });
  bind('#searchButton', 'click', () => {
    if ($('#searchPanel')?.hidden) openSearch();
    else closeSearch();
  });
  bind('#clearSearch', 'click', () => {
    query = '';
    if ($('#searchInput')) $('#searchInput').value = '';
    render();
    $('#searchInput')?.focus();
  });
  bind('#sortSelect', 'change', event => { sortMode = event.target.value; render(); });
  bind('#addFolder', 'click', () => notify('Assign a folder to a note from its actions menu; folders appear here automatically.'));
  bind('#themeButton', 'click', () => {
    const dark = document.body.classList.toggle('dark');
    $('#themeButton')?.setAttribute('aria-pressed', String(dark));
    try { localStorage.setItem('sonora-dark', dark ? 'true' : 'false'); }
    catch (error) { console.error('Saving appearance preference failed:', error); notify('Appearance changed, but this preference could not be saved.'); }
  });
  bind('#helpBtn, #helpButton, #profileButton, #settingsButton', 'click', () => notify('Your notes are saved locally in this browser.'));
  bind(document, 'click', event => {
    const create = event.target.closest('[data-create-note]');
    if (create) { openEditor(); return; }
    const folder = event.target.closest('[data-folder]');
    if (folder) {
      folderFilter = folder.dataset.folder || '';
      filter = 'all';
      showView('notes');
      render();
      return;
    }
    const menu = event.target.closest('[data-menu]');
    if (menu) { event.stopPropagation(); noteMenu(menu.dataset.menu); return; }
    const card = event.target.closest('.note-card[data-open]');
    if (card && !event.target.closest('button')) editNote(card.dataset.open);
  });
  bind(document, 'keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      openSearch();
    }
    if (event.key === 'Escape') {
      if ($('#modalRoot .modal')) closeEditor();
      else if ($('#searchPanel') && !$('#searchPanel').hidden) closeSearch();
    }
    const card = event.target.closest?.('.note-card[data-open]');
    if (card && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      editNote(card.dataset.open);
    }
    if (event.key === 'Tab' && $('#modalRoot .modal')) {
      const modal = $('#modalRoot .modal');
      const focusable = $$('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), audio[controls]', modal);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  try {
    const dark = localStorage.getItem('sonora-dark') === 'true';
    document.body.classList.toggle('dark', dark);
    $('#themeButton')?.setAttribute('aria-pressed', String(dark));
  } catch (error) {
    console.error('Reading appearance preference failed:', error);
  }
  showView(currentView);
  openDB().then(database => { db = database; return loadNotes(); }).catch(error => {
    console.error('Sonora startup:', error);
    storageState = 'error';
    render();
    notify(error.message || 'Local note storage is unavailable in this browser. Use HTTPS or localhost.');
  });
}

setup();
