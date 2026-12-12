import { describe, expect, it } from 'vitest'
import { fetchOlderPage } from './older-page.js'

type Item = { id: string; posted: Date }

/** Items posted at these seconds, oldest first, as the API stores them. */
function itemsAt(seconds: number[]): Item[] {
    return seconds.map((second, i) => ({ id: `item-${i}`, posted: new Date(second * 1000) }))
}

/**
 * The API: the newest `limit` items before the bound, oldest first. Comments
 * include the bound second, messages leave it out.
 */
function fakeApi(all: Item[], { inclusive }: { inclusive: boolean }) {
    const calls: Array<{ olderThan: Date | undefined; limit: number }> = []
    async function fetch({ olderThan, limit }: { olderThan: Date | undefined; limit: number }) {
        calls.push({ olderThan, limit })
        const bound = olderThan ? Math.floor(olderThan.getTime() / 1000) : Infinity
        const matching = all.filter((item) => {
            const second = item.posted.getTime() / 1000
            return inclusive ? second <= bound : second < bound
        })
        return matching.slice(Math.max(0, matching.length - limit))
    }
    return { fetch, calls }
}

async function pageAll(all: Item[], { inclusive, limit }: { inclusive: boolean; limit: number }) {
    const api = fakeApi(all, { inclusive })
    const pages: string[][] = []
    let cursor: string | undefined
    do {
        const page = await fetchOlderPage({
            toolName: 'load-thread',
            limit,
            cursor,
            olderThan: undefined,
            fetch: api.fetch,
        })
        pages.push(page.items.map((item) => item.id))
        cursor = page.cursor
        if (page.hasMore !== (cursor !== undefined)) {
            throw new Error('hasMore and cursor disagree')
        }
    } while (cursor && pages.length < 50)
    return { pages, calls: api.calls }
}

describe('fetchOlderPage', () => {
    // Several items share a second, and one shared second spans a page break.
    const all = itemsAt([10, 11, 12, 12, 12, 12, 13, 14, 14, 15, 16, 17, 17, 17, 18])

    for (const inclusive of [true, false]) {
        describe(
            inclusive
                ? 'with a bound that includes its second'
                : 'with a bound that leaves out its second',
            () => {
                for (const limit of [1, 2, 3, 4, 7, 15]) {
                    it(`returns every item exactly once at limit ${limit}`, async () => {
                        const { pages } = await pageAll(all, { inclusive, limit })

                        const returned = pages.flat()
                        expect([...returned].sort()).toEqual(all.map((item) => item.id).sort())
                        expect(new Set(returned).size).toBe(returned.length)
                    })
                }
            },
        )
    }

    it('keeps paging when more items than the slack share the second after the boundary', async () => {
        // 20 old items, one at second 29, then 8 at second 30: the first page ends at second 29,
        // and an inclusive bound returns all 8 newer items again on the next request.
        const crowded = itemsAt([
            ...Array.from({ length: 20 }, (_, i) => i + 1),
            29,
            ...Array.from({ length: 8 }, () => 30),
        ])

        const { pages } = await pageAll(crowded, { inclusive: true, limit: 9 })

        expect(pages.flat().sort()).toEqual(crowded.map((item) => item.id).sort())
    })

    it('returns pages newest first, each oldest first', async () => {
        const { pages } = await pageAll(itemsAt([1, 2, 3, 4, 5]), { inclusive: true, limit: 2 })

        expect(pages).toEqual([['item-3', 'item-4'], ['item-1', 'item-2'], ['item-0']])
    })

    it('sends no cursor and no hasMore when every item fits', async () => {
        const api = fakeApi(itemsAt([1, 2, 3]), { inclusive: true })

        const page = await fetchOlderPage({
            toolName: 'load-thread',
            limit: 3,
            cursor: undefined,
            olderThan: undefined,
            fetch: api.fetch,
        })

        expect(page).toEqual({ items: itemsAt([1, 2, 3]), hasMore: false })
    })

    it('asks for one past the limit on the first page, from olderThan', async () => {
        const api = fakeApi([], { inclusive: true })
        const olderThan = new Date('2026-01-01T00:00:00Z')

        await fetchOlderPage({
            toolName: 'load-thread',
            limit: 30,
            cursor: undefined,
            olderThan,
            fetch: api.fetch,
        })

        expect(api.calls).toEqual([{ olderThan, limit: 31 }])
    })

    it('ignores olderThan once a cursor is given', async () => {
        const all = itemsAt([1, 2, 3, 4, 5])
        const first = await fetchOlderPage({
            toolName: 'load-thread',
            limit: 2,
            cursor: undefined,
            olderThan: undefined,
            fetch: fakeApi(all, { inclusive: true }).fetch,
        })

        const second = await fetchOlderPage({
            toolName: 'load-thread',
            limit: 2,
            cursor: first.cursor,
            olderThan: new Date(1000),
            fetch: fakeApi(all, { inclusive: true }).fetch,
        })

        expect(second.items.map((item) => item.id)).toEqual(['item-1', 'item-2'])
    })

    it('rejects a cursor it did not make, naming the tool', async () => {
        await expect(
            fetchOlderPage({
                toolName: 'load-conversation',
                limit: 2,
                cursor: 'not-a-cursor',
                olderThan: undefined,
                fetch: fakeApi([], { inclusive: true }).fetch,
            }),
        ).rejects.toThrow(
            '`cursor` is not a load-conversation cursor. Pass the cursor from the previous call unchanged.',
        )
    })

    it('refuses to page past more items in one second than the API returns', async () => {
        const crowded = itemsAt(Array.from({ length: 600 }, () => 5))

        await expect(pageAll(crowded, { inclusive: true, limit: 100 })).rejects.toThrow(
            'Too many items share one second to page past. Narrow the range with olderThanDate instead.',
        )
    })
})
