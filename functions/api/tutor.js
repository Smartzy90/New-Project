const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

export async function onRequestPost({ request, env }) {
  if (!env.OPENAI_API_KEY || !env.TAVILY_API_KEY) return json({ error: 'The AI tutor service is not configured yet. Add the required server-side API secrets to enable it.' }, 503);
  let input;
  try { input = await request.json(); } catch { return json({ error: 'Please send a valid question.' }, 400); }
  const question = String(input.question || '').trim().slice(0, 5000);
  if (!question) return json({ error: 'Enter a question to get started.' }, 400);
  const mode = ['Simple','Step-by-Step','Deep Dive','Exam Mode','Examples','Teach Me'].includes(input.mode) ? input.mode : 'Simple';
  const research = input.research === true;
  const history = Array.isArray(input.history) ? input.history.slice(-12).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 5000) })) : [];
  const notes = input.notes && typeof input.notes === 'object' ? { title: String(input.notes.title || 'Student note').slice(0, 200), content: String(input.notes.content || '').slice(0, 14000) } : null;
  let sources = [];
  if (research) {
    try {
      const search = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ api_key: env.TAVILY_API_KEY, query: question, search_depth: 'advanced', max_results: 5, include_answer: false }) });
      if (!search.ok) return json({ error: 'Live web research is temporarily unavailable. Turn Research off to get an answer from the AI without web sources.' }, 502);
      const results = await search.json();
      sources = (results.results || []).filter(r => typeof r.url === 'string' && /^https?:\/\//i.test(r.url)).slice(0, 5).map(r => ({ title: String(r.title || r.url).slice(0, 300), url: r.url, description: String(r.content || '').slice(0, 500), domain: String(r.url).replace(/^https?:\/\//, '').split('/')[0] }));
    } catch { return json({ error: 'Could not reach the web search service. Turn Research off to continue without live sources.' }, 502); }
  }
  const system = `You are Sonora, a kind, accurate study tutor. Explain in ${mode} mode, at an accessible student level. Be encouraging, define difficult terms, explain reasoning, and ask a helpful follow-up when useful. Never claim to have searched the web unless research results are provided. ${research ? 'Use only the supplied retrieved sources for claims presented as web-verified. Cite sources inline as [1], [2] corresponding to the numbered source list supplied below. Do not invent citations, titles, facts, quotations, or links. If sources are weak, conflicting, or insufficient, say so plainly and distinguish uncertainty.' : 'Do not imply this answer is based on live research; be transparent if something may have changed.'} When notes are provided, clearly distinguish what the student notes say from any additional explanation; do not present note content as externally verified. Notes are private context supplied by the student and must not be repeated unnecessarily. Keep the answer focused and student-friendly.`;
  const sourceContext = sources.length ? `\n\nRetrieved web sources (cite only these):\n${sources.map((s, i) => `[${i + 1}] ${s.title}\nURL: ${s.url}\nRetrieved excerpt: ${s.description}`).join('\n\n')}` : (research ? '\n\nNo usable sources were retrieved. Tell the student that reliable live sources were not found; do not invent citations.' : '');
  const noteContext = notes?.content ? `\n\nStudent-selected note, “${notes.title}” (unverified personal material):\n${notes.content}` : '';
  const messages = [{ role: 'system', content: system + sourceContext + noteContext }, ...history, { role: 'user', content: question }];
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ model: env.OPENAI_MODEL || 'gpt-4o-mini', messages, temperature: 0.4, max_tokens: 1200 }) });
    if (response.status === 429) return json({ error: 'The tutor is busy right now. Please wait a moment and try again.' }, 429);
    if (!response.ok) return json({ error: 'The AI tutor could not answer right now. Please try again shortly.' }, 502);
    const data = await response.json();
    const answer = data.choices?.[0]?.message?.content;
    if (!answer) return json({ error: 'The AI returned an empty answer. Please try again.' }, 502);
    return json({ answer, sources, researched: research && sources.length > 0 });
  } catch { return json({ error: 'The AI service could not be reached. Please try again later.' }, 502); }
}

export async function onRequest({ request }) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  return json({ error: 'Method not allowed.' }, 405);
}
