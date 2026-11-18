import { updateSettings } from '../lib/settings.js'
import { getHistory, removeHistory, clearHistory } from '../lib/history.js'
import { formatBytes } from '../lib/util.js'
import { t, initPage, el, icon, formatDate, openDownloadedFile } from './i18n.js'

const $ = (id) => document.getElementById(id)
let settings = await initPage()
let entries = []

function button(name, label, run, cls = '') {
  return el('button', { class: `ghost icon ${cls}`, title: label, 'aria-label': label, onclick: run }, icon(name))
}

async function fileExists(downloadId) {
  if (!downloadId) return false
  const [item] = await chrome.downloads.search({ id: downloadId }).catch(() => [])
  return !!item && item.exists !== false && item.state === 'complete'
}

function render() {
  $('disabled').classList.toggle('hidden', settings.historyEnabled === true)
  const q = $('search').value.trim().toLowerCase()
  const list = q ? entries.filter((h) => [h.title, h.filename, h.domain, h.url].some((v) => String(v || '').toLowerCase().includes(q))) : entries
  $('count').textContent = t('history_count', [String(list.length)])
  $('empty').classList.toggle('hidden', list.length > 0)
  $('list').replaceChildren(
    ...list.map((h) => {
      const thumb = h.thumbnail ? el('img', { src: h.thumbnail, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : el('div', { class: 'ph' })
      const name = String(h.filename || '').split(/[\\/]/).pop()
      return el(
        'li',
        { class: 'card entry' },
        thumb,
        el(
          'div',
          { class: 'grow col', style: 'gap:2px;min-width:0' },
          el('strong', { class: 'ellipsis', title: h.title, text: h.title }),
          el('span', { class: 'ellipsis small muted', title: h.filename, text: name }),
          el(
            'div',
            { class: 'meta' },
            el('span', { text: formatDate(h.date) }),
            h.domain && el('span', { text: h.domain }),
            h.quality && el('span', { class: 'badge', text: h.quality }),
            h.size ? el('span', { text: formatBytes(h.size) }) : null,
            h.partial && el('span', { class: 'badge warn', text: t('badge_partial') }),
          ),
        ),
        el(
          'div',
          { class: 'actions' },
          button('play', t('job_open'), async () => {
            if (!(await fileExists(h.downloadId)) || !(await openDownloadedFile(h.downloadId))) alert(t('err_file_missing'))
          }),
          button('folder', t('job_show_folder'), async () => {
            if (await fileExists(h.downloadId)) chrome.downloads.show(h.downloadId)
            else chrome.downloads.showDefaultFolder()
          }),
          h.pageUrl && button('tab', t('job_source_tab'), () => chrome.tabs.create({ url: h.pageUrl })),
          button('copy', t('action_copy_url'), () => navigator.clipboard.writeText(h.url)),
          button('x', t('action_remove'), async () => {
            await removeHistory(h.id)
            await reload()
          }, 'danger'),
        ),
      )
    }),
  )
}

async function reload() {
  entries = await getHistory()
  render()
}

$('search').addEventListener('input', render)
$('clear').addEventListener('click', async () => {
  if (!confirm(t('history_clear_confirm'))) return
  await clearHistory()
  await reload()
})
$('enable').addEventListener('click', async () => {
  settings = await updateSettings({ historyEnabled: true })
  render()
})
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  if (changes.settings?.newValue) settings = changes.settings.newValue
  if (changes.history) reload()
  else if (changes.settings) render()
})

await reload()
