import { fork, type ChildProcess } from 'node:child_process'
import { AsyncResource } from 'node:async_hooks'
import { resolveProcessPolicy } from './process-policy.ts'

declare const EDEN_BUNDLED_SERVER: boolean
const bundled = typeof EDEN_BUNDLED_SERVER !== 'undefined' && EDEN_BUNDLED_SERVER

function spawnWorker(heap: number, entry?: URL) {
  const options = {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'] as ['ignore','pipe','pipe','ipc'], serialization: 'advanced' as const, windowsHide: true,
    execArgv: [`--max-old-space-size=${heap}`, ...(bundled || entry ? [] : ['--import', import.meta.resolve('tsx')])],
  }
  return fork(entry ?? new URL(bundled ? './runtime-process.mjs' : './process-entry.ts', import.meta.url), [], options)
}

// One unused worker per bundled host process. A claimed worker never returns here.
let spare: {child: ChildProcess; heap: number; detach(): void} | undefined
let hosts = 0
let timer: NodeJS.Timeout | undefined
let hostScope: AsyncResource | undefined

function retire() {
  const worker = spare
  if (!worker) return
  spare = undefined
  worker.detach()
  worker.child.on('error', () => {})
  const closed = new Promise<void>(resolve => worker.child.once('close', () => resolve()))
  worker.child.kill('SIGKILL')
  return closed
}

function prepare() {
  if (!hosts || spare) return
  const heap = resolveProcessPolicy().maxOldSpaceMb
  const child = spawnWorker(heap)
  const discard = () => { if (spare?.child === child) void retire() }
  const timeout = setTimeout(discard, 60000).unref()
  const ready = () => clearTimeout(timeout)
  child.once('message', ready)
  child.once('error', discard)
  child.once('exit', discard)
  spare = {child,heap,detach() {
    clearTimeout(timeout)
    child.off('message', ready)
    child.off('error', discard)
    child.off('exit', discard)
  }}
}

function schedule() {
  if (!hosts || timer || spare) return
  timer = setTimeout(() => {
    timer = undefined
    try { prepare() } catch { /* A normal fork on demand still reports any startup error. */ }
  }, 250).unref()
}

export function startRuntimeStandby() {
  if (!bundled || process.env.EDEN_AGENT_RUNTIME_PREWARM === '0') return
  if (++hosts === 1) {
    hostScope = new AsyncResource('eden.runtime.standby')
    try { prepare() } catch { /* Optional optimization. */ }
  }
  let released = false
  return async () => {
    if (released) return
    released = true
    if (--hosts) return
    clearTimeout(timer)
    timer = undefined
    hostScope?.emitDestroy()
    hostScope = undefined
    await retire()
  }
}

export function takeWorker(heap:number, entry?:URL, background=false) {
  if (!hostScope || entry || background) return spawnWorker(heap,entry)
  const worker = spare
  if (worker && worker.heap === heap && worker.child.connected && !worker.child.killed) {
    spare = undefined
    worker.detach()
    hostScope.runInAsyncScope(schedule)
    return worker.child
  }
  if (worker) void retire()
  hostScope.runInAsyncScope(schedule)
  return spawnWorker(heap)
}
