import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import {
    extractStructuredContent,
    TEST_ERRORS,
    TEST_IDS,
    usersByIds,
} from '../utils/test-helpers.js'
import { ToolNames } from '../utils/tool-names.js'
import { getUsers } from './get-users.js'

// Mock the Comms API
const mockCommsApi = vi.mocked(
    {
        workspaceUsers: {
            getWorkspaceUsers: vi.fn(),
            getUsersByIds: vi.fn(),
        },
    } as unknown as CommsApi,
    true,
)

const { GET_USERS } = ToolNames

const createMockWorkspaceUser = (overrides: Partial<Record<string, unknown>> = {}) => ({
    id: TEST_IDS.USER_1,
    fullName: 'Alice Johnson',
    shortName: 'Alice',
    email: 'alice@example.com',
    removed: false,
    timezone: 'America/New_York',
    userType: 'USER' as const,
    version: 1,
    ...overrides,
})

// The reduced profile the API sends when the viewer may not see a user in full.
const createMockRestrictedUser = (overrides: Partial<Record<string, unknown>> = {}) => ({
    id: TEST_IDS.USER_2,
    fullName: 'Alex',
    firstName: 'Alex',
    shortName: 'Alex',
    removed: true,
    restricted: true as const,
    setupPending: false,
    version: 0,
    ...overrides,
})

