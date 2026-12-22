import { z } from 'zod'
import { replyLengthSchema } from './ui-preferences.ts'

const uid = z.string().regex(/^\d{1,40}$/)
export const DOUYIN_IMAGE_MAX_BYTES = 8 * 1024 * 1024
export const DOUYIN_TURN_MAX_JSON_BYTES = 12 * 1024 * 1024
export const DOUYIN_VIDEO_MAX_BYTES = 64 * 1024 * 1024
export const DOUYIN_GALLERY_MAX_IMAGES = 20
export const DOUYIN_GALLERY_MAX_BYTES = 32 * 1024 * 1024
export const douyinGalleryImageSchema = z.object({ asset_id: z.uuid(), filename: z.string().min(1).max(180).regex(/^[^\x00-\x1f\x7f/\\]+$/),
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']), byte_length: z.number().int().positive().max(DOUYIN_IMAGE_MAX_BYTES),
  sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
export const douyinGallerySchema = z.object({ images: z.array(douyinGalleryImageSchema).min(1).max(DOUYIN_GALLERY_MAX_IMAGES),
  total_count: z.number().int().positive().max(DOUYIN_GALLERY_MAX_IMAGES) }).strict()
  .refine(value => value.total_count === value.images.length, '抖音图集必须包含全部图片')
  .refine(value => value.images.reduce((sum, image) => sum + image.byte_length, 0) <= DOUYIN_GALLERY_MAX_BYTES, '抖音图集不能超过 32 MiB')
  .refine(value => new Set(value.images.map(image => image.asset_id)).size === value.images.length, '抖音图集不能重复引用同一个素材')
export const douyinVideoSchema = z.object({ asset_id: z.uuid(), filename: z.string().min(1).max(180),
  mime: z.enum(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska']),
  byte_length: z.number().int().positive().max(DOUYIN_VIDEO_MAX_BYTES), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict()
export const douyinImageSchema = z.object({ mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  data: z.string().min(4).max(4 * Math.ceil(DOUYIN_IMAGE_MAX_BYTES / 3)) }).strict()
export const douyinChannelIdentitySchema = z.object({ user_id: z.string().min(1), account_id: uid,
  binding_id: z.uuid(), character_id: z.number().int().positive() }).strict()
export const douyinTurnSchema = douyinChannelIdentitySchema.extend({ schema_version: z.literal('douyin-turn.v2'),
  peer: z.object({ name: z.string().max(200).optional(), avatarUrl: z.string().max(2048).optional() }).strict().optional(),
  kind: z.enum(['private', 'group', 'stranger']), target_id: uid, sender_id: uid,
  message_id: z.string().min(1).max(128), text: z.string().trim().min(1).max(4000), image: douyinImageSchema.optional(),
  reply_length: replyLengthSchema.optional(), video: douyinVideoSchema.optional(), gallery: douyinGallerySchema.optional() }).strict()
  .refine(value => [value.image, value.video, value.gallery].filter(Boolean).length <= 1, '一条抖音消息只能包含图片、图集或视频之一')
export const douyinStatusSchema = z.object({ user_id: z.string().min(1), account_id: uid,
  kind: z.enum(['private', 'group', 'stranger']), target_id: uid, input_id: z.uuid() }).strict()
export type DouyinTurn = z.infer<typeof douyinTurnSchema>
export interface DouyinStatus {
  status: string
  text?: string
  waiting?: boolean
  progress?: { id: string; text: string }
}
export const douyinInteractionsSchema = z.object({ user_id: z.string().min(1), account_id: uid, binding_id: z.uuid() }).strict()
export const douyinRespondSchema = douyinInteractionsSchema.extend({ session_id: z.uuid(), id: z.uuid(),
  kind: z.enum(['permission', 'question']), allowed: z.boolean().optional(),
  answers: z.array(z.array(z.string().trim().min(1).max(4000)).max(13)).min(1).max(3).optional() }).strict()
