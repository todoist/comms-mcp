import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { z } from 'zod'
import { LoadThreadOutputSchema } from '../utils/output-schemas.js'
import {
    createMockComment,
    createMockThread,
    createMockUser,
    TEST_IDS,
    usersByIds,
} from '../utils/test-helpers.js'
import { ToolNames } from '../utils/tool-names.js'
import { loadThread } from './load-thread.js'

// Mock the Comms API
const mockCommsApi = vi.mocked(
    {
        threads: {
            getThread: vi.fn(),
        },
        comments: {
            getComments: vi.fn(),
            getPinnedComments: vi.fn(),
        },
        channels: {
            getChannel: vi.fn(),
        },
        workspaceUsers: {
            getUsersByIds: vi.fn(),
        },
        users: {
            getSessionUser: vi.fn(),
        },
    } as unknown as CommsApi,
    true,
)

const { LOAD_THREAD } = ToolNames

const makeChannel = () => ({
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

const makeUser = (id: number, name: string) => ({
    id,
    fullName: name,
    shortName: name.split(' ')[0] ?? name,
    email: `${name.toLowerCase().replace(/\s/g, '')}@test.com`,
    userType: 'USER' as const,
    removed: false,
    timezone: 'UTC',
    version: 1,
})

describe(`${LOAD_THREAD} tool`, () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    describe('loading threads successfully', () => {
        it('should load only the pinned comments with pinnedOnly', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
            mockCommsApi.comments.getPinnedComments.mockResolvedValue([
                createMockComment({ id: TEST_IDS.COMMENT_2, creator: TEST_IDS.USER_1 }),
            ])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                {
                    threadId: TEST_IDS.THREAD_1,
                    limit: 50,
                    includeParticipants: false,
                    pinnedOnly: true,
                },
                mockCommsApi,
            )

            expect(mockCommsApi.comments.getPinnedComments).toHaveBeenCalledWith(TEST_IDS.THREAD_1)
            expect(mockCommsApi.comments.getComments).not.toHaveBeenCalled()
            expect(result.structuredContent.comments).toEqual([
                expect.objectContaining({ id: TEST_IDS.COMMENT_2 }),
            ])
        })

        it('should mark which comments are pinned, and by whom', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
            mockCommsApi.comments.getComments.mockResolvedValue([
                createMockComment({
                    id: TEST_IDS.COMMENT_1,
                    pinnedDate: new Date('2026-11-27T09:00:00Z'),
                    pinnedBy: TEST_IDS.USER_2,
                }),
                createMockComment({ id: TEST_IDS.COMMENT_2 }),
            ])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_2, 'Test User 2')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: false },
                mockCommsApi,
            )

            expect(result.structuredContent.comments).toEqual([
                expect.objectContaining({
                    id: TEST_IDS.COMMENT_1,
                    pinnedDate: '2026-11-27T09:00:00.000Z',
                    pinnedBy: TEST_IDS.USER_2,
                }),
                expect.not.objectContaining({ pinnedDate: expect.anything() }),
            ])
            // The pinner is named, though they neither posted nor follow the thread.
            expect(result.structuredContent.people).toEqual([
                { id: TEST_IDS.USER_2, name: 'Test User 2' },
            ])
        })

        it('should mark a deleted comment, and leave out its placeholder content', async () => {
            // The API keeps a deleted comment in place, with "-" as its content.
            mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
            mockCommsApi.comments.getComments.mockResolvedValue([
                createMockComment({ id: TEST_IDS.COMMENT_1, content: '-', deleted: true }),
                createMockComment({
                    id: TEST_IDS.COMMENT_2,
                    content: 'Still here',
                    deleted: false,
                }),
            ])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: false },
                mockCommsApi,
            )

            const { comments } = LoadThreadOutputSchema.parse(result.structuredContent)
            expect(comments[0]).toMatchObject({ id: TEST_IDS.COMMENT_1, deleted: true })
            expect(comments[0]).not.toHaveProperty('content')
            expect(comments[1]).toMatchObject({ id: TEST_IDS.COMMENT_2, content: 'Still here' })
            expect(comments[1]).not.toHaveProperty('deleted')
        })

        it('should load thread with comments and participants', async () => {
            const mockThread = createMockThread({
                participants: [TEST_IDS.USER_1, TEST_IDS.USER_2, TEST_IDS.USER_3],
            })
            const mockComments = [
                createMockComment({ id: TEST_IDS.COMMENT_1, creator: TEST_IDS.USER_1 }),
                createMockComment({ id: TEST_IDS.COMMENT_2, creator: TEST_IDS.USER_2 }),
            ]

            mockCommsApi.threads.getThread.mockResolvedValue(mockThread)
            mockCommsApi.comments.getComments.mockResolvedValue(mockComments)
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    makeUser(TEST_IDS.USER_1, 'Test User 1'),
                    makeUser(TEST_IDS.USER_2, 'Test User 2'),
                    makeUser(TEST_IDS.USER_3, 'Test User 3'),
                ]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            expect(mockCommsApi.threads.getThread).toHaveBeenCalledWith(TEST_IDS.THREAD_1)
            expect(mockCommsApi.comments.getComments).toHaveBeenCalledWith({
                threadId: TEST_IDS.THREAD_1,
                newerThan: undefined,
                olderThan: undefined,
                limit: 51,
            })

            const { structuredContent } = result
            expect(structuredContent).toEqual(
                expect.objectContaining({
                    type: 'thread_data',
                    totalComments: mockThread.commentCount,
                }),
            )
            expect(structuredContent?.thread.id).toBe(TEST_IDS.THREAD_1)
            expect(structuredContent?.thread.title).toBe('Test Thread')
            expect(structuredContent?.thread.channelId).toBe(mockThread.channelId)
            expect(structuredContent?.thread.channelName).toBe('Test Channel')
            expect(structuredContent?.thread.workspaceId).toBe(mockThread.workspaceId)
            expect(structuredContent?.thread.creator).toBe(TEST_IDS.USER_1)
            expect(structuredContent?.thread.posted).toBe('2024-01-01T00:00:00.000Z')
            expect(structuredContent?.thread.threadUrl).toBe(mockThread.url)
            expect(structuredContent?.comments).toHaveLength(2)
            const { comments } = structuredContent || {}
            if (comments?.[0]) {
                expect(comments[0].id).toBe(TEST_IDS.COMMENT_1)
                expect(comments[0].creator).toBe(TEST_IDS.USER_1)
                expect(comments[0].posted).toBe('2024-01-01T00:00:00.000Z')
            }
            expect(structuredContent?.thread.participants).toEqual([
                TEST_IDS.USER_1,
                TEST_IDS.USER_2,
                TEST_IDS.USER_3,
            ])
            // Names live once, in people; nothing repeats them or the thread per comment.
            // USER_3 is only a participant, so only the participants put them there.
            expect(structuredContent.people).toEqual([
                { id: TEST_IDS.USER_1, name: 'Test User 1' },
                { id: TEST_IDS.USER_2, name: 'Test User 2' },
                { id: TEST_IDS.USER_3, name: 'Test User 3' },
            ])
            expect(structuredContent.thread).not.toHaveProperty('creatorName')
            expect(structuredContent.thread).not.toHaveProperty('participantNames')
            for (const comment of structuredContent.comments) {
                expect(comment).not.toHaveProperty('creatorName')
                expect(comment).not.toHaveProperty('threadId')
                expect(comment).not.toHaveProperty('commentUrl')
            }
        })

        it('should ask the API for 31 comments when no limit is given, to tell if more match', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
            mockCommsApi.comments.getComments.mockResolvedValue([])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))

            const args = z.object(loadThread.parameters).parse({ threadId: TEST_IDS.THREAD_1 })
            await loadThread.execute(args, mockCommsApi)

            expect(mockCommsApi.comments.getComments).toHaveBeenCalledWith({
                threadId: TEST_IDS.THREAD_1,
                newerThan: undefined,
                olderThan: undefined,
                limit: 31,
            })
        })

        describe('more comments than the limit', () => {
            function comments(count: number) {
                return Array.from({ length: count }, (_, i) =>
                    createMockComment({ id: `comment-${i}`, creator: TEST_IDS.USER_1 }),
                )
            }

            async function load(apiComments: ReturnType<typeof comments>) {
                mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
                mockCommsApi.comments.getComments.mockResolvedValue(apiComments)
                mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
                mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))
                return loadThread.execute(
                    { threadId: TEST_IDS.THREAD_1, limit: 3, includeParticipants: false },
                    mockCommsApi,
                )
            }

            it('defaults the limit when execute is called without the schema', async () => {
                mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
                mockCommsApi.comments.getComments.mockResolvedValue([])
                mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
                mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))

                // npm run tool and library callers pass arguments without the schema's default.
                await loadThread.execute(
                    { threadId: TEST_IDS.THREAD_1, includeParticipants: false } as Parameters<
                        typeof loadThread.execute
                    >[0],
                    mockCommsApi,
                )

                expect(mockCommsApi.comments.getComments).toHaveBeenCalledWith(
                    expect.objectContaining({ limit: 31 }),
                )
            })

            it('asks the API for one comment more than the limit', async () => {
                await load([])

                expect(mockCommsApi.comments.getComments).toHaveBeenCalledWith(
                    expect.objectContaining({ limit: 4 }),
                )
            })

            it('drops the oldest extra comment and sets hasMore when more comments match', async () => {
                // The API returns the newest comments, oldest first.
                const { structuredContent } = await load(comments(4))

                expect(structuredContent.comments.map((c) => c.id)).toEqual([
                    'comment-1',
                    'comment-2',
                    'comment-3',
                ])
                expect(structuredContent.hasMore).toBe(true)
            })

            it('sends a cursor with hasMore that gets the older comments on the next call', async () => {
                mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
                mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
                mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))
                // Posted one second apart: comment-0 at second 100, comment-4 at 104.
                const dated = Array.from({ length: 5 }, (_, i) =>
                    createMockComment({
                        id: `comment-${i}`,
                        creator: TEST_IDS.USER_1,
                        posted: new Date((100 + i) * 1000),
                    }),
                )
                const args = { threadId: TEST_IDS.THREAD_1, limit: 3, includeParticipants: false }
                mockCommsApi.comments.getComments.mockResolvedValueOnce(dated.slice(1))

                const first = await loadThread.execute(args, mockCommsApi)

                expect(first.structuredContent.hasMore).toBe(true)
                expect(first.structuredContent.cursor).toEqual(expect.any(String))

                // The API bound is to the second; the next call asks up to the end of
                // the oldest second returned and drops the comment already seen there.
                mockCommsApi.comments.getComments.mockResolvedValueOnce(dated.slice(0, 3))

                const second = await loadThread.execute(
                    { ...args, cursor: first.structuredContent.cursor },
                    mockCommsApi,
                )

                expect(mockCommsApi.comments.getComments).toHaveBeenLastCalledWith(
                    expect.objectContaining({ olderThan: new Date(103 * 1000) }),
                )
                expect(second.structuredContent.comments.map((m) => m.id)).toEqual([
                    'comment-0',
                    'comment-1',
                ])
                expect(second.structuredContent).not.toHaveProperty('hasMore')
                expect(second.structuredContent).not.toHaveProperty('cursor')
            })

            it('leaves out hasMore when every matching comment fits', async () => {
                const { structuredContent } = await load(comments(3))

                expect(structuredContent.comments).toHaveLength(3)
                expect(structuredContent).not.toHaveProperty('hasMore')
            })

            it('leaves out hasMore for pinned comments, which ignore the limit', async () => {
                mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
                mockCommsApi.comments.getPinnedComments.mockResolvedValue(comments(5))
                mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
                mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))

                const { structuredContent } = await loadThread.execute(
                    {
                        threadId: TEST_IDS.THREAD_1,
                        limit: 3,
                        includeParticipants: false,
                        pinnedOnly: true,
                    },
                    mockCommsApi,
                )

                expect(structuredContent.comments).toHaveLength(5)
                expect(structuredContent).not.toHaveProperty('hasMore')
            })
        })

        it('should fall back to a placeholder when a user cannot be resolved', async () => {
            const mockThread = createMockThread({
                participants: [TEST_IDS.USER_1, TEST_IDS.USER_2],
                creator: TEST_IDS.USER_1,
            })
            const mockComments = [
                createMockComment({ id: TEST_IDS.COMMENT_1, creator: TEST_IDS.USER_2 }),
            ]

            mockCommsApi.threads.getThread.mockResolvedValue(mockThread)
            mockCommsApi.comments.getComments.mockResolvedValue(mockComments)
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            // The second user has left the workspace and can no longer be read.
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent.comments[0]).toEqual(
                expect.objectContaining({ creator: TEST_IDS.USER_2 }),
            )

            // Only names that actually resolved are listed.
            expect(structuredContent.people).toEqual([{ id: TEST_IDS.USER_1, name: 'Test User 1' }])
        })

        it('should load thread without participants when includeParticipants is false', async () => {
            const mockThread = createMockThread({
                participants: [TEST_IDS.USER_1, TEST_IDS.USER_2],
            })
            mockCommsApi.threads.getThread.mockResolvedValue(mockThread)
            mockCommsApi.comments.getComments.mockResolvedValue([
                createMockComment({ creator: TEST_IDS.USER_3 }),
            ])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    makeUser(TEST_IDS.USER_1, 'Test User 1'),
                    makeUser(TEST_IDS.USER_2, 'Test User 2'),
                    makeUser(TEST_IDS.USER_3, 'Test User 3'),
                ]),
            )

            const result = await loadThread.execute(
                {
                    threadId: TEST_IDS.THREAD_1,
                    limit: 50,
                    includeParticipants: false,
                },
                mockCommsApi,
            )

            expect(result.structuredContent.thread.participants).toBeUndefined()
            // Participants left out of the result are left out of people too,
            // but the thread's and each comment's author are still named.
            expect(result.structuredContent.people).toEqual([
                { id: TEST_IDS.USER_1, name: 'Test User 1' },
                { id: TEST_IDS.USER_3, name: 'Test User 3' },
            ])
        })

        it('should filter comments by date', async () => {
            const mockThread = createMockThread()
            mockCommsApi.threads.getThread.mockResolvedValue(mockThread)
            mockCommsApi.comments.getComments.mockResolvedValue([])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                {
                    threadId: TEST_IDS.THREAD_1,
                    newerThanDate: '2024-01-01',
                    limit: 50,
                    includeParticipants: true,
                },
                mockCommsApi,
            )

            expect(mockCommsApi.comments.getComments).toHaveBeenCalledWith(
                expect.objectContaining({
                    newerThan: new Date('2024-01-01'),
                }),
            )
            expect(result.structuredContent.comments).toEqual([])
        })

        it('should handle thread with no comments', async () => {
            const mockThread = createMockThread()
            mockCommsApi.threads.getThread.mockResolvedValue(mockThread)
            mockCommsApi.comments.getComments.mockResolvedValue([])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            expect(result.structuredContent.comments).toEqual([])
            expect(result.structuredContent.thread).toEqual(
                expect.objectContaining({
                    id: TEST_IDS.THREAD_1,
                    title: 'Test Thread',
                    content: 'Test thread content',
                    participants: [TEST_IDS.USER_1],
                }),
            )
            expect(result.structuredContent.people).toEqual([
                { id: TEST_IDS.USER_1, name: 'Test User 1' },
            ])
        })
    })

    describe('thread state', () => {
        it('sends isArchived, inInbox and isClosed when true', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(
                createMockThread({ isArchived: true, inInbox: true, closed: true }),
            )
            mockCommsApi.comments.getComments.mockResolvedValue([])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            expect(result.structuredContent.thread).toMatchObject({
                isArchived: true,
                inInbox: true,
                isClosed: true,
            })
        })

        it('leaves out isArchived, inInbox and isClosed when false', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(
                createMockThread({ isArchived: false, inInbox: false, closed: false }),
            )
            mockCommsApi.comments.getComments.mockResolvedValue([])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds([]))

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            const { thread } = result.structuredContent
            expect(thread).not.toHaveProperty('isArchived')
            expect(thread).not.toHaveProperty('inInbox')
            expect(thread).not.toHaveProperty('isClosed')
        })

        it('leaves out isClosed when closed is null', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(createMockThread({ closed: null }))
            mockCommsApi.comments.getComments.mockResolvedValue([])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            expect(result.structuredContent.thread).not.toHaveProperty('isClosed')
        })
    })

    describe('attachments', () => {
        const sampleAttachment = {
            attachmentId: 'abc-123',
            fileName: 'ssh-public-key.md',
            fileSize: 580,
            title: 'ssh-public-key.md',
            underlyingType: 'application/octet-stream',
            uploadState: 'uploaded',
            url: 'https://comms.todoist.com/files/abc/as/22222/ssh-public-key.md',
            urlType: 'file',
        }

        it('surfaces comment attachments', async () => {
            const mockThread = createMockThread()
            const mockComment = createMockComment({
                id: TEST_IDS.COMMENT_1,
                creator: TEST_IDS.USER_1,
                attachments: [sampleAttachment],
            })

            mockCommsApi.threads.getThread.mockResolvedValue(mockThread)
            mockCommsApi.comments.getComments.mockResolvedValue([mockComment])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.comments[0]?.attachments).toHaveLength(1)
            expect(structuredContent?.comments[0]?.attachments?.[0]).toMatchObject({
                fileName: 'ssh-public-key.md',
                url: sampleAttachment.url,
            })
        })

        it('surfaces thread-body attachments', async () => {
            const mockThread = createMockThread({ attachments: [sampleAttachment] })
            mockCommsApi.threads.getThread.mockResolvedValue(mockThread)
            mockCommsApi.comments.getComments.mockResolvedValue([])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.thread.attachments).toEqual([
                expect.objectContaining({
                    fileName: 'ssh-public-key.md',
                    url: sampleAttachment.url,
                }),
            ])
        })

        it('omits attachments field when there are none', async () => {
            const mockThread = createMockThread()
            const mockComment = createMockComment({ attachments: [] })
            mockCommsApi.threads.getThread.mockResolvedValue(mockThread)
            mockCommsApi.comments.getComments.mockResolvedValue([mockComment])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent?.thread.attachments).toBeUndefined()
            expect(structuredContent?.comments[0]?.attachments).toBeUndefined()
        })
    })

    describe('reactions', () => {
        it('lists reactions on the thread and on each comment, marking the session user', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(
                createMockThread({
                    participants: [TEST_IDS.USER_1],
                    reactions: { '👍': [TEST_IDS.USER_2] },
                }),
            )
            mockCommsApi.comments.getComments.mockResolvedValue([
                createMockComment({
                    content: 'Vote: 1️⃣ Thursday, 2️⃣ Friday',
                    creator: TEST_IDS.USER_1,
                    reactions: { '1️⃣': [TEST_IDS.USER_1, TEST_IDS.USER_3] },
                }),
            ])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    makeUser(TEST_IDS.USER_1, 'Test User 1'),
                    makeUser(TEST_IDS.USER_2, 'Test User 2'),
                    makeUser(TEST_IDS.USER_3, 'Test User 3'),
                ]),
            )
            mockCommsApi.users.getSessionUser.mockResolvedValue(
                createMockUser({ id: TEST_IDS.USER_3 }),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            // Reactors who neither posted nor follow the thread are looked up too, on their own.
            expect(mockCommsApi.workspaceUsers.getUsersByIds).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                userIds: [TEST_IDS.USER_1],
            })
            expect(mockCommsApi.workspaceUsers.getUsersByIds).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                userIds: [TEST_IDS.USER_2, TEST_IDS.USER_3],
            })
            const { structuredContent } = result
            expect(structuredContent.thread.reactions).toEqual([
                { emoji: '👍', userIds: [TEST_IDS.USER_2] },
            ])
            expect(structuredContent.thread.reactions[0]).not.toHaveProperty('reactedByMe')
            expect(structuredContent.comments[0]?.reactions).toEqual([
                { emoji: '1️⃣', userIds: [TEST_IDS.USER_1, TEST_IDS.USER_3], reactedByMe: true },
            ])
            // Reactors who are not participants are named in people as well.
            expect(structuredContent.people).toEqual([
                { id: TEST_IDS.USER_1, name: 'Test User 1' },
                { id: TEST_IDS.USER_2, name: 'Test User 2' },
                { id: TEST_IDS.USER_3, name: 'Test User 3' },
            ])
        })

        it('reports no reactions as empty lists, without looking up the session user', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(createMockThread({ reactions: null }))
            mockCommsApi.comments.getComments.mockResolvedValue([
                createMockComment({ reactions: {} }),
            ])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([makeUser(TEST_IDS.USER_1, 'Test User 1')]),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            expect(result.structuredContent.thread.reactions).toEqual([])
            expect(result.structuredContent.comments[0]?.reactions).toEqual([])
            expect(mockCommsApi.users.getSessionUser).not.toHaveBeenCalled()
        })

        it("keeps the posters' and participants' names when looking up the other reactors fails", async () => {
            const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
            mockCommsApi.threads.getThread.mockResolvedValue(
                createMockThread({
                    participants: [TEST_IDS.USER_1, TEST_IDS.USER_2],
                    reactions: { '👍': [TEST_IDS.USER_3] },
                }),
            )
            mockCommsApi.comments.getComments.mockResolvedValue([
                createMockComment({ creator: TEST_IDS.USER_2 }),
            ])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds(
                    [
                        makeUser(TEST_IDS.USER_1, 'Test User 1'),
                        makeUser(TEST_IDS.USER_2, 'Test User 2'),
                    ],
                    { failFor: [TEST_IDS.USER_3] },
                ),
            )
            mockCommsApi.users.getSessionUser.mockResolvedValue(
                createMockUser({ id: TEST_IDS.USER_1 }),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                mockCommsApi,
            )

            const { structuredContent } = result
            expect(structuredContent.people).toEqual([
                { id: TEST_IDS.USER_1, name: 'Test User 1' },
                { id: TEST_IDS.USER_2, name: 'Test User 2' },
            ])
            expect(structuredContent.thread.reactions).toEqual([
                { emoji: '👍', userIds: [TEST_IDS.USER_3] },
            ])
            expect(consoleError).toHaveBeenCalledWith(`${LOAD_THREAD}: failed to resolve reactor`, {
                failed: 1,
                of: 1,
                sample: [TEST_IDS.USER_3],
                error: { name: 'Error', message: 'Service unavailable' },
            })
            consoleError.mockRestore()
        })

        it('leaves out an emoji nobody is left on', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
            mockCommsApi.comments.getComments.mockResolvedValue([
                createMockComment({
                    reactions: {
                        '👍': [TEST_IDS.USER_1],
                        '🎉': [],
                        '👀': [TEST_IDS.USER_2],
                    },
                }),
            ])
            mockCommsApi.channels.getChannel.mockResolvedValue(makeChannel())
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    makeUser(TEST_IDS.USER_1, 'Test User 1'),
                    makeUser(TEST_IDS.USER_2, 'Test User 2'),
                ]),
            )
            mockCommsApi.users.getSessionUser.mockResolvedValue(
                createMockUser({ id: TEST_IDS.USER_1 }),
            )

            const result = await loadThread.execute(
                { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: false },
                mockCommsApi,
            )

            expect(result.structuredContent.comments[0]?.reactions).toEqual([
                { emoji: '👍', userIds: [TEST_IDS.USER_1], reactedByMe: true },
                { emoji: '👀', userIds: [TEST_IDS.USER_2] },
            ])
        })
    })

    describe('error handling', () => {
        it('should propagate thread not found error', async () => {
            const apiError = new Error('Thread not found')
            mockCommsApi.threads.getThread.mockRejectedValue(apiError)

            await expect(
                loadThread.execute(
                    { threadId: TEST_IDS.THREAD_1, limit: 50, includeParticipants: true },
                    mockCommsApi,
                ),
            ).rejects.toThrow('Thread not found')
        })
    })
})
