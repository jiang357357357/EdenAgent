import { z } from 'zod'

const projectSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  path: z.string(),
  createdAt: z.number().int(),
})
const projectIdSchema = projectSchema.shape.id.nullable()

export const projectRpcMethods = {
  'project.list': { params: z.object({}).strict(), result: z.array(projectSchema) },
  'project.create': {
    params: z.object({ name: z.string().trim().min(1).max(128), path: z.string().trim().min(1).max(4096) }).strict(),
    result: projectSchema,
  },
  'project.move_session': {
    params: z.object({ sessionId: z.string().uuid(), expectedProjectId: projectIdSchema, projectId: projectIdSchema }).strict(),
    result: z.object({
      sessionId: z.string().uuid(), projectId: projectIdSchema, projectRevision: z.string().regex(/^\d+$/),
      previousPath: z.string(), currentPath: z.string(), changed: z.boolean(),
    }),
  },
} as const
