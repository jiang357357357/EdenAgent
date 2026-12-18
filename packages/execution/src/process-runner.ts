import { stopWindowsProcessTree } from './windows-process.ts'
import { hostProcessEnvironment } from './host-environment.ts'
import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'

export interface ProcessResult { stdout: string; stderr: string; exitCode: number; outputTruncated?: boolean }
/** No trustworthy exit code is available once the deadline has triggered termination. */
export class ProcessTimeoutError extends Error {
  readonly toolOutcome = 'unknown'
  constructor(readonly timeoutMs: number, readonly stdout: string, readonly stderr: string,
    readonly outputTruncated: boolean, message = 'Process time limit exceeded') {
    super(message)
    this.name = 'ProcessTimeoutError'
  }
}
export interface ProcessRequest {
  env?: NodeJS.ProcessEnv
  cwd?: string
  executable: string
  args: string[]
  input: string
  timeoutMs: number
  maxOutputBytes: number
  truncateOutput?: boolean
  signal?: AbortSignal
}

function captureOutput(request: ProcessRequest, stop: (reason: Error) => void) {
  const text = { stdout: '', stderr: '' }
  const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') }
  let remaining = request.maxOutputBytes
  let truncated = false
  return {
    collect(target: 'stdout' | 'stderr', chunk: Buffer) {
      if (chunk.length > remaining) {
        if (!request.truncateOutput) return stop(new Error('Process output limit exceeded'))
        truncated = true
      }
      const visible = chunk.subarray(0, remaining)
      remaining -= visible.length
      text[target] += decoders[target].write(visible)
    },
    finish() {
      return { stdout: text.stdout + decoders.stdout.end(), stderr: text.stderr + decoders.stderr.end(), truncated }
    },
  }
}

export function runProcess(request: ProcessRequest): Promise<ProcessResult> {
  request.signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(request.executable, request.args, {
      ...(request.cwd ? { cwd: request.cwd } : {}),
      env: request.env ?? hostProcessEnvironment(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    })
    let failure: Error | undefined
    let timedOut = false
    let termination: Promise<void> | undefined
    const stop = (reason: Error) => {
      failure ??= reason
      if (!child.pid) return
      if (process.platform === 'win32') {
        termination ??= stopWindowsProcessTree(child.pid).catch(() => {
          failure = new Error('Windows process-tree stop was not confirmed; inspect remaining processes before retrying')
          child.kill('SIGKILL')
        }).finally(() => { child.stdout.destroy(); child.stderr.destroy(); child.stdin.destroy() })
      }
      else {
        try { process.kill(-child.pid, 'SIGKILL') }
        catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) child.kill('SIGKILL') }
      }
    }
    const timer = setTimeout(() => {
      if (failure) return
      timedOut = true
      stop(new Error('Process time limit exceeded'))
    }, request.timeoutMs)
    const abort = () => stop(new Error('Process cancelled'))
    request.signal?.addEventListener('abort', abort, { once: true })
    if (request.signal?.aborted) abort()
    const capture = captureOutput(request, stop)
    child.stdout.on('data', (chunk: Buffer) => capture.collect('stdout', chunk))
    child.stderr.on('data', (chunk: Buffer) => capture.collect('stderr', chunk))
    child.stdin.on('error', error => { if (!('code' in error && error.code === 'EPIPE')) stop(error) })
    child.on('error', error => { failure ??= error })
    child.once('close', async code => {
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', abort)
      await termination
      const { stdout, stderr, truncated: outputTruncated } = capture.finish()
      if (timedOut) reject(new ProcessTimeoutError(request.timeoutMs, stdout, stderr, outputTruncated, failure?.message))
      else if (failure) reject(Object.assign(failure, { toolOutcome: child.pid ? 'unknown' : 'failed' }))
      else resolve({ stdout, stderr, exitCode: code ?? -1,
        ...(outputTruncated ? { outputTruncated: true } : {}) })
    })
    child.stdin.end(request.input)
  })
}
