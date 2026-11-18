const MAX_ENTRIES = 2000

export async function getHistory() {
  const { history } = await chrome.storage.local.get('history')
  return Array.isArray(history) ? history : []
}

export async function addHistory(entry) {
  const history = await getHistory()
  history.unshift(entry)
  if (history.length > MAX_ENTRIES) history.length = MAX_ENTRIES
  await chrome.storage.local.set({ history })
}

export async function removeHistory(id) {
  const history = await getHistory()
  await chrome.storage.local.set({ history: history.filter((h) => h.id !== id) })
}

export async function clearHistory() {
  await chrome.storage.local.set({ history: [] })
}

export async function pruneHistory(days) {
  if (!days || days <= 0) return
  const cutoff = Date.now() - days * 86400000
  const history = await getHistory()
  const kept = history.filter((h) => h.date >= cutoff)
  if (kept.length !== history.length) await chrome.storage.local.set({ history: kept })
}
