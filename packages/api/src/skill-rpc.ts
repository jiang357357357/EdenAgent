import { z } from 'zod'
import { jsonValue } from './json.ts'
import { sessionSourceChannelSchema } from './session-classification.ts'
import { skillReadSchema, skillEnableSchema, skillInspectSchema, skillPreviewInstallSchema, skillFileSchema, skillCreateSchema } from './skills.ts'
const source = z.object({ type: z.string(), uri: z.string(), ref: z.string(), subpath: z.string() })
const workspaceScope = { sessionId: z.string().uuid().optional() }
const codeTool = z.object({ name: z.string(), label: z.string(), description: z.string(), parameters: z.record(z.string(), jsonValue),
  outputSchema: z.record(z.string(), jsonValue).optional(), command: z.array(z.string()), testCommand: z.array(z.string()), timeoutSeconds: z.number().int() })
export const skillInfoSchema = z.object({
  standalone: z.boolean().optional(),
  name: z.string(), displayName: z.string(), description: z.string(), version: z.string(), content: z.string().nullable(),
  modelInvocable: z.boolean(), tools: z.array(z.string()), profiles: z.array(z.string()), permissions: z.array(z.string()), defaultPrompt: z.string(),
  channels: z.array(sessionSourceChannelSchema).optional(), scopeMismatch: z.enum(['profile', 'channel']).optional(),
  codeTools: z.array(codeTool).optional(), files: z.array(z.string()), contentHash: z.string().regex(/^[a-f0-9]{64}$/), totalBytes: z.number().int().nonnegative(),
  enabled: z.boolean(), available: z.boolean(), missingTools: z.array(z.string()), scope: z.string(), workspaceRoot: z.string(), sourceType: z.string(),
  shadowedSources: z.array(z.object({ scope: z.string(), workspaceRoot: z.string(), source })).optional(),
  toolConflicts: z.array(z.object({ name: z.string(), identities: z.array(z.string()) })).optional(),
  manifest: z.object({ source, discovered: z.boolean().optional(), workspaceRoot: z.string() }),
})
export const skillPreviewInfoSchema = skillInfoSchema.pick({ displayName: true, description: true, version: true, scope: true,
  workspaceRoot: true, tools: true, profiles: true, channels: true, modelInvocable: true, contentHash: true, totalBytes: true }).extend({
  previewID: z.string().uuid(), skillName: z.string(), source, fileCount: z.number().int(), expiresAt: z.number().int(), warnings: z.array(z.string()).optional(),
})
export type SkillInfo = z.infer<typeof skillInfoSchema>
export const skillRpcMethods = {
  'skill.catalog_status': { params: z.object(workspaceScope).strict(), result: z.object({ error: z.string().nullable(), refreshing: z.boolean(), codeToolsAvailable: z.boolean(),
    pluginIssues: z.array(z.object({ id: z.string(), message: z.string() })).optional() }) },
  'skill.refresh': { params: z.object(workspaceScope).strict(), result: z.object({ refreshed: z.literal(true) }) },
  'skill.list': { params: z.object(workspaceScope).strict(), result: z.array(skillInfoSchema) },
  'skill.read': { params: skillReadSchema.extend(workspaceScope), result: skillInfoSchema },
  'skill.inspect': { params: skillInspectSchema.extend(workspaceScope), result: skillPreviewInfoSchema },
  'skill.install_preview': { params: skillPreviewInstallSchema.extend(workspaceScope), result: skillInfoSchema },
  'skill.install': { params: skillCreateSchema.extend(workspaceScope), result: skillInfoSchema },
  'skill.enable': { params: skillEnableSchema.extend(workspaceScope), result: skillInfoSchema },
  'skill.uninstall': { params: skillReadSchema.extend(workspaceScope), result: z.object({ name: z.string(), deleted: z.boolean() }) },
  'skill.file': { params: skillFileSchema.extend(workspaceScope), result: z.object({ name: z.string(), path: z.string(), encoding: z.literal('base64'), content: z.string(), contentHash: z.string() }) },
} as const
