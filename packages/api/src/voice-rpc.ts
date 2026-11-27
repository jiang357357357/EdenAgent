import { z } from 'zod'
import { voiceSynthesizeSchema, voiceSegmentsSchema, voiceCancelSchema } from './voice-speech.ts'
import { voiceRuntimeConfigSchema, gsvTtsConfigSchema, gsvSttConfigSchema, gsvDiscoverySchema, gsvSttDiscoverySchema, gsvSttTestSchema, gsvPreviewSchema } from './voice.ts'
import { gsvDiscoveryResultSchema, gsvPreviewResultSchema, gsvSttDiscoveryResultSchema, sttTestResultSchema, voiceSynthesizeResultSchema, voiceSegmentInfoSchema } from './voice-results.ts'
import { voiceCallAnswerSchema, voiceCallKeySchema, voiceCallOpenSchema, voiceCallSubmitSchema } from './voice-call.ts'
import { acceptedInputSchema } from './turn-rpc.ts'
export const voiceRpcMethods = {
  'voice.call.open': { params: voiceCallOpenSchema, result: z.object({ callId: z.string().uuid() }).strict() },
  'voice.call.answer': { params: voiceCallKeySchema, result: voiceCallAnswerSchema },
  'voice.call.submit': { params: voiceCallSubmitSchema, result: acceptedInputSchema },
  'voice.call.close': { params: voiceCallKeySchema, result: z.object({ closed: z.boolean() }).strict() },
  'voice.config.read': { params: z.object({}).strict(), result: voiceRuntimeConfigSchema },
  'voice.tts.config.update': { params: gsvTtsConfigSchema, result: voiceRuntimeConfigSchema },
  'voice.stt.config.update': { params: gsvSttConfigSchema, result: voiceRuntimeConfigSchema },
  'voice.gsv.discover': { params: gsvDiscoverySchema, result: gsvDiscoveryResultSchema },
  'voice.gsv.preview': { params: gsvPreviewSchema, result: gsvPreviewResultSchema },
  'voice.stt.discover': { params: gsvSttDiscoverySchema, result: gsvSttDiscoveryResultSchema },
  'voice.stt.test': { params: gsvSttTestSchema, result: sttTestResultSchema },
  'voice.tts.cancel': { params: voiceCancelSchema, result: z.object({ cancelled: z.boolean() }).strict() },
  'voice.tts.synthesize': { params: voiceSynthesizeSchema, result: voiceSynthesizeResultSchema },
  'voice.tts.list_segments': { params: voiceSegmentsSchema, result: z.array(voiceSegmentInfoSchema) },
} as const
