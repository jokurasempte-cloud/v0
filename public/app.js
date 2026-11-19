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

function syncChips() {
  const value = parseAmount($('limit-input').value)
  for (const chip of document.querySelectorAll('.chip')) {
    chip.setAttribute('aria-pressed', String(value !== null && Math.abs(Number(chip.dataset.value) - value) < 0.001))
  }
}

function setLimitInput(value) {
  $('limit-input').value = Number(value).toFixed(2)
  syncChips()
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

  $('key-current').textContent = key.set ? `${key.source === 'ui' ? 'ekrandan' : 'V0_API_KEY'} · ${key.hint}` : 'yok'
  $('key-clear').hidden = key.source !== 'ui'
}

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

$('limit-input').addEventListener('input', () => {
  limitDirty = true
  syncChips()
  showMessage('limit-message', '')
})

for (const button of document.querySelectorAll('.step')) {
  button.addEventListener('click', () => {
    const current = parseAmount($('limit-input').value) ?? latest?.stopAt ?? 4.2
    const min = latest?.limit?.min ?? 0.5
    const max = latest?.limit?.max ?? 1000
    const next = Math.min(max, Math.max(min, Math.round((current + Number(button.dataset.step)) * 100) / 100))
    limitDirty = true
    setLimitInput(next)
  })
}

for (const chip of document.querySelectorAll('.chip')) {
  chip.addEventListener('click', () => {
    limitDirty = true
    setLimitInput(chip.dataset.value)
  })
}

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
