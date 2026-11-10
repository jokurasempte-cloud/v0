#!/usr/bin/env node
// Kurulum doğrulayıcı. Claude Code güncellemesinden (ya da router/oturum kodu değişikliğinden) sonra
// bu projede ayarlanmış her şeyin hâlâ yerinde olduğunu kontrol eder ve bozulanları tek tek raporlar.
//
//   node scripts/verify-setup.mjs                    tüm kontroller (canlı oturum testi dahil, ~30-60 sn)
//   node scripts/verify-setup.mjs --quick            canlı oturum testini atla
//   node scripts/verify-setup.mjs --out FILE.md      raporu Markdown olarak da yaz
//   node scripts/verify-setup.mjs --keep             canlı testin geçici klasörünü silme
//   node scripts/verify-setup.mjs --update-baseline  bilinçli bir değişiklikten sonra referansı yenile
//
// Çıkış kodu: 0 = HATA yok (UYARI olabilir), 1 = en az bir HATA.
// Canlı test ana servise (:3000) dokunmaz: ayrı port, ayrı HOME, ayrı posta kutusu (BRIDGE_DIR) kullanır.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE_FILE = path.join(ROOT, 'scripts', 'verify-baseline.json')
const require = createRequire(import.meta.url)
const argv = process.argv.slice(2)
const hasFlag = (name) => argv.includes(name)
const optionValue = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const QUICK = hasFlag('--quick')
const KEEP = hasFlag('--keep')
const UPDATE_BASELINE = hasFlag('--update-baseline')
const OUT_FILE = optionValue('--out')
const REAL_HOME = homedir()

