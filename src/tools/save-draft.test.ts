import { type CommsApi, CommsRequestError, isValidUuidV7Base58 } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import {
    createMockChannel,
    createMockConversation,
    createMockDraft,
    createMockThread,
    extractTextContent,
    TEST_IDS,
} from '../utils/test-helpers.js'
import { saveDraft } from './save-draft.js'

const mockCommsApi = vi.mocked(
    {
        drafts: { getDrafts: vi.fn(), updateDraft: vi.fn() },
        threads: { getThread: vi.fn() },
        conversations: { getConversation: vi.fn() },
        channels: { getChannel: vi.fn() },
    } as unknown as CommsApi,
    true,
)

function apiError(status: number, body: Record<string, unknown> = {}): CommsRequestError {
    return new CommsRequestError(`Request failed with status ${status}`, status, body)
}

function draftConflict(version: number, deleted: boolean): CommsRequestError {
    return apiError(409, { error_code: 230, error_extra: { version, deleted } })
}

/** What Comms returns when a write leaves the draft empty, so it discards it. */
function tombstone(version: number) {
    return {
        workspaceId: TEST_IDS.WORKSPACE_1,
        kind: 'comment',
        threadId: TEST_IDS.THREAD_1,
        conversationId: null,
        version,
        deleted: true,
    } as const
}

const reply = {
    workspaceId: TEST_IDS.WORKSPACE_1,
    targetType: 'thread',
    targetId: TEST_IDS.THREAD_1,
} as const

