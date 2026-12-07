import { type CommsApi, CommsRequestError } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import {
    createMockComment,
    createMockConversationMessage,
    createMockDraft,
    createMockThread,
    extractTextContent,
    TEST_IDS,
} from '../utils/test-helpers.js'
import { sendDraft } from './send-draft.js'

const mockCommsApi = vi.mocked(
    {
        drafts: { getDrafts: vi.fn(), removeDraft: vi.fn() },
        comments: { createComment: vi.fn() },
        conversationMessages: { createMessage: vi.fn() },
        threads: {
            createThread: vi.fn(),
            closeThread: vi.fn(),
            getThread: vi.fn(),
            markRead: vi.fn(),
        },
        conversations: { markRead: vi.fn() },
        inbox: { unarchiveThread: vi.fn() },
    } as unknown as CommsApi,
    true,
)

const base = {
    workspaceId: TEST_IDS.WORKSPACE_1,
    targetType: 'thread',
    targetId: TEST_IDS.THREAD_1,
    version: 3,
} as const

const messageDraft = createMockDraft({
    kind: 'message',
    threadId: null,
    channelId: null,
    conversationId: TEST_IDS.CONVERSATION_1,
    content: 'Hi all',
})
const messageArgs = {
    ...base,
    targetType: 'conversation',
    targetId: TEST_IDS.CONVERSATION_1,
} as const

