// Run from Agent with node --import tsx --test Script/Test/workbench_auto_scroll_browser.mjs
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { loadConfig } from '../../Server/src/bootstrap/config.ts'
import { startServer } from '../../Server/src/bootstrap/container.ts'
import { UiPreferenceRepository } from '../../Server/src/modules/ui-preferences/index.ts'
import { isolatedBrowser, until } from './browser-cdp.mjs'

test('workbench follows conversation content, pauses on scroll-up and preserves the shared preference', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'eden-auto-scroll-'))
  const webRoot = fileURLToPath(new URL('../../frontend/web/', import.meta.url))
  let web, host, browser
  const read = Promise.withResolvers(), write = Promise.withResolvers()
  try {
    web = await createServer({ root: webRoot, envDir: false, cacheDir: path.join(root, 'node_modules/.vite'),
      optimizeDeps: { entries: ['index.html'] },
      plugins: [{ name: 'skip-intro', enforce: 'pre',
        resolveId(id) { if (id === './pages/startup/StartupEntrance') return '\0test-intro' },
        load(id) {
          if (id === '\0test-intro') return `import { useEffect } from 'react'
            export function StartupEntrance({onContinue, authStatus}) {
              useEffect(() => { if (authStatus === 'authenticated') onContinue() }, [authStatus, onContinue])
              return null
            }`
        },
      }],
      server: { hmr: false, host: '127.0.0.1', port: 0, strictPort: false, open: false } })
    await web.listen()
    const origin = `http://127.0.0.1:${web.httpServer.address().port}`
    const config = loadConfig({ EDEN_AGENT_DATA_ROOT: path.join(root, 'data'), EDEN_AGENT_PORT: '0', EDEN_AGENT_ALLOWED_ORIGINS: origin }, root)
    host = await startServer(config)
    const session = host.sessions.repository.create('滚动测试')
    const reply = text => host.sessions.repository.events.append(session.id, crypto.randomUUID(), 'agent.message_end', {
      messageId: crypto.randomUUID(), message: { role: 'assistant', content: [{ type: 'text', text }] },
    })
    reply('历史消息\n\n'.repeat(40) + '历史末尾')
    const capability = { token: config.token, baseUrl: `http://127.0.0.1:${host.port}`, workspaceId: config.workspaceId }
    browser = await isolatedBrowser(path.join(root, 'browser'))
    await browser.command('Page.addScriptToEvaluateOnNewDocument', { source: `
      if (location.origin === ${JSON.stringify(origin)}) {
        localStorage.setItem('agent.runtime_origin','local')
        window.edenAgentDesktop = { getAgentCapability: async () => (${JSON.stringify(capability)}), invoke: async () => {} }
      }
    ` })
    const evaluate = expression => browser.evaluate(expression)
    const click = selector => until(() => evaluate(`(() => {
      const button = [...document.querySelectorAll(${JSON.stringify(selector)})].find(item => item.getClientRects().length)
      if (!button || button.disabled) return false
      button.click()
      return true
    })()`))
    const toggle = 'button[aria-label$="新消息自动滚动"]'
    const states = () => evaluate(`[...document.querySelectorAll('${toggle}')].map(b => b.disabled ? 'pending' : b.ariaPressed)`)
    const enter = async () => {
      await browser.command('Page.navigate', { url: origin })
      await until(async () => (await states()).length > 0 || browser.errors.length > 0, 45000)
      assert.deepEqual(browser.errors, [])
    }
    const saved = () => evaluate(`import('/src/lib/rpc-transport.ts').then(async m =>
      (await m.rpcRequestForOrigin('local', 'ui.preferences.get', {})).autoScrollEnabled)`)
    const repository = UiPreferenceRepository.prototype
    const get = repository.get
    const delayed = t.mock.method(repository, 'get', async function () {
      await read.promise
      return get.call(this)
    })
    await enter()
    assert.deepEqual(await states(), ['pending'])
    delayed.mock.restore()
    read.resolve()
    await until(async () => (await states())[0] === 'true')
    const openSession = () => click(`[data-session-select="${session.id}"]`)
    const scroller = 'document.querySelector(".workbench-surface:not([hidden]) .conversation-history > .overflow-y-auto")'
    const atBottom = () => evaluate(`(e => e && e.clientHeight > 0 && e.scrollTop > 0 &&
      e.scrollHeight - e.clientHeight - e.scrollTop <= 1)(${scroller})`)
    await openSession()
    // The workbench toolbar slot can be shared by multiple session tabs.
    const assertToggles = async expected => {
      const values = await states()
      assert.ok(values.length > 0)
      assert.deepEqual([...new Set(values)], [expected])
    }
    await until(() => evaluate(`${scroller}?.innerText.includes('历史末尾')`))
    await until(atBottom)
    const top = () => evaluate(`${scroller}.scrollTop`)
    // The browser can deliver a queued scroll after a second layout has
    // increased the gap, with no upward movement by the reader.
    await evaluate(`(e => {
      const spacer = e.firstElementChild.lastElementChild
      spacer.style.height = (spacer.offsetHeight + 80) + 'px'
      e.dispatchEvent(new Event('scroll'))
    })(${scroller})`)
    await until(atBottom)
    await evaluate(`${scroller}.firstElementChild.lastElementChild.style.height = '220px'`)
    await until(atBottom)
    const wheel = async deltaY => {
      const point = await evaluate(`(e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })(${scroller})`)
      await browser.command('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY })
    }
    const tool = name => host.sessions.repository.events.append(session.id, crypto.randomUUID(), 'agent.message_end', {
      messageId: crypto.randomUUID(), message: { role: 'assistant', content: [
        { type: 'toolCall', id: crypto.randomUUID(), name, arguments: {} },
      ] },
    })
    const beforeTool = await top()
    tool('scroll_test_tool')
    await until(() => evaluate(`${scroller}.innerText.includes('scroll_test_tool')`))
    assert.equal(await top(), beforeTool, 'a tool card must not pull the conversation downward')
    reply('工具之后的回复')
    await until(() => evaluate(`${scroller}.innerText.includes('工具之后的回复')`))
    await until(atBottom)

    await wheel(-240)
    await until(async () => !(await atBottom()))
    const reading = await top()
    tool('scroll_second_tool')
    await until(() => evaluate(`${scroller}.innerText.includes('scroll_second_tool')`))
    assert.equal(await top(), reading, 'a new tool must leave the reading position intact')
    reply('上翻时收到的消息')
    await until(() => evaluate(`${scroller}.innerText.includes('上翻时收到的消息')`))
    assert.equal(await top(), reading, 'manual scrolling pauses following without disabling the preference')
    await assertToggles('true')
    await until(() => evaluate(`${scroller}.parentElement.innerText.includes('有新消息，回到底部')`))
    assert.equal(await saved(), true)

    await wheel(5000)
    await until(atBottom)
    reply('回到底部后跟随')
    await until(() => evaluate(`${scroller}.innerText.includes('回到底部后跟随')`))
    await until(atBottom)
    await wheel(-240)
    await until(async () => !(await atBottom()))
    await click('.conversation-history button[aria-label="回到底部"]')
    await until(atBottom)
    await click(toggle)
    await until(async () => (await states())[0] === 'false')
    await assertToggles('false')
    assert.equal(await saved(), false)
    await evaluate(`${scroller}.scrollTop = 125`)
    reply('保持阅读位置')
    await until(() => evaluate(`${scroller}.innerText.includes('保持阅读位置')`))
    assert.equal(await evaluate(`${scroller}.scrollTop`), 125)

    // Restart with the non-default value to distinguish a restored preference from a fresh database.
    await browser.command('Page.navigate', { url: 'about:blank' })
    const port = host.port
    await host.close()
    host = await startServer({ ...config, port })
    await enter()
    await until(async () => (await states())[0] === 'false')
    assert.equal(await saved(), false)
    await openSession()
    await until(() => evaluate(`${scroller}?.innerText.includes('保持阅读位置')`))
    await evaluate(`${scroller}.scrollTop = 125`)
    const rejected = t.mock.method(repository, 'update', async () => {
      await write.promise
      throw new Error('test save failure')
    })
    await click(toggle)
    await until(() => rejected.mock.callCount() > 0)
    await assertToggles('pending')
    write.resolve()
    await until(() => evaluate("document.body.innerText.includes('保存滚动偏好失败')"))
    assert.equal(rejected.mock.callCount(), 1)
    rejected.mock.restore()
    await assertToggles('false')
    assert.equal(await saved(), false)
    await click(toggle)
    await until(async () => (await states())[0] === 'true')
    await assertToggles('true')
    assert.equal(await saved(), true)
    await until(atBottom)
    await enter()
    await until(async () => (await states())[0] === 'true')
    assert.equal(await saved(), true)
    assert.deepEqual(browser.errors, [])
  } catch (error) {
    if (browser) console.error(browser.errors.map(error => error.split('\n')[0]), await browser.evaluate('document.body?.innerText.slice(0, 350)'))
    throw error
  } finally {
    read.resolve()
    write.resolve()
    await browser?.close()
    await web?.close()
    await host?.close()
    assert.equal(path.dirname(root), tmpdir())
    assert.ok(path.basename(root).startsWith('eden-auto-scroll-'))
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