// ---------------------------------------------------------------------------------------------
// Beklenen yapılandırma. Projede bilinçli olarak ayarlanan her şey burada; bir güncelleme bunlardan
// birini bozarsa rapor neyin, nerede ve neden önemli olduğunu söyler.
// ---------------------------------------------------------------------------------------------
const EXPECTED_SETTINGS = [
  { key: 'permissions.defaultMode', value: 'bypassPermissions', why: 'oturum her zaman bypass-permissions modunda açılır' },
  { key: 'skipDangerousModePermissionPrompt', value: true, why: 'bypass uyarı diyaloğu ("Yes, I accept") çıkmaz' },
  { key: 'permissions.disableAutoMode', value: 'disable', why: 'auto modun güvenlik monitörü çağrıları posta kutusuna düşmez' },
  { key: 'env.DISABLE_AUTOUPDATER', value: '1', why: 'Claude Code kendini güncellemez' },
]
const FORBIDDEN_SETTINGS = [{ key: 'permissions.disableBypassPermissionsMode', why: 'bypass modunu tamamen kapatır' }]
// beforeStartOnly: the app writes these before every start, but Claude Code itself migrates or
// drops them during a session (2.1.318: autoUpdates -> settings env.DISABLE_AUTOUPDATER,
// bypassPermissionsModeAccepted -> skipDangerousModePermissionPrompt, project onboarding flag
// removed on exit). They are only required right after prepareClaudeConfig().
const EXPECTED_STATE = [
  { key: 'hasCompletedOnboarding', value: true, why: 'tema/giriş ekranları çıkmaz' },
  { key: 'autoUpdates', value: false, why: 'Claude Code kendini güncellemez', beforeStartOnly: true },
  { key: 'bypassPermissionsModeAccepted', value: true, why: 'eski bypass kabul anahtarı', beforeStartOnly: true },
]
const EXPECTED_PROJECT_STATE = [
  { key: 'hasTrustDialogAccepted', value: true, why: '"bu klasöre güveniyor musun" diyaloğu çıkmaz' },
  { key: 'hasCompletedProjectOnboarding', value: true, why: 'proje tanıtım ekranı çıkmaz', beforeStartOnly: true },
]
const REQUIRED_ENV = { DISABLE_AUTOUPDATER: '1', TERM: 'xterm-256color' }
const FORBIDDEN_ENV = [
  { key: 'DISABLE_TELEMETRY', why: 'oturum başlığı, preflight ve feature-flag araçlarını (DesignSync) kapatır' },
  { key: 'DISABLE_ERROR_REPORTING', why: 'stok kurulumdan farklı davranışa yol açar' },
  { key: 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', why: 'başlık isteği, /api/hello ve DesignSync kaybolur' },
  { key: 'ANTHROPIC_API_KEY', why: 'gizli anahtar Claude Code ortamına sızmamalı', secret: true },
  { key: 'AI_GATEWAY_API_KEY', why: 'gizli anahtar Claude Code ortamına sızmamalı', secret: true },
  { key: 'VERCEL_OIDC_TOKEN', why: 'gizli anahtar Claude Code ortamına sızmamalı', secret: true },
]
const REQUIRED_CLI_FLAGS = ['--dangerously-skip-permissions', '--model', '--effort', '--permission-mode', '--resume']

// Binary içinde aranacak metinler. Kaybolurlarsa ilgili ayar ya da router sınıflandırması sessizce
// çalışmaz hâle gelir (istekler posta kutusuna düşer ya da boş yanıt alır).
const BINARY_MARKERS = [
  { text: 'skipDangerousModePermissionPrompt', why: 'settings.json bypass uyarısı kabul anahtarı' },
  { text: 'bypassPermissionsModeAccepted', why: '.claude.json eski bypass kabul anahtarı', level: 'warn' },
  { text: 'hasCompletedOnboarding', why: '.claude.json onboarding anahtarı' },
  { text: 'hasTrustDialogAccepted', why: '.claude.json klasör güveni anahtarı' },
  { text: 'hasCompletedProjectOnboarding', why: '.claude.json proje onboarding anahtarı' },
  { text: 'disableAutoMode', why: 'settings.json auto mod kapatma anahtarı' },
  { text: 'DISABLE_AUTOUPDATER', why: 'ortam: otomatik güncelleme kapatma' },
  { text: 'ANTHROPIC_BASE_URL', why: 'ortam: router adresi' },
  { text: 'ANTHROPIC_AUTH_TOKEN', why: 'ortam: router token' },
  { text: 'CLAUDE_STREAM_IDLE_TIMEOUT_MS', why: 'ortam: uzun v0 yanıtında akış izleyicisi isteği kesmez' },
  { text: 'daemon.lock', why: 'stopBackgroundDaemon(): /fork daemon kilidi' },
  { text: '/api/hello', why: 'bağlantı ön kontrolü (index.mjs 200 döner)' },
  { text: 'most recent action in 3-5 words', why: 'router agent-summary (AGENT_SUMMARY_PROMPT)' },
  { text: '[SUGGESTION MODE: ', why: 'router prompt-suggestion (PROMPT_SUGGESTION)' },
  { text: 'You are now acting as the memory extraction subagent.', why: 'router memory-extract' },
  { text: 'You are performing a dream', why: 'router memory-dream' },
  { text: '2-4 word lowercase label for this job.', why: 'router job-name (JOB_NAMER_PROMPT)' },
  { text: 'Tool calls so far:', why: 'router job-state (JOB_CLASSIFIER_INPUT)' },
  { text: 'Tools completed:', why: 'router tool-summary (TOOL_SUMMARY_INPUT)' },
  { text: 'Web page content:', why: 'router WebFetch apply -> v0 (WEB_FETCH_APPLY)' },
  { text: 'Summarize this portion of a Claude Code session transcript', why: 'router /insights -> v0 (INSIGHTS_PROMPT)' },
  { text: 'Analyze this Claude Code usage data', why: 'router /insights -> v0 (INSIGHTS_PROMPT)' },
  { text: '"At a Glance" summary for a Claude Code usage insights report', why: 'router /insights -> v0 (INSIGHTS_PROMPT)' },
  { text: "Parse the user's input into ISO 8601 format. Return ONLY the formatted string", why: 'router MCP tarih ayrıştırma -> v0' },
  { text: 'You are evaluating a stop-condition hook', why: '/goal değerlendiricisi -> v0 (isHookEvaluator, bridge-cli HINT)' },
  { text: 'CRITICAL: Respond with TEXT ONLY', why: '/compact isteği (bridge-cli HINT)' },
  { text: 'The computed task text follows:', why: 'router workflow alt-ajan etiketi (WORKFLOW_TASK_MARKER)' },
  { text: 'web_search_20250305', why: 'WebSearch server tool (bridge web_search kısayolu)' },
  { text: '<task-notification>', why: 'bridge-cli alt-ajan bildirimi gösterimi' },
]

// ---------------------------------------------------------------------------------------------
// Rapor
// ---------------------------------------------------------------------------------------------
const results = []
let currentSection = ''
const STATUS_LABEL = { ok: 'OK', warn: 'UYARI', fail: 'HATA' }
function record(status, name, detail = '') {
  results.push({ section: currentSection, status, name, detail })
  const line = `  [${STATUS_LABEL[status].padEnd(5)}] ${name}${detail ? `\n          ${detail.replace(/\n/g, '\n          ')}` : ''}`
  console.log(line)
}
const ok = (name, detail) => record('ok', name, detail)
const warn = (name, detail) => record('warn', name, detail)
const fail = (name, detail) => record('fail', name, detail)
function section(title) {
  currentSection = title
  console.log(`\n== ${title} ==`)
}

const getPath = (object, key) => key.split('.').reduce((value, part) => value?.[part], object)
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const plainText = (raw) => raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '')
const compact = (raw) => plainText(raw).replace(/\s+/g, '')

