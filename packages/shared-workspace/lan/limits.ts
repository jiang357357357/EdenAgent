import { MAX_FILE_BYTES } from '../client/contracts.ts'

// File content and the encrypted JSON each use base64url (4/3 expansion per layer).
export const maximumEnvelopeBytes = 2 * MAX_FILE_BYTES
export const rpcTimeoutMs = 30_000
export const fileTransferTimeoutMs = 90_000
