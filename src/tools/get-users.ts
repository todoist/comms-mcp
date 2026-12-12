import {
    isRestrictedWorkspaceUser,
    type UserType,
    type VisibleWorkspaceUser,
} from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { resolveUsersWithLog } from '../utils/degrade.js'
import { GetUsersOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace ID to get users from.'),
    userIds: z
        .array(z.number())
        .optional()
        .describe(
            'Optional array of specific user IDs to fetch. If not provided or empty array, fetches all workspace users.',
        ),
    searchText: z
        .string()
        .optional()
        .describe('Optional search text to filter users by name or email (case-insensitive).'),
}

type UserData = {
    id: number
    name: string
    shortName: string
    email?: string
    userType?: UserType
    removed?: true
    timezone?: string
    restricted?: boolean
}

type GetUsersStructured = Record<string, unknown> & {
    type: 'get_users'
    users: UserData[]
}

// A restricted profile carries no email, user type or timezone, so those stay
// absent rather than being filled with a placeholder. Defaults are left out to
// save tokens: `removed` only when true, `userType` only when not "USER".
function toUserData(user: VisibleWorkspaceUser): UserData {
    const base = {
        id: user.id,
        name: user.fullName,
        shortName: user.shortName,
        ...(user.removed && { removed: true as const }),
    }
    if (isRestrictedWorkspaceUser(user)) {
        return { ...base, restricted: true }
    }
    return {
        ...base,
        ...(user.email && { email: user.email }),
        ...(user.userType !== 'USER' && { userType: user.userType }),
        timezone: user.timezone,
    }
}

const getUsers = {
    name: ToolNames.GET_USERS,
    description:
        'Get users from a workspace. Retrieves all workspace users by default, or specific users if userIds array is provided. Supports optional case-insensitive search filtering by name or email.',
    parameters: ArgsSchema,
    outputSchema: GetUsersOutputSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async execute(args, client) {
        const { workspaceId, userIds, searchText } = args

        let users: VisibleWorkspaceUser[]
        if (!userIds || userIds.length === 0) {
            users = await client.workspaceUsers.getWorkspaceUsers({ workspaceId })
        } else {
            const byId = await resolveUsersWithLog(
                client,
                ToolNames.GET_USERS,
                'failed to resolve user',
                workspaceId,
                userIds,
            )
            users = userIds.flatMap((id) => byId.get(id) ?? [])
        }

        // Apply search filter if provided, before building output objects
        let matchedUsers = users
        if (searchText) {
            const searchLower = searchText.toLowerCase()
            matchedUsers = users.filter((user) => {
                const nameMatch = user.fullName.toLowerCase().includes(searchLower)
                const email = isRestrictedWorkspaceUser(user) ? undefined : user.email
                const emailMatch = email?.toLowerCase().includes(searchLower) || false
                return nameMatch || emailMatch
            })
        }
        const structuredContent: GetUsersStructured = {
            type: 'get_users',
            users: matchedUsers.map(toUserData),
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof GetUsersOutputSchema.shape>

export { getUsers, type GetUsersStructured }
