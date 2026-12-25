const path = require('node:path')
if (process.argv[1]?.endsWith('launch-electron.cjs')) {
  // Substitute only the Electron entry point, retaining the real dev and desktop launchers.
  delete process.env.NODE_OPTIONS
  process.argv[2] = path.join(__dirname, 'restart-desktop.cjs')
}
