export const DEFAULT_NAMING_RULES = [
  { domain: 'youtube.com', type: 'css', selector: 'h1.ytd-watch-metadata yt-formatted-string, h1.title' },
  { domain: 'vimeo.com', type: 'css', selector: 'h1' },
  { domain: 'dailymotion.com', type: 'css', selector: 'h1' },
  { domain: 'twitch.tv', type: 'css', selector: '[data-a-target="stream-title"], h2[title]' },
  { domain: 'x.com', type: 'xpath', selector: '(//article//div[@data-testid="tweetText"])[1]' },
  { domain: 'reddit.com', type: 'css', selector: 'h1' },
]

export const DEFAULT_SETTINGS = {
  tosAccepted: false,

  notifications: true,
  privateNotifications: false,
  maxParallel: 3,
  segmentConcurrency: 6,
  retries: 3,
  subdirectory: '',
  defaultAction: 'download',
  alwaysSaveAs: false,

  preferredQuality: '1080',
  preferredAudioLangs: [],
  preferOriginalAudio: true,
  subtitleLangs: [],
  downloadSubtitles: false,
  convertToMp4: true,

  minSizeKB: 300,
  ignoredDomains: [],
  audioOnlySites: [],
  detectDom: true,
  detectBlobPlaylists: true,
  youtubeDecipher: true,
  includeAudioFiles: true,

  theme: 'system',
  popupSize: 'medium',
  fontSize: 'default',
  panelPosition: 'popup',
  previewMode: 'image',
  sortOrder: 'smart',
  showContextMenu: true,

  historyEnabled: null,
  historyDays: 30,
  showCompleteInPanel: true,

  filenameTemplate: '{title}',
  namingRules: DEFAULT_NAMING_RULES,

  downloadsCount: 0,
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings')
  return { ...DEFAULT_SETTINGS, ...(settings || {}) }
}

export async function updateSettings(patch) {
  const current = await getSettings()
  const next = { ...current, ...patch }
  await chrome.storage.local.set({ settings: next })
  return next
}

export async function resetSettings() {
  const { settings } = await chrome.storage.local.get('settings')
  const keep = { tosAccepted: settings?.tosAccepted ?? false, downloadsCount: settings?.downloadsCount ?? 0 }
  await chrome.storage.local.set({ settings: { ...DEFAULT_SETTINGS, ...keep } })
}

export function onSettingsChanged(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) cb({ ...DEFAULT_SETTINGS, ...(changes.settings.newValue || {}) })
  })
}
