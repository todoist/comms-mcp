import { pageByOffset } from './offset-page.js'

const items = ['a', 'b', 'c', 'd', 'e']

describe('pageByOffset', () => {
    it('returns the first page with a cursor when more items remain', () => {
        const page = pageByOffset(items, { limit: 2, tool: 'list-things' })

        expect(page.items).toEqual(['a', 'b'])
        expect(page.hasMore).toBe(true)
        expect(page.cursor).toEqual(expect.any(String))
    })

    it('walks every item once, page by page', () => {
        const seen: string[] = []
        let cursor: string | undefined
        do {
            const page = pageByOffset(items, { limit: 2, cursor, tool: 'list-things' })
            seen.push(...page.items)
            cursor = page.cursor
        } while (cursor)

        expect(seen).toEqual(items)
    })

    it('leaves out the cursor on the last page', () => {
        const page = pageByOffset(items, { limit: 5, tool: 'list-things' })

        expect(page).toEqual({ items, hasMore: false, total: items.length })
    })

    it('counts every item, not just the page', () => {
        expect(pageByOffset(items, { limit: 2, tool: 'list-things' }).total).toBe(items.length)
    })

    it('rejects a cursor it did not issue, naming the tool', () => {
        expect(() =>
            pageByOffset(items, { limit: 2, cursor: 'nope', tool: 'list-things' }),
        ).toThrow(
            '`cursor` is not a list-things cursor. Pass the cursor from the previous page unchanged.',
        )
    })

    it('rejects a cursor issued for other filters', () => {
        const { cursor } = pageByOffset(items, {
            limit: 2,
            tool: 'list-things',
            filters: { searchText: 'a' },
        })

        expect(() =>
            pageByOffset(items, {
                limit: 2,
                cursor,
                tool: 'list-things',
                filters: { searchText: 'b' },
            }),
        ).toThrow(
            '`cursor` came from a call with other arguments. Pass the same arguments with it, or leave cursor out to start again.',
        )
    })

    it("rejects another tool's cursor", () => {
        const { cursor } = pageByOffset(items, { limit: 2, tool: 'list-others' })

        expect(() => pageByOffset(items, { limit: 2, cursor, tool: 'list-things' })).toThrow(
            '`cursor` is not a list-things cursor. Pass the cursor from the previous page unchanged.',
        )
    })
})
