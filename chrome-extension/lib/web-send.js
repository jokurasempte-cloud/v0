// Sends a message to a v0 chat by replaying the request v0.app itself makes when you press send
// (learned by content/hook.js). It runs inside a v0.app tab so it carries your v0.app session,
// exactly like the real send button, but without touching the page: no typing, no clicking.
// It has nothing to do with the v0 API key.

const V0_ORIGIN = 'https://v0.app'
const TAB_LOAD_TIMEOUT_MS = 30_000

export function validateTemplate(template) {
  if (!template || typeof template !== 'object') return 'Kalıp boş.'
  let url
  try {
    url = new URL(template.url)
  } catch {
    return 'Kalıp adresi geçersiz.'
  }
  if (url.protocol !== 'https:') return 'Kalıp HTTPS değil.'
  if (!['POST', 'PUT', 'PATCH'].includes(template.method)) return 'Kalıp yöntemi desteklenmiyor.'
  const body = template.body
  if (body?.type === 'string' && typeof body.value === 'string' && body.value.includes('__V0KK_MSG__')) return null
  if (body?.type === 'formdata' && Array.isArray(body.entries) && body.entries.some((e) => String(e.value).includes('__V0KK_MSG__'))) return null
  return 'Kalıpta mesaj alanı bulunamadı.'
}

function waitForComplete(tabId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener)
      reject(new Error('v0.app sekmesi 30 sn içinde açılmadı.'))
    }, TAB_LOAD_TIMEOUT_MS)
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') {
        clearTimeout(timer)
        chrome.tabs.onUpdated.removeListener(listener)
        resolve()
      }
    }
    chrome.tabs.onUpdated.addListener(listener)
  })
}

/** An already open, loaded v0.app tab, or a new background tab when none is open. */
export async function ensureV0Tab() {
  const tabs = await chrome.tabs.query({ url: `${V0_ORIGIN}/*` })
  const ready = tabs.find((tab) => tab.status === 'complete' && !tab.discarded)
  if (ready) return ready.id
  if (tabs[0]) {
    await chrome.tabs.reload(tabs[0].id)
    await waitForComplete(tabs[0].id)
    return tabs[0].id
  }
  const tab = await chrome.tabs.create({ url: `${V0_ORIGIN}/`, active: false })
  await waitForComplete(tab.id)
  return tab.id
}

// Serialized by chrome.scripting and run in the v0.app page, so it must be self-contained.
async function replayInPage(template, chatId, message) {
  const MSG = '__V0KK_MSG__'
  const CHAT = '__V0KK_CHAT__'
  const encode = (encoding, text) => {
    if (encoding === 'json') return JSON.stringify(text).slice(1, -1)
    if (encoding === 'form') return new URLSearchParams({ x: text }).toString().slice(2)
    return text
  }
  const fill = (value, encoding) => String(value).split(CHAT).join(chatId).split(MSG).join(encode(encoding, message))
  try {
    const headers = {}
    for (const [name, value] of Object.entries(template.headers || {})) headers[name] = fill(value, 'raw')
    let body
    if (template.body.type === 'formdata') {
      body = new FormData()
      for (const entry of template.body.entries) body.append(entry.name, fill(entry.value, entry.encoding))
    } else {
      body = fill(template.body.value, template.body.encoding)
    }
    const send = window.__v0kkFetch || window.fetch.bind(window)
    const response = await send(fill(template.url, 'raw'), { method: template.method, headers, body, credentials: 'include' })
    // Keep reading a streamed reply in the background so the request is not cut off.
    response.body?.pipeTo(new WritableStream()).catch(() => {})
    let detail = ''
    if (!response.ok) detail = (await response.clone().text().catch(() => '')).slice(0, 160)
    return { ok: response.ok, status: response.status, detail }
  } catch (error) {
    return { ok: false, status: 0, detail: String(error?.message || error) }
  }
}

/** Sends `message` to the v0 chat `chatId` through v0.app's own send request. */
export async function sendThroughV0App(template, chatId, message) {
  const problem = validateTemplate(template)
  if (problem) throw new Error(problem)
  if (!template.hasChat) throw new Error('Öğrenilen istekte sohbet kimliği yok; v0.app\'te açık bir sohbetten mesaj göndererek kalıbı yenile.')
  const tabId = await ensureV0Tab()
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: replayInPage,
    args: [template, chatId, message],
  })
  const result = injection?.result
  if (!result?.ok) throw new Error(`v0.app gönderimi başarısız (${result?.status ?? '?'}) ${result?.detail || ''}`.trim())
  return result
}
