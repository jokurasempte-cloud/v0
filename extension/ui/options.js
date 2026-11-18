import { getSettings, updateSettings, DEFAULT_SETTINGS, DEFAULT_NAMING_RULES } from '../lib/settings.js'
import { sanitizeSubdir } from '../lib/util.js'
import { t, initPage, sendSw, el, icon } from './i18n.js'

const $ = (id) => document.getElementById(id)
let settings = await initPage()
$('version').textContent = `v${chrome.runtime.getManifest().version}`

let toastTimer = null
function toast(text = t('opt_saved')) {
  const n = $('toast')
  n.textContent = text
  n.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => n.classList.remove('show'), 1500)
}

async function save(patch) {
  settings = await updateSettings(patch)
  toast()
}

function toInput(input, value) {
  const type = input.dataset.type
  if (input.type === 'checkbox') input.checked = !!value
  else if (type === 'list') input.value = (value || []).join(', ')
  else if (type === 'lines') input.value = (value || []).join('\n')
  else input.value = value ?? ''
}

function fromInput(input) {
  const type = input.dataset.type
  if (input.type === 'checkbox') return input.checked
  if (type === 'number') {
    const n = Number(input.value)
    const min = input.min === '' ? -Infinity : Number(input.min)
    const max = input.max === '' ? Infinity : Number(input.max)
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : DEFAULT_SETTINGS[input.dataset.setting]
  }
  if (type === 'list') return input.value.split(',').map((s) => s.trim()).filter(Boolean)
  if (type === 'lines') return input.value.split('\n').map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (type === 'subdir') return sanitizeSubdir(input.value)
  return input.value
}

function fillInputs() {
  for (const input of document.querySelectorAll('[data-setting]')) toInput(input, settings[input.dataset.setting])
  renderRules()
}

for (const input of document.querySelectorAll('[data-setting]')) {
  input.addEventListener('change', async () => {
    const value = fromInput(input)
    toInput(input, value)
    await save({ [input.dataset.setting]: value })
  })
}

function renderRules() {
  const body = $('rules')
  body.replaceChildren()
  settings.namingRules.forEach((rule, i) => {
    const update = (patch) => {
      const rules = settings.namingRules.map((r, j) => (j === i ? { ...r, ...patch } : r))
      save({ namingRules: rules })
    }
    const type = el('select', { 'aria-label': t('opt_rule_type') }, ...['css', 'xpath', 'regex'].map((v) => el('option', { value: v, text: v.toUpperCase(), selected: v === rule.type })))
    type.addEventListener('change', () => update({ type: type.value }))
    const domain = el('input', { type: 'text', value: rule.domain, 'aria-label': t('opt_rule_domain'), placeholder: 'example.com' })
    domain.addEventListener('change', () => update({ domain: domain.value.trim().toLowerCase() }))
    const selector = el('input', { type: 'text', value: rule.selector, 'aria-label': t('opt_rule_selector'), placeholder: 'h1' })
    selector.addEventListener('change', () => update({ selector: selector.value }))
    const remove = el('button', { class: 'ghost icon danger', title: t('action_remove'), 'aria-label': t('action_remove') }, icon('trash'))
    remove.addEventListener('click', async () => {
      await save({ namingRules: settings.namingRules.filter((_, j) => j !== i) })
      renderRules()
    })
    body.append(el('tr', {}, el('td', {}, domain), el('td', {}, type), el('td', {}, selector), el('td', {}, remove)))
  })
}

$('rule-add').addEventListener('click', async () => {
  await save({ namingRules: [...settings.namingRules, { domain: '', type: 'css', selector: '' }] })
  renderRules()
  $('rules').lastElementChild?.querySelector('input')?.focus()
})

$('rule-defaults').addEventListener('click', async () => {
  await save({ namingRules: DEFAULT_NAMING_RULES })
  renderRules()
})

$('export').addEventListener('click', () => {
  const { tosAccepted, downloadsCount, ...exportable } = settings
  const blob = new Blob([JSON.stringify({ app: 'media-hunter', version: 1, settings: exportable }, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  el('a', { href: url, download: 'media-hunter-settings.json' }).click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
})

$('import').addEventListener('click', () => $('import-file').click())
$('import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0]
  e.target.value = ''
  if (!file) return
  try {
    const data = JSON.parse(await file.text())
    const source = data?.settings && typeof data.settings === 'object' ? data.settings : data
    const patch = {}
    for (const [k, v] of Object.entries(source)) {
      if (!(k in DEFAULT_SETTINGS) || k === 'tosAccepted' || k === 'downloadsCount') continue
      const def = DEFAULT_SETTINGS[k]
      const ok = def === null ? typeof v === 'boolean' || v === null : Array.isArray(def) ? Array.isArray(v) : typeof v === typeof def
      if (ok) patch[k] = v
    }
    if (typeof patch.subdirectory === 'string') patch.subdirectory = sanitizeSubdir(patch.subdirectory)
    await save(patch)
    fillInputs()
    toast(t('opt_imported'))
  } catch {
    toast(t('opt_import_failed'))
  }
})

$('shortcuts').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }))

$('reset').addEventListener('click', async () => {
  if (!confirm(t('opt_reset_confirm'))) return
  await sendSw('resetSettings')
  settings = await getSettings()
  fillInputs()
  toast()
})

$('reload').addEventListener('click', () => sendSw('reload').catch(() => {}))

fillInputs()
