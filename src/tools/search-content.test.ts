import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { z } from 'zod'
import { TEST_IDS, usersByIds } from '../utils/test-helpers.js'
import { ToolNames } from '../utils/tool-names.js'
import { searchContent } from './search-content.js'

// Mock the Comms API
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

const { SEARCH_CONTENT } = ToolNames

describe(`${SEARCH_CONTENT} tool`, () => {
    beforeEach(() => {
        vi.clearAllMocks()
        // Mock batch to return responses with .data property
        mockCommsApi.batch.mockImplementation(async (...args: readonly unknown[]) => {
            const results = []
            for (const arg of args) {
                const result = await arg
                results.push({ data: result })
            }
            return results as never
        })
    })

    describe('workspace search', () => {
        it('should search across workspace with results', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [
                    {
                        id: `thread_${TEST_IDS.THREAD_1}`,
                        type: 'thread' as const,
                        snippet: 'Test thread matching query',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        channelId: TEST_IDS.CHANNEL_1,
                        threadId: TEST_IDS.THREAD_1,
                        channelName: 'Test Channel',
                        channelColor: 1,
                        title: 'Test Thread',
                        closed: false,
                    },
                    // A comment match: still a 'thread' result, with commentId set
                    {
                        id: `thread_${TEST_IDS.THREAD_2}`,
                        type: 'thread' as const,
                        snippet: 'Test comment matching query',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        channelId: TEST_IDS.CHANNEL_1,
                        threadId: TEST_IDS.THREAD_2,
                        commentId: TEST_IDS.COMMENT_1,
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

            const result = await searchContent.execute(
                {
                    query: 'test query',
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    limit: 50,
                },
                mockCommsApi,
            )

            expect(mockCommsApi.search.search).toHaveBeenCalledWith(
                expect.objectContaining({
                    query: 'test query',
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    limit: 50,
                }),
            )

            // No query or workspace echo, no count, no result key, and an open
            // thread carries no isClosed.
            expect(result.structuredContent).toEqual({
                type: 'search_results',
                hasMore: false,
                results: [
                    {
                        type: 'thread',
                        threadId: TEST_IDS.THREAD_1,
                        channelId: TEST_IDS.CHANNEL_1,
                        channelName: 'Test Channel',
                        content: 'Test thread matching query',
                        creatorId: TEST_IDS.USER_1,
                        creatorName: 'Test User 1',
                        created: '2024-01-01T00:00:00.000Z',
                        url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_1}/`,
                    },
                    // The comment match keeps the thread as container and deep-links to the comment
                    {
                        type: 'thread',
                        threadId: TEST_IDS.THREAD_2,
                        commentId: TEST_IDS.COMMENT_1,
                        channelId: TEST_IDS.CHANNEL_1,
                        channelName: 'Test Channel',
                        content: 'Test comment matching query',
                        creatorId: TEST_IDS.USER_1,
                        creatorName: 'Test User 1',
                        created: '2024-01-01T00:00:00.000Z',
                        url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_2}/c/${TEST_IDS.COMMENT_1}`,
                    },
                ],
            })
            expect(result.structuredContent.results[0]).not.toHaveProperty('isClosed')
        })

        it('should ask the API for 30 results when no limit is given', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [],
                hasMore: false,
                isPlanRestricted: false,
            })
            const args = z
                .object(searchContent.parameters)
                .parse({ query: 'launch', workspaceId: TEST_IDS.WORKSPACE_1 })

            await searchContent.execute(args, mockCommsApi)

            expect(mockCommsApi.search.search).toHaveBeenCalledWith(
                expect.objectContaining({ limit: 30 }),
            )
        })

        it('should search with filters', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [
                    {
                        id: `thread_${TEST_IDS.THREAD_1}`,
                        type: 'thread' as const,
                        snippet: 'Filtered result',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        channelId: TEST_IDS.CHANNEL_1,
                        threadId: TEST_IDS.THREAD_1,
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

            const result = await searchContent.execute(
                {
                    query: 'filtered',
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    channelIds: [TEST_IDS.CHANNEL_1],
                    authorIds: [TEST_IDS.USER_1],
                    mentionSelf: true,
                    dateFrom: '2024-01-01',
                    dateTo: '2024-12-31',
                    limit: 25,
                },
                mockCommsApi,
            )

            expect(mockCommsApi.search.search).toHaveBeenCalledWith({
                query: 'filtered',
                workspaceId: TEST_IDS.WORKSPACE_1,
                channelIds: [TEST_IDS.CHANNEL_1],
                authorIds: [TEST_IDS.USER_1],
                mentionSelf: true,
                dateFrom: '2024-01-01',
                dateTo: '2024-12-31',
                limit: 25,
                cursor: undefined,
            })
            expect(result.structuredContent.results).toEqual([
                expect.objectContaining({
                    threadId: TEST_IDS.THREAD_1,
                    content: 'Filtered result',
                    creatorName: 'Test User 1',
                    channelName: 'Test Channel',
                }),
            ])
        })

        it('should handle pagination', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [
                    {
                        id: `conversation_${TEST_IDS.CONVERSATION_1}`,
                        type: 'conversation' as const,
                        snippet: 'Page 1 result',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        conversationId: TEST_IDS.CONVERSATION_1,
                        messageId: TEST_IDS.MESSAGE_1,
                    },
                ],
                hasMore: true,
                nextCursorMark: 'next-cursor-123',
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

            const result = await searchContent.execute(
                {
                    query: 'paginated',
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    limit: 10,
                },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.hasMore).toBe(true)
            expect(structuredContent?.cursor).toBe('next-cursor-123')
        })
    })

    describe('thread state', () => {
        it('should flag closed threads and leave unknown state unset', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [
                    {
                        id: `thread_${TEST_IDS.THREAD_1}`,
                        type: 'thread' as const,
                        snippet: 'Closed thread matching query',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        threadId: TEST_IDS.THREAD_1,
                        closed: true,
                    },
                    {
                        id: `thread_${TEST_IDS.THREAD_2}`,
                        type: 'thread' as const,
                        snippet: 'Open thread matching query',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        threadId: TEST_IDS.THREAD_2,
                        closed: false,
                    },
                    {
                        id: `thread_${TEST_IDS.THREAD_3}`,
                        type: 'thread' as const,
                        snippet: 'Thread without state',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        threadId: TEST_IDS.THREAD_3,
                    },
                ],
                hasMore: false,
                isPlanRestricted: false,
            })
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))

            const result = await searchContent.execute(
                { query: 'thread', workspaceId: TEST_IDS.WORKSPACE_1, limit: 50 },
                mockCommsApi,
            )

            const results = result.structuredContent?.results ?? []
            expect(results.map((r) => (r.type === 'thread' ? r.isClosed : null))).toEqual([
                true,
                undefined,
                undefined,
            ])
            expect(results[1]).not.toHaveProperty('isClosed')
            expect(results[2]).not.toHaveProperty('isClosed')
        })
    })

    describe('conversation results', () => {
        it('should handle conversation type results with correct URL', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [
                    {
                        id: `conversation_${TEST_IDS.CONVERSATION_1}`,
                        type: 'conversation' as const,
                        snippet: 'Conversation matching query',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        conversationId: TEST_IDS.CONVERSATION_1,
                        messageId: TEST_IDS.MESSAGE_1,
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

            const result = await searchContent.execute(
                {
                    query: 'conversation test',
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    limit: 50,
                },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.results).toHaveLength(1)
            expect(structuredContent?.results[0]).toEqual({
                type: 'conversation',
                conversationId: TEST_IDS.CONVERSATION_1,
                messageId: TEST_IDS.MESSAGE_1,
                content: 'Conversation matching query',
                creatorId: TEST_IDS.USER_1,
                creatorName: 'Test User 1',
                created: '2024-01-01T00:00:00.000Z',
                url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/msg/${TEST_IDS.CONVERSATION_1}/m/${TEST_IDS.MESSAGE_1}`,
            })
        })
    })

    describe('comment matches without a channel', () => {
        it('falls back to the thread URL instead of an invalid comment link', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [
                    {
                        id: `thread_${TEST_IDS.THREAD_1}`,
                        type: 'thread' as const,
                        snippet: 'Comment match without channel',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        threadId: TEST_IDS.THREAD_1,
                        commentId: TEST_IDS.COMMENT_1,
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

            const result = await searchContent.execute(
                {
                    query: 'test',
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    limit: 50,
                },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.results[0]).toEqual(
                expect.objectContaining({
                    commentId: TEST_IDS.COMMENT_1,
                    url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/inbox/t/${TEST_IDS.THREAD_1}/`,
                }),
            )
        })
    })

    describe('malformed results', () => {
        it('should drop results without a container id', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [
                    {
                        id: `thread_${TEST_IDS.THREAD_1}`,
                        type: 'thread' as const,
                        snippet: 'Valid result',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        channelId: TEST_IDS.CHANNEL_1,
                        threadId: TEST_IDS.THREAD_1,
                    },
                    {
                        id: 'thread_orphaned',
                        type: 'thread' as const,
                        snippet: 'Malformed result without threadId',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        threadId: null,
                    },
                    {
                        id: 'conversation_orphaned',
                        type: 'conversation' as const,
                        snippet: 'Malformed result without conversationId',
                        snippetCreatorId: TEST_IDS.USER_1,
                        snippetLastUpdated: new Date('2024-01-01T00:00:00Z'),
                        conversationId: null,
                    },
                    {
                        id: `conversation_${TEST_IDS.CONVERSATION_1}`,
                        type: 'conversation' as const,
                        snippet: 'Malformed result without messageId',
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

            const result = await searchContent.execute(
                {
                    query: 'test',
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
    })

    describe('empty results', () => {
        it('should handle no results found', async () => {
            mockCommsApi.search.search.mockResolvedValue({
                items: [],
                hasMore: false,
                isPlanRestricted: false,
            })

            const result = await searchContent.execute(
                {
                    query: 'nonexistent',
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    limit: 50,
                },
                mockCommsApi,
            )

            expect(result.structuredContent).toEqual({
                type: 'search_results',
                results: [],
                hasMore: false,
            })
            expect(mockCommsApi.workspaceUsers.getUsersByIds).not.toHaveBeenCalled()
        })
    })

    describe('error handling', () => {
        it('should propagate API errors', async () => {
            mockCommsApi.search.search.mockRejectedValue(new Error('Search API error'))

            await expect(
                searchContent.execute(
                    {
                        query: 'test',
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        limit: 50,
                    },
                    mockCommsApi,
                ),
            ).rejects.toThrow('Search API error')
        })
    })

    it('filters by one author at most, as the API does', () => {
        const schema = z.object(searchContent.parameters)
        const args = { query: 'launch', workspaceId: TEST_IDS.WORKSPACE_1 }

        expect(schema.safeParse({ ...args, authorIds: [TEST_IDS.USER_1] }).success).toBe(true)
        expect(
            schema.safeParse({ ...args, authorIds: [TEST_IDS.USER_1, TEST_IDS.USER_2] }).success,
        ).toBe(false)
    })
})