describe(`${GET_USERS} tool`, () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    describe('fetching all users', () => {
        it('should fetch all workspace users by default', async () => {
            const mockUsers = [
                createMockWorkspaceUser(),
                createMockWorkspaceUser({
                    id: TEST_IDS.USER_2,
                    fullName: 'Bob Smith',
                    shortName: 'Bob',
                    email: 'bob@example.com',
                    userType: 'ADMIN',
                }),
                createMockWorkspaceUser({
                    id: TEST_IDS.USER_3,
                    fullName: 'Charlie Person',
                    shortName: 'Charlie',
                    email: 'charlie@example.com',
                }),
            ]

            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(mockUsers as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            expect(mockCommsApi.workspaceUsers.getWorkspaceUsers).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
            })

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent).toEqual({
                type: 'get_users',
                users: [
                    {
                        id: TEST_IDS.USER_1,
                        name: 'Alice Johnson',
                        shortName: 'Alice',
                        email: 'alice@example.com',
                        timezone: 'America/New_York',
                    },
                    {
                        id: TEST_IDS.USER_2,
                        name: 'Bob Smith',
                        shortName: 'Bob',
                        email: 'bob@example.com',
                        userType: 'ADMIN',
                        timezone: 'America/New_York',
                    },
                    {
                        id: TEST_IDS.USER_3,
                        name: 'Charlie Person',
                        shortName: 'Charlie',
                        email: 'charlie@example.com',
                        timezone: 'America/New_York',
                    },
                ],
                total: 3,
            })
        })

        it('should handle empty userIds array (fetch all)', async () => {
            const mockUsers = [createMockWorkspaceUser()]

            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(mockUsers as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, userIds: [] },
                mockCommsApi,
            )

            expect(mockCommsApi.workspaceUsers.getWorkspaceUsers).toHaveBeenCalledWith({
                workspaceId: TEST_IDS.WORKSPACE_1,
            })

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.users).toHaveLength(1)
        })
    })

    describe('fetching specific users', () => {
        it('should fetch specific users in one request, in the order requested', async () => {
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([
                    createMockWorkspaceUser(),
                    createMockWorkspaceUser({
                        id: TEST_IDS.USER_2,
                        fullName: 'Bob Smith',
                        shortName: 'Bob',
                        email: 'bob@example.com',
                    }),
                ]),
            )

            const result = await getUsers.execute(
                {
                    workspaceId: TEST_IDS.WORKSPACE_1,
                    userIds: [TEST_IDS.USER_2, TEST_IDS.USER_1],
                },
                mockCommsApi,
            )

            expect(mockCommsApi.workspaceUsers.getUsersByIds).toHaveBeenCalledTimes(1)
            expect(mockCommsApi.workspaceUsers.getWorkspaceUsers).not.toHaveBeenCalled()

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.users.map((user) => [user.id, user.name])).toEqual([
                [TEST_IDS.USER_2, 'Bob Smith'],
                [TEST_IDS.USER_1, 'Alice Johnson'],
            ])
        })

        it('should handle single user ID', async () => {
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([createMockWorkspaceUser()]),
            )

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, userIds: [TEST_IDS.USER_1] },
                mockCommsApi,
            )

            expect(mockCommsApi.workspaceUsers.getUsersByIds).toHaveBeenCalledTimes(1)

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.users).toHaveLength(1)
            expect(structuredContent.users[0]?.id).toBe(TEST_IDS.USER_1)
        })

        it('should report a restricted user without a user type or timezone', async () => {
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([createMockRestrictedUser()]),
            )

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, userIds: [TEST_IDS.USER_2] },
                mockCommsApi,
            )

            const user = extractStructuredContent(result).users[0]
            expect(user?.name).toBe('Alex')
            expect(user?.restricted).toBe(true)
            expect(user?.userType).toBeUndefined()
            expect(user?.timezone).toBeUndefined()
            expect(user?.email).toBeUndefined()
        })

        it('should skip a user that cannot be fetched rather than failing', async () => {
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(
                usersByIds([createMockWorkspaceUser()]),
            )

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, userIds: [TEST_IDS.USER_1, TEST_IDS.USER_2] },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.users).toHaveLength(1)
            expect(structuredContent.users[0]?.id).toBe(TEST_IDS.USER_1)
        })
    })

    describe('paging', () => {
        function users(count: number) {
            return Array.from({ length: count }, (_, i) =>
                createMockWorkspaceUser({ id: 1000 + i, fullName: `User ${i}` }),
            )
        }

        it('should return 30 users by default, with a cursor for the rest', async () => {
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(users(35) as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            expect(result.structuredContent.users).toHaveLength(30)
            expect(result.structuredContent.hasMore).toBe(true)
            expect(result.structuredContent.cursor).toEqual(expect.any(String))
            expect(result.structuredContent.total).toBe(35)
        })

        it('should walk every user once with limit and cursor', async () => {
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(users(5) as never)

            const seen: number[] = []
            const pageSizes: number[] = []
            let cursor: string | undefined
            do {
                const result = await getUsers.execute(
                    { workspaceId: TEST_IDS.WORKSPACE_1, limit: 2, cursor },
                    mockCommsApi,
                )
                seen.push(...result.structuredContent.users.map((u) => u.id))
                pageSizes.push(result.structuredContent.users.length)
                cursor = result.structuredContent.cursor
            } while (cursor)

            expect(pageSizes).toEqual([2, 2, 1])
            expect(seen).toEqual([1000, 1001, 1002, 1003, 1004])
        })

        it('should reject a cursor when searchText changed', async () => {
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(users(5) as never)
            const first = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, limit: 2, searchText: 'user' },
                mockCommsApi,
            )

            await expect(
                getUsers.execute(
                    {
                        workspaceId: TEST_IDS.WORKSPACE_1,
                        limit: 2,
                        cursor: first.structuredContent.cursor,
                    },
                    mockCommsApi,
                ),
            ).rejects.toThrow('`cursor` came from a call with other arguments.')
        })

        it('should return every requested user when userIds are given', async () => {
            const requested = users(35)
            mockCommsApi.workspaceUsers.getUsersByIds.mockImplementation(usersByIds(requested))

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, userIds: requested.map((u) => u.id) },
                mockCommsApi,
            )

            expect(result.structuredContent.users).toHaveLength(35)
            expect(result.structuredContent).not.toHaveProperty('hasMore')
        })

        it.each([{ limit: 10 }, { cursor: 'abc' }])(
            'should reject %o with userIds, which returns every user in one call',
            async (paging) => {
                await expect(
                    getUsers.execute(
                        {
                            workspaceId: TEST_IDS.WORKSPACE_1,
                            userIds: [TEST_IDS.USER_1],
                            ...paging,
                        },
                        mockCommsApi,
                    ),
                ).rejects.toThrow(
                    '`limit` and `cursor` do not apply with `userIds`: it returns every user asked for in one call.',
                )
                expect(mockCommsApi.workspaceUsers.getUsersByIds).not.toHaveBeenCalled()
            },
        )

        it('should search every user before paging', async () => {
            const all = [...users(40), createMockWorkspaceUser({ id: 2000, fullName: 'Zed Late' })]
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(all as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, searchText: 'zed' },
                mockCommsApi,
            )

            expect(result.structuredContent.users.map((u) => u.id)).toEqual([2000])
            expect(result.structuredContent).not.toHaveProperty('hasMore')
        })
    })

    describe('search filtering', () => {
        it('should filter users by name (case-insensitive)', async () => {
            const mockUsers = [
                createMockWorkspaceUser({ fullName: 'Alice Johnson' }),
                createMockWorkspaceUser({
                    id: TEST_IDS.USER_2,
                    fullName: 'Bob Smith',
                    email: 'bob@example.com',
                }),
                createMockWorkspaceUser({
                    id: TEST_IDS.USER_3,
                    fullName: 'Alice Cooper',
                    email: 'alice2@example.com',
                }),
            ]

            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(mockUsers as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, searchText: 'alice' },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.users.map((user) => user.name)).toEqual([
                'Alice Johnson',
                'Alice Cooper',
            ])
        })

        it('should filter users by email (case-insensitive)', async () => {
            const mockUsers = [
                createMockWorkspaceUser({ fullName: 'Alice', email: 'alice@company.com' }),
                createMockWorkspaceUser({
                    id: TEST_IDS.USER_2,
                    fullName: 'Bob',
                    email: 'bob@different.com',
                }),
            ]

            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(mockUsers as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, searchText: 'COMPANY' },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.users.map((user) => user.name)).toEqual(['Alice'])
        })

        it('should handle no search matches', async () => {
            const mockUsers = [createMockWorkspaceUser()]

            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(mockUsers as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1, searchText: 'nonexistent' },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.users).toHaveLength(0)
        })
    })

    describe('user details', () => {
        it('should report user type and removed status', async () => {
            const mockUsers = [
                createMockWorkspaceUser({ userType: 'ADMIN', removed: false }),
                createMockWorkspaceUser({
                    id: TEST_IDS.USER_2,
                    fullName: 'Guest User',
                    userType: 'GUEST',
                    removed: true,
                }),
            ]

            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(mockUsers as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const [admin, guest] = extractStructuredContent(result).users
            expect(admin).toHaveProperty('userType', 'ADMIN')
            expect(admin).not.toHaveProperty('removed')
            expect(guest).toHaveProperty('userType', 'GUEST')
            expect(guest).toHaveProperty('removed', true)
        })

        it('should omit the default user type and removed status', async () => {
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue([
                createMockWorkspaceUser({ userType: 'USER', removed: false }),
            ] as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const [user] = extractStructuredContent(result).users
            expect(user).not.toHaveProperty('userType')
            expect(user).not.toHaveProperty('removed')
        })

        it('should handle users without email', async () => {
            const mockUsers = [createMockWorkspaceUser({ email: undefined })]

            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue(mockUsers as never)

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent.users[0]).not.toHaveProperty('email')
        })
    })

    describe('error handling', () => {
        it('should propagate API errors', async () => {
            const apiError = new Error(TEST_ERRORS.API_UNAUTHORIZED)
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockRejectedValue(apiError)

            await expect(
                getUsers.execute({ workspaceId: TEST_IDS.WORKSPACE_1 }, mockCommsApi),
            ).rejects.toThrow(TEST_ERRORS.API_UNAUTHORIZED)
        })
    })

    describe('edge cases', () => {
        it('should handle empty user list', async () => {
            mockCommsApi.workspaceUsers.getWorkspaceUsers.mockResolvedValue([])

            const result = await getUsers.execute(
                { workspaceId: TEST_IDS.WORKSPACE_1 },
                mockCommsApi,
            )

            const structuredContent = extractStructuredContent(result)
            expect(structuredContent).toEqual({ type: 'get_users', users: [], total: 0 })
        })
    })
})
