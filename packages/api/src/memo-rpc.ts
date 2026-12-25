import { z } from 'zod'
import { memoInfoSchema, memoCreateSchema, memoUpdateSchema, memoListSchema, memoIdSchema,
  memoNotificationListSchema, memoNotificationListResultSchema, memoNotificationIdSchema } from './memos.ts'
import { jobListSchema, jobIdSchema, jobInfoSchema, jobPageSchema, jobCursorSchema } from './jobs.ts'
import { memoPageRequestSchema, memoPageResultSchema } from './memos.ts'
export const memoRpcMethods = {
  'memo.read': { params: memoIdSchema, result: memoInfoSchema },
  'memo.notification.inbox': { params: memoNotificationListSchema, result: z.object({
    items: memoNotificationListResultSchema, unread: z.number().int().nonnegative(), through: z.number().int().nonnegative(),
  }) },
  'memo.notification.acknowledgeAll': { params: z.object({ through: z.number().int().positive() }).strict(),
    result: z.object({ changed: z.number().int().nonnegative() }) },
  'memo.list': { params: memoListSchema, result: z.array(memoInfoSchema) },
  'memo.page': { params: memoPageRequestSchema, result: memoPageResultSchema },
  'memo.create': { params: memoCreateSchema, result: memoInfoSchema },
  'memo.update': { params: memoUpdateSchema, result: memoInfoSchema },
  'memo.complete': { params: memoIdSchema, result: memoInfoSchema },
  'memo.archive': { params: memoIdSchema, result: memoInfoSchema },
  'memo.notification.list': { params: memoNotificationListSchema, result: memoNotificationListResultSchema },
  'memo.notification.acknowledge': { params: memoNotificationIdSchema, result: z.object({ id: z.uuid(), acknowledged: z.literal(true) }) },
  'job.list': { params: jobListSchema, result: z.array(jobInfoSchema) },
  'job.page': { params: jobPageSchema, result: z.object({ items: z.array(jobInfoSchema), nextCursor: jobCursorSchema.nullable() }) },
  'job.read': { params: jobIdSchema, result: jobInfoSchema },
  'job.cancel': { params: jobIdSchema, result: jobInfoSchema },
  'memo.job.resubmit': { params: jobIdSchema.extend({ expectedUpdatedAt: z.number().int().nonnegative(),
    note: z.string().trim().min(1).max(4000), confirmResubmit: z.literal(true) }), result: jobInfoSchema },
  'job.resolve': { params: jobIdSchema.extend({ expectedUpdatedAt: z.number().int().nonnegative(),
    decision: z.enum(['completed', 'cancelled']), note: z.string().trim().min(1).max(4000), confirmOutcome: z.literal(true) }), result: jobInfoSchema },
} as const
