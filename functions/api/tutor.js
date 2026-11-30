const json = (body, status = 410) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

// Retained as a disabled endpoint so no AI or web-search provider can be called.
export async function onRequest() {
  return json({ error: 'This feature is disabled.' });
}
