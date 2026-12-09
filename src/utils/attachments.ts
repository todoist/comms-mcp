import { type Attachment } from '@todoist/comms-sdk'
import { removeNullFields } from '@todoist/mcp-core'
import type { OutputAttachment } from './output-schemas.js'

export type { Attachment }

/**
 * Coerce a raw `attachments` value from the Comms API into a list of attachment
 * objects, dropping anything that doesn't carry the two fields every attachment
 * is guaranteed to have (`attachmentId` and `urlType`). Returns `undefined` when
 * nothing valid remains so callers can omit the field entirely rather than
 * emitting an empty array or a malformed entry that fails the output schema.
 *
 * The API sends `null` for fields an attachment lacks. Those are dropped here,
 * since the output schema declares them optional rather than nullable.
 *
 * Note: an attachment's `url` points at the Comms file store and currently
 * requires a browser session cookie to download — there is no OAuth-authenticated
 * attachment download endpoint on the public Comms REST API today.
 */
export function normalizeAttachments(value: unknown): OutputAttachment[] | undefined {
    if (!Array.isArray(value)) {
        return undefined
    }
    const attachments = value.filter((item): item is Attachment => {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) {
            return false
        }
        const candidate = item as Record<string, unknown>
        return typeof candidate.attachmentId === 'string' && typeof candidate.urlType === 'string'
    })
    return attachments.length > 0
        ? attachments.map((attachment) => removeNullFields(attachment) as OutputAttachment)
        : undefined
}
