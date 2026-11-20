const $ = (id) => document.getElementById(id)
const money = (value) => `$${Number(value).toFixed(2)}`

function relativeTime(iso) {
  if (!iso) return '—'
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (seconds < 60) return `${seconds} sn önce kontrol edildi`
  return `${Math.round(seconds / 60)} dk önce kontrol edildi`
}

function showMessage(id, text, kind) {
  const message = $(id)
  message.textContent = text
  message.dataset.kind = kind || ''
}

let latest = null
// While the user is editing the limit, polling must not overwrite what they typed.
let limitDirty = false

function parseAmount(text) {
  const value = Number(String(text).trim().replace(',', '.'))
  return Number.isFinite(value) ? value : null
}

function setLimitInput(value) {
  $('limit-input').value = Number(value).toFixed(2)
}

function render(state) {
  latest = state
  const { key, guard, stopped, stopAt, limit } = state

  const pill = $('pill')
  const level = stopped ? 'stop' : !key.set ? 'off' : guard?.error ? 'warn' : 'ok'
  pill.dataset.level = level
  $('pill-text').textContent = { stop: 'Durduruldu', off: 'Anahtar yok', warn: 'Uyarı', ok: 'Koruma açık' }[level]
  $('stop-banner').hidden = !stopped

  $('stop-at').textContent = money(stopAt)
  const total = typeof guard?.total === 'number' ? guard.total : null
  $('spent').textContent = total === null ? '—' : money(total)
  const percent = total === null ? 0 : Math.min(100, (total / stopAt) * 100)
  const meter = $('meter')
  meter.dataset.level = total !== null && total >= stopAt ? 'stop' : percent >= 75 ? 'warn' : 'ok'
  meter.setAttribute('aria-valuenow', String(Math.round(percent)))
  $('meter-fill').style.width = `${percent}%`
  $('percent').textContent = `${Math.round(percent)}%`
  $('remaining').textContent =
    total === null ? (key.set ? 'Harcama okunuyor…' : 'Koruma için API anahtarı gerekli') : total >= stopAt ? 'Sınır aşıldı' : `${money(stopAt - total)} kaldı`
  $('checked').textContent = relativeTime(guard?.checkedAt)

  const guardError = $('guard-error')
  guardError.hidden = !(guard?.error && key.set)
  guardError.textContent = guard?.error || ''

  const source = $('limit-source')
  source.textContent = limit?.custom ? 'özel' : 'varsayılan'
  source.dataset.custom = String(!!limit?.custom)
  $('limit-reset').hidden = !limit?.custom
  $('limit-reset').textContent = `Varsayılana dön (${money(limit?.defaultStopAt ?? 4.2)})`
  if (!limitDirty && document.activeElement !== $('limit-input')) setLimitInput(stopAt)

  renderChats(state)

  $('key-current').textContent = key.set ? `${key.source === 'ui' ? 'ekrandan' : 'V0_API_KEY'} · ${key.hint}` : 'yok'
  $('key-clear').hidden = key.source !== 'ui'
}

function haltLine(chat) {
  const name = chat.title || chat.id
  const result = chat.error ? `hata: ${chat.error}` : chat.notified ? 'durduruldu · mesaj gönderildi' : chat.stopped ? 'durduruldu' : 'durdurma bekleniyor'
  return `${name} — ${result}${chat.model ? ` · ${chat.model}` : ''}`
}

function renderChats(state) {
  const options = state.chatOptions || { haltChats: true, notifyChats: true }
  $('halt-chats').checked = options.haltChats
  $('notify-chats').checked = options.notifyChats
  $('notify-chats').disabled = !options.haltChats
  $('notify-chats').closest('.option').dataset.disabled = String(!options.haltChats)
  $('banner-chats').hidden = !options.haltChats
  $('chats-tag').textContent = options.haltChats ? (options.notifyChats ? 'durdur + mesaj' : 'sadece durdur') : 'kapalı'

  const halt = state.guard?.lastHalt
  $('halt').hidden = !halt
  if (!halt) return
  const when = new Date(halt.at).toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })
  $('halt-summary').textContent = halt.error
    ? `Son durdurma (${when}) başarısız: ${halt.error}`
    : `Son durdurma (${when}): ${halt.stopped} sohbet durduruldu, ${halt.notified} sohbete mesaj gönderildi${halt.failed ? `, ${halt.failed} hata` : ''}.`
  const list = $('halt-list')
  list.replaceChildren(
    ...(halt.chats || []).map((chat) => {
      const item = document.createElement('li')
      item.textContent = haltLine(chat)
      if (chat.error) item.dataset.kind = 'error'
      return item
    }),
  )
}

