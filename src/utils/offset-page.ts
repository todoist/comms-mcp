import { z } from 'zod'

// Pages a list the API returns whole (workspace users, channels), so a large
// workspace doesn't cost the model every item in one call. The cursor is an
// opaque offset into the same list.

// `filters` holds the arguments that shape the list, so a cursor can't page a different list.
const OffsetCursorSchema = z.object({
    tool: z.string(),
    filters: z.string(),
    offset: z.number().int().min(0),
})

type OffsetPage<T> = { items: T[]; hasMore: boolean; cursor?: string; total: number }

function encodeCursor(tool: string, filters: string, offset: number): string {
    return Buffer.from(JSON.stringify({ tool, filters, offset })).toString('base64url')
}

function decodeCursor(cursor: string, tool: string, filters: string): number {
    const message = `\`cursor\` is not a ${tool} cursor. Pass the cursor from the previous page unchanged.`
    let decoded: unknown
    try {
        decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    } catch {
        throw new Error(message)
    }
    const parsed = OffsetCursorSchema.safeParse(decoded)
    // A cursor from another tool's list would point into the wrong list.
    if (!parsed.success || parsed.data.tool !== tool) {
        throw new Error(message)
    }
    if (parsed.data.filters !== filters) {
        throw new Error(
            '`cursor` came from a call with other arguments. Pass the same arguments with it, or leave cursor out to start again.',
        )
    }
    return parsed.data.offset
}

/**
 * Returns one page of `items`, starting where `cursor` points, with a cursor for the next page
 * when more items remain.
 */
export function pageByOffset<T>(
    items: readonly T[],
    {
        limit,
        cursor,
        tool,
        filters = {},
    }: { limit: number; cursor?: string; tool: string; filters?: Record<string, unknown> },
): OffsetPage<T> {
    const filterKey = JSON.stringify(filters)
    const offset = cursor ? decodeCursor(cursor, tool, filterKey) : 0
    const end = offset + limit
    const hasMore = end < items.length
    return {
        items: items.slice(offset, end),
        hasMore,
        ...(hasMore ? { cursor: encodeCursor(tool, filterKey, end) } : {}),
        total: items.length,
    }
}