/** Compares a config dir against expectations; returns the list of problems. */
function configProblems(configDir, workdir, { afterSession = false } = {}) {
  const applies = (entry) => !(afterSession && entry.beforeStartOnly)
  const problems = []
  const settings = readJson(path.join(configDir, 'settings.json'))
  const state = readJson(path.join(configDir, '.claude.json'))
  if (!settings) problems.push('settings.json yok ya da okunamıyor')
  if (!state) problems.push('.claude.json yok ya da okunamıyor')
  for (const { key, value, why } of EXPECTED_SETTINGS) {
    const actual = getPath(settings, key)
    if (settings && actual !== value) problems.push(`settings.json ${key} = ${JSON.stringify(actual)} (beklenen ${JSON.stringify(value)}: ${why})`)
  }
  for (const { key, why } of FORBIDDEN_SETTINGS) {
    if (settings && getPath(settings, key) !== undefined) problems.push(`settings.json ${key} ayarlı (${why})`)
  }
  for (const { key, value, why } of EXPECTED_STATE.filter(applies)) {
    const actual = getPath(state, key)
    if (state && actual !== value) problems.push(`.claude.json ${key} = ${JSON.stringify(actual)} (beklenen ${JSON.stringify(value)}: ${why})`)
  }
  if (state && workdir) {
    const project = state.projects?.[workdir]
    for (const { key, value, why } of EXPECTED_PROJECT_STATE.filter(applies)) {
      if (project?.[key] !== value) problems.push(`.claude.json projects["${workdir}"].${key} = ${JSON.stringify(project?.[key])} (beklenen ${JSON.stringify(value)}: ${why})`)
    }
  }
  return problems
}

// ---------------------------------------------------------------------------------------------
// 1. Kurulum
// ---------------------------------------------------------------------------------------------
const baseline = readJson(BASELINE_FILE)
const pkgDir = path.dirname(require.resolve('@anthropic-ai/claude-code/package.json'))
const installedVersion = readJson(path.join(pkgDir, 'package.json'))?.version
const CLAUDE_BIN = path.join(pkgDir, 'bin', 'claude.exe')

console.log(`Claude Code kurulum doğrulaması (${new Date().toISOString()})`)
console.log(`Kurulu Claude Code: ${installedVersion} · referans: ${baseline?.claudeCodeVersion ?? 'yok'}`)

section('1. Kurulum')
if (!baseline) warn('Referans dosyası yok', `${path.relative(ROOT, BASELINE_FILE)} bulunamadı. Oluşturmak için: node scripts/verify-setup.mjs --update-baseline`)
else if (baseline.claudeCodeVersion === installedVersion) ok(`Claude Code sürümü referansla aynı (${installedVersion})`)
else
  warn(
    `Claude Code sürümü değişti: ${baseline.claudeCodeVersion} -> ${installedVersion}`,
    'Aşağıdaki binary ve canlı test sonuçları yeni sürüm için belirleyici. Hepsi OK ise referansı yenile (--update-baseline);\n' +
      'davranış değişikliği şüphesinde comparison/ senaryolarını (CALISMA_RAPORU.md bölüm 10) yeniden koş.',
  )

const versionRun = spawnSync(CLAUDE_BIN, ['--version'], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, DISABLE_AUTOUPDATER: '1' } })
const reportedVersion = versionRun.stdout?.trim().split(/\s/)[0]
if (versionRun.status !== 0) fail('claude.exe --version çalışmadı', (versionRun.stderr || versionRun.error?.message || '').trim().slice(0, 300))
else if (reportedVersion !== installedVersion) fail(`Binary sürümü (${reportedVersion}) paket sürümüyle (${installedVersion}) uyuşmuyor`, 'Kurulum yarım kalmış olabilir: pnpm install')
else ok(`claude.exe çalışıyor (${reportedVersion})`)

const helpRun = spawnSync(CLAUDE_BIN, ['--help'], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, DISABLE_AUTOUPDATER: '1' } })
const helpText = `${helpRun.stdout}${helpRun.stderr}`
const missingFlags = REQUIRED_CLI_FLAGS.filter((flag) => !helpText.includes(flag))
if (missingFlags.length) fail(`CLI bayrakları eksik: ${missingFlags.join(', ')}`, 'claude-session.mjs bu bayraklarla başlatıyor; oturum açılmayabilir.')
else ok(`CLI bayrakları mevcut (${REQUIRED_CLI_FLAGS.join(', ')})`)

const daemonHelp = spawnSync(CLAUDE_BIN, ['daemon', 'stop', '--help'], { encoding: 'utf8', timeout: 20_000, env: { ...process.env, DISABLE_AUTOUPDATER: '1' } })
if (!`${daemonHelp.stdout}${daemonHelp.stderr}`.includes('--any')) fail('`claude daemon stop --any` artık yok', 'stopBackgroundDaemon() /fork daemonunu kapatamaz; sunucu yeniden başlayınca eski token ile 401 alan süreçler kalır.')
else ok('`claude daemon stop --any` mevcut (/fork daemon temizliği)')

// ---------------------------------------------------------------------------------------------
// 2. Binary uyumluluğu
// ---------------------------------------------------------------------------------------------
section('2. Binary uyumluluğu (ayar anahtarları ve router işaretleri)')
const binary = readFileSync(CLAUDE_BIN)
let markerProblems = 0
for (const marker of BINARY_MARKERS) {
  if (binary.includes(marker.text)) continue
  markerProblems++
  const report = marker.level === 'warn' ? warn : fail
  report(`Binary'de bulunamadı: ${JSON.stringify(marker.text)}`, `Etkilenen: ${marker.why}`)
}
if (!markerProblems) ok(`${BINARY_MARKERS.length} işaretin hepsi binary'de mevcut`)

