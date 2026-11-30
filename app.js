const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const DB_NAME = 'sonora-notes';
const STORE = 'notes';
let db = null;
let notes = [];
let currentView = 'home';
let filter = 'all';
let query = '';
let recording = null;
let mediaStream = null;
let audioChunks = [];
let startedAt = 0;
let timer = null;
let recognition = null;
let transcript = '';
let editingId = null;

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
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open notes database'));
  });
}
function storeRequest(mode, operation) {
  return new Promise((resolve, reject) => {
    if (!db) return reject(new Error('Notes database is not ready'));
    const transaction = db.transaction(STORE, mode);
    const request = operation(transaction.objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function loadNotes() {
  try { notes = (await storeRequest('readonly', store => store.getAll())).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); }
  catch (error) { console.error('Loading notes failed:', error); notes = []; }
  render();
}
async function saveNote(note) {
  note.updatedAt = Date.now();
  if (!note.createdAt) note.createdAt = note.updatedAt;
  await storeRequest('readwrite', store => store.put(note));
  await loadNotes();
}
function showView(view) {
  if (!['home', 'notes', 'studio'].includes(view)) view = 'home';
  currentView = view;
  const ids = { home: '#homeView', notes: '#notesView', studio: '#studioView' };
  for (const [name, selector] of Object.entries(ids)) { const el = $(selector); if (el) el.hidden = name !== view; }
  const crumb = $('#crumb'); if (crumb) crumb.textContent = view === 'home' ? 'Home' : view === 'notes' ? 'Notes' : 'Recording studio';
  $$('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  window.scrollTo?.(0, 0);
}
function noteMatches(note) {
  const text = [note.title, note.transcript, note.summary, note.folder, ...(note.tags || [])].join(' ').toLowerCase();
  if (query && !text.includes(query.toLowerCase())) return false;
  if (filter === 'favorites' && !note.favorite) return false;
  if (filter === 'recordings' && note.type !== 'recording') return false;
  if (filter === 'written' && note.type === 'recording') return false;
  return true;
}
function render() {
  const filtered = notes.filter(noteMatches);
  const noteCount = $('#noteCount'); if (noteCount) noteCount.textContent = String(notes.length);
  const total = $('#totalNotes'); if (total) total.textContent = String(notes.length);
  const recordings = notes.filter(note => note.type === 'recording');
  const totalRecordings = $('#totalRecordings'); if (totalRecordings) totalRecordings.textContent = String(recordings.length);
  const recordingMinutes = $('#recordingMinutes'); if (recordingMinutes) recordingMinutes.textContent = `${Math.floor(recordings.reduce((sum, note) => sum + (note.duration || 0), 0) / 60)} min`;
  const recent = $('#recentNotes'); if (recent) { recent.innerHTML = notes.filter(note => !query).slice(0, 3).map(noteCard).join(''); }
  const library = $('#libraryNotes'); if (library) library.innerHTML = filtered.map(noteCard).join('');
  const emptyHome = $('#emptyHome'); if (emptyHome) emptyHome.hidden = notes.length !== 0;
  const emptyLibrary = $('#emptyLibrary'); if (emptyLibrary) emptyLibrary.hidden = filtered.length !== 0;
  const folderList = $('#folderList');
  if (folderList) {
    const folders = [...new Set(notes.map(note => note.folder).filter(Boolean))];
    folderList.innerHTML = folders.length ? folders.map(folder => `<button class="folder-link" data-folder="${escapeHTML(folder)}">▰ ${escapeHTML(folder)}</button>`).join('') : '<small>Your folders appear here</small>';
  }
  const greeting = $('#greeting');
  if (greeting && !greeting.dataset.ready) { const hour = new Date().getHours(); greeting.innerHTML = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}<span class="wave">✳</span>`; greeting.dataset.ready = '1'; }
  $$('.note-card [data-open], .note-card[data-open]').forEach(card => { card.onclick = event => { if (!event.target.closest('[data-menu]')) editNote(card.dataset.open || card.dataset.id); }; });
  $$('[data-menu]').forEach(button => button.onclick = event => { event.stopPropagation(); noteMenu(button.dataset.menu); });
}
function noteCard(note) {
  const text = note.summary || note.transcript || 'No note content yet. Click to add your thoughts.';
  return `<article class="note-card" data-open="${escapeHTML(note.id)}"><div class="note-card-top"><span class="note-type">${note.type === 'recording' ? '◉ Recording' : '▤ Written note'}</span><button class="note-menu" data-menu="${escapeHTML(note.id)}" aria-label="Note actions">•••</button></div><h3>${escapeHTML(note.title || 'Untitled note')}${note.favorite ? ' ★' : ''}</h3><p>${escapeHTML(text.slice(0, 180))}</p><div class="note-meta"><span>${note.updatedAt ? new Date(note.updatedAt).toLocaleDateString() : ''}</span></div></article>`;
}
function openEditor(note = {}) {
  editingId = note.id || null;
  const root = $('#modalRoot'); if (!root) return;
  root.innerHTML = `<div class="modal-backdrop" id="editorBackdrop"><section class="modal" role="dialog" aria-modal="true"><div class="modal-head"><h2>${editingId ? 'Edit note' : 'A fresh page'}</h2><button class="close-modal" id="closeEditor" aria-label="Close">×</button></div><input id="noteTitle" class="note-title-input" maxlength="120" placeholder="Give this note a title…" value="${escapeHTML(note.title || '')}"><textarea id="noteBody" class="note-editor" placeholder="Start writing…">${escapeHTML(note.transcript || '')}</textarea><div id="aiResult" class="ai-result">${note.summary ? escapeHTML(note.summary) : ''}</div><div class="modal-footer"><button class="secondary-button" id="exportNote">Export</button><button class="primary-button" id="saveNote">Save note</button></div></section></div>`;
  $('#closeEditor').onclick = closeEditor;
  $('#editorBackdrop').onclick = event => { if (event.target.id === 'editorBackdrop') closeEditor(); };
  $('#saveNote').onclick = async () => {
    const title = $('#noteTitle').value.trim() || 'Untitled note';
    const body = $('#noteBody').value.trim();
    const previous = notes.find(item => item.id === editingId) || {};
    try { await saveNote({ ...previous, id: editingId || makeId(), title, transcript: body, summary: previous.summary || '', type: previous.type || 'written', tags: previous.tags || [], favorite: previous.favorite || false, folder: previous.folder || '', duration: previous.duration || 0, audio: previous.audio || null }); closeEditor(); notify('Note saved on this device.'); }
    catch (error) { console.error(error); notify('Could not save your note.'); }
  };
  $('#exportNote').onclick = () => exportText($('#noteTitle').value, $('#noteBody').value);
  $('#noteBody').focus();
}
function closeEditor() { const root = $('#modalRoot'); if (root) root.innerHTML = ''; editingId = null; }
function editNote(id) { const note = notes.find(item => item.id === id); if (note) openEditor(note); }
function noteMenu(id) {
  const note = notes.find(item => item.id === id); if (!note) return;
  const action = prompt('Type: favorite, folder, duplicate, delete, export'); if (!action) return;
  if (action === 'favorite') { note.favorite = !note.favorite; saveNote(note).catch(() => notify('Could not update note.')); }
  else if (action === 'folder') { note.folder = prompt('Folder name:', note.folder || '')?.trim() || ''; saveNote(note).catch(() => notify('Could not update note.')); }
  else if (action === 'duplicate') saveNote({ ...note, id: makeId(), title: `${note.title} (copy)`, createdAt: Date.now() }).catch(() => notify('Could not duplicate note.'));
  else if (action === 'delete' && confirm(`Delete “${note.title}”?`)) storeRequest('readwrite', store => store.delete(id)).then(loadNotes).catch(() => notify('Could not delete note.'));
  else if (action === 'export') exportText(note.title, note.transcript || note.summary || '');
}
function exportText(title, text) {
  const anchor = document.createElement('a');
  anchor.href = URL.createObjectURL(new Blob([`# ${title || 'Note'}\n\n${text || ''}`], { type: 'text/markdown' }));
  anchor.download = `${(title || 'note').replace(/[^a-z0-9-_ ]/gi, '').trim() || 'note'}.md`;
  anchor.click(); URL.revokeObjectURL(anchor.href);
}
function startStudio() {
  showView('studio'); transcript = '';
  const live = $('#liveTranscript'); if (live) live.textContent = 'Your words will appear here as you speak…';
  const timerEl = $('#timer'); if (timerEl) timerEl.textContent = '0:00';
  const status = $('#recordStatus'); if (status) status.textContent = 'Ready when you are';
}
async function beginRecording() {
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Recording requires a supported browser and HTTPS or localhost.');
    mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true }); audioChunks = [];
    recording = new MediaRecorder(mediaStream);
    recording.ondataavailable = event => { if (event.data.size) audioChunks.push(event.data); };
    recording.onstop = saveRecording;
    recording.start(); startedAt = Date.now();
    const status = $('#recordStatus'); if (status) status.textContent = 'Recording in progress';
    timer = setInterval(() => { const el = $('#timer'); if (el) { const secs = Math.floor((Date.now() - startedAt) / 1000); el.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`; } }, 500);
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (Speech) { recognition = new Speech(); recognition.continuous = true; recognition.interimResults = true; recognition.onresult = event => { let interim = ''; for (let i = event.resultIndex; i < event.results.length; i++) { const part = event.results[i][0].transcript; if (event.results[i].isFinal) transcript += `${part} `; else interim += part; } const live = $('#liveTranscript'); if (live) live.textContent = transcript + interim; }; try { recognition.start(); } catch (_) {} }
    notify('Recording started.');
  } catch (error) { notify(error.message || 'Could not access the microphone. Check browser permission.'); }
}
function stopRecording(discard = false) {
  if (!recording) { if (discard) showView('home'); return; }
  recording.discard = discard; clearInterval(timer);
  try { recognition?.stop(); } catch (_) {}
  try { recording.stop(); } catch (_) {}
  mediaStream?.getTracks().forEach(track => track.stop());
}
async function saveRecording() {
  const rec = recording; recording = null;
  if (!rec || rec.discard) { showView('home'); notify('Recording discarded.'); return; }
  const duration = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const blob = new Blob(audioChunks, { type: rec.mimeType || 'audio/webm' });
  const note = { id: makeId(), title: `Recording · ${new Date().toLocaleString()}`, transcript: transcript.trim(), summary: '', type: 'recording', tags: [], createdAt: Date.now(), updatedAt: Date.now(), duration, favorite: false, folder: '', audio: blob };
  try { await saveNote(note); showView('home'); notify('Recording saved on this device.'); }
  catch (error) { console.error(error); notify('Could not save recording.'); }
}
function uploadAudio(file) {
  if (!file) return;
  const note = { id: makeId(), title: file.name.replace(/\.[^.]+$/, '') || 'Uploaded audio', transcript: '', summary: '', type: 'recording', tags: ['uploaded'], createdAt: Date.now(), updatedAt: Date.now(), duration: 0, favorite: false, folder: '', audio: file };
  saveNote(note).then(() => notify('Audio saved.')).catch(() => notify('Could not save the audio file.'));
}
function bind(selector, event, handler) { $$(selector).forEach(element => element.addEventListener(event, handler)); }
function setup() {
  bind('[data-view]', 'click', event => { const view = event.currentTarget.dataset.view; if (view) showView(view); });
  bind('[data-filter]', 'click', event => { filter = event.currentTarget.dataset.filter || 'all'; showView('notes'); render(); });
  bind('[data-library-filter]', 'click', event => { filter = event.currentTarget.dataset.libraryFilter || 'all'; render(); });
  bind('[data-view="notes"], [data-library-filter]', 'click', () => { if (currentView !== 'studio') showView('notes'); });
  bind('#startRecording, #quickRecord, #emptyRecord, #mobileRecord', 'click', startStudio);
  bind('#createNote, #emptyCreate, #libraryCreate, #libraryEmptyCreate, #emptyLibraryCreate', 'click', () => openEditor());
  bind('#quickUpload, #uploadAudio', 'click', () => $('#audioFile')?.click());
  bind('#audioFile', 'change', event => { uploadAudio(event.target.files?.[0]); event.target.value = ''; });
  bind('#recordToggle, #recordButton', 'click', () => recording ? stopRecording(false) : beginRecording());
  bind('#pauseRecording', 'click', () => { if (!recording) return; if (recording.state === 'recording') { recording.pause(); try { recognition?.stop(); } catch (_) {} event?.preventDefault?.(); } else if (recording.state === 'paused') { recording.resume(); try { recognition?.start(); } catch (_) {} } });
  bind('#stopRecording', 'click', () => stopRecording(false));
  bind('#cancelRecording', 'click', () => { if (recording && !confirm('Discard this recording?')) return; stopRecording(true); });
  bind('#studioBack', 'click', () => { if (recording) { notify('Finish or discard your recording before leaving.'); return; } showView('home'); });
  bind('#searchInput', 'input', event => { query = event.target.value.trim(); render(); if (query) showView('notes'); });
  bind('#searchButton', 'click', () => { const input = $('#searchInput'); if (input) { input.hidden = false; input.focus(); } else { const term = prompt('Search your notes:'); if (term !== null) { query = term.trim(); showView('notes'); render(); } } });
  bind('#sortNotes, #sortSelect', 'change', event => { const mode = event.target.value; notes.sort((a, b) => mode === 'title' ? (a.title || '').localeCompare(b.title || '') : (b.updatedAt || 0) - (a.updatedAt || 0)); render(); });
  bind('#addFolder', 'click', () => { const name = prompt('Name your folder:'); if (name?.trim()) notify(`Folder “${name.trim()}” is ready. Move a note into it from the note actions menu.`); });
  bind('#themeToggle, #themeButton', 'click', () => { document.body.classList.toggle('dark'); try { localStorage.setItem('sonora-dark', document.body.classList.contains('dark') ? 'true' : 'false'); } catch (_) {} });
  bind('#helpBtn, #helpButton, #profileButton, #settingsButton', 'click', () => notify('Your notes are saved locally in this browser.'));
  bind('#sortSelect', 'change', render);
  bind(document, 'keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); $('#searchInput')?.focus(); } if (event.key === 'Escape') closeEditor(); });
  try { if (localStorage.getItem('sonora-dark') === 'true') document.body.classList.add('dark'); } catch (_) {}
  openDB().then(database => { db = database; return loadNotes(); }).catch(error => { console.error('Sonora startup:', error); notify('Local note storage is unavailable in this browser. Use HTTPS or localhost.'); render(); });
}
setup();
