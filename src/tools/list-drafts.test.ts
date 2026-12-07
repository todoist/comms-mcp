import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { createMockDraft, extractTextContent, TEST_IDS } from '../utils/test-helpers.js'
import { listDrafts } from './list-drafts.js'

const mockCommsApi = vi.mocked({ drafts: { getDrafts: vi.fn() } } as unknown as CommsApi, true)

const replyDraft = createMockDraft({
    content: 'Older reply draft',
    edited: new Date('2024-01-02T00:00:00Z'),
})
const threadDraft = createMockDraft({
    kind: 'thread',
    threadId: TEST_IDS.NEW_THREAD_1,
    title: 'Q3 plan',
    content: 'Newer thread draft',
    recipients: [TEST_IDS.USER_2],
    version: 1,
    edited: new Date('2024-01-05T00:00:00Z'),
})

describe('list-drafts tool', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockCommsApi.drafts.getDrafts.mockResolvedValue([replyDraft, threadDraft])
    })

    it('lists every draft in the workspace, newest edit first, with its target, text and version', async () => {
        const result = await listDrafts.execute({ workspaceId: TEST_IDS.WORKSPACE_1 }, mockCommsApi)

        expect(mockCommsApi.drafts.getDrafts).toHaveBeenCalledWith({
            workspaceId: TEST_IDS.WORKSPACE_1,
        })
        expect(result.structuredContent.totalCount).toBe(2)
        expect(result.structuredContent.drafts).toEqual([
            {
                targetType: 'new-thread',
                targetId: TEST_IDS.NEW_THREAD_1,
                workspaceId: TEST_IDS.WORKSPACE_1,
                channelId: TEST_IDS.CHANNEL_1,
                title: 'Q3 plan',
                content: 'Newer thread draft',
                version: 1,
                recipients: [TEST_IDS.USER_2],
                groups: [],
                attachmentCount: 0,
                isClosingThread: false,
                edited: '2024-01-05T00:00:00.000Z',
                url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/`,
            },
            {
                targetType: 'thread',
                targetId: TEST_IDS.THREAD_1,
                workspaceId: TEST_IDS.WORKSPACE_1,
                channelId: TEST_IDS.CHANNEL_1,
                content: 'Older reply draft',
                version: 3,
                recipients: [],
                groups: [],
                attachmentCount: 0,
                isClosingThread: false,
                edited: '2024-01-02T00:00:00.000Z',
                url: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/t/${TEST_IDS.THREAD_1}/`,
            },
        ])
        expect(extractTextContent(result)).toMatchSnapshot()
    })

    it('asks the API for the one draft on a thread', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([replyDraft])

        const result = await listDrafts.execute(
            {
                workspaceId: TEST_IDS.WORKSPACE_1,
                targetType: 'thread',
                targetId: TEST_IDS.THREAD_1,
            },
            mockCommsApi,
        )

        expect(mockCommsApi.drafts.getDrafts).toHaveBeenCalledWith({
            workspaceId: TEST_IDS.WORKSPACE_1,
            kind: 'comment',
            threadId: TEST_IDS.THREAD_1,
        })
        expect(result.structuredContent.drafts.map((d) => d.targetId)).toEqual([TEST_IDS.THREAD_1])
    })

    it('keeps only the new-thread drafts', async () => {
        const result = await listDrafts.execute(
            { workspaceId: TEST_IDS.WORKSPACE_1, targetType: 'new-thread' },
            mockCommsApi,
        )

        expect(result.structuredContent.drafts.map((d) => d.targetId)).toEqual([
            TEST_IDS.NEW_THREAD_1,
        ])
    })

    it('says so when there are no drafts', async () => {
        mockCommsApi.drafts.getDrafts.mockResolvedValue([])

        const result = await listDrafts.execute({ workspaceId: TEST_IDS.WORKSPACE_1 }, mockCommsApi)

        expect(result.structuredContent.totalCount).toBe(0)
        expect(extractTextContent(result)).toContain('No drafts found.')
    })

    it('rejects targetId without targetType', async () => {
        await expect(
            listDrafts.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, targetId: TEST_IDS.THREAD_1 },
                mockCommsApi,
            ),
        ).rejects.toThrow('targetId needs targetType')
    })
})