// ---------------------------------------------------------------------------------------------
// 3. Uygulama ayarları (kod, geçici HOME ile)
// ---------------------------------------------------------------------------------------------
section('3. Uygulama ayarları (server/claude-session.mjs)')
const syntaxDirs = ['server', 'comparison', 'scripts']
const syntaxErrors = []
for (const dir of syntaxDirs) {
  for (const file of readdirSync(path.join(ROOT, dir)).filter((name) => name.endsWith('.mjs'))) {
    const check = spawnSync(process.execPath, ['--check', path.join(ROOT, dir, file)], { encoding: 'utf8' })
    if (check.status !== 0) syntaxErrors.push(`${dir}/${file}: ${check.stderr.trim().split('\n').slice(0, 3).join(' ')}`)
  }
}
if (syntaxErrors.length) fail('Sözdizimi hatası', syntaxErrors.join('\n'))
else ok(`Sözdizimi temiz (${syntaxDirs.join(', ')})`)

const staticRoot = mkdtempSync(path.join(tmpdir(), 'verify-static-'))
process.env.HOME = path.join(staticRoot, 'home')
process.env.CLAUDE_WORKDIR = path.join(staticRoot, 'work')
process.env.BRIDGE_DIR = path.join(staticRoot, 'bridge')
delete process.env.CLAUDE_ARGS
delete process.env.CLAUDE_ROUTER_URL
let session
try {
  session = await import('../server/claude-session.mjs')
} catch (error) {
  fail('server/claude-session.mjs yüklenemedi', error.message)
}

if (session) {
  const { claudeArgs, claudeEnv, prepareClaudeConfig, CLAUDE_CONFIG_DIR, CLAUDE_WORKDIR } = session
  const BYPASS = '--dangerously-skip-permissions'
  const argCases = [
    { extra: [], label: 'CLAUDE_ARGS boş' },
    { extra: ['--model', 'claude-opus-5-5', '--effort', 'high'], label: 'CLAUDE_ARGS model/effort' },
    { extra: [BYPASS, '--model', 'x'], label: 'CLAUDE_ARGS zaten bypass içeriyor' },
  ]
  const badArgs = argCases.filter(({ extra }) => (claudeArgs?.(extra) ?? []).filter((arg) => arg === BYPASS).length !== 1)
  if (typeof claudeArgs !== 'function') fail('claudeArgs() export edilmiyor', 'Bypass bayrağının her zaman eklendiği doğrulanamıyor.')
  else if (badArgs.length) fail(`${BYPASS} her zaman tam bir kez eklenmiyor`, badArgs.map(({ extra, label }) => `${label}: ${JSON.stringify(claudeArgs(extra))}`).join('\n'))
  else ok(`${BYPASS} her durumda ekleniyor (${argCases.map((c) => c.label).join(' / ')})`)

  if (typeof claudeArgs === 'function') {
    const valueOf = (args, flag) => args[args.indexOf(flag) + 1]
    const defaults = claudeArgs([])
    const overridden = claudeArgs(['--model', 'x', '--effort=low'])
    const defaultsOk = valueOf(defaults, '--model') === session.DEFAULT_MODEL && valueOf(defaults, '--effort') === session.DEFAULT_EFFORT
    const overrideOk = overridden.filter((arg) => arg === '--model').length === 1 && !overridden.includes('--effort')
    if (!session.DEFAULT_MODEL || !defaultsOk) fail('Varsayılan model/effort eklenmiyor', `CLAUDE_ARGS boşken: ${JSON.stringify(defaults)}`)
    else if (!overrideOk) fail('CLAUDE_ARGS varsayılan model/effort değerini ezmiyor', JSON.stringify(overridden))
    else ok(`Varsayılan oturum: --model ${session.DEFAULT_MODEL} --effort ${session.DEFAULT_EFFORT} (CLAUDE_ARGS ezer)`)
  }

  // Simulates leftovers an update or a manual /config change could leave behind.
  mkdirSync(CLAUDE_CONFIG_DIR, { recursive: true })
  writeFileSync(
    path.join(CLAUDE_CONFIG_DIR, 'settings.json'),
    JSON.stringify({ permissions: { defaultMode: 'auto', disableBypassPermissionsMode: 'disable', allow: ['Bash(ls)'] }, model: 'keep-me' }),
  )
  writeFileSync(path.join(CLAUDE_CONFIG_DIR, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: false, autoUpdates: true, theme: 'light' }))
  try {
    prepareClaudeConfig()
    const problems = configProblems(CLAUDE_CONFIG_DIR, CLAUDE_WORKDIR)
    const settings = readJson(path.join(CLAUDE_CONFIG_DIR, 'settings.json'))
    const state = readJson(path.join(CLAUDE_CONFIG_DIR, '.claude.json'))
    if (settings?.model !== 'keep-me' || settings?.permissions?.allow?.[0] !== 'Bash(ls)' || state?.theme !== 'light')
      problems.push('prepareClaudeConfig() ilgisiz kullanıcı ayarlarını (model, permissions.allow, theme) silmemeli')
    if (problems.length) fail('prepareClaudeConfig() beklenen ayarları yazmıyor', problems.join('\n'))
    else ok('prepareClaudeConfig() bozuk ayarları düzeltiyor, ilgisiz ayarları koruyor')
  } catch (error) {
    fail('prepareClaudeConfig() hata verdi', error.message)
  }

  // Secrets must be stripped even when the server has them; the telemetry flags must just never be
  // added by the app (an inherited one is reported separately below).
  const inheritedFlags = FORBIDDEN_ENV.filter(({ key, secret }) => !secret && process.env[key] !== undefined)
  for (const { key } of inheritedFlags) delete process.env[key]
  for (const { key } of FORBIDDEN_ENV.filter(({ secret }) => secret)) process.env[key] = 'verify-dummy'
  try {
    const env = claudeEnv({ routerUrl: 'http://127.0.0.1:1', routerToken: 'local-verify' })
    const problems = []
    for (const [key, value] of Object.entries(REQUIRED_ENV)) if (env[key] !== value) problems.push(`${key} = ${JSON.stringify(env[key])} (beklenen ${JSON.stringify(value)})`)
    for (const { key, why } of FORBIDDEN_ENV) if (env[key] !== undefined) problems.push(`${key} Claude Code ortamında (${why})`)
    if (env.ANTHROPIC_BASE_URL !== 'http://127.0.0.1:1') problems.push(`ANTHROPIC_BASE_URL = ${env.ANTHROPIC_BASE_URL} (router adresi olmalı)`)
    if (env.ANTHROPIC_AUTH_TOKEN !== 'local-verify') problems.push('ANTHROPIC_AUTH_TOKEN router token değil')
    if (!(Number(env.CLAUDE_STREAM_IDLE_TIMEOUT_MS) >= 1_800_000)) problems.push(`CLAUDE_STREAM_IDLE_TIMEOUT_MS = ${JSON.stringify(env.CLAUDE_STREAM_IDLE_TIMEOUT_MS)} (en az 1800000; yoksa v0 ~10 dk'dan uzun yazınca Claude Code isteği keser ve yeniden dener)`)
    if (env.CLAUDE_CONFIG_DIR !== CLAUDE_CONFIG_DIR) problems.push(`CLAUDE_CONFIG_DIR = ${env.CLAUDE_CONFIG_DIR} (beklenen ${CLAUDE_CONFIG_DIR})`)
    if (problems.length) fail('claudeEnv() ortamı bozuk', problems.join('\n'))
    else ok('claudeEnv(): DISABLE_AUTOUPDATER=1, telemetri bayrakları yok, gizli anahtarlar temizleniyor')
  } catch (error) {
    fail('claudeEnv() hata verdi', error.message)
  } finally {
    for (const { key } of FORBIDDEN_ENV.filter(({ secret }) => secret)) delete process.env[key]
  }
  if (inheritedFlags.length)
    warn(
      `Ortamda ${inheritedFlags.map(({ key }) => key).join(', ')} tanımlı`,
      `Sunucu bu ortamla başlarsa Claude Code'a geçer: ${inheritedFlags.map(({ key, why }) => `${key}: ${why}`).join('; ')}`,
    )
}

