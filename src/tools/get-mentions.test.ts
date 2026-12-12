import { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { z } from 'zod'
import { TEST_IDS, usersByIds } from '../utils/test-helpers.js'
import { ToolNames } from '../utils/tool-names.js'
import { getMentions } from './get-mentions.js'

const mockCommsApi = vi.mocked(
    {
        batch: vi.fn(),
        search: {
            search: vi.fn(),
        },
        channels: {
            getChannel: vi.fn(),
        },
        workspaceUsers: {
            getUsersByIds: vi.fn(),
        },
    } as unknown as CommsApi,
    true,
)

const { GET_MENTIONS } = ToolNames

describe(`${GET_MENTIONS} tool`, () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockCommsApi.batch.mockImplementation(async (...args: readonly unknown[]) => {
            const results = []
            for (const arg of args) {
                const result = await arg
                results.push({ data: result })
            }
            return results as never
        })
    })

    it('calls search.search with mentionSelf=true and no query', async () => {
        mockCommsApi.search.search.mockResolvedValue({
            items: [],
            hasMore: false,
            isPlanRestricted: false,
        })

        await getMentions.execute(
            {
                workspaceId: TEST_IDS.WORKSPACE_1,
                limit: 50,
            },
            mockCommsApi,
        )

        const call = mockCommsApi.search.search.mock.calls[0]?.[0] as Record<string, unknown>
        expect(call).toBeDefined()
        expect(call.mentionSelf).toBe(true)
        expect(call.workspaceId).toBe(TEST_IDS.WORKSPACE_1)
        expect(call.limit).toBe(50)
        expect('query' in call).toBe(false)
    })

    it('forwards filters to search.search', async () => {
        mockCommsApi.search.search.mockResolvedValue({
            items: [],
            hasMore: false,
            isPlanRestricted: false,
        })

        await getMentions.execute(
            {
                workspaceId: TEST_IDS.WORKSPACE_1,
                channelIds: [TEST_IDS.CHANNEL_1],
                authorIds: [TEST_IDS.USER_1],
                dateFrom: '2024-01-01',
                dateTo: '2024-12-31',
                limit: 25,
                cursor: 'cursor-abc',
            },
            mockCommsApi,
        )

        expect(mockCommsApi.search.search).toHaveBeenCalledWith({
            workspaceId: TEST_IDS.WORKSPACE_1,
            mentionSelf: true,
            channelIds: [TEST_IDS.CHANNEL_1],
            authorIds: [TEST_IDS.USER_1],
            dateFrom: '2024-01-01',
            dateTo: '2024-12-31',
            limit: 25,
            cursor: 'cursor-abc',
        })
    })

    it('returns structured mentions_results with enriched names and URLs', async () => {
        mockCommsApi.search.search.mockResolvedValue({
            items: [
                {
                    id: `thread_${TEST_IDS.THREAD_1}`,
                    type: 'thread' as const,
                    snippet: 'You were mentioned here',
                    snippetCreatorId: TEST_IDS.USER_1,
                    snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                    channelId: TEST_IDS.CHANNEL_1,
                    threadId: TEST_IDS.THREAD_1,
                    title: 'Mention thread',
                    closed: false,
                },
            ],
            hasMore: false,
            isPlanRestricted: false,
        })
        mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
            usersByIds([
                {
                    id: TEST_IDS.USER_1,
                    fullName: 'Test User 1',
                    shortName: 'TU1',
                    email: 'user1@test.com',
                    userType: 'USER' as const,
                    removed: false,
                    timezone: 'UTC',
                    version: 1,
                },
            ]),
        )
        mockCommsApi.channels.getChannel.mockResolvedValue({
            id: TEST_IDS.CHANNEL_1,
            name: 'Test Channel',
            workspaceId: TEST_IDS.WORKSPACE_1,
            created: new Date(),
            archived: false,
            public: true,
            color: 0,
            creator: TEST_IDS.USER_1,
            version: 1,
        })

        const result = await getMentions.execute(
            {
                workspaceId: TEST_IDS.WORKSPACE_1,
                limit: 50,
            },
            mockCommsApi,
        )

        // No workspace echo, no count, no result key, and an open thread
        // carries no isClosed.
        expect(result.structuredContent).toEqual({
            type: 'mentions_results',
            hasMore: false,
            results: [
                {
                    type: 'thread',
                    threadId: TEST_IDS.THREAD_1,
                    channelId: TEST_IDS.CHANNEL_1,
                    channelName: 'Test Channel',
                    content: 'You were mentioned here',
                    creatorId: TEST_IDS.USER_1,
                    creatorName: 'Test User 1',
                    created: '2024-01-01T00:00:00.000Z',
                    url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_1}/`,
                },
            ],
        })
        expect(result.structuredContent.results[0]).not.toHaveProperty('isClosed')
    })

    it('asks the API for 30 results when no limit is given', async () => {
        mockCommsApi.search.search.mockResolvedValue({
            items: [],
            hasMore: false,
            isPlanRestricted: false,
        })
        const args = z.object(getMentions.parameters).parse({ workspaceId: TEST_IDS.WORKSPACE_1 })

        await getMentions.execute(args, mockCommsApi)

        expect(mockCommsApi.search.search).toHaveBeenCalledWith(
            expect.objectContaining({ limit: 30 }),
        )
    })

    it('exposes pagination cursor when hasMore is true', async () => {
        mockCommsApi.search.search.mockResolvedValue({
            items: [
                // A comment mention: still a 'thread' result, with commentId set
                {
                    id: `thread_${TEST_IDS.THREAD_1}`,
                    type: 'thread' as const,
                    snippet: 'A mention',
                    snippetCreatorId: TEST_IDS.USER_1,
                    snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                    threadId: TEST_IDS.THREAD_1,
                    channelId: TEST_IDS.CHANNEL_1,
                    commentId: TEST_IDS.COMMENT_1,
                },
            ],
            hasMore: true,
            nextCursorMark: 'next-cursor-xyz',
            isPlanRestricted: false,
        })
        mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
            usersByIds([
                {
                    id: TEST_IDS.USER_1,
                    fullName: 'Test User 1',
                    shortName: 'TU1',
                    email: 'user1@test.com',
                    userType: 'USER' as const,
                    removed: false,
                    timezone: 'UTC',
                    version: 1,
                },
            ]),
        )
        mockCommsApi.channels.getChannel.mockResolvedValue({
            id: TEST_IDS.CHANNEL_1,
            name: 'Test Channel',
            workspaceId: TEST_IDS.WORKSPACE_1,
            created: new Date(),
            archived: false,
            public: true,
            color: 0,
            creator: TEST_IDS.USER_1,
            version: 1,
        })

        const result = await getMentions.execute(
            {
                workspaceId: TEST_IDS.WORKSPACE_1,
                limit: 1,
            },
            mockCommsApi,
        )

        expect(result.structuredContent?.hasMore).toBe(true)
        expect(result.structuredContent?.cursor).toBe('next-cursor-xyz')
        expect(result.structuredContent?.results[0]).toEqual(
            expect.objectContaining({
                type: 'thread',
                threadId: TEST_IDS.THREAD_1,
                commentId: TEST_IDS.COMMENT_1,
                url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_1}/c/${TEST_IDS.COMMENT_1}`,
            }),
        )
    })

    it('drops results without a container id', async () => {
        mockCommsApi.search.search.mockResolvedValue({
            items: [
                {
                    id: `thread_${TEST_IDS.THREAD_1}`,
                    type: 'thread' as const,
                    snippet: 'Valid mention',
                    snippetCreatorId: TEST_IDS.USER_1,
                    snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                    channelId: TEST_IDS.CHANNEL_1,
                    threadId: TEST_IDS.THREAD_1,
                },
                {
                    id: 'thread_orphaned',
                    type: 'thread' as const,
                    snippet: 'Malformed mention without threadId',
                    snippetCreatorId: TEST_IDS.USER_1,
                    snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                    threadId: null,
                },
                {
                    id: 'conversation_orphaned',
                    type: 'conversation' as const,
                    snippet: 'Malformed mention without conversationId',
                    snippetCreatorId: TEST_IDS.USER_1,
                    snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                    conversationId: null,
                },
                {
                    id: `conversation_${TEST_IDS.CONVERSATION_1}`,
                    type: 'conversation' as const,
                    snippet: 'Malformed mention without messageId',
                    snippetCreatorId: TEST_IDS.USER_1,
                    snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                    conversationId: TEST_IDS.CONVERSATION_1,
                    messageId: null,
                },
            ],
            hasMore: false,
            isPlanRestricted: false,
        })
        mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
            usersByIds([
                {
                    id: TEST_IDS.USER_1,
                    fullName: 'Test User 1',
                    shortName: 'TU1',
                    email: 'user1@test.com',
                    userType: 'USER' as const,
                    removed: false,
                    timezone: 'UTC',
                    version: 1,
                },
            ]),
        )
        mockCommsApi.channels.getChannel.mockResolvedValue({
            id: TEST_IDS.CHANNEL_1,
            name: 'Test Channel',
            workspaceId: TEST_IDS.WORKSPACE_1,
            created: new Date(),
            archived: false,
            public: true,
            color: 0,
            creator: TEST_IDS.USER_1,
            version: 1,
        })

        const result = await getMentions.execute(
            {
                workspaceId: TEST_IDS.WORKSPACE_1,
                limit: 50,
            },
            mockCommsApi,
        )

        const { structuredContent } = result
        expect(structuredContent?.results).toHaveLength(1)
        expect(structuredContent?.results[0]).toEqual(
            expect.objectContaining({ threadId: TEST_IDS.THREAD_1 }),
        )
    })

    it('flags a mention in a closed thread', async () => {
        mockCommsApi.search.search.mockResolvedValue({
            items: [
                {
                    id: `thread_${TEST_IDS.THREAD_1}`,
                    type: 'thread' as const,
                    snippet: 'You were mentioned here',
                    snippetCreatorId: TEST_IDS.USER_1,
                    snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                    threadId: TEST_IDS.THREAD_1,
                    closed: true,
                },
            ],
            hasMore: false,
            isPlanRestricted: false,
        })
        mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))

        const result = await getMentions.execute(
            { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50 },
            mockCommsApi,
        )

        expect(result.structuredContent?.results).toEqual([
            expect.objectContaining({ threadId: TEST_IDS.THREAD_1, isClosed: true }),
        ])
    })

    it('handles no results found', async () => {
        mockCommsApi.search.search.mockResolvedValue({
            items: [],
            hasMore: false,
            isPlanRestricted: false,
        })

        const result = await getMentions.execute(
            {
                workspaceId: TEST_IDS.WORKSPACE_1,
                limit: 50,
            },
            mockCommsApi,
        )

        expect(result.structuredContent).toEqual({
            type: 'mentions_results',
            results: [],
            hasMore: false,
        })
    })

    it('propagates API errors', async () => {
        mockCommsApi.search.search.mockRejectedValue(new Error('Search API error'))

        await expect(
            getMentions.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    limit: 50,
                },
                mockCommsApi,
            ),
        ).rejects.toThrow('Search API error')
    })

    it('filters by one author at most, as the API does', () => {
        const schema = z.object(getMentions.parameters)
        const args = { workspaceId: TEST_IDS.WORKSPACE_1 }

        expect(schema.safeParse({ ...args, authorIds: [TEST_IDS.USER_1] }).success).toBe(true)
        expect(
            schema.safeParse({ ...args, authorIds: [TEST_IDS.USER_1, TEST_IDS.USER_2] }).success,
        ).toBe(false)
    })

    it('sends the author and whole UTC days in the form the search API filters by', async () => {
        const requests: URL[] = []
        const api = new CommsApi('test-token', {
            customFetch: async (url) => {
                requests.push(new URL(url))
                const body = { items: [], has_more: false }
                return {
                    ok: true,
                    status: 200,
                    statusText: 'OK',
                    headers: {},
                    text: async () => JSON.stringify(body),
                    json: async () => body,
                }
            },
        })

        await getMentions.execute(
            {
                workspaceId: TEST_IDS.WORKSPACE_1,
                authorIds: [TEST_IDS.USER_1],
                dateFrom: '2026-12-01',
                dateTo: '2026-12-01',
                limit: 50,
            },
            api,
        )

        expect(Object.fromEntries(requests[0]?.searchParams ?? [])).toMatchObject({
            mention_self: 'true',
            from_user_id: String(TEST_IDS.USER_1),
            after_ts: String(Date.UTC(2026, 11, 1) / 1000),
            before_ts: String(Date.UTC(2026, 11, 2) / 1000 - 1),
        })
    })
})
