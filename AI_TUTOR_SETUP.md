# Study AI setup and current limits

Study Mode uses the secure serverless endpoint at `functions/api/study.js` for topic mapping, adaptive question generation, semantic answer feedback, hints, and end-of-session analysis. The browser only stores the student's learning profile and selected local notes; the OpenAI API key is never sent to client code. Selected note/transcript text is sent to the AI only when starting the study session. No web-search service is used by Study Mode.

## Enable AI Study Mode

GitHub Pages serves static files and cannot execute this function. Deploy the repository to Cloudflare Pages (or port the function to another serverless provider) to enable AI-generated questions:

1. Import `Smartzy90/New-Project` into Cloudflare Pages with no build command and `/` as the output directory.
2. In the Pages project settings, add `OPENAI_API_KEY` as a server-side secret for Production (and Preview if used). Optionally set `OPENAI_MODEL` to a model available to your API account; the default is `gpt-4o-mini`.
3. Redeploy after setting variables, then open the deployed `/study.html` page.

Do not put API keys in the HTML, browser JavaScript, or repository. API use may incur provider charges. Add authentication, abuse protection/rate limits, and appropriate student privacy safeguards before public or multi-user production deployment. GitHub Pages will explain that the backend is unavailable instead of substituting template or fake questions.

## Functionality

The endpoint creates a topic-specific knowledge map and questions, adjusts follow-up difficulty based on recent marked performance, evaluates written responses semantically, and produces a session report. Learning profiles and session records persist in the student's browser local storage. Because static-browser storage is device/browser-specific, it is not a cross-device account profile. Question quality still depends on the selected model and the accuracy/coverage of source material; review AI feedback and verify important facts against trusted course sources.

The disabled general-purpose Tutor endpoint remains disabled; this setup applies only to the Study Mode API.