// ---------------------------------------------------------------------------------------------
// 4. Çalışan ana uygulama
// ---------------------------------------------------------------------------------------------
section('4. Ana uygulama (gerçek ~/.claude-router ve çalışan oturum)')
const realConfigDir = path.join(REAL_HOME, '.claude-router')
if (!existsSync(realConfigDir)) warn(`${realConfigDir} yok`, 'Ana uygulamada henüz oturum açılmamış; ilk açılışta oluşturulur.')
else {
  const problems = configProblems(realConfigDir, null, { afterSession: true })
  if (problems.length) warn('Gerçek yapılandırma beklenenden farklı', `${problems.join('\n')}\nUygulama bir sonraki oturum başlangıcında (terminalde restart ya da servis yeniden başlatma) bunları yeniden yazar.`)
  else ok(`${realConfigDir} ayarları doğru`)
}

const runningSessions = []
if (existsSync('/proc')) {
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean)
      if (!cmdline[0]?.endsWith('claude.exe') || cmdline[1] === 'daemon' || cmdline.some((arg) => arg.startsWith('--bg') || arg.includes('pty-host') || arg === 'bg-spare')) continue
      const environ = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')
      if (!environ.includes(`CLAUDE_CONFIG_DIR=${realConfigDir}`)) continue
      runningSessions.push({ pid, args: cmdline.slice(1) })
    } catch {}
  }
}
if (!runningSessions.length) ok('Ana uygulamada çalışan Claude Code oturumu yok (kontrol edilecek süreç yok)')
for (const { pid, args } of runningSessions) {
  if (args.includes('--dangerously-skip-permissions')) ok(`Çalışan oturum (pid ${pid}) bypass bayrağıyla açılmış`)
  else warn(`Çalışan oturum (pid ${pid}) bypass bayrağı olmadan açılmış: ${JSON.stringify(args)}`, 'Eski koddan kalan oturum. Terminaldeki restart ya da servisi yeniden başlatmak düzeltir.')
}

