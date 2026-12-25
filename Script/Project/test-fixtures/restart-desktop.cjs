const { app } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { restartInstalledDesktop } = require('../../../frontend/desktop/src/app/installed-launch.cjs')
const directory = process.env.EDEN_AGENT_LOCAL_DATA_ROOT
app.setPath('userData', directory)
app.whenReady().then(async () => {
  const log = path.join(directory, 'desktop-starts.txt')
  const first = !fs.existsSync(log)
  fs.appendFileSync(log, process.pid + '\n')
  if (first) await Promise.all([restartInstalledDesktop(app), restartInstalledDesktop(app)])
  else app.quit()
}).catch(error => { console.error(error); app.exit(1) })
