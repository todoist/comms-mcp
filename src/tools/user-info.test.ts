import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { UserInfoOutputSchema } from '../utils/output-schemas.js'
import {
    createMockUser,
    extractStructuredContent,
    TEST_ERRORS,
    TEST_IDS,
} from '../utils/test-helpers.js'
import { ToolNames } from '../utils/tool-names.js'
import { userInfo } from './user-info.js'

// Mock the Comms API
const mockCommsApi = vi.mocked(
    {
        users: {
            getSessionUser: vi.fn(),
        },
    } as unknown as CommsApi,
    true,
)

const { USER_INFO } = ToolNames

describe(`${USER_INFO} tool`, () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('should generate user info with all required fields', async () => {
        const mockUser = createMockUser()

        mockCommsApi.users.getSessionUser.mockResolvedValue(mockUser)

        const result = await userInfo.execute({}, mockCommsApi)

        expect(mockCommsApi.users.getSessionUser).toHaveBeenCalledWith()

        expect(extractStructuredContent(result)).toEqual({
            type: 'user_info',
            userId: TEST_IDS.USER_1,
            email: 'test@example.com',
            name: 'Test User',
            shortName: 'Test',
            timezone: 'UTC',
            lang: 'en',
        })
    })

    it('should handle different timezones', async () => {
        const mockUser = createMockUser({
            timezone: 'America/New_York',
        })

        mockCommsApi.users.getSessionUser.mockResolvedValue(mockUser)

        const result = await userInfo.execute({}, mockCommsApi)

        const structuredContent = extractStructuredContent(result)
        expect(structuredContent.timezone).toBe('America/New_York')
    })

    it('reports the active status with its end and effects', async () => {
        mockCommsApi.users.getSessionUser.mockResolvedValue(
            createMockUser({
                status: {
                    message: 'On holiday',
                    emoji: '🏝️',
                    activeUntil: '2026-11-10T07:00:00Z',
                    effects: { pauseNotifications: { scope: { mode: 'all' } } },
                },
            }),
        )

        const result = await userInfo.execute({}, mockCommsApi)

        const structured = extractStructuredContent(result)
        expect(structured.status).toStrictEqual({
            message: 'On holiday',
            emoji: '🏝️',
            activeUntil: '2026-11-10T07:00:00.000Z',
            pauseNotifications: true,
            pauseActivity: false,
        })
        expect(UserInfoOutputSchema.safeParse(structured).success).toBe(true)
    })

    // A status can be just an emoji, which Comms returns with a null or absent message.
    it.each([
        ['null', { message: null, emoji: '🎯' }],
        ['absent', { emoji: '🎯' }],
    ])('reports an emoji-only status whose message is %s', async (_label, status) => {
        mockCommsApi.users.getSessionUser.mockResolvedValue(createMockUser({ status }))

        const result = await userInfo.execute({}, mockCommsApi)

        const structured = extractStructuredContent(result)
        expect(structured.status).toStrictEqual({
            emoji: '🎯',
            pauseNotifications: false,
            pauseActivity: false,
        })
        expect(UserInfoOutputSchema.safeParse(structured).success).toBe(true)
    })

    it('reports an end it cannot read as sent, rather than failing', async () => {
        mockCommsApi.users.getSessionUser.mockResolvedValue(
            createMockUser({ status: { message: 'Away', activeUntil: 'tomorrow' } }),
        )

        const result = await userInfo.execute({}, mockCommsApi)

        expect(extractStructuredContent(result).status).toStrictEqual({
            message: 'Away',
            activeUntil: 'tomorrow',
            pauseNotifications: false,
            pauseActivity: false,
        })
    })

    it.each([
        ['missing', {}],
        ['null', { status: null }],
    ])('reports no status when it is %s', async (_label, overrides) => {
        mockCommsApi.users.getSessionUser.mockResolvedValue(createMockUser(overrides))

        const result = await userInfo.execute({}, mockCommsApi)

        const structured = extractStructuredContent(result)
        expect(structured).not.toHaveProperty('status')
        expect(UserInfoOutputSchema.safeParse(structured).success).toBe(true)
    })

    it('should propagate API errors', async () => {
        const apiError = new Error(TEST_ERRORS.API_UNAUTHORIZED)
        mockCommsApi.users.getSessionUser.mockRejectedValue(apiError)

        await expect(userInfo.execute({}, mockCommsApi)).rejects.toThrow(
            TEST_ERRORS.API_UNAUTHORIZED,
        )
    })
})