// ---------------------------------------------------------------------------------------------
// 5. Router gerileme testi (kayıtlı istekler)
// ---------------------------------------------------------------------------------------------
section('5. Router sınıflandırması (comparison/recordings)')
let classification = {}
try {
  const router = await import('../server/router.mjs')
  const walk = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return walk(full)
      return /-POST-v1_messages\.json$/.test(entry.name) ? [full] : []
    })
  for (const file of walk(path.join(ROOT, 'comparison', 'recordings')).sort()) {
    const body = readJson(file)?.request?.body
    if (!body?.messages) continue
    const kind = router.backgroundKind(body) ?? 'v0'
    const label =
      kind === 'agent-summary' ? router.heuristicActionLabel(body) : kind === 'tool-summary' ? router.heuristicToolSummary(body) : undefined
    classification[path.relative(ROOT, file)] = label ? `${kind}: ${label}` : kind
  }
  const counts = Object.values(classification).reduce((acc, value) => ((acc[value.split(':')[0]] = (acc[value.split(':')[0]] ?? 0) + 1), acc), {})
  const summary = Object.entries(counts).map(([kind, count]) => `${kind} ${count}`).join(', ')
  if (!baseline?.classification) warn(`${Object.keys(classification).length} istek sınıflandı, karşılaştırılacak referans yok`, summary)
  else {
    const changed = []
    for (const [file, value] of Object.entries(classification)) {
      const expected = baseline.classification[file]
      if (expected === undefined) changed.push(`YENİ   ${file}: ${value}`)
      else if (expected !== value) changed.push(`DEĞİŞTİ ${file}: ${expected} -> ${value}`)
    }
    const missing = Object.keys(baseline.classification).filter((file) => !(file in classification))
    const realChanges = changed.filter((line) => line.startsWith('DEĞİŞTİ'))
    if (realChanges.length)
      fail(`${realChanges.length} kayıtlı isteğin router sınıfı/etiketi değişti`, `${realChanges.slice(0, 25).join('\n')}${realChanges.length > 25 ? `\n… +${realChanges.length - 25}` : ''}\nBilinçli değişiklikse: --update-baseline`)
    else ok(`${Object.keys(classification).length} kayıtlı isteğin sınıfı referansla aynı (${summary})`)
    if (changed.length > realChanges.length || missing.length)
      warn('Referansla kayıt listesi farklı', [...changed.filter((line) => line.startsWith('YENİ')), ...missing.map((file) => `SİLİNDİ ${file}`)].slice(0, 15).join('\n'))
  }
} catch (error) {
  fail('server/router.mjs yüklenemedi ya da sınıflandırma hata verdi', error.stack?.split('\n').slice(0, 3).join('\n'))
}

// ---------------------------------------------------------------------------------------------
// 6. Canlı oturum testi
// ---------------------------------------------------------------------------------------------
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

async function waitUntil(predicate, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value) return value
    await sleep(intervalMs)
  }
  return null
}

