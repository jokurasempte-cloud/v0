import { formatBytes, formatDuration } from '../lib/util.js'
import { t, initPage, el } from './i18n.js'

const $ = (id) => document.getElementById(id)
await initPage()

const params = new URLSearchParams(location.search)
const tabId = Number(params.get('tab'))
const mediaId = params.get('media')
const key = `tab:${tabId}`
const stored = (await chrome.storage.session.get(key))[key]
const media = stored?.media?.find((m) => m.id === mediaId)

function row(label, value) {
  if (value === undefined || value === null || value === '' || value === false) return null
  return el('tr', {}, el('th', { scope: 'row', text: label }), el('td', { text: String(value) }))
}

function flash(button) {
  const prev = button.textContent
  button.textContent = t('details_copied')
  setTimeout(() => (button.textContent = prev), 1200)
}

if (!media) {
  $('missing').classList.remove('hidden')
  for (const id of ['copy-url', 'copy-json']) $(id).disabled = true
} else {
  const title = media.title || media.pageTitle || media.url
  $('title').textContent = title
  document.title = `${t('action_details')} - ${title}`
  $('summary').append(
    ...[
      row(t('details_type'), media.kind + (media.hlsType ? ` (${media.hlsType})` : '')),
      row('URL', media.url),
      row(t('details_page'), media.pageUrl),
      row(t('details_page_title'), media.pageTitle),
      row(t('details_mime'), media.mime),
      row(t('details_size'), media.size ? formatBytes(media.size) : ''),
      row(t('details_duration'), media.duration ? formatDuration(media.duration) : ''),
      row(t('details_resolution'), media.width && media.height ? `${media.width}x${media.height}` : ''),
      row(t('badge_live'), media.live ? t('ui_yes') : ''),
      row(t('badge_drm'), media.drm ? (typeof media.drm === 'string' ? media.drm : t('ui_yes')) : ''),
      row(t('badge_unsupported'), media.unsupported ? t('ui_yes') : ''),
      row(t('details_source'), media.source),
      row(t('details_detected'), media.detectedAt ? new Date(media.detectedAt).toLocaleString() : ''),
    ].filter(Boolean),
  )
  const variants = media.variants || []
  $('variants-section').classList.toggle('hidden', !variants.length)
  $('variants').append(
    ...variants.map((v) =>
      el('tr', {}, el('th', { scope: 'row', text: v.label || v.id }), el('td', { text: [v.width && v.height ? `${v.width}x${v.height}` : '', v.bandwidth ? `${Math.round(v.bandwidth / 1000)} kbps` : '', v.codecs, v.size ? formatBytes(v.size) : '', v.url].filter(Boolean).join(' · ') })),
    ),
  )
  const audio = media.audioTracks || []
  $('audio-section').classList.toggle('hidden', !audio.length)
  $('audio').append(...audio.map((a) => el('tr', {}, el('th', { scope: 'row', text: a.name || a.id }), el('td', { text: [a.lang, a.original ? 'original' : '', a.bandwidth ? `${Math.round(a.bandwidth / 1000)} kbps` : '', a.url].filter(Boolean).join(' · ') }))))
  const subs = media.subtitles || []
  $('subs-section').classList.toggle('hidden', !subs.length)
  $('subs').append(...subs.map((s) => el('tr', {}, el('th', { scope: 'row', text: s.name || s.lang || s.id }), el('td', { text: [s.lang, s.format, s.url].filter(Boolean).join(' · ') }))))

  const json = JSON.stringify(media, null, 2)
  $('json').textContent = json
  $('copy-url').addEventListener('click', async (e) => {
    await navigator.clipboard.writeText(media.url)
    flash(e.currentTarget)
  })
  $('copy-json').addEventListener('click', async (e) => {
    const btn = e.currentTarget
    await navigator.clipboard.writeText(json)
    flash(btn)
  })
}
