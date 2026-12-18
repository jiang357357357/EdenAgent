import { z } from 'zod'
import { actorIdSchema } from './director.ts'

export const assistantTargetSchema = z.object({
  characterId: actorIdSchema.optional(), actorName: z.string().trim().min(1).max(200).optional(),
}).strict().refine(value => value.characterId !== undefined || Boolean(value.actorName), 'Provide characterId or actorName')
export type AssistantTarget = z.infer<typeof assistantTargetSchema>
