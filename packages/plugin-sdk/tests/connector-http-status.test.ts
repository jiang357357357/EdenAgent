import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { bridgeHttp } from '../src/connector/http-transport.ts'

test('HTTP bridge errors retain status for diagnostics without exposing the response body', async () => {
  const socket = process.platform === 'win32' ? `\\\\.\\pipe\\eden-connector-${randomUUID()}` : path.join(os.tmpdir(), `eden-${randomUUID()}.sock`)
  const previous = process.env.EDEN_CONNECTOR_NETWORK_SOCKET
  const server = createServer(connection => connection.once('data', () => connection.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 12\r\nConnection: close\r\n\r\nSECRET-TOKEN')))
  server.listen(socket); await once(server, 'listening')
  process.env.EDEN_CONNECTOR_NETWORK_SOCKET = socket
  try {
    await assert.rejects(bridgeHttp(new URL('http://127.0.0.1:40096/v1/status'), 'GET', {}, AbortSignal.timeout(3000)), error => {
      assert.equal((error as { statusCode?: number }).statusCode, 403)
      assert.equal((error as { code?: string }).code, 'CONNECTOR_HTTP_REJECTED')
      assert.equal(String(error).includes('SECRET'), false); return true
    })
  } finally {
    if (previous === undefined) delete process.env.EDEN_CONNECTOR_NETWORK_SOCKET
    else process.env.EDEN_CONNECTOR_NETWORK_SOCKET = previous
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
