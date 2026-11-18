import { sanitizeFilename, sanitizeSubdir, domainMatches } from './util.js'

export const TEMPLATE_VARS = ['title', 'pagetitle', 'domain', 'quality', 'date', 'time', 'filename', 'ext']

export function findNamingRule(rules, host) {
  return (rules || []).find((r) => r && r.selector && domainMatches(host, r.domain)) || null
}

export function cleanTitle(title, host) {
  if (!title) return ''
  let t = String(title).replace(/\s+/g, ' ').trim()
  t = t.replace(/^\(\d+\)\s*/, '')
  const site = (host || '').split('.').slice(-2, -1)[0]
  if (site) {
    const re = new RegExp(`\\s*[-|–—•:]\\s*${site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^-|–—•]*$`, 'i')
    t = t.replace(re, '')
  }
  return t.trim()
}

export function applyTemplate(template, vars) {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const all = {
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`,
    ...vars,
  }
  const out = String(template || '{title}').replace(/\{(\w+)\}/g, (_, k) => all[k.toLowerCase()] ?? '')
  return out.replace(/\s*[-_]\s*$/g, '').replace(/^\s*[-_]\s*/g, '')
}

export function buildFilename({ template, title, pageTitle, domain, quality, filename, ext, subdirectory, suffix = '' }) {
  const base = sanitizeFilename(applyTemplate(template, { title: title || pageTitle || filename, pagetitle: pageTitle || '', domain: domain || '', quality: quality || '', filename: filename || '', ext: ext || '' }))
  const dir = sanitizeSubdir(subdirectory)
  const name = `${base}${suffix}.${ext || 'mp4'}`
  return dir ? `${dir}/${name}` : name
}

// Runs inside the page through chrome.scripting.executeScript.
export function evaluateNamingRuleInPage(type, selector) {
  try {
    let text = ''
    if (type === 'xpath') {
      const r = document.evaluate(selector, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null)
      const node = r.singleNodeValue
      text = node ? node.textContent || node.nodeValue || '' : ''
    } else if (type === 'regex') {
      const m = new RegExp(selector).exec(document.title)
      text = m ? m[1] || m[0] : ''
    } else {
      const el = document.querySelector(selector)
      text = el ? el.getAttribute('content') || el.textContent || '' : ''
    }
    return text.replace(/\s+/g, ' ').trim().slice(0, 300)
  } catch (e) {
    return ''
  }
}