const DIALOGS = [
  { pattern: /Yes,Iaccept/, name: 'bypass uyarı diyaloğu ("Yes, I accept")', fix: 'skipDangerousModePermissionPrompt anahtarı artık işe yaramıyor olabilir' },
  { pattern: /trust(this|thefilesinthis)folder/i, name: 'klasör güveni diyaloğu', fix: '.claude.json projects[workdir].hasTrustDialogAccepted' },
  { pattern: /DoyouwanttousethisAPIkey\?/, name: 'API anahtarı diyaloğu', fix: 'ANTHROPIC_API_KEY ortamdan temizlenmiyor olabilir' },
  { pattern: /Choosethetextstyle|Let'sgetstarted/i, name: 'onboarding/tema ekranı', fix: '.claude.json hasCompletedOnboarding' },
  { pattern: /Selectloginmethod|loginwith/i, name: 'giriş ekranı', fix: 'ANTHROPIC_AUTH_TOKEN/ANTHROPIC_BASE_URL okunmuyor olabilir' },
]

async function liveTest() {
  const liveRoot = mkdtempSync(path.join(tmpdir(), 'verify-live-'))
  const home = path.join(liveRoot, 'home')
  const workdir = path.join(liveRoot, 'work')
  const bridgeDir = path.join(liveRoot, 'bridge')
  const configDir = path.join(home, '.claude-router')
  const port = await freePort()
  const env = { ...process.env, HOME: home, PORT: String(port), CLAUDE_WORKDIR: workdir, BRIDGE_DIR: bridgeDir }
  delete env.CLAUDE_ARGS
  delete env.CLAUDE_ROUTER_URL
  let serverLog = ''
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
  server.stdout.on('data', (chunk) => (serverLog += chunk))
  server.stderr.on('data', (chunk) => (serverLog += chunk))
  let socket
  let failed = false
  const liveFail = (name, detail) => {
    failed = true
    fail(name, detail)
  }

  try {
    const helloStatus = await waitUntil(async () => {
      try {
        return (await fetch(`http://127.0.0.1:${port}/api/hello`, { method: 'HEAD' })).status
      } catch {
        return null
      }
    }, 20_000)
    if (helloStatus !== 200) {
      liveFail('Test sunucusu başlamadı', `HEAD /api/hello -> ${helloStatus}\n${serverLog.slice(-800)}`)
      return
    }
    ok(`Test sunucusu açıldı (:${port}, HEAD /api/hello 200, ayrı HOME ve posta kutusu)`)

    const { WebSocket } = require('ws')
    let screen = ''
    let exitCode = null
    socket = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`)
    socket.on('message', (raw) => {
      const message = JSON.parse(raw.toString())
      if (message.type === 'replay' || message.type === 'output') screen += message.data || ''
      if (message.type === 'exit') exitCode = message.code
    })
    await new Promise((resolve, reject) => {
      socket.once('open', resolve)
      socket.once('error', reject)
    })
    const write = (data) => socket.send(JSON.stringify({ type: 'input', data }))
    const typeLine = async (text) => {
      for (const char of text) {
        write(char)
        await sleep(4)
      }
      await sleep(400)
      write('\r')
    }
    socket.send(JSON.stringify({ type: 'hello', cols: 120, rows: 40 }))

    const ready = await waitUntil(() => {
      const text = compact(screen)
      const dialog = DIALOGS.find(({ pattern }) => pattern.test(text))
      if (dialog) return { dialog }
      if (/bypasspermissionson/i.test(text)) return { ready: true }
      return null
    }, 60_000)
    if (!ready) {
      liveFail('Claude Code istem satırına ulaşmadı ya da "bypass permissions on" göstergesi yok', `Ekranın sonu:\n${plainText(screen).slice(-1200)}`)
      return
    }
    if (ready.dialog) {
      liveFail(`Açılışta ${ready.dialog.name} çıktı`, `Olası neden: ${ready.dialog.fix}\nEkranın sonu:\n${plainText(screen).slice(-800)}`)
      return
    }
    ok('Claude Code diyalogsuz açıldı, durum satırında "bypass permissions on" var')

    const spawned = readdirSync('/proc')
      .filter((name) => /^\d+$/.test(name))
      .map((pid) => {
        try {
          const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean)
          const environ = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0')
          return cmdline[0]?.endsWith('claude.exe') && environ.includes(`CLAUDE_CONFIG_DIR=${configDir}`) ? cmdline.slice(1) : null
        } catch {
          return null
        }
      })
      .find(Boolean)
    if (!spawned) warn('Başlatılan claude.exe süreci /proc altında bulunamadı (komut satırı kontrol edilemedi)')
    else if (!spawned.includes('--dangerously-skip-permissions')) liveFail('claude.exe bypass bayrağı olmadan başlatıldı', JSON.stringify(spawned))
    else ok(`claude.exe komut satırı: ${spawned.join(' ')}`)

    await sleep(1500)
    await typeLine('verify-setup: run the bash check, then reply.')
    const pendingDir = path.join(bridgeDir, 'pending')
    const repliesDir = path.join(bridgeDir, 'replies')
    const nextPending = (seen) =>
      waitUntil(() => {
        if (!existsSync(pendingDir)) return null
        const id = readdirSync(pendingDir)
          .filter((name) => name.endsWith('.json') && !name.endsWith('.tmp'))
          .map((name) => name.slice(0, -5))
          .find((candidate) => !seen.has(candidate))
        return id ? { id, payload: readJson(path.join(pendingDir, `${id}.json`)) } : null
      }, 60_000)
    const reply = (id, content) => {
      mkdirSync(repliesDir, { recursive: true })
      const file = path.join(repliesDir, `${id}.json`)
      writeFileSync(`${file}.tmp`, JSON.stringify({ content }))
      renameSync(`${file}.tmp`, file)
    }
    const seen = new Set()

    const first = await nextPending(seen)
    if (!first?.payload?.body) {
      liveFail('Ana döngü isteği posta kutusuna gelmedi (60 sn)', `Sunucu logu:\n${serverLog.slice(-800)}\nEkran:\n${plainText(screen).slice(-600)}`)
      return
    }
    seen.add(first.id)
    const tools = (first.payload.body.tools || []).map((tool) => tool.name || tool.type)
    if (!tools.includes('Bash')) liveFail('Ana döngü isteğinde Bash aracı yok', `Araçlar: ${tools.join(', ')}`)
    else ok(`Ana döngü isteği posta kutusuna geldi (model ${first.payload.body.model}, ${tools.length} araç)`)

    const marker = path.join(workdir, 'verify-bypass.txt')
    reply(first.id, [{ type: 'tool_use', name: 'Bash', input: { command: 'echo bypass-ok > verify-bypass.txt', description: 'Write verification file' } }])
    const second = await waitUntil(async () => {
      const text = compact(screen)
      if (/Doyouwanttoproceed\?|Doyouwanttomake|Allowonce|Yes,anddon'taskagain/i.test(text)) return { prompted: true }
      if (!existsSync(pendingDir)) return null
      const id = readdirSync(pendingDir).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).find((candidate) => !seen.has(candidate))
      return id ? { id, payload: readJson(path.join(pendingDir, `${id}.json`)) } : null
    }, 60_000)
    if (second?.prompted) {
      liveFail('Bash komutu için izin soruldu: bypass modu etkin değil', `Ekranın sonu:\n${plainText(screen).slice(-800)}`)
      write('\x1b')
      return
    }
    if (!second) {
      liveFail('Bash aracından sonra yeni istek gelmedi (60 sn)', `Ekranın sonu:\n${plainText(screen).slice(-800)}`)
      return
    }
    seen.add(second.id)
    const fileOk = existsSync(marker) && readFileSync(marker, 'utf8').trim() === 'bypass-ok'
    const toolResult = JSON.stringify(second.payload?.body?.messages?.at(-1)?.content ?? '').includes('tool_result')
    if (!fileOk || !toolResult) liveFail('Bash aracı izinsiz çalıştı ama sonuç eksik', `verify-bypass.txt: ${fileOk ? 'doğru' : 'yok/yanlış'}, tool_result: ${toolResult ? 'var' : 'yok'}`)
    else ok('Bash aracı izin sorulmadan çalıştı (verify-bypass.txt yazıldı, tool_result router\'a döndü)')

    const replyText = 'VERIFY-REPLY-7731'
    reply(second.id, replyText)
    const shown = await waitUntil(() => compact(screen).includes(replyText), 30_000)
    if (!shown) liveFail('v0 yanıtı terminalde görünmedi', `Ekranın sonu:\n${plainText(screen).slice(-800)}`)
    else ok('v0 yanıtı terminalde göründü (router akışı uçtan uca çalışıyor)')

    const extraIds = existsSync(pendingDir) ? readdirSync(pendingDir).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).filter((id) => !seen.has(id)) : []
    for (const id of extraIds) reply(id, '')
    if (extraIds.length) warn(`Tur sonunda posta kutusuna ${extraIds.length} beklenmeyen istek düştü`, 'Yeni bir arka plan çağrısı olabilir: bridge-cli show ile incele, gerekirse router backgroundKind\'a ekle.')

    await sleep(1500)
    await typeLine('/exit')
    await waitUntil(() => exitCode !== null, 20_000)
    if (exitCode === 0) ok('/exit ile 0 kodu ile çıktı')
    else warn(`Claude Code çıkış kodu: ${exitCode}`)

    const problems = configProblems(configDir, workdir, { afterSession: true })
    if (problems.length) liveFail('Oturumdan sonra yapılandırma bozulmuş (Claude Code ayarları yeniden yazmış olabilir)', problems.join('\n'))
    else ok('Oturumdan sonra settings.json ve .claude.json hâlâ doğru')
  } catch (error) {
    liveFail('Canlı test hata verdi', error.stack?.split('\n').slice(0, 4).join('\n'))
  } finally {
    try {
      socket?.close()
    } catch {}
    server.kill('SIGTERM')
    await waitUntil(() => server.exitCode !== null || server.signalCode !== null, 15_000)
    if (failed || KEEP) console.log(`          Canlı test klasörü korundu: ${liveRoot}`)
    else rmSync(liveRoot, { recursive: true, force: true })
  }
}

section('6. Canlı oturum testi')
if (QUICK) warn('Atlandı (--quick)')
else await liveTest()

rmSync(staticRoot, { recursive: true, force: true })

// ---------------------------------------------------------------------------------------------
// Özet
// ---------------------------------------------------------------------------------------------
const count = (status) => results.filter((result) => result.status === status).length
console.log(`\n== Özet ==\n  ${count('ok')} OK · ${count('warn')} UYARI · ${count('fail')} HATA`)
const problems = results.filter((result) => result.status !== 'ok')
if (problems.length) {
  console.log('\n  Dikkat gerektirenler:')
  for (const problem of problems) console.log(`  - [${STATUS_LABEL[problem.status]}] ${problem.section}: ${problem.name}`)
}

if (UPDATE_BASELINE) {
  if (count('fail')) console.log('\nReferans güncellenmedi: önce HATA\'ları gider.')
  else {
    writeFileSync(
      BASELINE_FILE,
      `${JSON.stringify({ updatedAt: new Date().toISOString(), claudeCodeVersion: installedVersion, classification }, null, 2)}\n`,
    )
    console.log(`\nReferans güncellendi: ${path.relative(ROOT, BASELINE_FILE)} (Claude Code ${installedVersion}, ${Object.keys(classification).length} istek)`)
  }
}

if (OUT_FILE) {
  const lines = [
    '# Claude Code kurulum doğrulaması',
    '',
    `- Tarih: ${new Date().toISOString()}`,
    `- Kurulu Claude Code: ${installedVersion} · referans: ${baseline?.claudeCodeVersion ?? 'yok'}`,
    `- Sonuç: ${count('ok')} OK · ${count('warn')} UYARI · ${count('fail')} HATA`,
  ]
  let last = ''
  for (const result of results) {
    if (result.section !== last) {
      lines.push('', `## ${result.section}`, '')
      last = result.section
    }
    lines.push(`- **${STATUS_LABEL[result.status]}** ${result.name}`)
    if (result.detail) lines.push('', '  ```', ...result.detail.split('\n').map((line) => `  ${line}`), '  ```')
  }
  writeFileSync(path.resolve(OUT_FILE), `${lines.join('\n')}\n`)
  console.log(`\nRapor yazıldı: ${OUT_FILE}`)
}

process.exit(count('fail') ? 1 : 0)
