import { z } from 'zod'

const id = z.string().uuid()
export const browserAddressSchema = z.string().max(4096).url().refine(value => {
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
  } catch { return false }
}, { message: '只支持不含登录凭据的 HTTP(S) 地址' })

export const sharedBrowserTabSchema = z.object({
  tabId: id, sessionId: id, site: browserAddressSchema, url: browserAddressSchema, title: z.string().max(500),
  revision: z.number().int().nonnegative(),
}).strict().refine(tab => URL.parse(tab.url)?.origin === tab.site, { message: '网页地址与共享站点不匹配' })

const ref = z.string().min(1).max(128)
export const browserHostOperationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('open'), url: browserAddressSchema }).strict(),
  z.object({ kind: z.literal('navigate'), tabId: id, url: browserAddressSchema }).strict(),
  z.object({ kind: z.literal('snapshot'), tabId: id }).strict(),
  z.object({ kind: z.literal('screenshot'), tabId: id }).strict(),
  z.object({ kind: z.literal('click'), tabId: id, ref }).strict(),
  z.object({ kind: z.literal('fill'), tabId: id, ref, text: z.string().max(4000) }).strict(),
  z.object({ kind: z.literal('scroll'), tabId: id, pixels: z.number().int().min(-3000).max(3000) }).strict(),
])

const browserHostResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ok'), tabId: id.optional() }).strict(),
  z.object({ kind: z.literal('snapshot'), text: z.string().max(24000),
    elements: z.array(z.object({ ref, role: z.string().max(80), name: z.string().max(180) }).strict()).max(60) }).strict(),
  z.object({ kind: z.literal('image'), data: z.string().min(1).max(1_270_000).regex(/^[a-z\d+/]+={0,2}$/i) }).strict(),
  z.object({ kind: z.literal('error'), message: z.string().max(500) }).strict(),
])

const update = z.object({ sessionId: id.nullable(), tabs: z.array(sharedBrowserTabSchema).max(32) }).strict()
const reply = z.object({ requestId: id, result: browserHostResultSchema }).strict()
const ack = z.object({ accepted: z.boolean() }).strict()
export const browserHostRpcMethods = {
  'browser.host.update': { params: update, result: ack.extend({ shared: z.array(id).max(32) }) },
  'browser.host.reply': { params: reply, result: ack },
} as const

export type SharedBrowserTab = z.infer<typeof sharedBrowserTabSchema>
export type BrowserHostOperation = z.infer<typeof browserHostOperationSchema>
export type BrowserHostResult = z.infer<typeof browserHostResultSchema>
export type BrowserHostUpdate = z.infer<typeof update>
export type BrowserHostReply = z.infer<typeof reply>
