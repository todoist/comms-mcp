import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import {
    createMockChannel,
    extractStructuredContent,
    TEST_ERRORS,
    TEST_IDS,
} from '../utils/test-helpers.js'
import { ToolNames } from '../utils/tool-names.js'
import { getUsers } from './get-users.js'
import { listChannels } from './list-channels.js'

const mockCommsApi = vi.mocked(
    {
        channels: {
            getChannels: vi.fn(),
        },
        workspaceUsers: {
            getUsersByIds: vi.fn(),
            getWorkspaceUsers: vi.fn(),
        },
    } as unknown as CommsApi,
    true,
)

const { LIST_CHANNELS } = ToolNames

describe(`${LIST_CHANNELS} tool`, () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    describe('listing channels', () => {
        it('should list all channels in a workspace', async () => {
            const otherChannelId = 'channel-id-other'
            const mockChannels = [
                createMockChannel(),
                createMockChannel({
                    id: otherChannelId,
                    name: 'Engineering',
                    public: false,
                    creator: TEST_IDS.USER_2,
                    url: 'https://comms.todoist.com/1/ch/channel-id-other/',
                }),
            ]

            mockCommsApi.channels.getChannels.mockResolvedValue(mockChannels)

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            expect(mockCommsApi.channels.getChannels).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                archived: false,
            })

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent).toEqual({
                type: 'list_channels',
                channels: [
                    {
                        id: TEST_IDS.CHANNEL_1,
                        name: 'General',
                        public: true,
                        creatorId: TEST_IDS.USER_1,
                        channelUrl: `https://comms.todoist.com/${TEST_IDS.WORKSPACE_1}/ch/${TEST_IDS.CHANNEL_1}/`,
                    },
                    {
                        id: otherChannelId,
                        name: 'Engineering',
                        public: false,
                        creatorId: TEST_IDS.USER_2,
                        channelUrl: 'https://comms.todoist.com/1/ch/channel-id-other/',
                    },
                ],
                total: 2,
            })
        })

        it('should handle empty channel list', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent).toEqual({
                type: 'list_channels',
                channels: [],
                total: 0,
            })
        })

        it('should handle single channel', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([createMockChannel()])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels.map((channel) => channel.id)).toEqual([
                TEST_IDS.CHANNEL_1,
            ])
        })
    })

    describe('paging', () => {
        function channels(count: number) {
            return Array.from({ length: count }, (_, i) =>
                createMockChannel({ id: `channel-${i}`, name: `Channel ${i}` }),
            )
        }

        it('should return 30 channels by default, with a cursor for the rest', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue(channels(35))

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            expect(result.structuredContent.channels).toHaveLength(30)
            expect(result.structuredContent.hasMore).toBe(true)
            expect(result.structuredContent.cursor).toEqual(expect.any(String))
            expect(result.structuredContent.total).toBe(35)
        })

        it('should walk every channel once with limit and cursor', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue(channels(5))

            const seen: string[] = []
            const pageSizes: number[] = []
            let cursor: string | undefined
            do {
                const result = await listChannels.execute(
                    { workspaceId: TEST_IDS.WORKSPACE_1, limit: 2, cursor },
                    mockCommsApi,
                )
                seen.push(...result.structuredContent.channels.map((c) => c.id))
                pageSizes.push(result.structuredContent.channels.length)
                cursor = result.structuredContent.cursor
            } while (cursor)

            expect(pageSizes).toEqual([2, 2, 1])
            expect(seen).toEqual(channels(5).map((c) => c.id))
        })

        it('should reject a cursor from get-users', async () => {
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(
                Array.from({ length: 3 }, (_, i) => ({
                    id: 1000 + i,
                    fullName: `User ${i}`,
                    shortName: `User ${i}`,
                    email: `user${i}@example.com`,
                    userType: 'USER',
                    timezone: 'UTC',
                    removed: false,
                })) as never,
            )
            mockCommsApi.channels.getChannels.mockResolvedValue(channels(5))
            const users = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 1 },
                mockCommsApi,
            )

            await expect(
                listChannels.execute(
                    {
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        limit: 2,
                        cursor: users.structuredContent.cursor,
                    },
                    mockCommsApi,
                ),
            ).rejects.toThrow('`cursor` is not a list-channels cursor.')
        })

        it('should reject a cursor when searchText or includeArchived changed', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue(channels(5))
            const first = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 2, searchText: 'channel' },
                mockCommsApi,
            )
            const { cursor } = first.structuredContent

            for (const changed of [
                {},
                { searchText: 'other' },
                { searchText: 'channel', includeArchived: true },
            ]) {
                await expect(
                    listChannels.execute(
                        { workspaceId: TEST_IDS.WORKSPACE_1, limit: 2, cursor, ...changed },
                        mockCommsApi,
                    ),
                ).rejects.toThrow(
                    '`cursor` came from a call with other arguments. Pass the same arguments with it, or leave cursor out to start again.',
                )
            }
        })

        it('should leave out hasMore and cursor on the last page, and still send the total', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue(channels(3))

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            expect(result.structuredContent).not.toHaveProperty('hasMore')
            expect(result.structuredContent).not.toHaveProperty('cursor')
            expect(result.structuredContent.total).toBe(3)
        })

        it('should suggest includeArchived when no active channel matches searchText', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue(channels(3))

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, searchText: 'old project' },
                mockCommsApi,
            )

            expect(result.structuredContent.channels).toEqual([])
            expect(result.structuredContent.notes).toEqual([
                'No active channel matches searchText. Set includeArchived to true to search archived channels too.',
            ])
        })

        it('should leave out notes when archived channels were searched too', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue(channels(3))

            const result = await listChannels.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    searchText: 'old project',
                    includeArchived: true,
                },
                mockCommsApi,
            )

            expect(result.structuredContent).not.toHaveProperty('notes')
        })

        it('should find channels by name or description before paging', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([
                ...channels(40),
                createMockChannel({ id: 'design', name: 'Design Team' }),
                createMockChannel({ id: 'ux', name: 'UX', description: 'Design reviews' }),
            ])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, searchText: 'design' },
                mockCommsApi,
            )

            expect(result.structuredContent.channels.map((c) => c.id)).toEqual(['design', 'ux'])
        })
    })

    describe('channel details', () => {
        it('should include description when present', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([
                createMockChannel({ description: 'Main discussion channel' }),
            ])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels[0]).toHaveProperty(
                'description',
                'Main discussion channel',
            )
        })

        it('should omit description when not present', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([createMockChannel()])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels[0]).not.toHaveProperty('description')
        })

        it('should show archived status', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([
                createMockChannel({ archived: true }),
            ])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels[0].archived).toBe(true)
        })

        it('should omit archived when the channel is active', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([createMockChannel()])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels[0]).not.toHaveProperty('archived')
        })

        it('should include color and iconName when present, grey (0) included', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([
                createMockChannel({ color: 0, iconName: 'heart' }),
            ])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels[0]).toHaveProperty('color', 0)
            expect(structuredContent.channels[0]).toHaveProperty('iconName', 'heart')
        })

        it('should omit color and iconName when not present', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([createMockChannel()])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels[0]).not.toHaveProperty('color')
            expect(structuredContent.channels[0]).not.toHaveProperty('iconName')
        })

        it('should report a colour outside the palette as grey, as the app shows it, and log it', async () => {
            const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
            mockCommsApi.channels.getChannels.mockResolvedValue([createMockChannel({ color: 14 })])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels[0]).toHaveProperty('color', 0)
            expect(consoleErrorSpy).toHaveBeenCalledWith(
                'Channel colour outside the palette, reported as grey (0)',
                { channelId: TEST_IDS.CHANNEL_1, color: 14 },
            )
            consoleErrorSpy.mockRestore()
        })
    })

    describe('creator', () => {
        it('returns the creator ID without looking up the creator', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([
                createMockChannel({ creator: TEST_IDS.USER_2 }),
            ])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const { channels } = extractStructuredContent(result)
            expect(channels[0]).toHaveProperty('creatorId', TEST_IDS.USER_2)
            expect(channels[0]).not.toHaveProperty('creatorName')
            expect(mockCommsApi.workspaceUsers.getUsersByIds).not.toHaveBeenCalled()
        })
    })

    describe('includeArchived', () => {
        // Without the archived flag the API returns active and archived channels together;
        // archived: false returns the active ones only.
        it('should ask the API for active channels only by default', async () => {
            mockCommsApi.channels.getChannels.mockResolvedValue([createMockChannel()])

            await listChannels.execute({ workspaceId: TEST_IDS.WORKSPACE_1 }, mockCommsApi)

            expect(mockCommsApi.channels.getChannels).toHaveBeenCalledTimes(1)
            expect(mockCommsApi.channels.getChannels).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
                archived: false,
            })
        })

        it('should fetch active and archived channels in one call when includeArchived is true', async () => {
            const activeChannel = createMockChannel({ name: 'Active' })
            const archivedChannel = createMockChannel({
                id: 'channel-id-2',
                name: 'Archived',
                archived: true,
                creator: TEST_IDS.USER_1,
            })
            mockCommsApi.channels.getChannels.mockResolvedValue([activeChannel, archivedChannel])

            const result = await listChannels.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, includeArchived: true },
                mockCommsApi,
            )

            expect(mockCommsApi.channels.getChannels).toHaveBeenCalledTimes(1)
            expect(mockCommsApi.channels.getChannels).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
            })

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.channels).toHaveLength(2)
            expect(structuredContent.channels).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ name: 'Active' }),
                    expect.objectContaining({ name: 'Archived', archived: true }),
                ]),
            )
            expect(structuredContent.channels.find((c) => c.name === 'Active')).not.toHaveProperty(
                'archived',
            )
        })
    })

    describe('error handling', () => {
        it('should propagate API errors', async () => {
            const apiError = new Error(TEST_ERRORS.API_UNAUTHORIZED)
            mockCommsApi.channels.getChannels.mockRejectedValue(apiError)

            await expect(
                listChannels.execute({ workspaceId: TEST_IDS.WORKSPACE_1 }, mockCommsApi),
            ).rejects.toThrow(TEST_ERRORS.API_UNAUTHORIZED)
        })
    })
})
