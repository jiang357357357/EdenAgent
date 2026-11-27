import { z } from 'zod'

const uid = z.string().regex(/^\d{1,40}$/)
export const douyinQuerySchema = z.object({ action: z.enum(['context', 'contacts', 'groups', 'conversations', 'messages', 'media', 'media_status',
  'browser_status', 'video_feed', 'comments', 'operations', 'operation_status']), kind: z.enum(['private', 'group', 'stranger']).optional(),
  targetId: uid.optional(), before: z.number().int().positive().optional(), id: z.uuid().optional(),
  workId: uid.optional(), count: z.number().int().min(1).max(30).optional() }).strict()
  .refine(value => value.action !== 'comments' || Boolean(value.workId), '读取评论需要 workId')
export const douyinExecuteSchema = z.object({ action: z.enum(['send_message', 'sync_history', 'download_media', 'open_browser', 'close_browser',
  'browse_video', 'like_video', 'favorite_video', 'share_video', 'comment_video', 'download_video']), kind: z.enum(['private', 'group', 'stranger']).optional(), targetId: uid.optional(),
  format: z.enum(['text', 'image', 'audio-file', 'video', 'file', 'share']).optional(), text: z.string().max(4000).optional(),
  assetId: z.uuid().optional(), coverAssetId: z.uuid().optional(), workId: uid.optional(),
  browseAction: z.enum(['feed', 'next', 'open', 'play', 'pause']).optional(), cursor: z.string().max(128).optional(),
  count: z.number().int().min(1).max(100).optional(), enabled: z.boolean().optional() }).strict()
  .refine(value => !['like_video', 'favorite_video', 'share_video'].includes(value.action) || Boolean(value.workId), '操作作品需要 workId')
export const douyinFileSchema = z.object({ path: z.string().min(1).max(4096), filename: z.string().min(1).max(180).optional(),
  format: z.enum(['image', 'audio-file', 'video', 'file']).default('file'), kind: z.enum(['private', 'group']).optional(), targetId: uid.optional() }).strict()
export const douyinBlobSchema = z.object({ blobId: z.uuid(), filename: z.string().min(1).max(180).optional(),
  format: z.enum(['image', 'audio-file', 'video', 'file']).optional(), kind: z.enum(['private', 'group']).optional(), targetId: uid.optional() }).strict()