describe('send-draft tool', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockCommsApi.comments.createComment.mockResolvedValue(
            createMockComment({ id: TEST_IDS.COMMENT_1, content: 'Draft reply text' }),
        )
    })

    it('posts a reply draft as a new comment that discards the draft in the same request', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([createMockDraft()])

        const result = await sendDraft.execute(base, mockCommsApi)

        expect(mockCommsApi.drafts.getDrafts).toHaveBeenCalledWith({
            workspaceId: TEST_IDS.WORKSPACE_1,
            kind: 'comment',
            threadId: TEST_IDS.THREAD_1,
        })
        // No id: the SDK mints a new one for every post.
        expect(mockCommsApi.comments.createComment).toHaveBeenCalledWith({
            threadId: TEST_IDS.THREAD_1,
            content: 'Draft reply text',
            recipients: undefined,
            groups: undefined,
            notifyAudience: 'thread',
            draftVersion: 3,
        })
        expect(mockCommsApi.comments.createComment.mock.calls[0]?.[0]).not.toHaveProperty('id')
        expect(mockCommsApi.drafts.removeDraft).not.toHaveBeenCalled()
        // As reply does, the target is marked read through the posted reply.
        expect(mockCommsApi.threads.markRead).toHaveBeenCalledWith({
            id: TEST_IDS.THREAD_1,
            objIndex: 1,
        })
        expect(result.structuredContent).toEqual(
            expect.objectContaining({
                type: 'send_draft_result',
                targetType: 'thread',
                targetId: TEST_IDS.THREAD_1,
                kind: 'comment',
                postedId: TEST_IDS.COMMENT_1,
                content: 'Draft reply text',
            }),
        )
        expect(extractTextContent(result)).toMatchSnapshot()
    })

    it('notifies the recipients and groups the user picked in the draft', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([
            createMockDraft({ recipients: [TEST_IDS.USER_2], groups: [TEST_IDS.GROUP_1] }),
        ])

        await sendDraft.execute(base, mockCommsApi)

        expect(mockCommsApi.comments.createComment).toHaveBeenCalledWith(
            expect.objectContaining({
                recipients: [TEST_IDS.USER_2],
                groups: [TEST_IDS.GROUP_1],
                notifyAudience: undefined,
            }),
        )
    })

    it.each([
        ['EVERYONE', 'channel'],
        ['EVERYONE_IN_THREAD', 'thread'],
    ] as const)('turns a saved %s into notifyAudience %s', async (marker, audience) => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([createMockDraft({ recipients: marker })])

        await sendDraft.execute(base, mockCommsApi)

        expect(mockCommsApi.comments.createComment).toHaveBeenCalledWith(
            expect.objectContaining({ recipients: undefined, notifyAudience: audience }),
        )
    })

    it('uses the notification choices passed instead of the saved ones', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([
            createMockDraft({ recipients: [TEST_IDS.USER_3], groups: [TEST_IDS.GROUP_2] }),
        ])

        await sendDraft.execute({ ...base, recipients: [TEST_IDS.USER_2] }, mockCommsApi)

        expect(mockCommsApi.comments.createComment).toHaveBeenCalledWith(
            expect.objectContaining({
                recipients: [TEST_IDS.USER_2],
                groups: undefined,
                notifyAudience: undefined,
            }),
        )
    })

    it('closes the thread when the user marked the reply to close it', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([
            createMockDraft({ isClosingThread: true }),
        ])
        mockCommsApi.threads.closeThread.mockResolvedValue(createMockComment())

        await sendDraft.execute(base, mockCommsApi)

        expect(mockCommsApi.threads.closeThread).toHaveBeenCalledWith({
            id: TEST_IDS.THREAD_1,
            content: 'Draft reply text',
            recipients: undefined,
            groups: undefined,
            notifyAudience: 'thread',
            draftVersion: 3,
        })
        expect(mockCommsApi.comments.createComment).not.toHaveBeenCalled()
    })

    it('posts a new-thread draft under its target id, which is the thread id', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([
            createMockDraft({
                kind: 'thread',
                threadId: TEST_IDS.NEW_THREAD_1,
                title: 'Plan',
                content: 'Body',
            }),
        ])
        mockCommsApi.threads.createThread.mockResolvedValue(
            createMockThread({ id: TEST_IDS.NEW_THREAD_1, title: 'Plan', content: 'Body' }),
        )

        const result = await sendDraft.execute(
            { ...base, targetType: 'new-thread', targetId: TEST_IDS.NEW_THREAD_1 },
            mockCommsApi,
        )

        expect(mockCommsApi.threads.createThread).toHaveBeenCalledWith({
            id: TEST_IDS.NEW_THREAD_1,
            channelId: TEST_IDS.CHANNEL_1,
            title: 'Plan',
            content: 'Body',
            recipients: undefined,
            groups: undefined,
            notifyAudience: undefined,
            draftVersion: 3,
        })
        expect(result.structuredContent.postedId).toBe(TEST_IDS.NEW_THREAD_1)
    })

    it('posts a message draft as a new conversation message', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([messageDraft])
        mockCommsApi.conversationMessages.createMessage.mockResolvedValue(
            createMockConversationMessage({ id: TEST_IDS.MESSAGE_1, content: 'Hi all' }),
        )

        const result = await sendDraft.execute(messageArgs, mockCommsApi)

        expect(mockCommsApi.conversationMessages.createMessage).toHaveBeenCalledWith({
            conversationId: TEST_IDS.CONVERSATION_1,
            content: 'Hi all',
            draftVersion: 3,
        })
        expect(result.structuredContent.postedId).toBe(TEST_IDS.MESSAGE_1)
    })

    it('rejects notification choices on a message draft', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([messageDraft])

        await expect(
            sendDraft.execute({ ...messageArgs, recipients: [TEST_IDS.USER_2] }, mockCommsApi),
        ).rejects.toThrow('only apply to thread and reply drafts')
        expect(mockCommsApi.conversationMessages.createMessage).not.toHaveBeenCalled()
    })

    it('posts nothing when the draft changed after the approved version', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([
            createMockDraft({ content: 'Rewritten by the user', version: 4 }),
        ])

        await expect(sendDraft.execute(base, mockCommsApi)).rejects.toThrow(
            `The reply draft on thread ${TEST_IDS.THREAD_1} changed after version 3; it is now version 4. Nothing was posted.\n\nIts current text:\n\nRewritten by the user`,
        )
        expect(mockCommsApi.comments.createComment).not.toHaveBeenCalled()
    })

    it('says the draft is gone when it was sent or discarded elsewhere', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([])

        await expect(sendDraft.execute(base, mockCommsApi)).rejects.toThrow(
            `The reply draft on thread ${TEST_IDS.THREAD_1} no longer exists`,
        )
        expect(mockCommsApi.comments.createComment).not.toHaveBeenCalled()
    })

    it('refuses a draft with attachments it cannot post', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([
            createMockDraft({ attachments: [{ attachmentId: 'a1', urlType: 'file' }] }),
        ])

        await expect(sendDraft.execute(base, mockCommsApi)).rejects.toThrow(
            `The reply draft on thread ${TEST_IDS.THREAD_1} has 1 attachment(s), which send-draft can't post.`,
        )
        expect(mockCommsApi.comments.createComment).not.toHaveBeenCalled()
    })

    it('keeps the draft and explains when the user lost access to the thread', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([createMockDraft()])
        mockCommsApi.comments.createComment.mockRejectedValue(
            new CommsRequestError('Forbidden', 403, {}),
        )
        mockCommsApi.threads.getThread.mockRejectedValue(new CommsRequestError('Forbidden', 403))

        await expect(sendDraft.execute(base, mockCommsApi)).rejects.toThrow(
            `You no longer have access to the thread ${TEST_IDS.THREAD_1}. Nothing was posted, and the draft was kept.`,
        )
    })
})
