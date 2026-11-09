// v0 Platform API key used by the credit guard. A key saved from the preview UI lives in
// .bridge/v0-api-key (gitignored, mode 600) and wins over V0_API_KEY from the environment.
// The key itself never leaves the server: the UI only ever sees a masked hint.
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { BRIDGE_DIR, ensureBridgeDirs } from './bridge.mjs'

const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ENV_FILE = path.join(PROJECT_DIR, '.env.development.local')
export const KEY_FILE = path.join(BRIDGE_DIR, 'v0-api-key')
export const V0_API_URL = (process.env.V0_API_URL || 'https://api.v0.dev/v1').replace(/\/$/, '')

// Re-read on every call so a V0_API_KEY added later in the project Vars is picked up without a restart.
function envKey() {
  if (existsSync(ENV_FILE)) {
    try {
      const fromFile = parseEnv(readFileSync(ENV_FILE, 'utf8')).V0_API_KEY
      if (fromFile) return fromFile
    } catch {}
  }
  return process.env.V0_API_KEY || null
}

function savedKey() {
  try {
    return readFileSync(KEY_FILE, 'utf8').trim() || null
  } catch {
    return null
  }
}

/** The active key: the one saved from the UI, otherwise V0_API_KEY. */
export function currentKey() {
  return savedKey() || envKey()
}

/** Changes whenever the saved key is written or removed (used to re-check immediately). */
export function keyVersion() {
  try {
    return statSync(KEY_FILE).mtimeMs
  } catch {
    return 0
  }
}

/** Safe description for the UI: source and last 4 characters only. */
export function keyInfo() {
  const saved = savedKey()
  const fromEnv = envKey()
  const key = saved || fromEnv
  return {
    set: !!key,
    source: saved ? 'ui' : fromEnv ? 'env' : null,
    hint: key ? `…${key.slice(-4)}` : null,
    envAvailable: !!fromEnv,
  }
}

export function validateKeyFormat(key) {
  if (typeof key !== 'string') return 'Anahtar metin olmalı.'
  const trimmed = key.trim()
  if (trimmed.length < 8) return 'Anahtar çok kısa.'
  if (trimmed.length > 512) return 'Anahtar çok uzun.'
  if (/\s/.test(trimmed)) return 'Anahtarda boşluk olamaz.'
  return null
}

/** Calls the usage endpoint once; resolves to null when the key works, otherwise an error message. */
export async function testKey(key) {
  try {
    const query = new URLSearchParams({ startDate: new Date(Date.now() - 86_400_000).toISOString(), limit: '1' })
    const response = await fetch(`${V0_API_URL}/reports/usage?${query}`, {
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(15_000),
    })
    if (response.ok) return null
    if (response.status === 401 || response.status === 403) return 'v0 bu anahtarı reddetti (geçersiz ya da yetkisiz).'
    return `v0 API ${response.status} döndü: ${(await response.text()).slice(0, 160)}`
  } catch (error) {
    return `v0 API'ye ulaşılamadı: ${error.message}`
  }
}

export function saveKey(key) {
  ensureBridgeDirs()
  const tmp = `${KEY_FILE}.tmp`
  writeFileSync(tmp, key.trim(), { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, KEY_FILE)
}

export function clearSavedKey() {
  rmSync(KEY_FILE, { force: true })
}
