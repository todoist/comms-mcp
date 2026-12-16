import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { z } from 'zod'
import { createMockChannel, extractStructuredContent, TEST_IDS } from '../utils/test-helpers.js'
import { ToolNames } from '../utils/tool-names.js'
import { updateChannel } from './update-channel.js'

const mockCommsApi = vi.mocked(
    {
        channels: {
            updateChannel: vi.fn(),
        },
    } as unknown as CommsApi,
    true,
)

const { UPDATE_CHANNEL } = ToolNames

describe(`${UPDATE_CHANNEL} tool`, () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('should update channel fields', async () => {
        const channel = createMockChannel({
            name: 'Engineering',
            description: 'Engineering discussions',
            public: false,
            userIds: [TEST_IDS.USER_1, TEST_IDS.USER_2],
        })
        mockCommsApi.channels.updateChannel.mockResolvedValue(channel)

        const result = await updateChannel.execute(
            {
                channelId: TEST_IDS.CHANNEL_1,
                name: 'Engineering',
                description: 'Engineering discussions',
                public: false,
            },
            mockCommsApi,
        )

        expect(mockCommsApi.channels.updateChannel).toHaveBeenCalledWith({
            id: TEST_IDS.CHANNEL_1,
            name: 'Engineering',
            description: 'Engineering discussions',
            public: false,
        })

        expect(extractStructuredContent(result)).toEqual({
            type: 'update_channel_result',
            success: true,
            channelId: TEST_IDS.CHANNEL_1,
            name: 'Engineering',
            workspaceId: TEST_IDS.WORKSPACE_1,
            description: 'Engineering discussions',
            public: false,
            archived: false,
            creator: TEST_IDS.USER_1,
            created: '2024-01-01T00:00:00.000Z',
            channelUrl: channel.url,
            userIds: [TEST_IDS.USER_1, TEST_IDS.USER_2],
        })
    })

    it('should clear description without replaying the channel name', async () => {
        const channel = createMockChannel({ name: 'Engineering', description: null })
        delete (channel as { url?: string }).url
        mockCommsApi.channels.updateChannel.mockResolvedValue(channel)

        const result = await updateChannel.execute(
            {
                channelId: TEST_IDS.CHANNEL_1,
                description: null,
            },
            mockCommsApi,
        )

        expect(mockCommsApi.channels.updateChannel).toHaveBeenCalledWith({
            id: TEST_IDS.CHANNEL_1,
            description: null,
        })

        const structuredContent = extractStructuredContent(result)
        expect(structuredContent).not.toHaveProperty('description')
        expect(structuredContent.channelUrl).toContain(`/ch/${TEST_IDS.CHANNEL_1}`)
    })

    it('should update color and iconName without replaying the channel name', async () => {
        const channel = createMockChannel({ name: 'Engineering', color: 4, iconName: 'airplane' })
        mockCommsApi.channels.updateChannel.mockResolvedValue(channel)

        const result = await updateChannel.execute(
            { channelId: TEST_IDS.CHANNEL_1, color: 4, iconName: 'airplane' },
            mockCommsApi,
        )

        expect(mockCommsApi.channels.updateChannel).toHaveBeenCalledWith({
            id: TEST_IDS.CHANNEL_1,
            color: 4,
            iconName: 'airplane',
        })
        const structuredContent = extractStructuredContent(result)
        expect(structuredContent).toHaveProperty('color', 4)
        expect(structuredContent).toHaveProperty('iconName', 'airplane')
    })

    it.each([
        ['color 0', { color: 0 }],
        ['iconName null, which resets the icon', { iconName: null }],
    ])('should accept %s alone as an update', async (_label, value) => {
        mockCommsApi.channels.updateChannel.mockResolvedValue(createMockChannel())

        await updateChannel.execute({ channelId: TEST_IDS.CHANNEL_1, ...value }, mockCommsApi)

        expect(mockCommsApi.channels.updateChannel).toHaveBeenCalledWith({
            id: TEST_IDS.CHANNEL_1,
            ...value,
        })
    })

    it.each([
        ['negative color', { color: -1 }],
        ['fractional color', { color: 1.5 }],
        ['color past the palette', { color: 12 }],
        ['unknown iconName', { iconName: 'rocket' }],
    ])('should reject a %s', (_label, value) => {
        const schema = z.object(updateChannel.parameters)

        expect(schema.safeParse({ channelId: TEST_IDS.CHANNEL_1, ...value }).success).toBe(false)
    })

    it('should reject empty updates', async () => {
        await expect(
            updateChannel.execute({ channelId: TEST_IDS.CHANNEL_1 }, mockCommsApi),
        ).rejects.toThrow(
            'At least one of `name`, `description`, `public`, `color`, or `iconName` must be provided.',
        )

        expect(mockCommsApi.channels.updateChannel).not.toHaveBeenCalled()
    })
})
