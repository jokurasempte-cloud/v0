// Sandboxed page (manifest "sandbox"): unique origin, no extension APIs, 'unsafe-eval' allowed.
// Runs the signature / n-parameter functions YouTube.js extracts from YouTube's player script,
// which MV3 forbids evaluating in regular extension pages.
window.addEventListener('message', async (event) => {
  const msg = event.data
  if (event.source !== window.parent || !msg || msg.__mhEval !== true || typeof msg.code !== 'string') return
  let reply
  try {
    const result = await new Function(msg.code)()
    reply = { __mhEval: true, id: msg.id, ok: true, result: JSON.parse(JSON.stringify(result ?? null)) }
  } catch (e) {
    reply = { __mhEval: true, id: msg.id, ok: false, error: String(e?.message || e) }
  }
  window.parent.postMessage(reply, '*')
})
window.parent.postMessage({ __mhEval: true, ready: true }, '*')
