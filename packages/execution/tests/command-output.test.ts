import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ProcessTimeoutError, runHostCommand, runProcess } from '../src/index.ts'

const input = (script: string) => ({ executable: process.execPath, args: ['-e', script],
  input: '', timeoutMs: 5000, maxOutputBytes: 32 })

test('timeout preserves both output streams without a successful receipt', async () => {
  const request = input("process.stdout.write('准备好');process.stderr.write('warning');setTimeout(()=>{},10000)")
  await assert.rejects(runProcess({ ...request, timeoutMs: 1800 }), error => {
    assert.ok(error instanceof ProcessTimeoutError)
    assert.equal(error.toolOutcome, 'unknown')
    assert.equal(error.stdout, '准备好')
    assert.equal(error.stderr, 'warning')
    assert.equal(error.outputTruncated, false)
    return true
  })
})

test('combined byte budget, output-limit failure and cancellation remain distinct', async () => {
  const request = input("process.stdout.write('x'.repeat(64));process.stderr.write('y'.repeat(64))")
  const result = await runProcess({ ...request, truncateOutput: true })
  assert.equal(result.outputTruncated, true)
  assert.equal(result.exitCode, 0)
  assert.equal(result.stdout.length + result.stderr.length, 32)
  await assert.rejects(runProcess(request), /Process output limit exceeded/)
  assert.throws(() => runProcess({ ...request, signal: AbortSignal.abort(new Error('pre-cancelled')) }), /pre-cancelled/)
})

test('PowerShell executes a native tool with its real exit code', { skip: process.platform !== 'win32' }, async () => {
  const result = await runHostCommand(process.cwd(), "node -e \"console.log('native-ok');process.exit(17)\"; exit $LASTEXITCODE", new AbortController().signal)
  assert.equal(result.stdout.trim(), 'native-ok')
  assert.equal(result.exitCode, 17)
})
