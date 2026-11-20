// Isolated-world relay: hook.js (page context) cannot reach the extension, so it posts the learned
// send template here and this script forwards it to the background service worker.
window.addEventListener('message', (event) => {
  if (event.source !== window || event.origin !== location.origin) return
  const data = event.data
  if (data?.source !== 'v0kk-hook' || data.type !== 'template') return
  chrome.runtime.sendMessage({ type: 'templateLearned', template: data.template }).catch(() => {})
})
