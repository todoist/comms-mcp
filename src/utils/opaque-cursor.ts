import { z } from 'zod'

// The cursors that paged tools hand back: base64url JSON naming the tool that
// issued them and the arguments that shaped the list, so a cursor can't page
// another tool's list or a different one of its own.

const CursorEnvelopeSchema = z.object({ tool: z.string(), filters: z.string() })

export function encodeOpaqueCursor(
    tool: string,
    filters: Record<string, unknown>,
    payload: Record<string, unknown>,
): string {
    return Buffer.from(
        JSON.stringify({ tool, filters: JSON.stringify(filters), ...payload }),
    ).toString('base64url')
}

/** Decodes a cursor from `encodeOpaqueCursor`, or throws a message the model can act on. */
export function decodeOpaqueCursor<Payload extends z.ZodRawShape>(
    cursor: string,
    {
        tool,
        filters,
        payload,
    }: { tool: string; filters: Record<string, unknown>; payload: Payload },
): z.infer<z.ZodObject<Payload>> {
    const message = `\`cursor\` is not a ${tool} cursor. Pass the cursor from the previous page unchanged.`
    let decoded: unknown
    try {
        decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    } catch {
        throw new Error(message)
    }
    const envelope = CursorEnvelopeSchema.safeParse(decoded)
    const body = z.object(payload).safeParse(decoded)
    if (!envelope.success || !body.success || envelope.data.tool !== tool) {
        throw new Error(message)
    }
    if (envelope.data.filters !== JSON.stringify(filters)) {
        throw new Error(
            '`cursor` came from a call with other arguments. Pass the same arguments with it, or leave cursor out to start again.',
        )
    }
    return body.data
}
