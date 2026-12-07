import { type CommsApi, CommsRequestError } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { createMockDraft, extractTextContent, TEST_IDS } from '../utils/test-helpers.js'
import { deleteDraft } from './delete-draft.js'

const mockCommsApi = vi.mocked(
    { drafts: { removeDraft: vi.fn(), getDrafts: vi.fn() } } as unknown as CommsApi,
    true,
)

const args = {
    workspaceId: TEST_IDS.WORKSPACE_1,
    targetType: 'thread',
    targetId: TEST_IDS.THREAD_1,
    version: 3,
} as const

describe('delete-draft tool', () => {
    beforeEach(() => vi.clearAllMocks())

    it('discards the draft at the version the user saw, without posting it', async () => {
        mockCommsApi.drafts.removeDraft.mockResolvedValue({ version: 4, deleted: true })

        const result = await deleteDraft.execute(args, mockCommsApi)

        expect(mockCommsApi.drafts.removeDraft).toHaveBeenCalledWith({
            workspaceId: TEST_IDS.WORKSPACE_1,
            kind: 'comment',
            threadId: TEST_IDS.THREAD_1,
            baseVersion: 3,
        })
        expect(result.structuredContent).toEqual({
            type: 'delete_draft_result',
            success: true,
            targetType: 'thread',
            targetId: TEST_IDS.THREAD_1,
        })
        expect(extractTextContent(result)).toContain('Nothing was posted.')
    })

    it('deletes nothing and shows the current text when the draft changed since', async () => {
        mockCommsApi.drafts.removeDraft.mockRejectedValue(
            new CommsRequestError('Conflict', 409, {
                error_code: 230,
                error_extra: { version: 4, deleted: false },
            }),
        )
        mockCommsApi.drafts.getDrafts.mockResolvedValue([
            createMockDraft({ content: 'Rewritten by the user', version: 4 }),
        ])

        await expect(deleteDraft.execute(args, mockCommsApi)).rejects.toThrow(
            `The reply draft on thread ${TEST_IDS.THREAD_1} changed after version 3; it is now version 4. Nothing was deleted.\n\nIts current text:\n\nRewritten by the user`,
        )
    })
})
