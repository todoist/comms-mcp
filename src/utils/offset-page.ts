import { z } from 'zod'
import { decodeOpaqueCursor, encodeOpaqueCursor } from './opaque-cursor.js'

// Pages a list the API returns whole (workspace users, channels), so a large
// workspace doesn't cost the model every item in one call. The cursor is an
// opaque offset into the same list.

type OffsetPage<T> = { items: T[]; hasMore: boolean; cursor?: string; total: number }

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
    const offset = cursor
        ? decodeOpaqueCursor(cursor, {
              tool,
              filters,
              payload: { offset: z.number().int().min(0) },
          }).offset
        : 0
    const end = offset + limit
    const hasMore = end < items.length
    return {
        items: items.slice(offset, end),
        hasMore,
        ...(hasMore ? { cursor: encodeOpaqueCursor(tool, filters, { offset: end }) } : {}),
        total: items.length,
    }
}
