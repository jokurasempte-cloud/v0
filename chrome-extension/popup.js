import { DEFAULT_STOP_AT, effectiveStopAt } from './lib/limits.js'
import { normalizeMode, renderMessage } from './lib/messages.js'

const $ = (id) => document.getElementById(id)
const money = (value) => `$${Number(value).toFixed(2)}`
const store = chrome.storage.local
const send = (type, payload = {}) => chrome.runtime.sendMessage({ type, ...payload })

function ago(iso) {
  if (!iso) return '—'
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (seconds < 60) return `${seconds} sn önce`
  if (seconds < 3600) return `${Math.round(seconds / 60)} dk önce`
  return `${Math.round(seconds / 3600)} sa önce`
}

function showMessage(id, text, kind) {
  $(id).textContent = text
  $(id).dataset.kind = kind || ''
}

let limitDirty = false
let state = {}

function renderBalance(status) {
  const balance = status?.balance
  if (!state.apiKey) {
    $('balance').textContent = '—'
    $('balance-detail').textContent = 'API anahtarı gerekli'
    return
  }
  if (!balance) {
    $('balance').textContent = '—'
    $('balance-detail').textContent = status?.balanceError || 'Okunuyor…'
    return
  }
  $('balance').textContent = money(balance.remaining)
  const parts = [`Plan ${money(balance.planRemaining)} / ${money(balance.planTotal)}`]
  if (balance.onDemand) parts.push(`ek kredi ${money(balance.onDemand)}`)
  if (balance.resetsAt) parts.push(`yenilenme ${new Date(balance.resetsAt).toLocaleDateString('tr-TR')}`)
  $('balance-detail').textContent = parts.join(' · ')
}

function renderUsage(status, stopAt) {
  const total = typeof status?.total === 'number' ? status.total : null
  $('stop-at').textContent = money(stopAt)
  $('spent').textContent = total === null ? '—' : money(total)
  const percent = total === null ? 0 : Math.min(100, (total / stopAt) * 100)
  $('meter').dataset.level = total !== null && total >= stopAt ? 'stop' : percent >= 75 ? 'warn' : 'ok'
  $('meter').setAttribute('aria-valuenow', String(Math.round(percent)))
  $('meter-fill').style.width = `${percent}%`
  $('percent').textContent = `${Math.round(percent)}%`
  $('remaining').textContent =
    total === null
      ? state.apiKey
        ? 'Harcama okunuyor…'
        : 'Koruma için API anahtarı gerekli'
      : total >= stopAt
        ? 'Sınır aşıldı'
        : `Sınıra ${money(stopAt - total)} kaldı`
  $('guard-error').hidden = !(status?.error && state.apiKey)
  $('guard-error').textContent = status?.error || ''
  $('checked').textContent = ago(status?.checkedAt)
}

function chatState(chat) {
  if (chat.sent) return ['Mesaj gönderildi', 'ok']
  if (chat.sendError) return ['Mesaj gönderilemedi', 'error']
  if (chat.error) return ['Durdurulamadı', 'error']
  if (chat.stopped) return state.run?.phase === 'done' ? ['Durduruldu', 'warn'] : ['Gönderiliyor…', 'warn']
  return ['Durduruluyor…', 'warn']
}

function renderRun(run) {
  $('run').hidden = !run
  if (!run) return
  const busy = !run.finishedAt
  const label = run.reason === 'manual' ? 'Elle durdurma' : 'Sınır durdurması'
  const sent = run.chats.filter((c) => c.sent).length
  const stopped = run.chats.filter((c) => c.stopped).length
  let summary
  if (run.error) summary = `${label} başarısız: ${run.error}`
  else if (busy) summary = run.phase === 'halting' ? `${label}: sohbetler durduruluyor…` : `${label}: mesajlar gönderiliyor…`
  else if (!run.chats.length) summary = `${label} (${ago(run.finishedAt)}): ${run.scannedChats ?? 0} sohbet tarandı, çalışan sohbet yoktu.`
  else summary = `${label} (${ago(run.finishedAt)}): ${stopped} sohbet durduruldu, ${sent} sohbete ${run.mode === 'github' ? 'GITHUB' : '.ZIP'} mesajı gönderildi.`
  $('run-summary').textContent = summary

  const list = $('run-list')
  list.replaceChildren(
    ...run.chats.map((chat) => {
      const li = document.createElement('li')
      const title = document.createElement('span')
      title.className = 'title'
      title.textContent = chat.title || chat.id
      const [text, kind] = chatState(chat)
      const badge = document.createElement('span')
      badge.className = 'state'
      badge.dataset.kind = kind
      badge.textContent = text
      const reason = chat.sendError || chat.error
      if (reason) li.title = reason
      li.append(title, badge)
      return li
    }),
  )
}

function renderTemplate(template) {
  const ok = !!template
  $('template-tag').dataset.ok = String(ok)
  $('template-tag').textContent = ok ? 'gönderim hazır' : 'kalıp yok'
  $('template-hint').dataset.ok = String(ok)
  $('template-hint').textContent = ok
    ? `v0.app gönderim isteği ${ago(new Date(template.learnedAt).toISOString())} öğrenildi.`
    : 'Mesaj gönderebilmek için v0.app\'te herhangi bir sohbete bir kez normal mesaj gönder; eklenti o isteği öğrenir.'
  $('template-clear').hidden = !ok
}

