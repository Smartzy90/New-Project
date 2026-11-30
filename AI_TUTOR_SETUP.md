# AI Tutor deployment

The optional tutor is available at `tutor.html`. It keeps conversations in the current browser's local storage and reads a selected note from the existing `sonora-notes` IndexedDB only after the student chooses that note. Note content is sent to the configured AI backend only when the student submits a question; it is not included in web searches.

## Live AI and research services

The secure endpoint is implemented as a Cloudflare Pages Function at `functions/api/tutor.js`. GitHub Pages is static hosting and cannot run this backend. To enable the working AI and web research features, deploy this repository to Cloudflare Pages (or adapt the function to another serverless host) and configure these **server-side environment secrets** in the Pages project settings:

- `OPENAI_API_KEY` — API key used by the server to generate tutor responses.
- `TAVILY_API_KEY` — API key used by the server for live web search.
- `OPENAI_MODEL` — optional model override; defaults to `gpt-4o-mini`.

Never put these secrets in HTML, browser JavaScript, or a public repository file. Set them in both Preview and Production environments if needed. Requests are same-origin, and the function returns generic errors instead of exposing provider responses or keys. Provider usage may incur charges; set suitable limits with your providers. For production student use, add authentication and provider-side rate limits appropriate to your deployment.

The Research toggle is explicit. With it off, no web search is performed. With it on, retrieved Tavily results are passed to the AI and displayed as clickable sources; the tutor is instructed not to invent source citations. Search snippets are not a substitute for opening and independently validating every page, so students should follow the links and check the original sources. Chat history stays in the student's browser; clearing site data removes it.

## Local testing

Serve the app over localhost to use browser storage. The static tutor interface can be explored without credentials, but AI requests require the deployed function and server secrets. GitHub Pages deployment alone will show a clear unavailable-backend error rather than exposing keys or pretending live research worked.
