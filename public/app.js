const $ = (id) => document.getElementById(id)
const money = (value) => `$${Number(value).toFixed(2)}`

function relativeTime(iso) {
  if (!iso) return '—'
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (seconds < 60) return `${seconds} sn önce`
  return `${Math.round(seconds / 60)} dk önce`
}

function showMessage(text, kind) {
  const message = $('form-message')
  message.textContent = text
  message.dataset.kind = kind || ''
}

let latest = null

function render(state) {
  latest = state
  const { key, guard, stopped, stopAt } = state
  $('stop-at').textContent = money(stopAt)

  const pill = $('pill')
  if (stopped) {
    pill.dataset.level = 'stop'
    pill.textContent = 'Durduruldu'
  } else if (!key.set) {
    pill.dataset.level = 'off'
    pill.textContent = 'Anahtar yok'
  } else if (guard?.error) {
    pill.dataset.level = 'warn'
    pill.textContent = 'Uyarı'
  } else {
    pill.dataset.level = 'ok'
    pill.textContent = 'Koruma açık'
  }

  $('key-current').textContent = key.set
    ? `${key.source === 'ui' ? 'bu ekrandan' : 'V0_API_KEY'} · ${key.hint}`
    : 'yok (koruma kapalı)'
  const clear = $('key-clear')
  clear.hidden = key.source !== 'ui'

  $('spent').textContent =
    guard?.error && key.set
      ? guard.error
      : typeof guard?.total === 'number'
        ? `${money(guard.total)} / ${money(stopAt)}`
        : '—'
  $('checked').textContent = relativeTime(guard?.checkedAt)
}

async function refresh() {
  try {
    const response = await fetch('/api/status', { cache: 'no-store' })
    if (response.ok) render(await response.json())
  } catch {}
}

$('key-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const input = $('key-input')
  const key = input.value.trim()
  if (!key) {
    showMessage('Önce anahtarı yapıştır.', 'error')
    input.focus()
    return
  }
  const button = $('save-btn')
  button.disabled = true
  showMessage('v0 ile deneniyor…')
  try {
    const response = await fetch('/api/v0-key', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    })
    const data = await response.json()
    if (!response.ok) {
      showMessage(data.error || 'Anahtar kaydedilemedi.', 'error')
      return
    }
    input.value = ''
    render(data)
    showMessage('Anahtar kaydedildi; koruma açık.', 'ok')
    setTimeout(refresh, 3000)
  } catch (error) {
    showMessage(`Sunucuya ulaşılamadı: ${error.message}`, 'error')
  } finally {
    button.disabled = false
  }
})

$('key-clear').addEventListener('click', async () => {
  const response = await fetch('/api/v0-key', { method: 'DELETE' })
  if (response.ok) {
    render(await response.json())
    showMessage('Kayıtlı anahtar silindi.', 'ok')
  }
})

refresh()
setInterval(refresh, 5000)
setInterval(() => {
  if (latest) $('checked').textContent = relativeTime(latest.guard?.checkedAt)
}, 1000)
