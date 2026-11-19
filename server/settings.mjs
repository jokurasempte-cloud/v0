// Credit limit chosen on the preview screen. It lives in .credit-guard/settings.json (gitignored)
// and is re-read on every call, so the watcher process picks up a change without a restart.
// Without a saved value the limit is V0_CREDIT_STOP_AT, or $4.20.
import { readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { ensureStateDir, STATE_DIR } from './v0-key.mjs'

export const SETTINGS_FILE = path.join(STATE_DIR, 'settings.json')
export const MIN_STOP_AT = 0.5
export const MAX_STOP_AT = 1000

const inRange = (value) => Number.isFinite(value) && value >= MIN_STOP_AT && value <= MAX_STOP_AT

export function defaultStopAt() {
  const fromEnv = Number(process.env.V0_CREDIT_STOP_AT)
  return inRange(fromEnv) ? fromEnv : 4.2
}

function savedStopAt() {
  try {
    const value = Number(JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')).stopAt)
    return inRange(value) ? value : null
  } catch {
    return null
  }
}

export function getStopAt() {
  return savedStopAt() ?? defaultStopAt()
}

export function stopAtInfo() {
  const saved = savedStopAt()
  return { stopAt: saved ?? defaultStopAt(), defaultStopAt: defaultStopAt(), custom: saved !== null, min: MIN_STOP_AT, max: MAX_STOP_AT }
}

/** Changes whenever the saved limit is written or removed, so the watcher re-checks at once. */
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
  ensureStateDir()
  writeFileSync(`${SETTINGS_FILE}.tmp`, JSON.stringify({ stopAt: value, updatedAt: new Date().toISOString() }, null, 2))
  renameSync(`${SETTINGS_FILE}.tmp`, SETTINGS_FILE)
}

export function clearStopAt() {
  rmSync(SETTINGS_FILE, { force: true })
}
