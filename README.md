# Sonora — Voice notes, made clear

A responsive, browser-based speech-to-text notes app. Open `index.html` in a modern browser or serve the repository as a static site (for example with GitHub Pages).

## Features

- Record audio only after an explicit user action; pause, resume, stop, and discard controls.
- Live transcription where the browser supports the Web Speech API.
- Audio blobs and note data persist in browser IndexedDB, including uploaded audio.
- Search across note titles, transcripts, summaries, tags, and action text; filter, sort, favourite, organise, edit, duplicate, and delete notes.
- Download notes as Markdown and play saved recordings from the note editor.
- Responsive layouts, keyboard-accessible navigation and editing, light/dark appearance, an animated recording waveform, and transitions that respect reduced-motion preferences.
- Study Mode creates adaptive practice from a topic or selected note text; learning progress stays in this browser.

## Browser and privacy notes

Microphone recording requires a secure context (HTTPS or localhost) and browser permission. Live speech recognition is browser-dependent; some implementations may send recognition audio to the browser vendor's service. The app does not connect to an AI backend: the note-processing buttons use basic local text heuristics and are suggestions, not a substitute for a real language model. Notes and audio live in this browser's IndexedDB and are not synced or backed up. Clearing browser site data removes them. Uploaded recordings are stored and playable but are not automatically transcribed.

## Run locally

Serve the directory over localhost, e.g. `python -m http.server 8000`, then visit `http://localhost:8000`. No build step or external API key is required. Google Fonts are optional; the app falls back to system fonts if unavailable.
