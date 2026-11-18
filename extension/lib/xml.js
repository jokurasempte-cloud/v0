// Minimal XML parser for MPD manifests. Service workers have no DOMParser.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

function localName(name) {
  const i = name.indexOf(':')
  return i >= 0 ? name.slice(i + 1) : name
}

export function parseXml(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' }
  const stack = [root]
  let i = 0
  const len = text.length
  while (i < len) {
    const lt = text.indexOf('<', i)
    if (lt < 0) break
    if (lt > i) stack[stack.length - 1].text += decode(text.slice(i, lt))
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4)
      i = end < 0 ? len : end + 3
      continue
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9)
      stack[stack.length - 1].text += text.slice(lt + 9, end < 0 ? len : end)
      i = end < 0 ? len : end + 3
      continue
    }
    if (text[lt + 1] === '?' || text[lt + 1] === '!') {
      const end = text.indexOf('>', lt)
      i = end < 0 ? len : end + 1
      continue
    }
    const gt = findTagEnd(text, lt)
    const raw = text.slice(lt + 1, gt)
    i = gt + 1
    if (raw[0] === '/') {
      const name = localName(raw.slice(1).trim())
      while (stack.length > 1) {
        const node = stack.pop()
        if (node.name === name) break
      }
      continue
    }
    const selfClosing = raw.endsWith('/')
    const body = selfClosing ? raw.slice(0, -1) : raw
    const nameMatch = /^([^\s/>]+)/.exec(body)
    if (!nameMatch) continue
    const node = { name: localName(nameMatch[1]), attrs: {}, children: [], text: '' }
    const attrRe = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g
    let m
    const attrSrc = body.slice(nameMatch[1].length)
    while ((m = attrRe.exec(attrSrc))) {
      node.attrs[localName(m[1])] = decode(m[3] ?? m[4] ?? '')
    }
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
  }
  return root.children[0] || null
}

function findTagEnd(text, start) {
  let quote = null
  for (let j = start + 1; j < text.length; j++) {
    const c = text[j]
    if (quote) {
      if (c === quote) quote = null
    } else if (c === '"' || c === "'") {
      quote = c
    } else if (c === '>') {
      return j
    }
  }
  return text.length
}

export function child(node, name) {
  return node?.children.find((c) => c.name === name) || null
}

export function children(node, name) {
  return node ? node.children.filter((c) => c.name === name) : []
}
