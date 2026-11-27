import { build } from 'esbuild'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeMobileThemeCatalog } from './mobile-theme-catalog.mjs'

if (!process.argv[2]) throw new Error('Pass the Android agent-transcript asset directory.')
const root = fileURLToPath(new URL('../../', import.meta.url))
const output = path.resolve(process.argv[2])
await mkdir(output, { recursive: true })
await writeMobileThemeCatalog(path.join(root, 'frontend/web/src/theme.css'), path.join(output, 'theme-catalog.json'))
await copyFile(path.join(root, 'frontend/web/src/assets/interface-background.jpg'), path.join(output, 'default-wallpaper.jpg'))
await build({
  absWorkingDir: root,
  entryPoints: ['frontend/web/src/components/chat/message/MobileTranscript.tsx'],
  bundle: true,
  outfile: path.join(output, 'transcript.js'),
  jsx: 'automatic',
  target: 'chrome90',
  minify: true,
  legalComments: 'linked',
  define: { 'process.env.NODE_ENV': '"production"' },
})
await writeFile(path.join(output, 'index.html'), `<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; media-src blob:">
<title>聊天消息</title>
<link rel="stylesheet" href="transcript.css">
<main id="root"></main>
<script src="transcript.js"></script>
</html>
`)
