import { z } from "zod"
export const replyLengthSchema = z.enum(["short", "medium", "long"])
const replyCharacter = z.object({ characterId: z.string().trim().min(1).max(100) }).strict()
const replyLength = z.object({ length: replyLengthSchema }).strict()
const preferences = z.object({ autoScrollEnabled: z.boolean() }).strict()
const background = z
  .object({
    opacity: z.number().min(0).max(100),
    blur: z.number().min(0).max(30),
    imageBlobId: z.uuid().nullable().default(null),
  })
  .strict()
export const baseThemeSchema = z.enum([
  "night", "cream", "peach", "sage", "lavender", "sky", "pink", "teal", "white", "gray", "navy", "forest",
])
export type BaseTheme = z.infer<typeof baseThemeSchema>
export const accentThemeSchema = z.enum(["mist", "blue", "mint", "rose", "amber", "graphite"])
export type AccentTheme = z.infer<typeof accentThemeSchema>
export const messageStyleSchema = z.enum(["standard", "terminal", "reading"])
export type MessageStyle = z.infer<typeof messageStyleSchema>
export const DEFAULT_PANEL_OPACITY = 85
export const DEFAULT_APPEARANCE = {
  baseTheme: "gray", accentTheme: "graphite", backgroundMode: "wallpaper",
  keywordHighlight: true, messageStyle: "standard", chatFontScale: 100, componentFontScale: 100, panelOpacity: DEFAULT_PANEL_OPACITY,
} as const
export const panelOpacitySchema = z.number().int().min(0).max(100).default(DEFAULT_PANEL_OPACITY)
const appearance = z
  .object({
    baseTheme: baseThemeSchema.default(DEFAULT_APPEARANCE.baseTheme),
    backgroundMode: z.enum(["theme", "wallpaper"]).default(DEFAULT_APPEARANCE.backgroundMode),
    accentTheme: accentThemeSchema.default(DEFAULT_APPEARANCE.accentTheme),
    keywordHighlight: z.boolean().default(DEFAULT_APPEARANCE.keywordHighlight),
    messageStyle: messageStyleSchema.default(DEFAULT_APPEARANCE.messageStyle),
    chatFontScale: z.number().int().min(80).max(140),
    componentFontScale: z.number().int().min(80).max(140),
    panelOpacity: panelOpacitySchema,
  })
  .strict()
export const uiPreferenceRpcMethods = {
  "ui.reply_length.get": { params: replyCharacter, result: replyLength },
  "ui.reply_length.update": { params: replyCharacter.extend({ length: replyLengthSchema }), result: replyLength },
  "ui.appearance.get": { params: z.object({}).strict(), result: appearance },
  "ui.appearance.update": { params: appearance, result: appearance },
  "ui.background.get": { params: z.object({}).strict(), result: background },
  "ui.background.update": { params: background, result: background },
  "ui.preferences.get": { params: z.object({}).strict(), result: preferences },
  "ui.preferences.update": { params: preferences, result: preferences },
} as const