function render() {
  const { apiKey, stopAt: storedStopAt, backupMode, status, stop, run, template } = state
  const stopAt = effectiveStopAt(storedStopAt)
  const busy = run && !run.finishedAt

  const level = busy ? 'busy' : stop ? 'stop' : !apiKey ? 'off' : status?.error ? 'warn' : 'ok'
  $('pill').dataset.level = level
  $('pill-text').textContent = { busy: 'Durduruluyor', stop: 'Durduruldu', off: 'Anahtar yok', warn: 'Uyarı', ok: 'Koruma açık' }[level]
  $('stop-banner').hidden = !stop

  renderBalance(status)
  renderUsage(status, stopAt)

  const custom = storedStopAt !== undefined && effectiveStopAt(storedStopAt) === Number(storedStopAt)
  $('limit-source').textContent = custom ? 'özel' : 'varsayılan'
  $('limit-source').dataset.custom = String(custom)
  $('limit-reset').hidden = !custom
  $('limit-reset').textContent = `Varsayılana dön (${money(DEFAULT_STOP_AT)})`
  if (!limitDirty && document.activeElement !== $('limit-input')) $('limit-input').value = stopAt.toFixed(2)

  $('key-current').textContent = apiKey ? `…${apiKey.slice(-4)}` : 'yok'
  $('key-clear').hidden = !apiKey
  $('halt-now').disabled = !!busy || !apiKey

  const mode = normalizeMode(backupMode)
  for (const radio of document.querySelectorAll('input[name="mode"]')) radio.checked = radio.value === mode
  $('message-preview').textContent = renderMessage(mode, stopAt)

  renderTemplate(template)
  renderRun(run)
}

async function load() {
  state = await store.get(['apiKey', 'stopAt', 'backupMode', 'status', 'stop', 'run', 'template'])
  render()
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  for (const [key, { newValue }] of Object.entries(changes)) state[key] = newValue
  render()
})

// Limit: digits and one decimal separator (comma becomes a dot), at most two decimals.
$('limit-input').addEventListener('input', (event) => {
  const input = event.target
  const [whole, ...rest] = input.value.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.')
  input.value = rest.length ? `${whole}.${rest.join('').slice(0, 2)}` : whole
  limitDirty = true
})

$('limit-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  $('limit-save').disabled = true
  const result = await send('saveLimit', { value: $('limit-input').value })
  $('limit-save').disabled = false
  if (result?.error) return showMessage('limit-message', result.error, 'error')
  limitDirty = false
  $('limit-input').value = result.stopAt.toFixed(2)
  showMessage('limit-message', `Sınır ${money(result.stopAt)} olarak kaydedildi.`, 'ok')
})

$('limit-reset').addEventListener('click', async () => {
  const result = await send('resetLimit')
  limitDirty = false
  $('limit-input').value = result.stopAt.toFixed(2)
  showMessage('limit-message', `Sınır varsayılana (${money(result.stopAt)}) döndü.`, 'ok')
})

$('key-form').addEventListener('submit', async (event) => {
  event.preventDefault()
  const key = $('key-input').value.trim()
  if (!key) return showMessage('key-message', 'Bir API anahtarı gir.', 'error')
  const mode = document.querySelector('input[name="mode"]:checked')?.value
  $('key-save').disabled = true
  showMessage('key-message', 'Anahtar v0 ile deneniyor…', '')
  const result = await send('saveKey', { key, mode })
  $('key-save').disabled = false
  if (result?.error) return showMessage('key-message', result.error, 'error')
  $('key-input').value = ''
  showMessage('key-message', `Anahtar kaydedildi. Sınıra gelince ${mode === 'github' ? 'GITHUB' : '.ZIP'} mesajı gönderilecek.`, 'ok')
})

$('key-clear').addEventListener('click', async () => {
  await send('clearKey')
  showMessage('key-message', 'Anahtar silindi.', 'ok')
})

for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.addEventListener('change', async () => {
    if (!radio.checked) return
    state.backupMode = radio.value
    render()
    await send('setMode', { mode: radio.value })
    showMessage('key-message', `Seçenek: ${radio.value === 'github' ? 'GITHUB' : '.ZIP'}. Metin buna göre güncellendi.`, 'ok')
  })
}

// Halting every chat is disruptive, so the button needs a second press within 4 seconds.
let confirmTimer = null
$('halt-now').addEventListener('click', async () => {
  const button = $('halt-now')
  if (button.dataset.confirm !== 'true') {
    button.dataset.confirm = 'true'
    button.textContent = 'Emin misin? Tekrar bas'
    confirmTimer = setTimeout(() => {
      button.dataset.confirm = 'false'
      button.textContent = 'Şimdi durdur'
    }, 4000)
    return
  }
  clearTimeout(confirmTimer)
  button.dataset.confirm = 'false'
  button.textContent = 'Şimdi durdur'
  const result = await send('haltNow')
  showMessage('halt-message', result?.error || 'Tüm sohbetler durduruluyor…', result?.error ? 'error' : 'ok')
})

$('template-clear').addEventListener('click', () => send('clearTemplate'))

$('stop-reset').addEventListener('click', () => send('resetStop'))

await load()
send('checkNow')
setInterval(render, 15_000)
