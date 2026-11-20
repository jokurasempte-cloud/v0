// Settings chosen on the preview screen. They live in .credit-guard/settings.json (gitignored)
// and are re-read on every call, so the watcher process picks up a change without a restart.
// Without a saved value the limit is V0_CREDIT_STOP_AT, or $4.20; both chat options default to on.
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureStateDir, STATE_DIR } from './v0-key.mjs'

export const SETTINGS_FILE = path.join(STATE_DIR, 'settings.json')
export const MIN_STOP_AT = 0.5
export const MAX_STOP_AT = 1000

const inRange = (value) => Number.isFinite(value) && value >= MIN_STOP_AT && value <= MAX_STOP_AT

function readSettings() {
  try {
    return JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) || {}
  } catch {
    return {}
  }
}

function writeSettings(update) {
  const next = { ...readSettings(), ...update, updatedAt: new Date().toISOString() }
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
  ensureStateDir()
  writeFileSync(`${SETTINGS_FILE}.tmp`, JSON.stringify(next, null, 2))
  renameSync(`${SETTINGS_FILE}.tmp`, SETTINGS_FILE)
}

export function defaultStopAt() {
  const fromEnv = Number(process.env.V0_CREDIT_STOP_AT)
  return inRange(fromEnv) ? fromEnv : 4.2
}

function savedStopAt() {
  const value = Number(readSettings().stopAt)
  return inRange(value) ? value : null
}

export function getStopAt() {
  return savedStopAt() ?? defaultStopAt()
}

export function stopAtInfo() {
  const saved = savedStopAt()
  return { stopAt: saved ?? defaultStopAt(), defaultStopAt: defaultStopAt(), custom: saved !== null, min: MIN_STOP_AT, max: MAX_STOP_AT }
}

/** Changes whenever the settings file is written, so the watcher re-checks at once. */
export function settingsVersion() {
  try {
    return statSync(SETTINGS_FILE).mtimeMs
  } catch {
    return 0
  }
}

/** Returns { value } rounded to cents, or { error } with a message for the user. */
export function parseStopAt(input) {
  const value = typeof input === 'string' ? Number(input.replace(',', '.')) : Number(input)
  if (input === null || input === '' || !Number.isFinite(value)) return { error: 'Geçerli bir tutar gir.' }
  const rounded = Math.round(value * 100) / 100
  if (!inRange(rounded)) return { error: `Sınır $${MIN_STOP_AT.toFixed(2)} ile $${MAX_STOP_AT} arasında olmalı.` }
  return { value: rounded }
}

export function saveStopAt(value) {
  writeSettings({ stopAt: value })
}

export function clearStopAt() {
  writeSettings({ stopAt: undefined })
}

/** haltChats: stop every generating v0 chat. notifyChats: also send them the credit-limit message. */
export function getChatOptions() {
  const settings = readSettings()
  const haltChats = settings.haltChats !== false
  return { haltChats, notifyChats: haltChats && settings.notifyChats !== false }
}

export function saveChatOptions({ haltChats, notifyChats }) {
  const update = {}
  if (typeof haltChats === 'boolean') update.haltChats = haltChats
  if (typeof notifyChats === 'boolean') update.notifyChats = notifyChats
  writeSettings(update)
}
