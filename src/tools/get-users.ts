import {
    isRestrictedWorkspaceUser,
    type UserType,
    type VisibleWorkspaceUser,
} from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { resolveUsersWithLog } from '../utils/degrade.js'
import { pageByOffset } from '../utils/offset-page.js'
import { GetUsersOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace, from get-workspaces.'),
    userIds: z
        .array(z.number())
        .optional()
        .describe(
            'Optional array of specific user IDs to fetch. If not provided or empty array, lists workspace users a page at a time.',
        ),
    searchText: z
        .string()
        .optional()
        .describe('Optional search text to filter users by name or email (case-insensitive).'),
    limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe(
            'Users per page when listing the workspace. Defaults to 30. Not with userIds, which returns every user asked for.',
        ),
    cursor: z
        .string()
        .optional()
        .describe(
            'Cursor for the next page, from the previous call. Pass the same other arguments with it.',
        ),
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
    hasMore?: true
    cursor?: string
}

const DEFAULT_LIMIT = 30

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
        "Find people in a workspace to get their user IDs for mentions, recipients and filters. Lists members a page at a time (follow hasMore with cursor), returns the users in userIds, or matches searchText against names and emails. Returns each user's ID, name, short name, email, role and time zone.",
    parameters: ArgsSchema,
    outputSchema: GetUsersOutputSchema.shape,
    annotations: {
        title: 'Comms: Find People in a Workspace',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
    },
    async execute(args, client) {
        const { workspaceId, userIds, searchText } = args
        if (userIds?.length && (args.limit !== undefined || args.cursor !== undefined)) {
            throw new Error(
                '`limit` and `cursor` do not apply with `userIds`: it returns every user asked for in one call.',
            )
        }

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
        // An explicit list of IDs comes back whole; listing the workspace is paged.
        const page = userIds?.length
            ? { items: matchedUsers, hasMore: false }
            : pageByOffset(matchedUsers, {
                  limit: args.limit ?? DEFAULT_LIMIT,
                  cursor: args.cursor,
                  tool: ToolNames.GET_USERS,
                  filters: { workspaceId, searchText },
              })
        const structuredContent: GetUsersStructured = {
            type: 'get_users',
            users: page.items.map(toUserData),
            ...(page.hasMore ? { hasMore: true as const, cursor: page.cursor } : {}),
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof GetUsersOutputSchema.shape>

export { getUsers, type GetUsersStructured }
