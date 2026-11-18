import { updateSettings } from '../lib/settings.js'
import { initPage } from './i18n.js'

const settings = await initPage()
const accept = document.getElementById('accept')
const history = document.getElementById('history')
const accepted = document.getElementById('accepted')

function showAccepted() {
  accept.disabled = true
  accepted.classList.remove('hidden')
}

if (settings.historyEnabled !== null) history.checked = settings.historyEnabled
if (settings.tosAccepted) showAccepted()

accept.addEventListener('click', async () => {
  await updateSettings({ tosAccepted: true, historyEnabled: history.checked })
  showAccepted()
})
history.addEventListener('change', () => {
  if (accept.disabled) updateSettings({ historyEnabled: history.checked })
})
