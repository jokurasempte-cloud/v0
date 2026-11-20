// Runs in v0.app's own page context (world: MAIN). It watches v0.app's network traffic and, when
// the user sends a message the normal way, records that exact request (URL, method, headers,
// body) as a reusable "send template": the typed text becomes __V0KK_MSG__ and the chat id
// __V0KK_CHAT__. The extension later replays that request itself, so sending the credit-limit
// message never touches the text box or the send button.
//
// The template is refreshed every time the user sends a message, so it follows v0.app updates.
;(() => {
  if (window.__v0kkHooked) return
  window.__v0kkHooked = true

  const MSG = '__V0KK_MSG__'
  const CHAT = '__V0KK_CHAT__'
  const ARM_WINDOW_MS = 15_000
  const MAX_BODY = 1_000_000
  const DROP_HEADERS = /^(content-length|cookie|host|origin|referer|connection|accept-encoding|sec-|proxy-)/i
  const IGNORE_URL = /\/_vercel\/(insights|speed-insights)|\/monitoring|sentry|analytics|telemetry/i

  const originalFetch = window.fetch
  Object.defineProperty(window, '__v0kkFetch', { value: originalFetch.bind(window) })

  let typed = ''
  let armed = null

  const editableRoot = (node) => {
    if (!(node instanceof Element)) return null
    if (node.tagName === 'TEXTAREA') return node
    return node.closest('[contenteditable="true"], [contenteditable=""]')
  }
  const readEditable = (el) => (el ? (el.tagName === 'TEXTAREA' ? el.value : el.innerText) : '')

  document.addEventListener(
    'input',
    (event) => {
      const el = editableRoot(event.target)
      if (el) typed = readEditable(el).trim()
    },
    true,
  )

  const arm = (text) => {
    const value = (text || typed || '').trim()
    if (value.length >= 2) armed = { text: value, at: Date.now() }
  }

  // Send intent: Enter without Shift in the prompt, a submit, or a click on a send-like button.
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
      const el = editableRoot(event.target)
      if (el) arm(readEditable(el))
    },
    true,
  )
  document.addEventListener('submit', (event) => arm(readEditable(event.target?.querySelector?.('textarea, [contenteditable="true"]'))), true)
  document.addEventListener(
    'click',
    (event) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null
      if (!button) return
      const label = `${button.type} ${button.getAttribute('aria-label') || ''} ${button.title || ''}`
      if (!/submit|send|gönder/i.test(label)) return
      arm(readEditable(button.closest('form')?.querySelector('textarea, [contenteditable="true"]')))
    },
    true,
  )

  function chatIdCandidates() {
    const match = location.pathname.match(/\/chat\/([^/?#]+)/)
    if (!match) return []
    const segment = decodeURIComponent(match[1])
    const id = segment.includes('-') ? segment.slice(segment.lastIndexOf('-') + 1) : segment
    return [...new Set([segment, id])].filter((value) => value.length >= 5)
  }

  function headersToObject(headers) {
    const out = {}
    if (!headers) return out
    new Headers(headers).forEach((value, name) => {
      if (!DROP_HEADERS.test(name)) out[name] = value
    })
    return out
  }

  // Returns { encoding, value } with the typed text replaced by MSG, or null when it is not there.
  function templatize(text, value) {
    if (typeof value !== 'string' || !value) return null
    const json = JSON.stringify(text).slice(1, -1)
    const form = new URLSearchParams({ x: text }).toString().slice(2)
    if (value.includes(json)) return { encoding: 'json', value: value.split(json).join(MSG) }
    if (value.includes(text)) return { encoding: 'raw', value: value.split(text).join(MSG) }
    if (value.includes(form)) return { encoding: 'form', value: value.split(form).join(MSG) }
    return null
  }

  function describeBody(text, body) {
    if (typeof body === 'string') {
      const t = templatize(text, body)
      return t && { type: 'string', ...t }
    }
    if (body instanceof URLSearchParams) {
      const t = templatize(text, body.toString())
      return t && { type: 'string', ...t }
    }
    if (body instanceof FormData) {
      const entries = []
      let found = false
      for (const [name, value] of body.entries()) {
        if (typeof value !== 'string') return null
        const t = templatize(text, value)
        if (t) found = true
        entries.push(t ? { name, ...t } : { name, encoding: 'raw', value })
      }
      return found ? { type: 'formdata', entries } : null
    }
    return null
  }

  function replaceChat(template) {
    let hasChat = false
    for (const candidate of chatIdCandidates()) {
      const swap = (value) => {
        if (typeof value !== 'string' || !value.includes(candidate)) return value
        hasChat = true
        return value.split(candidate).join(CHAT)
      }
      template.url = swap(template.url)
      for (const name of Object.keys(template.headers)) template.headers[name] = swap(template.headers[name])
      if (template.body.type === 'string') template.body.value = swap(template.body.value)
      else for (const entry of template.body.entries) entry.value = swap(entry.value)
    }
    template.hasChat = hasChat
    return template
  }

  function inspect(url, method, headers, body) {
    if (!armed || Date.now() - armed.at > ARM_WINDOW_MS) return
    if (!/^(POST|PUT|PATCH)$/i.test(method || '')) return
    const absolute = new URL(url, location.href)
    if (IGNORE_URL.test(absolute.href)) return
    if (typeof body === 'string' && body.length > MAX_BODY) return
    const described = describeBody(armed.text, body)
    if (!described) return
    armed = null
    const template = replaceChat({
      url: absolute.href,
      method: method.toUpperCase(),
      headers: headersToObject(headers),
      body: described,
      learnedAt: Date.now(),
      pageUrl: location.href,
    })
    window.postMessage({ source: 'v0kk-hook', type: 'template', template }, location.origin)
  }

  window.fetch = function (input, init) {
    try {
      if (armed) {
        const request = input instanceof Request ? input : null
        const url = request ? request.url : String(input instanceof URL ? input.href : input)
        const method = init?.method || request?.method || 'GET'
        const headers = init?.headers || request?.headers
        if (init && 'body' in init) inspect(url, method, headers, init.body)
        else if (request && request.body) request.clone().text().then((text) => inspect(url, method, headers, text), () => {})
      }
    } catch {}
    return originalFetch.apply(this, arguments)
  }

  const xhrOpen = XMLHttpRequest.prototype.open
  const xhrSetHeader = XMLHttpRequest.prototype.setRequestHeader
  const xhrSend = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__v0kk = { method, url: String(url), headers: {} }
    return xhrOpen.apply(this, arguments)
  }
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (this.__v0kk) this.__v0kk.headers[name] = value
    return xhrSetHeader.apply(this, arguments)
  }
  XMLHttpRequest.prototype.send = function (body) {
    try {
      if (armed && this.__v0kk) inspect(this.__v0kk.url, this.__v0kk.method, this.__v0kk.headers, body)
    } catch {}
    return xhrSend.apply(this, arguments)
  }
})()
