import { monFetch } from './transport.ts'
import { fetchMonAudio } from './audio.ts'
import { jsonValue, modelEndpointSchema } from '@eden/api'
import type { JsonValue } from '@eden/api'
import { readMonHttpError } from './http-error.ts'
import type { MonCredentials } from './credentials.ts'
export { MonHttpError } from './http-error.ts'
export type { MonCredentials } from './credentials.ts'

export class MonClient {
  private readonly base: URL
  private readonly token: string

  constructor(baseUrl: string, token: string, private readonly credentials?: MonCredentials) {
    this.base = new URL(`${modelEndpointSchema.parse(baseUrl).replace(/\/+$/, '')}/`)
    if (!token.trim() || /[\r\n]/.test(token)) throw new Error('Mon authentication token is invalid')
    this.token = token.trim()
  }

  async get(endpoint: string, signal?: AbortSignal, projection?: 'model' | 'model-catalog'): Promise<JsonValue> {
    return this.request('GET', endpoint, undefined, signal, undefined, projection)
  }

  async characterMemory(character: number, body: JsonValue, signal: AbortSignal, assertCurrent: () => void) {
    if (!Number.isSafeInteger(character) || character < 1) throw new Error('Invalid character ID')
    signal.throwIfAborted()
    assertCurrent()
    return this.post('/api/memories/bank/' + character + '/', body, signal)
  }

  async getCollection(endpoint: string, signal?: AbortSignal): Promise<JsonValue[]> {
    const items: JsonValue[] = []
    const visited = new Set<string>()
    let current: URL | undefined = this.endpointUrl(endpoint)
    while (current) {
      if (visited.size >= 100 || visited.has(current.href)) throw new Error('Mon pagination limit or cycle detected')
      visited.add(current.href)
      const page = await this.get(current.href.slice(this.base.href.length), signal)
      if (Array.isArray(page)) { items.push(...page); current = undefined }
      else {
        if (!page || typeof page !== 'object' || !Array.isArray(page.results)) throw new Error('Invalid Mon collection response')
        items.push(...page.results)
        if (page.next == null) current = undefined
        else {
          if (typeof page.next !== 'string') throw new Error('Invalid Mon pagination URL')
          const next: URL = new URL(page.next, current)
          this.assertBase(next)
          current = this.endpointUrl(next.href.slice(this.base.href.length))
        }
      }
      if (items.length > 10000) throw new Error('Mon collection exceeds 10000 entries')
    }
    return items
  }

  /** Caller must own authorization and a durable intent before invoking a mutation. */
  async patch(endpoint: string, body: JsonValue, signal?: AbortSignal, projection?: 'model'): Promise<JsonValue> {
    return this.request('PATCH', endpoint, body, signal, undefined, projection)
  }

  async put(endpoint: string, body: JsonValue, signal?: AbortSignal): Promise<JsonValue> {
    return this.request('PUT', endpoint, body, signal)
  }

  async post(endpoint: string, body: JsonValue, signal?: AbortSignal, timeoutMs = 30000): Promise<JsonValue> {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 360000) throw new Error('Invalid Mon request timeout')
    return this.request('POST', endpoint, body, signal, timeoutMs)
  }

  async postMultipart(endpoint: string, body: FormData, signal?: AbortSignal): Promise<JsonValue> {
    return this.request('POST', endpoint, body, signal)
  }

  async delete(endpoint: string, signal?: AbortSignal): Promise<JsonValue> {
    return this.request('DELETE', endpoint, undefined, signal)
  }

  realtimeSttUrl(): string {
    const url = new URL('ws/stt/realtime/', this.base)
    url.protocol = this.base.protocol === 'https:' ? 'wss:' : 'ws:'
    url.searchParams.set('token', this.token.replace(/^(Token|Bearer) /, ''))
    return url.href
  }

  async fetchAudio(source: string, signal?: AbortSignal) {
    const token = await this.credentials?.token(signal) ?? this.token
    return fetchMonAudio(this.base, token, source, signal, this.credentials)
  }

  async freshRealtimeSttUrl(signal?: AbortSignal) {
    const token = await this.credentials?.token(signal) ?? this.token
    return new MonClient(this.base.href, token).realtimeSttUrl()
  }

  private endpointUrl(endpoint: string): URL {
    const pathname = endpoint.split('?')[0]!
    if (!/^\/?api\/[a-zA-Z0-9_/%.-]+$/.test(pathname) || pathname.includes('..') || /%2f|%5c|%2e/i.test(pathname)) throw new Error('Invalid Mon API path')
    const url = new URL(endpoint.replace(/^\//, ''), this.base)
    this.assertBase(url)
    return url
  }

  private assertBase(url: URL): void {
    if (url.origin !== this.base.origin || !url.pathname.startsWith(this.base.pathname) || url.username || url.password || url.hash) throw new Error('Mon API path escaped its configured base')
  }

  protected async request(method: string, endpoint: string, body?: JsonValue | FormData, signal?: AbortSignal, timeoutMs = 30000,
    projection?: 'model' | 'model-catalog'): Promise<JsonValue> {
    const url = this.endpointUrl(endpoint)
    const token = await this.credentials?.token(signal) ?? this.token
    const send = (token: string) => monFetch(url, {
      method, redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
      headers: { Authorization: `Token ${token}`, Accept: 'application/json', ...(projection ? { 'X-Eden-Projection': projection } : {}),
        ...(body === undefined || body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }),
    })
    let response = await send(token)
    // Core authentication runs before endpoint side effects. Only a confirmed 401 is replayed once.
    if (response.status === 401 && this.credentials) {
      await response.body?.cancel()
      response = await send(await this.credentials.token(signal, token))
    }
    if (!response.ok) {
      throw await readMonHttpError(response, url.pathname)
    }
    if (response.status === 204) { await response.body?.cancel(); return null }
    const reader = response.body?.getReader()
    if (!reader) throw new Error('Mon returned an empty response body')
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > 8 * 1024 * 1024) throw new Error('Mon response exceeds 8 MiB')
        chunks.push(value)
      }
      return jsonValue.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
    } finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
  }
}