describe('save-draft tool', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockCommsApi.threads.getThread.mockResolvedValue(createMockThread())
        mockCommsApi.conversations.getConversation.mockResolvedValue(createMockConversation())
        mockCommsApi.channels.getChannel.mockResolvedValue(createMockChannel())
    })

    describe('creating', () => {
        it('creates a reply draft with base version 0', async () => {
            mockCommsApi.drafts.updateDraft.mockResolvedValue(
                createMockDraft({ content: 'My reply', version: 1 }),
            )

            const result = await saveDraft.execute({ ...reply, content: 'My reply' }, mockCommsApi)

            expect(mockCommsApi.threads.getThread).toHaveBeenCalledWith(TEST_IDS.THREAD_1)
            expect(mockCommsApi.drafts.updateDraft).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                kind: 'comment',
                threadId: TEST_IDS.THREAD_1,
                baseVersion: 0,
                content: 'My reply',
            })
            expect(result.structuredContent).toEqual({
                type: 'save_draft_result',
                success: true,
                operation: 'create',
                targetType: 'thread',
                targetId: TEST_IDS.THREAD_1,
                saved: true,
                version: 1,
                url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_1}/`,
            })
            expect(extractTextContent(result)).toMatchSnapshot()
        })

        it('creates a message draft in a conversation', async () => {
            mockCommsApi.drafts.updateDraft.mockResolvedValue(
                createMockDraft({
                    kind: 'message',
                    threadId: null,
                    channelId: null,
                    conversationId: TEST_IDS.CONVERSATION_1,
                }),
            )

            await saveDraft.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    targetType: 'conversation',
                    targetId: TEST_IDS.CONVERSATION_1,
                    content: 'Hi',
                },
                mockCommsApi,
            )

            expect(mockCommsApi.conversations.getConversation).toHaveBeenCalledWith(
                TEST_IDS.CONVERSATION_1,
            )
            expect(mockCommsApi.drafts.updateDraft).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                kind: 'message',
                conversationId: TEST_IDS.CONVERSATION_1,
                baseVersion: 0,
                content: 'Hi',
            })
        })

        it('starts a new-thread draft under a new thread id, in its channel', async () => {
            mockCommsApi.drafts.updateDraft.mockResolvedValue(
                createMockDraft({ kind: 'thread', threadId: TEST_IDS.NEW_THREAD_1, title: 'Plan' }),
            )

            const result = await saveDraft.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    targetType: 'new-thread',
                    channelId: TEST_IDS.CHANNEL_1,
                    title: 'Plan',
                    content: 'Body',
                },
                mockCommsApi,
            )

            expect(mockCommsApi.channels.getChannel).toHaveBeenCalledWith(TEST_IDS.CHANNEL_1)
            const sent = mockCommsApi.drafts.updateDraft.mock.calls[0]?.[0]
            expect(sent).toEqual({
                workspaceId: TEST_IDS.WORKSPACE_1,
                kind: 'thread',
                threadId: expect.any(String),
                channelId: TEST_IDS.CHANNEL_1,
                baseVersion: 0,
                title: 'Plan',
                content: 'Body',
            })
            const threadId = sent && 'threadId' in sent ? sent.threadId : undefined
            expect(isValidUuidV7Base58(threadId)).toBe(true)
            expect(result.structuredContent.targetId).toBe(threadId)
        })

        it('needs a channel to start a new-thread draft', async () => {
            await expect(
                saveDraft.execute(
                    {
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        targetType: 'new-thread',
                        content: 'Body',
                    },
                    mockCommsApi,
                ),
            ).rejects.toThrow('channelId is required to start a new-thread draft.')
            expect(mockCommsApi.drafts.updateDraft).not.toHaveBeenCalled()
        })

        it('reports that the person already has a draft here, and leaves it as it is', async () => {
            mockCommsApi.drafts.updateDraft.mockRejectedValue(draftConflict(5, false))
            mockCommsApi.drafts.getDrafts.mockResolvedValue([
                createMockDraft({ content: 'The user’s half-written reply', version: 5 }),
            ])

            const error = await saveDraft
                .execute({ ...reply, content: 'Agent text' }, mockCommsApi)
                .catch((e: unknown) => e as Error)

            expect(mockCommsApi.drafts.getDrafts).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                kind: 'comment',
                threadId: TEST_IDS.THREAD_1,
            })
            expect(error.message).toBe(
                `The person already has a draft here (reply draft on thread ${TEST_IDS.THREAD_1}, version 5). Nothing was saved, and their draft was left as it is.\n\nTheir draft:\n\nThe user’s half-written reply\n\nAsk the user what to do. To replace or extend their draft, call save-draft again with version 5.`,
            )
            expect(mockCommsApi.drafts.updateDraft).toHaveBeenCalledTimes(1)
        })

        it.each([
            [
                404,
                'The thread thread-id-1 was not found: it may have been deleted, or the ID is wrong. No draft was saved.',
            ],
            [403, 'You no longer have access to the thread thread-id-1. No draft was saved.'],
        ])('explains a %i on the destination and saves nothing', async (status, message) => {
            mockCommsApi.threads.getThread.mockRejectedValue(apiError(status))

            await expect(
                saveDraft.execute({ ...reply, content: 'Hi' }, mockCommsApi),
            ).rejects.toThrow(message)
            expect(mockCommsApi.drafts.updateDraft).not.toHaveBeenCalled()
        })

        it('refuses a destination in another workspace', async () => {
            mockCommsApi.threads.getThread.mockResolvedValue(
                createMockThread({ workspaceId: TEST_IDS.WORKSPACE_2 }),
            )

            await expect(
                saveDraft.execute({ ...reply, content: 'Hi' }, mockCommsApi),
            ).rejects.toThrow(
                `The thread ${TEST_IDS.THREAD_1} is in workspace ${TEST_IDS.WORKSPACE_2}, not ${TEST_IDS.WORKSPACE_1}. No draft was saved.`,
            )
            expect(mockCommsApi.drafts.updateDraft).not.toHaveBeenCalled()
        })

        it('says nothing was saved when the text was empty', async () => {
            mockCommsApi.drafts.updateDraft.mockResolvedValue(tombstone(0))

            const result = await saveDraft.execute({ ...reply, content: '  ' }, mockCommsApi)

            expect(result.structuredContent.saved).toBe(false)
            expect(extractTextContent(result)).toContain('no draft was saved')
        })

        it.each([
            ['title', { title: 'Nope' }],
            ['channelId', { channelId: TEST_IDS.CHANNEL_1 }],
        ])('rejects %s on a reply draft', async (field, extra) => {
            await expect(
                saveDraft.execute({ ...reply, ...extra, content: 'Hi' }, mockCommsApi),
            ).rejects.toThrow(`${field} only applies to new-thread drafts`)
        })
    })

    describe('updating', () => {
        it('says the draft was discarded when the new text was empty', async () => {
            mockCommsApi.drafts.updateDraft.mockResolvedValue(tombstone(4))

            const result = await saveDraft.execute(
                { ...reply, version: 3, content: '' },
                mockCommsApi,
            )

            expect(result.structuredContent.saved).toBe(false)
            expect(result.structuredContent.operation).toBe('update')
            expect(extractTextContent(result)).toContain('Comms discarded the draft')
        })

        it('sends the version the agent read as the base version', async () => {
            mockCommsApi.drafts.updateDraft.mockResolvedValue(
                createMockDraft({ content: 'Agent rewrite', version: 4 }),
            )

            const result = await saveDraft.execute(
                { ...reply, version: 3, content: 'Agent rewrite' },
                mockCommsApi,
            )

            expect(mockCommsApi.drafts.updateDraft).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                kind: 'comment',
                threadId: TEST_IDS.THREAD_1,
                baseVersion: 3,
                content: 'Agent rewrite',
            })
            expect(mockCommsApi.threads.getThread).not.toHaveBeenCalled()
            expect(result.structuredContent).toEqual(
                expect.objectContaining({ operation: 'update', version: 4 }),
            )
            expect(extractTextContent(result)).toMatchSnapshot()
        })

        it('retitles a new-thread draft by its thread id', async () => {
            mockCommsApi.drafts.updateDraft.mockResolvedValue(
                createMockDraft({ kind: 'thread', threadId: TEST_IDS.NEW_THREAD_1, title: 'New' }),
            )

            await saveDraft.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    targetType: 'new-thread',
                    targetId: TEST_IDS.NEW_THREAD_1,
                    version: 3,
                    title: 'New',
                },
                mockCommsApi,
            )

            expect(mockCommsApi.drafts.updateDraft).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                kind: 'thread',
                threadId: TEST_IDS.NEW_THREAD_1,
                baseVersion: 3,
                title: 'New',
            })
        })

        it('saves nothing and shows the current text when the user changed it since', async () => {
            mockCommsApi.drafts.updateDraft.mockRejectedValue(draftConflict(4, false))
            mockCommsApi.drafts.getDrafts.mockResolvedValue([
                createMockDraft({ content: 'Edited by the user in Comms', version: 4 }),
            ])

            await expect(
                saveDraft.execute({ ...reply, version: 3, content: 'Agent rewrite' }, mockCommsApi),
            ).rejects.toThrow(
                `The reply draft on thread ${TEST_IDS.THREAD_1} changed after version 3; it is now version 4. Nothing was saved.\n\nIts current text:\n\nEdited by the user in Comms\n\nShow it to the user, and use version 4 if they still want this.`,
            )
        })

        it('says the draft is gone when it was sent or discarded elsewhere', async () => {
            mockCommsApi.drafts.updateDraft.mockRejectedValue(draftConflict(4, true))

            await expect(
                saveDraft.execute({ ...reply, version: 3, content: 'Late edit' }, mockCommsApi),
            ).rejects.toThrow(
                `The reply draft on thread ${TEST_IDS.THREAD_1} no longer exists: it was sent or discarded in Comms`,
            )
            expect(mockCommsApi.drafts.getDrafts).not.toHaveBeenCalled()
        })

        it('needs a target id', async () => {
            await expect(
                saveDraft.execute(
                    {
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        targetType: 'new-thread',
                        version: 2,
                        title: 'x',
                    },
                    mockCommsApi,
                ),
            ).rejects.toThrow('targetId is required to update a draft.')
        })

        it('needs something to change', async () => {
            await expect(saveDraft.execute({ ...reply, version: 2 }, mockCommsApi)).rejects.toThrow(
                'Pass content, title or channelId to update a draft.',
            )
        })
    })
})
