import { z } from 'zod'

const empty = z.object({}).strict()
const hardware = z.object({
  id: z.number().int().positive(),
  esp_device_id: z.string(),
  esp_device_name: z.string(),
  esp_model: z.string(),
  status_display: z.string().optional(),
  esp_status: z.string(),
  esp_last_seen: z.string().nullish(),
  esp_firmware_version: z.string().nullish(),
  esp_protocol_version: z.number().nullish(),
  esp_capabilities: z.array(z.string()).nullish(),
  current_assistant_name: z.string().nullish(),
  device_type_display: z.string().optional(),
  owner_name: z.string().nullish(),
  owner: z.number().nullish(),
  created_at: z.string().optional(),
})
const phone = z.object({
  id: z.uuid(),
  device_name: z.string(),
  paired_at: z.string(),
  expires_at: z.string(),
})
const relay = z.object({
  configured: z.boolean(),
  enabled: z.boolean(),
  origin: z.string(),
  configuredOrigin: z.string().optional(),
  phase: z.enum(['disabled', 'connecting', 'ready', 'error']),
  message: z.string(),
})
const invite = z.object({
  id: z.uuid(),
  expires_at: z.string(),
  code: z.string().regex(/^[\w-]{43}$/),
  server: z.url(),
})
const confirmed = z.literal(true)
export const deviceRpcMethods = {
  'devices.hardware.list': { params: empty, result: z.array(hardware) },
  'devices.hardware.claim': {
    params: z
      .object({
        code: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/),
      })
      .strict(),
    result: hardware,
  },
  'devices.hardware.create': {
    params: z
      .object({
        esp_device_id: z
          .string()
          .trim()
          .regex(/^(?:[a-f\d]{12}|[a-f\d]{2}(?::[a-f\d]{2}){5}|[a-f\d]{2}(?:-[a-f\d]{2}){5})$/i),
        esp_device_name: z.string().trim().min(1).max(100),
        esp_device_type: z.enum(['voice_assistant', 'smart_speaker', 'iot_device', 'audio_device']),
        esp_model: z.enum(['s3', 'p4']),
      })
      .strict(),
    result: hardware.extend({ provisioning_secret: z.string().min(1) }),
  },
  'devices.hardware.unclaim': {
    params: z.object({ id: z.number().int().positive(), confirm: confirmed }).strict(),
    result: z.null(),
  },
  'devices.phone.list': { params: empty, result: z.object({ devices: z.array(phone) }) },
  'devices.phone.invite': {
    params: z.object({ origin: z.string().max(512), custom: z.boolean().optional() }).strict(),
    result: invite,
  },
  'devices.phone.revoke': { params: z.object({ id: z.uuid(), confirm: confirmed }).strict(), result: z.null() },
  'devices.relay.read': { params: empty, result: relay },
  'devices.relay.set': { params: z.object({ enabled: z.boolean(), confirm: confirmed }).strict(), result: relay },
}
