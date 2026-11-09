;(() => {
  const KEY_SEQUENCES = {
    esc: '\x1b',
    tab: '\t',
    enter: '\r',
    up: '\x1b[A',
    down: '\x1b[B',
    right: '\x1b[C',
    left: '\x1b[D',
    home: '\x1b[H',
    end: '\x1b[F',
    pgup: '\x1b[5~',
    pgdn: '\x1b[6~',
  }

  const $ = (id) => document.getElementById(id)
  const wsUrl = (path) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`

  const state = {
    termSocket: null,
    eventSocket: null,
    termConnected: false,
    claudeRunning: false,
    modifiers: { ctrl: false, alt: false },
    exchanges: new Map(),
    order: [],
    showBackground: false,
  }

  // ---------- Viewport (mobile keyboard keeps the key bar visible) ----------
  function syncAppHeight() {
    const height = window.visualViewport ? window.visualViewport.height : window.innerHeight
    document.documentElement.style.setProperty('--app-height', `${height}px`)
    window.scrollTo(0, 0)
  }
  syncAppHeight()
  window.visualViewport?.addEventListener('resize', syncAppHeight)
  window.addEventListener('resize', syncAppHeight)

  // ---------- Terminal ----------
  const isNarrow = window.matchMedia('(max-width: 640px)').matches
  const term = new window.Terminal({
    fontFamily: "'JetBrains Mono', Menlo, 'DejaVu Sans Mono', 'Noto Sans Symbols 2', 'Segoe UI Symbol', monospace",
    fontSize: isNarrow ? 12 : 14,
    lineHeight: 1.15,
    cursorBlink: true,
    scrollback: 5000,
    allowProposedApi: true,
    macOptionIsMeta: true,
    theme: {
      background: '#0a0a0a',
      foreground: '#e8e6e3',
      cursor: '#d97757',
      cursorAccent: '#0a0a0a',
      selectionBackground: '#d9775755',
    },
  })
  const fitAddon = new window.FitAddon.FitAddon()
  term.loadAddon(fitAddon)
  term.open($('terminal'))

  function fit() {
    try {
      fitAddon.fit()
    } catch {}
  }

  let resizeTimer
  function sendResize() {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      send(state.termSocket, { type: 'resize', cols: term.cols, rows: term.rows })
    }, 80)
  }

  new ResizeObserver(() => {
    fit()
    sendResize()
  }).observe($('terminal'))

  function send(socket, message) {
    if (socket && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }

  function applyModifiers(data) {
    const { ctrl, alt } = state.modifiers
    if (!ctrl && !alt) return data
    let out = data
    if (ctrl && data.length === 1) {
      const code = data.toUpperCase().charCodeAt(0)
      if (code >= 64 && code <= 95) out = String.fromCharCode(code - 64)
      else if (data === ' ') out = '\x00'
    }
    if (alt) out = `\x1b${out}`
    setModifier('ctrl', false)
    setModifier('alt', false)
    return out
  }

  // xterm.js turns Ctrl+V into ^V for the PTY, which makes Claude Code look for an image with xclip
  // on the server ("No image found in clipboard") and suppresses the browser paste. Leave Ctrl+V and
  // Ctrl+Shift+V to the browser so its paste event reaches xterm (text) or the upload handler (files).
  term.attachCustomKeyEventHandler((event) => !(event.ctrlKey && !event.altKey && !event.metaKey && event.code === 'KeyV'))

  let xtermHandledKey = false
  term.onData((data) => {
    xtermHandledKey = true
    setTimeout(() => (xtermHandledKey = false))
    send(state.termSocket, { type: 'input', data: applyModifiers(data) })
  })

  // Mobile keyboards (Gboard etc.) compose every word and rewrite it when space is pressed; xterm's
  // composition handling turns that into garbled, duplicated letters. Instead we intercept IME events
  // before xterm sees them and send the diff between the previous and current textarea contents.
  const imeInput = term.textarea
  for (const [name, value] of [['autocorrect', 'off'], ['autocapitalize', 'off'], ['autocomplete', 'off'], ['spellcheck', 'false']]) {
    imeInput.setAttribute(name, value)
  }
  let imeSent = ''
  function resetIme() {
    imeInput.value = ''
    imeSent = ''
  }
  function flushIme() {
    const current = Array.from(imeInput.value)
    const previous = Array.from(imeSent)
    let common = 0
    while (common < current.length && common < previous.length && current[common] === previous[common]) common++
    const added = current.slice(common).join('')
    const data = '\x7f'.repeat(previous.length - common) + added.replace(/\r?\n/g, '\r')
    imeSent = current.join('')
    if (data) {
      term.scrollToBottom()
      send(state.termSocket, { type: 'input', data: applyModifiers(data) })
    }
    if (/\n/.test(added) || current.length > 200) resetIme()
  }
  const isImeKey = (event) => event.isComposing || event.keyCode === 229
  const imeHost = $('terminal')
  imeHost.addEventListener(
    'keydown',
    (event) => {
      if (event.target !== imeInput) return
      xtermHandledKey = false
      if (isImeKey(event)) event.stopPropagation()
      else resetIme()
    },
    true,
  )
  imeHost.addEventListener('keyup', (event) => event.target === imeInput && isImeKey(event) && event.stopPropagation(), true)
  for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
    imeHost.addEventListener(type, (event) => event.target === imeInput && event.stopPropagation(), true)
  }
  imeHost.addEventListener(
    'input',
    (event) => {
      if (event.target !== imeInput) return
      event.stopPropagation()
      if (xtermHandledKey) resetIme()
      else flushIme()
    },
    true,
  )
  imeInput.addEventListener('blur', resetIme)

  // xterm.js 6 does not scroll its scrollback on touch drag, so mobile users could not read earlier output.
  const terminalElement = $('terminal')
  let touchY = null
  let touchRemainder = 0
  terminalElement.addEventListener(
    'touchstart',
    (event) => {
      touchY = event.touches.length === 1 ? event.touches[0].clientY : null
      touchRemainder = 0
    },
    { passive: true },
  )
  terminalElement.addEventListener(
    'touchmove',
    (event) => {
      if (touchY === null || event.touches.length !== 1) return
      const y = event.touches[0].clientY
      const lineHeight = terminalElement.clientHeight / term.rows || 16
      touchRemainder += touchY - y
      touchY = y
      const lines = Math.trunc(touchRemainder / lineHeight)
      if (lines) {
        term.scrollLines(lines)
        touchRemainder -= lines * lineHeight
      }
      event.preventDefault()
      event.stopPropagation()
    },
    { passive: false, capture: true },
  )
  terminalElement.addEventListener('touchend', () => {
    touchY = null
  })

  // ---------- Image paste (Ctrl+V) and file drag-and-drop ----------
  // The browser clipboard never reaches the server PTY, so files are uploaded and their saved path is
  // pasted instead. Claude Code turns a pasted .png/.jpg/.gif/.webp path into an [Image #N] attachment.
  const CLAUDE_IMAGE_TYPES = /^image\/(png|jpeg|gif|webp)$/
  const toast = $('upload-toast')
  let toastTimer

  function showToast(text, kind, sticky) {
    clearTimeout(toastTimer)
    toast.textContent = text
    toast.dataset.kind = kind || ''
    toast.hidden = false
    if (!sticky) toastTimer = setTimeout(() => (toast.hidden = true), kind === 'error' ? 6000 : 2500)
  }

  async function convertToPng(file) {
    const bitmap = await createImageBitmap(file)
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    bitmap.close()
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('PNG dönüşümü başarısız')
    return { blob, name: `${(file.name || 'pasted-image').replace(/\.[^.]*$/, '')}.png` }
  }

  async function uploadable(file) {
    const isOtherImage = file.type.startsWith('image/') && !CLAUDE_IMAGE_TYPES.test(file.type) && file.type !== 'image/svg+xml'
    if (isOtherImage) {
      try {
        return await convertToPng(file)
      } catch {}
    }
    return { blob: file, name: file.name }
  }

  async function uploadFile(file) {
    const { blob, name } = await uploadable(file)
    const response = await fetch(`/api/upload?name=${encodeURIComponent(name || '')}`, {
      method: 'POST',
      headers: { 'content-type': blob.type || 'application/octet-stream' },
      body: blob,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok || !data.path) throw new Error(data.error || `Yükleme hatası (${response.status})`)
    return data.path
  }

  let attaching = Promise.resolve()
  function attachFiles(files) {
    attaching = attaching.then(async () => {
      const label = files.length === 1 ? files[0].name || 'görsel' : `${files.length} dosya`
      showToast(`${label} yükleniyor…`, '', true)
      let attached = 0
      for (const file of files) {
        try {
          const savedPath = await uploadFile(file)
          resetIme()
          // One paste per file, like a local terminal drop. An image path becomes [Image #N] and its
          // spaces are dropped, so plain paths get their own separators.
          term.paste(/\.(png|jpe?g|gif|webp)$/i.test(savedPath) ? savedPath : ` ${savedPath} `)
          attached++
          await new Promise((resolve) => setTimeout(resolve, 120))
        } catch (error) {
          showToast(`${file.name || 'Dosya'}: ${error.message}`, 'error')
          return
        }
      }
      showToast(attached === 1 ? 'Eklendi' : `${attached} dosya eklendi`, 'ok')
      term.focus()
    })
  }

  terminalElement.addEventListener(
    'paste',
    (event) => {
      const data = event.clipboardData
      const files = Array.from(data?.files || [])
      if (!files.length || data.getData('text/plain').trim()) return
      event.preventDefault()
      event.stopImmediatePropagation()
      attachFiles(files)
    },
    true,
  )

  const terminalPane = terminalElement.closest('.terminal-pane')
  const dropOverlay = $('drop-overlay')
  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files')

  terminalPane.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    dropOverlay.hidden = false
  })
  terminalPane.addEventListener('dragleave', (event) => {
    if (!terminalPane.contains(event.relatedTarget)) dropOverlay.hidden = true
  })
  terminalPane.addEventListener('drop', (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dropOverlay.hidden = true
    const files = Array.from(event.dataTransfer.files)
    if (files.length) attachFiles(files)
  })
  // A drop that misses the terminal must not make the browser navigate away to the file.
  for (const type of ['dragover', 'drop']) {
    window.addEventListener(type, (event) => {
      if (hasFiles(event)) event.preventDefault()
    })
  }

  function connectTerminal() {
    const socket = new WebSocket(wsUrl('/ws/terminal'))
    state.termSocket = socket
    socket.addEventListener('open', () => {
      state.termConnected = true
      fit()
      send(socket, { type: 'hello', cols: term.cols, rows: term.rows })
      updateStatus()
    })
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      switch (message.type) {
        case 'replay':
          term.reset()
          if (message.data) term.write(message.data)
          break
        case 'output':
          $('exit-overlay').hidden = true
          term.write(message.data)
          break
        case 'reset':
          term.reset()
          $('exit-overlay').hidden = true
          break
        case 'exit':
          $('exit-text').textContent = `Claude Code kapandı (çıkış kodu ${message.code}).`
          $('exit-overlay').hidden = false
          break
      }
    })
    socket.addEventListener('close', () => {
      state.termConnected = false
      updateStatus()
      setTimeout(connectTerminal, 1500)
    })
  }

  function restartClaude() {
    $('exit-overlay').hidden = true
    send(state.termSocket, { type: 'restart' })
    term.focus()
  }
  $('restart').addEventListener('click', restartClaude)
  $('exit-restart').addEventListener('click', restartClaude)

  // ---------- Extra keys (Termux style) ----------
  function setModifier(name, active) {
    state.modifiers[name] = active
    document.querySelector(`[data-mod="${name}"]`)?.setAttribute('aria-pressed', String(active))
  }

  function pressKey(name) {
    const sequence = KEY_SEQUENCES[name] ?? name
    resetIme()
    send(state.termSocket, { type: 'input', data: applyModifiers(sequence) })
  }

  document.querySelectorAll('.key-row button').forEach((button) => {
    let repeatDelay
    let repeatInterval
    const stopRepeat = () => {
      clearTimeout(repeatDelay)
      clearInterval(repeatInterval)
      button.classList.remove('pressed')
    }

    button.addEventListener('pointerdown', (event) => {
      event.preventDefault()
      button.classList.add('pressed')
      const mod = button.dataset.mod
      if (mod) {
        setModifier(mod, !state.modifiers[mod])
        return
      }
      const key = button.dataset.key
      pressKey(key)
      if (button.hasAttribute('data-repeat')) {
        repeatDelay = setTimeout(() => {
          repeatInterval = setInterval(() => pressKey(key), 60)
        }, 380)
      }
    })
    button.addEventListener('pointerup', stopRepeat)
    button.addEventListener('pointerleave', stopRepeat)
    button.addEventListener('pointercancel', stopRepeat)
    button.addEventListener('click', (event) => {
      if (event.detail === 0) {
        if (button.dataset.mod) setModifier(button.dataset.mod, !state.modifiers[button.dataset.mod])
        else pressKey(button.dataset.key)
      }
    })
  })

  // Mobile has no drag-and-drop or file clipboard paste, so the key bar gets a file picker that
  // reuses the same upload-and-paste path.
  const attachInput = $('attach-input')
  $('attach-file').addEventListener('click', () => attachInput.click())
  attachInput.addEventListener('change', () => {
    const files = Array.from(attachInput.files || [])
    attachInput.value = ''
    if (files.length) attachFiles(files)
  })

  // ---------- Conversation log ----------
  const logList = $('log-list')

  function el(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }

  function renderBlock(block) {
    if (block.type === 'text' && /^\s*<system-reminder>/.test(block.text || '')) {
      const details = el('details', 'block reminder')
      details.append(el('summary', '', `system-reminder · ${block.text.length} karakter`), el('pre', 'raw', block.text))
      return details
    }
    if (block.type === 'text') return el('p', 'block', block.text || '…')
    if (block.type === 'tool_use') {
      const node = el('div', 'block tool')
      node.append(el('strong', '', `⚙ ${block.name}`), document.createTextNode(`\n${prettyJson(block.inputJson)}`))
      return node
    }
    if (block.type === 'tool_result') {
      const node = el('div', `block tool${block.isError ? ' error' : ''}`)
      node.append(el('strong', '', block.isError ? '✗ tool_result (hata)' : '↳ tool_result'), document.createTextNode(`\n${block.text || '(boş)'}`))
      return node
    }
    return el('p', 'block', `[${block.type}]`)
  }

  function prettyJson(text) {
    if (!text) return '{}'
    try {
      return JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      return text
    }
  }

  function formatDuration(exchange) {
    const end = exchange.finishedAt || Date.now()
    return `${((end - exchange.startedAt) / 1000).toFixed(1)}s`
  }

  function statusLabel(status) {
    return (
      {
        pending: 'bekliyor',
        streaming: 'yazıyor',
        'awaiting-reply': 'cevabını bekliyor',
        done: 'tamam',
        error: 'hata',
      }[status] || status
    )
  }

  function buildReplyForm(exchange) {
    const form = el('form', 'reply-form')
    const label = el('label', 'sr-only', 'Cevap')
    const textarea = el('textarea')
    textarea.placeholder = 'Claude Code\'a gidecek cevabı yaz…'
    textarea.id = `reply-${exchange.id}`
    label.htmlFor = textarea.id
    label.style.position = 'absolute'
    label.style.left = '-9999px'
    const row = el('div', 'reply-row')
    row.append(el('span', '', 'Ctrl/⌘ + Enter ile gönder'))
    const submit = el('button', 'primary', 'Gönder')
    submit.type = 'submit'
    row.append(submit)
    form.append(label, textarea, row)
    form.addEventListener('submit', (event) => {
      event.preventDefault()
      const text = textarea.value.trim()
      if (!text) return
      send(state.eventSocket, { type: 'reply', id: exchange.id, text })
      submit.disabled = true
    })
    textarea.addEventListener('keydown', (event) => {
      if (event.nativeEvent?.isComposing || event.isComposing || event.keyCode === 229) return
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault()
        form.requestSubmit()
      }
    })
    return form
  }

  function renderExchange(exchange, index) {
    let article = logList.querySelector(`[data-id="${exchange.id}"]`)
    if (!article) {
      article = el('article', 'ex')
      article.dataset.id = exchange.id
      article.append(el('div', 'ex-meta'), el('div', 'ex-section in'), el('div', 'ex-section out'))
      const rawToggle = el('button', 'raw-toggle', '{ } ham isteği göster')
      rawToggle.type = 'button'
      rawToggle.addEventListener('click', async () => {
        const existing = article.querySelector('.raw')
        if (existing) {
          existing.remove()
          rawToggle.textContent = '{ } ham isteği göster'
          return
        }
        rawToggle.textContent = 'yükleniyor…'
        const response = await fetch(`/api/exchanges/${exchange.id}/raw`)
        const pre = el('pre', 'raw', await response.text())
        article.append(pre)
        rawToggle.textContent = '{ } ham isteği gizle'
      })
      article.append(rawToggle)
      logList.append(article)
    }

    article.dataset.status = exchange.status
    article.dataset.auto = String(exchange.auto)
    article.hidden = exchange.auto && !state.showBackground

    const meta = article.querySelector('.ex-meta')
    meta.replaceChildren(
      el('span', '', `#${index + 1}`),
      el('span', 'model', exchange.requestedModel || '?'),
      el('span', '', '⇒ v0'),
      el('span', 'badge', statusLabel(exchange.status)),
      el('span', '', formatDuration(exchange)),
    )
    meta.querySelector('.badge').dataset.status = exchange.status
    if (exchange.usage) {
      meta.append(el('span', '', `${exchange.usage.inputTokens ?? 0}↑ ${exchange.usage.outputTokens ?? 0}↓ tok`))
    }
    meta.append(el('span', '', `${exchange.messageCount} mesaj · ${exchange.toolCount} araç`))

    const input = article.querySelector('.in')
    input.replaceChildren(el('p', 'ex-label', 'Claude Code → Router'))
    for (const block of exchange.input?.blocks || []) input.append(renderBlock(block))

    const output = article.querySelector('.out')
    output.replaceChildren(el('p', 'ex-label', 'Router → Claude Code'))
    if (exchange.response.length === 0 && !exchange.error) {
      output.append(el('p', 'block', exchange.status === 'awaiting-reply' ? 'v0 cevabını bekliyor… (v0 sohbetine "cevap ver" yaz)' : exchange.auto ? '(arka plan isteği — boş cevap)' : '…'))
    }
    for (const block of exchange.response) output.append(renderBlock(block))
    if (exchange.error) output.append(el('p', 'block error-msg', exchange.error))

    const form = article.querySelector('.reply-form')
    if (exchange.status === 'awaiting-reply' && !form) {
      article.insertBefore(buildReplyForm(exchange), article.querySelector('.raw-toggle'))
    } else if (exchange.status !== 'awaiting-reply' && form) {
      form.remove()
    }
  }

  function renderAll() {
    logList.querySelectorAll('.ex').forEach((node) => node.remove())
    state.order.forEach((id, index) => renderExchange(state.exchanges.get(id), index))
    updateCounts()
  }

  function updateCounts() {
    const visible = state.order.filter((id) => state.showBackground || !state.exchanges.get(id).auto)
    $('log-count').textContent = String(visible.length)
    $('log-empty').hidden = visible.length > 0
    const waiting = state.order.some((id) => state.exchanges.get(id).status === 'awaiting-reply')
    $('toggle-log').style.borderColor = waiting ? 'var(--accent)' : ''
    updateStatus()
  }

  function isNearBottom() {
    return logList.scrollHeight - logList.scrollTop - logList.clientHeight < 80
  }

  function upsertExchange(exchange) {
    const stick = isNearBottom()
    const known = state.exchanges.has(exchange.id)
    state.exchanges.set(exchange.id, exchange)
    if (!known) state.order.push(exchange.id)
    renderExchange(exchange, state.order.indexOf(exchange.id))
    updateCounts()
    if (stick) logList.scrollTop = logList.scrollHeight
  }

  function setLogOpen(open) {
    document.body.classList.toggle('show-log', open)
    $('toggle-log').setAttribute('aria-expanded', String(open))
    requestAnimationFrame(() => {
      fit()
      sendResize()
      if (open) logList.scrollTop = logList.scrollHeight
    })
  }

  $('toggle-log').addEventListener('click', () => setLogOpen(!document.body.classList.contains('show-log')))
  $('close-log').addEventListener('click', () => {
    setLogOpen(false)
    term.focus()
  })
  $('clear-log').addEventListener('click', () => send(state.eventSocket, { type: 'clear' }))
  $('show-background').addEventListener('change', (event) => {
    state.showBackground = event.target.checked
    renderAll()
  })

  function applyServerState(serverState) {
    state.claudeRunning = serverState.claudeRunning
    state.listeningUntil = serverState.listeningUntil
    if (serverState.credit) renderCredit(serverState.credit)
    updateStatus()
  }

  // ---------- Credit guard + v0 API key ----------
  const creditDialog = $('credit-dialog')
  const money = (value) => `$${Number(value).toFixed(2)}`

  function relativeTime(iso) {
    if (!iso) return '—'
    const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
    return seconds < 60 ? `${seconds} sn önce` : `${Math.floor(seconds / 60)} dk önce`
  }

  function renderCredit(credit) {
    state.credit = credit
    const hasTotal = credit.enabled && typeof credit.total === 'number' && credit.limit
    const level = credit.stopped ? 'stop' : !credit.key.set ? 'off' : credit.error ? 'warn' : hasTotal && credit.total >= credit.stopAt * 0.8 ? 'warn' : 'ok'

    $('credit-dot').dataset.level = level
    $('credit-chip').textContent = credit.stopped
      ? 'Durdu'
      : !credit.key.set
        ? 'Anahtar yok'
        : hasTotal
          ? `${money(credit.total)} / $${credit.limit}`
          : 'Kredi'

    $('credit-total').textContent = hasTotal ? money(credit.total) : '—'
    $('credit-limit').textContent = credit.limit ? `/ $${credit.limit} · durma ${money(credit.stopAt)}` : ''
    const percent = hasTotal ? Math.min(100, (credit.total / credit.limit) * 100) : 0
    const fill = $('credit-meter-fill')
    fill.style.width = `${percent}%`
    fill.dataset.level = level
    $('credit-state').textContent = credit.stopped
      ? `Durduruldu — ${credit.stopFile}`
      : !credit.key.set
        ? 'Kapalı (anahtar yok)'
        : credit.error
          ? 'Hata'
          : 'İzleniyor'
    const chat = $('credit-chat')
    if (credit.chatId) {
      const link = el('a', '', credit.chatId)
      link.href = `https://v0.app/chat/${encodeURIComponent(credit.chatId)}`
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      chat.replaceChildren(link)
    } else {
      chat.textContent = '—'
    }
    $('credit-checked').textContent = relativeTime(credit.checkedAt)
    $('credit-interval').textContent = credit.pollSeconds ? `${credit.pollSeconds} sn` : '—'
    const error = $('credit-error')
    error.hidden = !credit.error
    error.textContent = credit.error || ''

    $('key-current').textContent = credit.key.set
      ? `${credit.key.source === 'ui' ? 'panelden' : 'ortam değişkeninden'} · ${credit.key.hint}`
      : 'kayıtlı değil'
    $('key-clear').hidden = credit.key.source !== 'ui'
    $('key-clear').textContent = credit.key.envAvailable ? 'Ortam anahtarına dön' : 'Kayıtlı anahtarı sil'
  }

  function setKeyMessage(text, kind) {
    const message = $('key-message')
    message.hidden = !text
    message.textContent = text || ''
    message.dataset.kind = kind || ''
  }

  $('open-credit').addEventListener('click', () => {
    setKeyMessage('')
    creditDialog.showModal()
  })
  $('close-credit').addEventListener('click', () => creditDialog.close())
  creditDialog.addEventListener('click', (event) => {
    if (event.target === creditDialog) creditDialog.close()
  })
  creditDialog.addEventListener('close', () => {
    $('key-input').value = ''
    term.focus()
  })

  async function keyRequest(method, body) {
    const response = await fetch('/api/v0-key', {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(data.error || `Hata ${response.status}`)
    if (data.credit) renderCredit(data.credit)
    return data
  }

  $('key-form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const input = $('key-input')
    const key = input.value.trim()
    if (!key) return
    const save = $('key-save')
    save.disabled = true
    setKeyMessage('Anahtar v0 API ile deneniyor…', 'pending')
    try {
      await keyRequest('POST', { key })
      input.value = ''
      setKeyMessage('Kaydedildi. Kredi hemen yeniden kontrol ediliyor.', 'ok')
    } catch (error) {
      setKeyMessage(error.message, 'error')
    } finally {
      save.disabled = false
    }
  })

  $('key-clear').addEventListener('click', async () => {
    try {
      await keyRequest('DELETE')
      setKeyMessage('Panelden kaydedilen anahtar silindi.', 'ok')
    } catch (error) {
      setKeyMessage(error.message, 'error')
    }
  })

  setInterval(() => {
    if (state.credit && creditDialog.open) $('credit-checked').textContent = relativeTime(state.credit.checkedAt)
  }, 1000)

  function listenRemaining() {
    if (!state.listeningUntil) return null
    const seconds = Math.round((state.listeningUntil - Date.now()) / 1000)
    if (seconds <= 0) return null
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  }

  function updateStatus() {
    const dot = $('status-dot')
    const busy = state.order.some((id) => ['pending', 'streaming', 'awaiting-reply'].includes(state.exchanges.get(id)?.status))
    const left = listenRemaining()
    dot.dataset.state = !state.termConnected ? 'down' : busy ? 'busy' : 'live'
    $('status-text').textContent = !state.termConnected
      ? 'bağlantı yok'
      : left
        ? `model: v0 · dinliyor ${left}`
        : 'model: v0 · dinlemiyor'
    $('log-sub').textContent = left
      ? `v0 dinliyor (${left} kaldı) — Claude Code'a yaz, cevap otomatik gelir.`
      : 'v0 dinlemiyor — v0 sohbetine "Claude Code\'u dinlemeye başla" yaz.'
  }

  setInterval(() => {
    if (state.listeningUntil) updateStatus()
  }, 1000)

  function connectEvents() {
    const socket = new WebSocket(wsUrl('/ws/events'))
    state.eventSocket = socket
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data)
      if (message.type === 'state') applyServerState(message.state)
      if (message.type === 'snapshot') {
        state.exchanges = new Map(message.exchanges.map((exchange) => [exchange.id, exchange]))
        state.order = message.exchanges.map((exchange) => exchange.id)
        renderAll()
        logList.scrollTop = logList.scrollHeight
      }
      if (message.type === 'exchange') upsertExchange(message.exchange)
    })
    socket.addEventListener('close', () => setTimeout(connectEvents, 1500))
  }

  setInterval(() => {
    state.order.forEach((id, index) => {
      const exchange = state.exchanges.get(id)
      if (['pending', 'streaming', 'awaiting-reply'].includes(exchange.status)) renderExchange(exchange, index)
    })
  }, 1000)

  const startup = document.fonts
    ? Promise.all([
        document.fonts.load("14px 'JetBrains Mono'"),
        document.fonts.load("14px 'Noto Sans Symbols 2'", '❯⏵'),
      ]).catch(() => {})
    : Promise.resolve()
  startup.then(() => {
    fit()
    connectTerminal()
    connectEvents()
    if (window.matchMedia('(min-width: 1024px)').matches) setLogOpen(true)
    term.focus()
  })
})()
