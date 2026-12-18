// Run from Agent with node --import tsx --test Script/Test/workbench_file_links_browser.mjs
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { loadConfig } from '../../Server/src/bootstrap/config.ts'
import { startServer } from '../../Server/src/bootstrap/container.ts'
import { isolatedBrowser, until } from './browser-cdp.mjs'

test('assistant links use the conversation workspace, editor, desktop bridge and web directory tree', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'eden-chat-links-'))
  let web, host, browser
  try {
    const workspace = path.join(await realpath(root), '工作区')
    const folder = path.join(workspace, '输出')
    const report = path.join(folder, '本周 报告.md')
    const archive = path.join(folder, '固件.zip')
    await mkdir(folder, { recursive: true })
    await writeFile(report, '工作区报告内容')
    await writeFile(archive, Buffer.from([80, 75, 0]))
    web = await createServer({
      root: fileURLToPath(new URL('../../frontend/web/', import.meta.url)), envDir: false,
      cacheDir: path.join(root, 'node_modules/.vite'), optimizeDeps: { entries: ['index.html'] },
      plugins: [{ name: 'skip-intro', enforce: 'pre',
        resolveId(id) { if (id === './pages/startup/StartupEntrance') return '\0test-intro' },
        load(id) {
          if (id === '\0test-intro') return `import { useEffect } from 'react'
            export function StartupEntrance({onContinue}) { useEffect(onContinue, []); return null }`
        },
      }],
      server: { host: '127.0.0.1', port: 0, strictPort: false, open: false },
    })
    await web.listen()
    const origin = `http://127.0.0.1:${web.httpServer.address().port}`
    const config = loadConfig({ EDEN_AGENT_DATA_ROOT: path.join(root, 'data'), EDEN_AGENT_PORT: '0', EDEN_AGENT_ALLOWED_ORIGINS: origin }, root)
    host = await startServer(config)
    const session = host.sessions.repository.create('文件链接测试')
    const text = '[查看报告](<./输出/本周 报告.md>)、[打开目录](./输出/)、[固件](./输出/固件.zip)、[越界](../outside.txt)'
    host.sessions.repository.events.append(session.id, crypto.randomUUID(), 'agent.message_end', {
      messageId: crypto.randomUUID(), message: { role: 'assistant', content: [{ type: 'text', text }] },
    })
    const capability = { token: config.token, baseUrl: `http://127.0.0.1:${host.port}`, workspaceId: config.workspaceId }
    browser = await isolatedBrowser(path.join(root, 'browser'))
    await browser.command('Emulation.setFocusEmulationEnabled', { enabled: true })
    await browser.command('Page.addScriptToEvaluateOnNewDocument', { source: `
      if (location.origin === ${JSON.stringify(origin)}) {
        localStorage.setItem('agent.runtime_origin','local')
        window.fileCommands = []
        window.edenAgentDesktop = {
          getAgentCapability: async () => (${JSON.stringify(capability)}),
          invoke: async (name, args) => {
            if (['show_workspace_item', 'write_clipboard_text'].includes(name)) {
              window.fileCommands.push([name, args])
              return true
            }
          }
        }
      }
    ` })
    const evaluate = expression => browser.evaluate(expression)
    const wait = expression => until(() => evaluate(expression), 45000)
    const link = label => `[...document.querySelectorAll('button[data-file-path]')].find(b=>b.innerText.trim()===${JSON.stringify(label)}&&b.getClientRects().length)`
    const click = label => evaluate(`${link(label)}.click()`)
    await browser.command('Page.navigate', { url: origin })
    const select = `document.querySelector('[data-session-select="${session.id}"]')`
    await wait(`!!${select}`)
    await evaluate(`import('/src/lib/rpc-transport.ts').then(m => m.rpcRequestForOrigin('local', 'workspace.switch',
      ${JSON.stringify({ sessionId: session.id, path: workspace })}))`)
    await evaluate(`${select}.click()`)
    await wait(`!!${link('越界')}`)
    await evaluate(`${link('查看报告')}.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`)
    await until(() => evaluate(`${link('查看报告')}?.title===${JSON.stringify(report)}`), 9000)
    await evaluate(`${link('固件')}.focus()`)
    await until(() => evaluate(`${link('固件')}?.title===${JSON.stringify(archive)}`), 9000)
    await evaluate(`${link('查看报告')}.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, cancelable:true}))`)
    const menu = "document.querySelector('[role=menu][aria-label=文件操作]')"
    await until(() => evaluate(`!!${menu}`), 9000)
    await evaluate(`[...${menu}.querySelectorAll('button')].find(b=>b.innerText.includes('复制路径')).click()`)
    await wait('window.fileCommands.length===1')
    await click('打开目录')
    await wait('window.fileCommands.length===2')
    await click('固件')
    await wait('window.fileCommands.length===3')
    await click('越界')
    await wait("document.querySelector('.workbench-status')?.innerText.includes('超出当前会话')")
    assert.deepEqual(await evaluate('window.fileCommands'), [
      ['write_clipboard_text', { text: report }],
      ['show_workspace_item', { root: workspace, path: folder, type: 'directory' }],
      ['show_workspace_item', { root: workspace, path: archive, type: 'file' }],
    ])
    await evaluate('window.bridge = window.edenAgentDesktop; delete window.edenAgentDesktop')
    await click('固件')
    await wait(`document.querySelector('.workbench-workspace-tree-row[aria-current=true]')?.title===${JSON.stringify(archive)}`)
    await evaluate('window.edenAgentDesktop=window.bridge; true')
    await click('查看报告')
    await wait("document.querySelector('.workbench-text-file .view-lines')?.innerText.includes('工作区报告内容')")
    assert.deepEqual(browser.errors, [])
  } catch (error) {
    if (browser) console.error(browser.errors.map(error => error.split('\n')[0]), await browser.evaluate(
      'JSON.stringify([document.body?.innerText.slice(0, 500), [...document.querySelectorAll("[data-file-path]")].map(b => [b.title, b===document.activeElement]), window.fileCommands])'))
    throw error
  } finally {
    await browser?.close()
    await web?.close()
    await host?.close()
    assert.equal(path.dirname(root), tmpdir())
    assert.ok(path.basename(root).startsWith('eden-chat-links-'))
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