async function saveChatOptions(update) {
  showMessage('chats-message', '')
  try {
    const response = await fetch('/api/chat-options', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(update),
    })
    const data = await response.json()
    if (!response.ok) {
      showMessage('chats-message', data.error || 'Kaydedilemedi.', 'error')
      if (latest) render(latest)
      return
    }
    render(data)
    showMessage('chats-message', 'Kaydedildi.', 'ok')
  } catch (error) {
    showMessage('chats-message', `Sunucuya ulaşılamadı: ${error.message}`, 'error')
    if (latest) render(latest)
  }
}

$('halt-chats').addEventListener('change', (event) => saveChatOptions({ haltChats: event.target.checked }))
$('notify-chats').addEventListener('change', (event) => saveChatOptions({ notifyChats: event.target.checked }))

async function refresh() {
  try {
    const response = await fetch('/api/status', { cache: 'no-store' })
    if (response.ok) render(await response.json())
  } catch {}
}

async function sendLimit(method, body) {
  const button = $('limit-save')
  button.disabled = true
  try {
    const response = await fetch('/api/limit', {
      method,
      headers: { 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await response.json()
    if (!response.ok) {
      showMessage('limit-message', data.error || 'Sınır kaydedilemedi.', 'error')
      return
    }
    limitDirty = false
    render(data)
    setLimitInput(data.stopAt)
    showMessage('limit-message', `Sınır ${money(data.stopAt)} olarak kaydedildi.`, 'ok')
    setTimeout(refresh, 2000)
  } catch (error) {
    showMessage('limit-message', `Sunucuya ulaşılamadı: ${error.message}`, 'error')
  } finally {
    button.disabled = false
  }
}

// Only digits and a single decimal separator (comma becomes a dot), at most two decimals.
$('limit-input').addEventListener('input', (event) => {
  const input = event.target
  const [whole, ...rest] = input.value.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.')
  const cleaned = rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole
  if (cleaned !== input.value) input.value = cleaned
  limitDirty = true
  showMessage('limit-message', '')
})

$('limit-form').addEventListener('submit', (event) => {
  event.preventDefault()
  const value = parseAmount($('limit-input').value)
  if (value === null) {
    showMessage('limit-message', 'Geçerli bir tutar gir.', 'error')
    $('limit-input').focus()
    return
  }
  const total = latest?.guard?.total
  if (typeof total === 'number' && value <= total && !latest?.stopped) {
    const ok = window.confirm(`Son 24 saatte ${money(total)} harcandı. ${money(value)} sınırı Bash komutlarını hemen durdurur. Devam edilsin mi?`)
    if (!ok) return
  }
  sendLimit('PUT', { stopAt: value })
})

$('limit-reset').addEventListener('click', () => sendLimit('DELETE'))

$('key-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const input = $('key-input')
  const key = input.value.trim()
  if (!key) {
    showMessage('form-message', 'Önce anahtarı yapıştır.', 'error')
    input.focus()
    return
  }
  const button = $('save-btn')
  button.disabled = true
  showMessage('form-message', 'v0 ile deneniyor…')
  try {
    const response = await fetch('/api/v0-key', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    })
    const data = await response.json()
    if (!response.ok) {
      showMessage('form-message', data.error || 'Anahtar kaydedilemedi.', 'error')
      return
    }
    input.value = ''
    render(data)
    showMessage('form-message', 'Anahtar kaydedildi; koruma açık.', 'ok')
    setTimeout(refresh, 3000)
  } catch (error) {
    showMessage('form-message', `Sunucuya ulaşılamadı: ${error.message}`, 'error')
  } finally {
    button.disabled = false
  }
})

$('key-clear').addEventListener('click', async () => {
  const response = await fetch('/api/v0-key', { method: 'DELETE' })
  if (response.ok) {
    render(await response.json())
    showMessage('form-message', 'Kayıtlı anahtar silindi.', 'ok')
  }
})

refresh()
setInterval(refresh, 5000)
setInterval(() => {
  if (latest) $('checked').textContent = relativeTime(latest.guard?.checkedAt)
}, 1000)
