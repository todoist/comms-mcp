import { z } from 'zod'

/**
 * Pages back through comments or messages. The API returns the newest ones that
 * match, oldest first, and bounds them to the second. It includes the bound
 * second for comments and leaves it out for messages, so each page asks up to
 * the end of the oldest second reached and drops what is newer or already
 * returned at that second.
 */
type OlderBoundary = {
    /** The oldest second the previous page reached, in epoch seconds. */
    second: number
    seenIds: string[]
}

type Posted = { id: string; posted: Date }

// The most items the API returns in one request.
const MAX_PAGE_SIZE = 500

// Room for items in the second after the bound, which an inclusive bound also returns.
const NEWER_SLACK = 5

const OlderCursorSchema = z.object({
    second: z.number().int().nonnegative(),
    seenIds: z.array(z.string().min(1)).min(1),
})

function toSecond(date: Date): number {
    return Math.floor(date.getTime() / 1000)
}

function encodeOlderCursor(boundary: OlderBoundary): string {
    return Buffer.from(JSON.stringify(boundary)).toString('base64url')
}

function decodeOlderCursor(cursor: string, toolName: string): OlderBoundary {
    const invalid = `\`cursor\` is not a ${toolName} cursor. Pass the cursor from the previous call unchanged.`
    let decoded: unknown
    try {
        decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    } catch {
        throw new Error(invalid)
    }
    const parsed = OlderCursorSchema.safeParse(decoded)
    if (!parsed.success) {
        throw new Error(invalid)
    }
    return parsed.data
}

/**
 * The boundary after a page: its oldest second, and every item returned at that
 * second. When the page stayed in the previous boundary's second, the items
 * seen there before are carried over too.
 */
function boundaryAfter(items: Posted[], previous: OlderBoundary | undefined): OlderBoundary {
    const oldest = items[0]
    if (!oldest) {
        throw new Error('A page with more to follow returned no items.')
    }
    const second = toSecond(oldest.posted)
    const atSecond = items.filter((item) => toSecond(item.posted) === second).map((i) => i.id)
    const carried = previous?.second === second ? previous.seenIds : []
    return { second, seenIds: [...new Set([...carried, ...atSecond])] }
}

/**
 * One page of the newest items older than the cursor (or than olderThan on the
 * first page), oldest first. `fetch` gets the bound and how many to ask for.
 */
async function fetchOlderPage<T extends Posted>({
    toolName,
    limit,
    cursor,
    olderThan,
    fetch,
}: {
    toolName: string
    limit: number
    cursor: string | undefined
    olderThan: Date | undefined
    fetch: (args: { olderThan: Date | undefined; limit: number }) => Promise<T[]>
}): Promise<{ items: T[]; hasMore: boolean; cursor?: string }> {
    const boundary = cursor === undefined ? undefined : decodeOlderCursor(cursor, toolName)
    const seen = new Set(boundary?.seenIds)
    // One past the page says whether more match.
    let requested = limit + 1 + (boundary ? seen.size + NEWER_SLACK : 0)
    for (;;) {
        if (requested > MAX_PAGE_SIZE) {
            throw new Error(
                'Too many items share one second to page past. Narrow the range with olderThanDate instead.',
            )
        }
        const rows = await fetch({
            olderThan: boundary ? new Date((boundary.second + 1) * 1000) : olderThan,
            limit: requested,
        })
        const fresh = boundary
            ? rows.filter((row) => toSecond(row.posted) <= boundary.second && !seen.has(row.id))
            : rows
        const dropped = rows.length - fresh.length
        // A full response whose dropped rows left no room for the one past the page
        // may hide older items: ask again with room for every row it dropped.
        const roomForAll = limit + 1 + dropped
        if (
            dropped === 0 ||
            fresh.length > limit ||
            rows.length < requested ||
            !(roomForAll > requested)
        ) {
            return pageOf(fresh, limit, boundary)
        }
        requested = roomForAll
    }
}

function pageOf<T extends Posted>(
    fresh: T[],
    limit: number,
    boundary: OlderBoundary | undefined,
): { items: T[]; hasMore: boolean; cursor?: string } {
    const hasMore = fresh.length > limit
    const items = hasMore ? fresh.slice(fresh.length - limit) : fresh
    return {
        items,
        hasMore,
        ...(hasMore ? { cursor: encodeOlderCursor(boundaryAfter(items, boundary)) } : {}),
    }
}

export { fetchOlderPage }
