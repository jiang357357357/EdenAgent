import { z } from 'zod'
import { mediaListSchema, mediaResolveSchema, mediaRequestInfoSchema } from './media.ts'
import { desktopReminderListSchema, desktopReminderIdSchema, desktopReminderSchema } from './notifications.ts'
const seq = z.number().int().positive()
export const mediaRpcMethods = {
  'inbox.list': { params: z.object({ before: seq.optional(), filter: z.enum(['all','session','memo','desktop']).default('all'), countOnly: z.boolean().optional() }),
    result: z.object({ unread: z.number().int(), through: z.number().int(), more: z.boolean(), items: z.array(z.object({
      seq, kind: z.enum(['desktop','memo','session']), title: z.string(), body: z.string(), createdAt: z.number(),
      read: z.boolean(), sessionId: z.string().nullable(),
    })) }) },
  'inbox.read': { params: z.union([z.object({ seq }).strict(), z.object({ through: seq }).strict()]), result: z.object({ changed: z.number() }) },
  'media.list': { params: mediaListSchema, result: z.array(mediaRequestInfoSchema) },
  'media.resolve': { params: mediaResolveSchema, result: mediaRequestInfoSchema },
  'desktop.reminder.reply': {
    params: desktopReminderIdSchema.extend({ requestId: z.uuid(), text: z.string().trim().min(1).max(4000), sessionId: z.uuid().optional() }),
    result: z.object({ sessionId: z.uuid(), turnId: z.uuid() }),
  },
  'desktop.reminder.progress': {
    params: desktopReminderIdSchema.extend({ requestId: z.uuid(), sessionId: z.uuid(), turnId: z.uuid() }),
    result: z.object({ text: z.string(), state: z.enum(['queued','running','completed','interrupted','cancelled']) }),
  },
  'desktop.reminder.list': { params: desktopReminderListSchema, result: z.array(desktopReminderSchema) },
  'desktop.reminder.displayed': { params: desktopReminderIdSchema, result: desktopReminderSchema },
  'desktop.reminder.close': { params: desktopReminderIdSchema, result: desktopReminderSchema },
} as const
