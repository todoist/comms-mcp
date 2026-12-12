import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { z } from 'zod'
import { createMockConversation, TEST_IDS, usersByIds } from '../utils/test-helpers.js'
import { ToolNames } from '../utils/tool-names.js'
import { fetchInbox } from './fetch-inbox.js'
import { getUsers } from './get-users.js'

// Mock the Comms API
const mockCommsApi = vi.mocked(
    {
        inbox: {
            getInbox: vi.fn(),
        },
        threads: {
            getUnread: vi.fn(),
        },
        conversations: {
            getUnread: vi.fn(),
            getConversation: vi.fn(),
        },
        channels: {
            getChannel: vi.fn(),
        },
        workspaceUsers: {
            getUsersByIds: vi.fn(),
            getWorkspaceUsers: vi.fn(),
        },
    } as unknown as CommsApi,
    true,
)

const { FETCH_INBOX } = ToolNames

function makeInboxThread(overrides: Partial<Record<string, unknown>> = {}) {
    return {
        id: TEST_IDS.THREAD_1,
        title: 'Test Thread',
        content: 'Thread content',
        creator: TEST_IDS.USER_1,
        channelId: TEST_IDS.CHANNEL_1,
        workspaceId: TEST_IDS.WORKSPACE_1,
        commentCount: 0,
        lastUpdated: new Date(),
        posted: new Date(),
        snippet: 'snippet',
        snippetCreator: TEST_IDS.USER_1,
        isSaved: false,
        pinned: false,
        isArchived: false,
        inInbox: true,
        closed: false,
        url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_1}/`,
        ...overrides,
    }
}

function makeChannel(overrides: Partial<Record<string, unknown>> = {}) {
    return {
        id: TEST_IDS.CHANNEL_1,
        name: 'Test Channel',
        workspaceId: TEST_IDS.WORKSPACE_1,
        created: new Date(),
        archived: false,
        public: true,
        color: 0,
        creator: TEST_IDS.USER_1,
        version: 1,
        ...overrides,
    }
}

describe(`${FETCH_INBOX} tool`, () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    describe('fetching inbox successfully', () => {
        it('should fetch inbox with threads', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([
                makeInboxThread({ id: TEST_IDS.THREAD_1, title: 'Test Thread 1', commentCount: 3 }),
                makeInboxThread({
                    id: TEST_IDS.THREAD_2,
                    title: 'Test Thread 2',
                    creator: TEST_IDS.USER_2,
                    snippetCreator: TEST_IDS.USER_2,
                    isSaved: true,
                    url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_2}/`,
                }),
            ])
            mockCommsApi.threads.getUnread.mockResolvedValue({
                data: [
                    {
                        threadId: TEST_IDS.THREAD_1,
                        channelId: TEST_IDS.CHANNEL_1,
                        objIndex: 100,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            expect(mockCommsApi.inbox.getInbox).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                newerThan: undefined,
                olderThan: undefined,
                excludeThreadIds: undefined,
                limit: 51,
                archiveFilter: 'active',
                onlyUnread: undefined,
            })
            expect(mockCommsApi.threads.getUnread).toHaveBeenCalledWith(TEST_IDS.WORKSPACE_1)
            expect(mockCommsApi.conversations.getUnread).toHaveBeenCalledWith(TEST_IDS.WORKSPACE_1)
            expect(mockCommsApi.channels.getChannel).toHaveBeenCalledWith(TEST_IDS.CHANNEL_1)
            // Two threads share a channel — verify we hit `getChannel` once,
            // not per-thread, so the inbox stays cheap as it scales.
            expect(mockCommsApi.channels.getChannel).toHaveBeenCalledTimes(1)

            // False flags, counts and the workspace echo are left out.
            expect(result.structuredContent).toEqual({
                type: 'inbox_data',
                threads: [
                    {
                        id: TEST_IDS.THREAD_1,
                        title: 'Test Thread 1',
                        channelId: TEST_IDS.CHANNEL_1,
                        channelName: 'Test Channel',
                        creator: TEST_IDS.USER_1,
                        isUnread: true,
                        threadUrl: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_1}/`,
                    },
                    {
                        id: TEST_IDS.THREAD_2,
                        title: 'Test Thread 2',
                        channelId: TEST_IDS.CHANNEL_1,
                        channelName: 'Test Channel',
                        creator: TEST_IDS.USER_2,
                        isStarred: true,
                        threadUrl: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_2}/`,
                    },
                ],
                conversations: [],
            })
        })

        it('should ask the API for 30 items, and one more to tell if more remain, when no limit is given', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
            const args = z
                .object(fetchInbox.parameters)
                .parse({ workspaceId: TEST_IDS.WORKSPACE_1 })

            await fetchInbox.execute(args, mockCommsApi)

            expect(mockCommsApi.inbox.getInbox).toHaveBeenCalledWith(
                expect.objectContaining({ limit: 31 }),
            )
        })

        it('should default the limit when execute is called without the schema', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })

            // npm run tool and library callers pass arguments without the schema's default.
            await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 } as Parameters<typeof fetchInbox.execute>[0],
                mockCommsApi,
            )

            expect(mockCommsApi.inbox.getInbox).toHaveBeenCalledWith(
                expect.objectContaining({ limit: 31 }),
            )
        })

        it('should ask the API for unread threads only when requested', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([
                makeInboxThread({ id: TEST_IDS.THREAD_1, title: 'Unread Thread' }),
            ])
            mockCommsApi.threads.getUnread.mockResolvedValue({
                data: [
                    {
                        threadId: TEST_IDS.THREAD_1,
                        channelId: TEST_IDS.CHANNEL_1,
                        objIndex: 100,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: true },
                mockCommsApi,
            )

            expect(mockCommsApi.inbox.getInbox).toHaveBeenCalledWith(
                expect.objectContaining({ onlyUnread: true }),
            )
            expect(result.structuredContent.threads).toEqual([
                expect.objectContaining({ id: TEST_IDS.THREAD_1, isUnread: true }),
            ])
        })

        it('should handle empty inbox', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            expect(result.structuredContent).toEqual({
                type: 'inbox_data',
                threads: [],
                conversations: [],
            })
        })

        it('should filter by date range', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })

            const result = await fetchInbox.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    sinceDate: '2024-01-01',
                    untilDate: '2024-01-31',
                    limit: 50,
                    onlyUnread: false,
                },
                mockCommsApi,
            )

            expect(mockCommsApi.inbox.getInbox).toHaveBeenCalledWith(
                expect.objectContaining({
                    newerThan: expect.any(Date),
                    olderThan: expect.any(Date),
                }),
            )
            expect(result.structuredContent.threads).toEqual([])
        })

        it('should fetch inbox with unread conversations', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({
                data: [
                    {
                        conversationId: TEST_IDS.CONVERSATION_1,
                        objIndex: 5,
                        directMention: false,
                    },
                    {
                        conversationId: TEST_IDS.CONVERSATION_2,
                        objIndex: 3,
                        directMention: true,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getConversation.mockImplementation((id: string) => {
                if (id === TEST_IDS.CONVERSATION_1) {
                    return Promise.resolve({
                        id: TEST_IDS.CONVERSATION_1,
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        userIds: [TEST_IDS.USER_1, TEST_IDS.USER_2],
                        messageCount: 10,
                        lastObjIndex: 5,
                        snippet: 'Latest message',
                        snippetCreators: [TEST_IDS.USER_2],
                        lastActive: new Date(),
                        archived: false,
                        created: new Date(),
                        creator: TEST_IDS.USER_1,
                        url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/msg/${TEST_IDS.CONVERSATION_1}/`,
                    }) as never
                }
                return Promise.resolve({
                    id: TEST_IDS.CONVERSATION_2,
                    title: 'Project Discussion',
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    userIds: [TEST_IDS.USER_1, TEST_IDS.USER_3],
                    messageCount: 3,
                    lastObjIndex: 3,
                    snippet: 'Project update',
                    snippetCreators: [TEST_IDS.USER_3],
                    lastActive: new Date(),
                    archived: false,
                    created: new Date(),
                    creator: TEST_IDS.USER_1,
                    url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/msg/${TEST_IDS.CONVERSATION_2}/`,
                }) as never
            })
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    {
                        id: TEST_IDS.USER_1,
                        fullName: 'Alice',
                        shortName: 'Alice',
                        timezone: 'UTC',
                        removed: false,
                        userType: 'USER' as const,
                        version: 1,
                    },
                    {
                        id: TEST_IDS.USER_2,
                        fullName: 'Bob',
                        shortName: 'Bob',
                        timezone: 'UTC',
                        removed: false,
                        userType: 'USER' as const,
                        version: 1,
                    },
                    {
                        id: TEST_IDS.USER_3,
                        fullName: 'Charlie',
                        shortName: 'Charlie',
                        timezone: 'UTC',
                        removed: false,
                        userType: 'USER' as const,
                        version: 1,
                    },
                ]),
            )

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.conversations).toHaveLength(2)
            const { conversations } = structuredContent || {}
            if (conversations?.[0] && conversations[1]) {
                expect(conversations[0].id).toBe(TEST_IDS.CONVERSATION_1)
                expect(conversations[0].participantNames).toEqual(['Alice', 'Bob'])
                expect(conversations[0]).not.toHaveProperty('isUnread')
                expect(conversations[0].conversationUrl).toContain('comms.todoist.com')
                expect(conversations[1].title).toBe('Project Discussion')
            }
        })

        it('should keep the inbox when a participant cannot be resolved', async () => {
            const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({
                data: [
                    {
                        conversationId: TEST_IDS.CONVERSATION_1,
                        objIndex: 5,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getConversation.mockResolvedValue({
                id: TEST_IDS.CONVERSATION_1,
                workspaceId: TEST_IDS.WORKSPACE_1,
                userIds: [TEST_IDS.USER_1, TEST_IDS.USER_2],
                messageCount: 10,
                lastObjIndex: 5,
                snippet: 'Latest message',
                snippetCreators: [TEST_IDS.USER_2],
                lastActive: new Date(),
                archived: false,
                created: new Date(),
                creator: TEST_IDS.USER_1,
                url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/msg/${TEST_IDS.CONVERSATION_1}/`,
            } as never)
            // The second participant has left the workspace and can no longer be read.
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    {
                        id: TEST_IDS.USER_1,
                        fullName: 'Alice',
                        shortName: 'Alice',
                        timezone: 'UTC',
                        removed: false,
                        userType: 'USER' as const,
                        version: 1,
                    },
                ]),
            )

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            const { conversations } = result.structuredContent || {}
            expect(conversations).toHaveLength(1)
            expect(conversations?.[0]?.participantNames).toEqual(['Alice'])

            // A dropped participant must leave an operational trace, reported once
            // for the batch rather than once per participant.
            expect(consoleErrorSpy).toHaveBeenCalledTimes(1)
            expect(consoleErrorSpy).toHaveBeenCalledWith(
                expect.stringContaining('failed to resolve conversation participant'),
                expect.objectContaining({ failed: 1, of: 2, sample: [TEST_IDS.USER_2] }),
            )
            consoleErrorSpy.mockRestore()
        })

        it('should fall back to the conversation id when every participant lookup fails', async () => {
            const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({
                data: [
                    {
                        conversationId: TEST_IDS.CONVERSATION_1,
                        objIndex: 5,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getConversation.mockResolvedValue({
                id: TEST_IDS.CONVERSATION_1,
                workspaceId: TEST_IDS.WORKSPACE_1,
                userIds: [TEST_IDS.USER_1, TEST_IDS.USER_2],
                messageCount: 10,
                lastObjIndex: 5,
                snippet: 'Latest message',
                snippetCreators: [TEST_IDS.USER_2],
                lastActive: new Date(),
                archived: false,
                created: new Date(),
                creator: TEST_IDS.USER_1,
                url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/msg/${TEST_IDS.CONVERSATION_1}/`,
            } as never)
            mockCommsApi.workspaceUsers.getUsersByIds.mockRejectedValue(
                new Error('User not found') as never,
            )

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            // No dangling `DM with ` when nobody could be resolved.
            const { conversations } = result.structuredContent || {}
            expect(conversations?.[0]?.title).toBe(`Conversation ${TEST_IDS.CONVERSATION_1}`)
            expect(conversations?.[0]?.participantNames).toEqual([])

            consoleErrorSpy.mockRestore()
        })

        it('should surface a restricted participant by name', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({
                data: [
                    {
                        conversationId: TEST_IDS.CONVERSATION_1,
                        objIndex: 5,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getConversation.mockResolvedValue({
                id: TEST_IDS.CONVERSATION_1,
                workspaceId: TEST_IDS.WORKSPACE_1,
                userIds: [TEST_IDS.USER_1],
                messageCount: 1,
                lastObjIndex: 1,
                snippet: 'Latest message',
                snippetCreators: [TEST_IDS.USER_1],
                lastActive: new Date(),
                archived: false,
                created: new Date(),
                creator: TEST_IDS.USER_1,
                url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/msg/${TEST_IDS.CONVERSATION_1}/`,
            } as never)
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    {
                        id: TEST_IDS.USER_1,
                        fullName: 'Alex',
                        firstName: 'Alex',
                        shortName: 'Alex',
                        removed: true,
                        restricted: true as const,
                        setupPending: false,
                        version: 0,
                    },
                ]),
            )

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            const { conversations } = result.structuredContent || {}
            expect(conversations?.[0]?.participantNames).toEqual(['Alex'])
        })

        it('should not display conversations when none are unread', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([makeInboxThread()])
            mockCommsApi.threads.getUnread.mockResolvedValue({
                data: [
                    {
                        threadId: TEST_IDS.THREAD_1,
                        channelId: TEST_IDS.CHANNEL_1,
                        objIndex: 1,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            expect(mockCommsApi.conversations.getConversation).not.toHaveBeenCalled()

            const { structuredContent } = result
            expect(structuredContent?.conversations).toHaveLength(0)
        })

        describe('archiveFilter', () => {
            function createThread({
                id,
                title,
                creator,
                isArchived,
            }: {
                id: string
                title: string
                creator: number
                isArchived: boolean
            }) {
                return makeInboxThread({
                    id,
                    title,
                    content: `${title} content`,
                    creator,
                    snippet: `${title} snippet`,
                    snippetCreator: creator,
                    isArchived,
                    commentCount: 1,
                    url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${id}/`,
                })
            }

            function mockArchiveFilterInbox(threads: Array<ReturnType<typeof createThread>>) {
                mockCommsApi.inbox.getInbox.mockResolvedValue(threads)
                mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
                mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
                mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            }

            it('should default to active threads', async () => {
                mockArchiveFilterInbox([
                    createThread({
                        id: TEST_IDS.THREAD_1,
                        title: 'Active Thread',
                        creator: TEST_IDS.USER_1,
                        isArchived: false,
                    }),
                ])

                const result = await fetchInbox.execute(
                    { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                    mockCommsApi,
                )

                expect(mockCommsApi.inbox.getInbox).toHaveBeenCalledWith(
                    expect.objectContaining({ archiveFilter: 'active' }),
                )
                expect(result.structuredContent.threads).toEqual([
                    expect.objectContaining({ id: TEST_IDS.THREAD_1, title: 'Active Thread' }),
                ])
                expect(result.structuredContent.threads[0]).not.toHaveProperty('isArchived')
            })

            it('should return archived threads when requested', async () => {
                mockArchiveFilterInbox([
                    createThread({
                        id: TEST_IDS.THREAD_2,
                        title: 'Archived Thread',
                        creator: TEST_IDS.USER_2,
                        isArchived: true,
                    }),
                ])

                const result = await fetchInbox.execute(
                    {
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        limit: 50,
                        onlyUnread: false,
                        archiveFilter: 'archived',
                    },
                    mockCommsApi,
                )

                expect(mockCommsApi.inbox.getInbox).toHaveBeenCalledWith(
                    expect.objectContaining({ archiveFilter: 'archived' }),
                )
                expect(result.structuredContent.threads).toEqual([
                    expect.objectContaining({
                        id: TEST_IDS.THREAD_2,
                        title: 'Archived Thread',
                        isArchived: true,
                    }),
                ])
            })

            it('should return active and archived threads when requested', async () => {
                mockArchiveFilterInbox([
                    createThread({
                        id: TEST_IDS.THREAD_1,
                        title: 'Active Thread',
                        creator: TEST_IDS.USER_1,
                        isArchived: false,
                    }),
                    createThread({
                        id: TEST_IDS.THREAD_2,
                        title: 'Archived Thread',
                        creator: TEST_IDS.USER_2,
                        isArchived: true,
                    }),
                ])

                const result = await fetchInbox.execute(
                    {
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        limit: 50,
                        onlyUnread: false,
                        archiveFilter: 'all',
                    },
                    mockCommsApi,
                )

                expect(mockCommsApi.inbox.getInbox).toHaveBeenCalledWith(
                    expect.objectContaining({ archiveFilter: 'all' }),
                )
                expect(result.structuredContent.threads).toEqual([
                    expect.objectContaining({ id: TEST_IDS.THREAD_1, title: 'Active Thread' }),
                    expect.objectContaining({
                        id: TEST_IDS.THREAD_2,
                        title: 'Archived Thread',
                        isArchived: true,
                    }),
                ])
                expect(result.structuredContent.threads[0]).not.toHaveProperty('isArchived')
            })
        })
    })

    describe('unread items', () => {
        it('should list each unread thread once, without its body', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([
                makeInboxThread({
                    id: TEST_IDS.THREAD_1,
                    content: 'The full opening post of the thread',
                    snippet: 'The latest comment snippet',
                }),
            ])
            mockCommsApi.threads.getUnread.mockResolvedValue({
                data: [
                    {
                        threadId: TEST_IDS.THREAD_1,
                        channelId: TEST_IDS.CHANNEL_1,
                        objIndex: 1,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            const structured = result.structuredContent
            expect(structured).not.toHaveProperty('unreadThreads')
            expect(structured).not.toHaveProperty('unreadConversations')
            expect(structured.threads).toEqual([
                expect.objectContaining({ id: TEST_IDS.THREAD_1, isUnread: true }),
            ])
            const json = JSON.stringify(structured)
            expect(json).not.toContain('The full opening post of the thread')
            expect(json).not.toContain('The latest comment snippet')
        })

        it('should flag unread threads and conversations that mention the user directly', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([
                makeInboxThread({ id: TEST_IDS.THREAD_1 }),
                makeInboxThread({ id: TEST_IDS.THREAD_2 }),
            ])
            mockCommsApi.threads.getUnread.mockResolvedValue({
                data: [
                    {
                        threadId: TEST_IDS.THREAD_1,
                        channelId: TEST_IDS.CHANNEL_1,
                        objIndex: 1,
                        directMention: true,
                    },
                    {
                        threadId: TEST_IDS.THREAD_2,
                        channelId: TEST_IDS.CHANNEL_1,
                        objIndex: 1,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getUnread.mockResolvedValue({
                data: [
                    { conversationId: TEST_IDS.CONVERSATION_1, objIndex: 1, directMention: true },
                    { conversationId: TEST_IDS.CONVERSATION_2, objIndex: 1, directMention: false },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getConversation.mockImplementation((id: string) =>
                Promise.resolve(createMockConversation({ id })),
            )
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds(
                    [TEST_IDS.USER_1, TEST_IDS.USER_2].map((id) => ({
                        id,
                        fullName: `User ${id}`,
                        shortName: `User ${id}`,
                        timezone: 'UTC',
                        removed: false,
                        userType: 'USER' as const,
                    })),
                ),
            )
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            const { threads, conversations } = result.structuredContent
            expect(threads[0]).toEqual(
                expect.objectContaining({ id: TEST_IDS.THREAD_1, directMention: true }),
            )
            expect(threads[1]).not.toHaveProperty('directMention')
            expect(conversations[0]).toEqual(
                expect.objectContaining({ id: TEST_IDS.CONVERSATION_1, directMention: true }),
            )
            expect(conversations[1]).not.toHaveProperty('directMention')
        })
    })

    describe('paging', () => {
        // Answers getInbox the way the API does: newest first, `olderThan` inclusive
        // and in whole seconds, `excludeThreadIds` applied before `limit`.
        function serveInbox(all: ReturnType<typeof makeInboxThread>[]) {
            const second = (date: Date) => Math.floor(date.getTime() / 1000)
            mockCommsApi.inbox.getInbox.mockImplementation((async (args: {
                olderThan?: Date
                excludeThreadIds?: string[]
                limit?: number
            }) => {
                const olderThan = args.olderThan
                return all
                    .filter((t) => !olderThan || second(t.lastUpdated as Date) <= second(olderThan))
                    .filter((t) => !args.excludeThreadIds?.includes(t.id as string))
                    .slice(0, args.limit)
            }) as never)
        }

        function thread(index: number, lastUpdated: string) {
            return makeInboxThread({
                id: `thread-${index}`,
                title: `Thread ${index}`,
                lastUpdated: new Date(lastUpdated),
            })
        }

        beforeEach(() => {
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
        })

        it('should return limit threads with a cursor when more remain', async () => {
            serveInbox([
                thread(1, '2026-12-03T10:00:00Z'),
                thread(2, '2026-12-02T10:00:00Z'),
                thread(3, '2026-12-01T10:00:00Z'),
            ])

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 2, onlyUnread: false },
                mockCommsApi,
            )

            expect(result.structuredContent.threads.map((t) => t.id)).toEqual([
                'thread-1',
                'thread-2',
            ])
            expect(result.structuredContent.hasMore).toBe(true)
            expect(result.structuredContent.cursor).toEqual(expect.any(String))
        })

        it('should leave out hasMore and cursor on the last page', async () => {
            serveInbox([thread(1, '2026-12-03T10:00:00Z'), thread(2, '2026-12-02T10:00:00Z')])

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 2, onlyUnread: false },
                mockCommsApi,
            )

            expect(result.structuredContent).not.toHaveProperty('hasMore')
            expect(result.structuredContent).not.toHaveProperty('cursor')
        })

        it('should walk every thread once, even when several share a second across pages', async () => {
            serveInbox([
                thread(1, '2026-12-03T10:00:00Z'),
                thread(2, '2026-12-02T10:00:00.100Z'),
                thread(3, '2026-12-02T10:00:00.200Z'),
                thread(4, '2026-12-02T10:00:00.300Z'),
                thread(5, '2026-12-02T10:00:00.400Z'),
                thread(6, '2026-12-01T10:00:00Z'),
            ])

            const seen: string[] = []
            let cursor: string | undefined
            let pages = 0
            for (;;) {
                // A cursor that never moves on would page forever: fail instead.
                if (pages === 10) throw new Error(`Still paging after 10 pages: ${seen.join(', ')}`)
                const result = await fetchInbox.execute(
                    { workspaceId: TEST_IDS.WORKSPACE_1, limit: 2, onlyUnread: false, cursor },
                    mockCommsApi,
                )
                pages++
                seen.push(...result.structuredContent.threads.map((t) => t.id))
                expect(result.structuredContent.hasMore).toBe(
                    result.structuredContent.cursor ? true : undefined,
                )
                cursor = result.structuredContent.cursor
                if (!cursor) break
            }

            expect(seen).toEqual([1, 2, 3, 4, 5, 6].map((i) => `thread-${i}`))
            expect(pages).toBe(3)
        })

        it('should keep sinceDate and the unread filter on later pages', async () => {
            serveInbox([thread(1, '2026-12-03T10:00:00Z'), thread(2, '2026-12-02T10:00:00Z')])
            const first = await fetchInbox.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    sinceDate: '2026-11-01',
                    limit: 1,
                    onlyUnread: true,
                },
                mockCommsApi,
            )

            await fetchInbox.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    sinceDate: '2026-11-01',
                    limit: 1,
                    onlyUnread: true,
                    cursor: first.structuredContent.cursor,
                },
                mockCommsApi,
            )

            expect(mockCommsApi.inbox.getInbox).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    newerThan: new Date('2026-11-01'),
                    olderThan: new Date('2026-12-03T10:00:00Z'),
                    excludeThreadIds: ['thread-1'],
                    onlyUnread: true,
                }),
            )
        })

        it('should list unread conversations on the first page only', async () => {
            serveInbox([thread(1, '2026-12-03T10:00:00Z'), thread(2, '2026-12-02T10:00:00Z')])
            mockCommsApi.conversations.getUnread.mockResolvedValue({
                data: [
                    { conversationId: TEST_IDS.CONVERSATION_1, objIndex: 1, directMention: false },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getConversation.mockResolvedValue(
                createMockConversation({ userIds: [] }),
            )
            const first = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 1, onlyUnread: false },
                mockCommsApi,
            )

            const second = await fetchInbox.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    limit: 1,
                    onlyUnread: false,
                    cursor: first.structuredContent.cursor,
                },
                mockCommsApi,
            )

            expect(first.structuredContent.conversations).toHaveLength(1)
            expect(second.structuredContent.conversations).toEqual([])
        })

        it.each([{ onlyUnread: true }, { workspaceId: TEST_IDS.WORKSPACE_2 }])(
            'should reject a cursor when %o changed',
            async (changed) => {
                serveInbox([thread(1, '2026-12-03T10:00:00Z'), thread(2, '2026-12-02T10:00:00Z')])
                const first = await fetchInbox.execute(
                    { workspaceId: TEST_IDS.WORKSPACE_1, limit: 1, onlyUnread: false },
                    mockCommsApi,
                )

                await expect(
                    fetchInbox.execute(
                        {
                            workspaceId: TEST_IDS.WORKSPACE_1,
                            limit: 1,
                            onlyUnread: false,
                            cursor: first.structuredContent.cursor,
                            ...changed,
                        },
                        mockCommsApi,
                    ),
                ).rejects.toThrow(
                    '`cursor` came from a call with other arguments. Pass the same arguments with it, or leave cursor out to start again.',
                )
            },
        )

        it('should refuse to page past more threads in one second than the API can leave out', async () => {
            serveInbox(
                Array.from({ length: 650 }, (_, i) =>
                    makeInboxThread({
                        id: `thread-${i}`,
                        lastUpdated: new Date('2026-12-02T10:00:00Z'),
                    }),
                ),
            )

            await expect(
                fetchInbox
                    .execute(
                        {
                            workspaceId: TEST_IDS.WORKSPACE_1,
                            limit: 100,
                            onlyUnread: false,
                            cursor: undefined,
                        },
                        mockCommsApi,
                    )
                    .then(async function walk(result): Promise<unknown> {
                        const { cursor } = result.structuredContent
                        if (!cursor) return result
                        return walk(
                            await fetchInbox.execute(
                                {
                                    workspaceId: TEST_IDS.WORKSPACE_1,
                                    limit: 100,
                                    onlyUnread: false,
                                    cursor,
                                },
                                mockCommsApi,
                            ),
                        )
                    }),
            ).rejects.toThrow(
                'Too many inbox threads share one last-updated second to page past. Call again without cursor and with an earlier untilDate.',
            )
        })

        it('should reject a cursor from another tool', async () => {
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue([
                {
                    id: 1,
                    fullName: 'A',
                    shortName: 'A',
                    email: 'a@x.com',
                    userType: 'USER',
                    timezone: 'UTC',
                    removed: false,
                },
                {
                    id: 2,
                    fullName: 'B',
                    shortName: 'B',
                    email: 'b@x.com',
                    userType: 'USER',
                    timezone: 'UTC',
                    removed: false,
                },
            ] as never)
            const users = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 1 },
                mockCommsApi,
            )

            await expect(
                fetchInbox.execute(
                    {
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        limit: 2,
                        onlyUnread: false,
                        cursor: users.structuredContent.cursor,
                    },
                    mockCommsApi,
                ),
            ).rejects.toThrow('`cursor` is not a fetch-inbox cursor.')
        })

        it('should reject a cursor it did not issue', async () => {
            await expect(
                fetchInbox.execute(
                    {
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        limit: 2,
                        onlyUnread: false,
                        cursor: 'nope',
                    },
                    mockCommsApi,
                ),
            ).rejects.toThrow(
                '`cursor` is not a fetch-inbox cursor. Pass the cursor from the previous page unchanged.',
            )
        })
    })

    describe('thread state', () => {
        it('should flag closed threads', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([
                makeInboxThread({ id: TEST_IDS.THREAD_1, title: 'Open Thread' }),
                makeInboxThread({ id: TEST_IDS.THREAD_2, title: 'Closed Thread', closed: true }),
            ])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            expect(result.structuredContent?.threads).toEqual([
                expect.objectContaining({ id: TEST_IDS.THREAD_1 }),
                expect.objectContaining({ id: TEST_IDS.THREAD_2, isClosed: true }),
            ])
            expect(result.structuredContent.threads[0]).not.toHaveProperty('isClosed')
        })
    })

    describe('missing URL fallback', () => {
        it('should construct threadUrl via getFullCommsURL when SDK omits url field', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([
                makeInboxThread({ title: 'Thread Without URL', url: undefined }),
            ])
            mockCommsApi.threads.getUnread.mockResolvedValue({
                data: [
                    {
                        threadId: TEST_IDS.THREAD_1,
                        channelId: TEST_IDS.CHANNEL_1,
                        objIndex: 1,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.threads).toHaveLength(1)
            const threadUrl = structuredContent?.threads?.[0]?.threadUrl
            expect(threadUrl).toBeDefined()
            expect(typeof threadUrl).toBe('string')
            expect(threadUrl).toContain('comms.todoist.com')
            expect(threadUrl).toContain(String(TEST_IDS.THREAD_1))
        })

        it('should construct conversationUrl via getFullCommsURL when SDK omits url field', async () => {
            mockCommsApi.inbox.getInbox.mockResolvedValue([])
            mockCommsApi.threads.getUnread.mockResolvedValue({ data: [], version: 1 })
            mockCommsApi.conversations.getUnread.mockResolvedValue({
                data: [
                    {
                        conversationId: TEST_IDS.CONVERSATION_1,
                        objIndex: 5,
                        directMention: false,
                    },
                ],
                version: 1,
            })
            mockCommsApi.conversations.getConversation.mockResolvedValue({
                id: TEST_IDS.CONVERSATION_1,
                workspaceId: TEST_IDS.WORKSPACE_1,
                userIds: [TEST_IDS.USER_1, TEST_IDS.USER_2],
                messageCount: 10,
                lastObjIndex: 5,
                snippet: 'Latest message',
                snippetCreators: [TEST_IDS.USER_2],
                lastActive: new Date(),
                archived: false,
                created: new Date(),
                creator: TEST_IDS.USER_1,
                // url intentionally omitted
            } as never)
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    {
                        id: TEST_IDS.USER_1,
                        fullName: 'Alice',
                        shortName: 'Alice',
                        timezone: 'UTC',
                        removed: false,
                        userType: 'USER' as const,
                        version: 1,
                    },
                    {
                        id: TEST_IDS.USER_2,
                        fullName: 'Bob',
                        shortName: 'Bob',
                        timezone: 'UTC',
                        removed: false,
                        userType: 'USER' as const,
                        version: 1,
                    },
                ]),
            )

            const result = await fetchInbox.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.conversations).toHaveLength(1)
            const conversationUrl = structuredContent?.conversations?.[0]?.conversationUrl
            expect(conversationUrl).toBeDefined()
            expect(typeof conversationUrl).toBe('string')
            expect(conversationUrl).toContain('comms.todoist.com')
            expect(conversationUrl).toContain(String(TEST_IDS.CONVERSATION_1))
        })
    })

    describe('error handling', () => {
        it('should propagate API errors', async () => {
            const apiError = new Error('API Error: Unauthorized')
            mockCommsApi.inbox.getInbox.mockRejectedValue(apiError)

            await expect(
                fetchInbox.execute(
                    { workspaceId: TEST_IDS.WORKSPACE_1, limit: 50, onlyUnread: false },
                    mockCommsApi,
                ),
            ).rejects.toThrow('API Error: Unauthorized')
        })
    })
})
