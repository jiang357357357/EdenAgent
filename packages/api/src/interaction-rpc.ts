import { z } from 'zod'
import { commandExecutionSetSchema, commandExecutionInfoSchema } from './command-execution.ts'
import { terminalGetSchema, terminalSetSchema, terminalInfoSchema } from './terminal-environment.ts'
import { permissionModeInfoSchema } from './permission-mode.ts'
import { jsonValue } from './json.ts'
import { permissionListSchema, permissionResolveSchema, permissionRequestIdSchema } from './plugins.ts'
import { questionItemSchema, questionListSchema, questionResolveSchema, questionIdSchema } from './questions.ts'
import { workspaceSwitchSchema, workspacePathSchema, sessionIdSchema } from './rpc.ts'

export const permissionRequestSchema = z.object({
  id: z.string().uuid(), sessionId: z.string().uuid(), turnId: z.string().uuid(),
  operationId: z.string(), capability: z.string(), resource: z.string(), state: z.string(),
  details: jsonValue, request: jsonValue, createdAt: z.number().int(),
})
export const questionRequestSchema = z.object({
  id: z.string().uuid(), sessionId: z.string().uuid(), turnId: z.string().uuid(),
  state: z.string(), questions: z.array(questionItemSchema), createdAt: z.number().int(),
  toolCallId: z.string().min(1).optional(),
})
const workspaceInfoSchema = z.object({
  name: z.string(), path: z.string(),
  status: z.enum(['ready', 'missing', 'inaccessible', 'invalid', 'unselected']),
  kind: z.enum(['managed', 'external', 'none']), defaultPath: z.string().nullable(), error: z.string().nullable(),
})
const workspaceSelectionSchema = z.object({
  currentPath: z.string(), pendingPath: z.null(), pendingSessionId: z.null(), requestedAt: z.null(), updatedAt: z.number().int(),
})
const workspaceDirectorySchema = z.object({ root: z.string(), path: z.string(), entries: z.array(z.object({
  name: z.string(), path: z.string(), type: z.enum(['directory', 'file']),
})) })
const workspaceFileSchema = z.object({
  name: z.string(), path: z.string(), size: z.number().int().nonnegative(), binary: z.boolean(),
  truncated: z.boolean(), content: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  utf8Bom: z.boolean().optional(),
  requiresConfirmation: z.literal(true).optional(),
})
const workspaceRevisionSchema = z.string().regex(/^[a-f0-9]{64}$/)
const workspaceOffsetSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
const workspacePageParams = workspacePathSchema.extend({ offset: workspaceOffsetSchema, revision: workspaceRevisionSchema.optional() })
  .refine(value => value.offset === 0 || value.revision !== undefined, { message: 'A later file page requires the original revision' })
const workspacePageSchema = z.object({
  content: z.string(), binary: z.boolean(), offset: workspaceOffsetSchema, nextOffset: workspaceOffsetSchema.nullable(),
  size: workspaceOffsetSchema, revision: workspaceRevisionSchema,
})
export const interactionRpcMethods = {
  'command.execution.get': { params: z.object({}).strict(), result: commandExecutionInfoSchema },
  'command.execution.set': { params: commandExecutionSetSchema, result: commandExecutionInfoSchema },
  'command.terminal.get': { params: terminalGetSchema, result: terminalInfoSchema },
  'command.terminal.set': { params: terminalSetSchema, result: terminalInfoSchema },
  'permission.memory.get': { params: z.object({}).strict(), result: z.object({ enabled: z.boolean() }).strict() },
  'permission.memory.set': { params: z.object({ enabled: z.boolean() }).strict(), result: z.object({ enabled: z.boolean() }).strict() },
  'permission.mode.get': { params: z.object({}).strict(), result: permissionModeInfoSchema },
  'permission.mode.set': { params: permissionModeInfoSchema, result: permissionModeInfoSchema },
  'permission.list': { params: permissionListSchema, result: z.array(permissionRequestSchema) },
  'permission.resolve': { params: permissionResolveSchema, result: permissionRequestSchema },
  'permission.grant.revoke': { params: permissionRequestIdSchema, result: z.object({ revoked: z.literal(true) }) },
  'question.list': { params: questionListSchema, result: z.array(questionRequestSchema) },
  'question.resolve': { params: questionResolveSchema, result: questionRequestSchema },
  'question.reject': { params: questionIdSchema, result: questionRequestSchema },
  'workspace.info': { params: sessionIdSchema, result: workspaceInfoSchema },
  'workspace.switch': { params: workspaceSwitchSchema, result: workspaceSelectionSchema },
  'workspace.useDefault': { params: sessionIdSchema, result: workspaceSelectionSchema },
  'workspace.list': { params: workspacePathSchema, result: workspaceDirectorySchema },
  'workspace.resolveLink': { params: workspacePathSchema, result: z.object({
    root: z.string(), path: z.string(), name: z.string(), type: z.enum(['file', 'directory']),
    binary: z.boolean(), size: z.number().int().nonnegative().nullable(),
  }) },
  'workspace.read': { params: workspacePathSchema.extend({ promptIfLarge: z.literal(true).optional() }), result: workspaceFileSchema },
  'workspace.read.page': { params: workspacePageParams, result: workspacePageSchema },
  'workspace.save': { params: workspacePathSchema.extend({ content: z.string().max(1024 * 1024), revision: workspaceRevisionSchema }),
    result: z.object({ revision: workspaceRevisionSchema }) },
} as const
