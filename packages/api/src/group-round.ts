import { z } from 'zod'

const count = z.number().nonnegative()
const usage = z.object({
  input: count, output: count, cache: count.optional(),
  character: count.optional(), system: count.optional(), history: count.optional(), skills: count.optional(), tools: count.optional(),
})
export const groupRound = z.object({
  id: z.string(), number: count, total: count, text: z.string(), elapsed: count,
  state: z.enum(['running','completed','failed','interrupted']),
  members: z.array(z.object({
    id: z.string(), name: z.string(), avatar: z.string().optional(), model: z.string().optional(), limit: count.optional(),
  })),
  events: z.array(z.object({
    id: z.string(), at: count, kind: z.enum(['checking','decision','speaking','usage','finished','error']),
    decision: z.string().optional(), trigger: z.string().optional(), raw: z.string().optional(),
    seconds: count.optional(), usage: usage.optional(), fallback: z.boolean().optional(),
  })),
})
export type GroupRound = z.infer<typeof groupRound>
