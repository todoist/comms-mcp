import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { degradeAllWithLog, resolveUsersWithLog } from '../utils/degrade.js'
import { type SearchContentOutput, SearchContentOutputSchema } from '../utils/output-schemas.js'
import { toRawSearchResults, toSearchResultItems } from '../utils/search-results.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    query: z.string().min(1).describe('Words to search for.'),
    workspaceId: z.number().describe('The workspace, from get-workspaces.'),
    channelIds: z
        .array(z.string())
        .optional()
        .describe('Only results from these channels, from list-channels.'),
    authorIds: z
        .array(z.number())
        .max(1)
        .optional()
        .describe('Only results by this user, from get-users, e.g. [123].'),
    mentionSelf: z.boolean().optional().describe('Only results that mention you.'),
    dateFrom: z.string().optional().describe('From this UTC day (YYYY-MM-DD).'),
    dateTo: z.string().optional().describe('Through this UTC day (YYYY-MM-DD).'),
    limit: z.number().int().min(1).max(100).optional().default(30).describe('Results per page.'),
    cursor: z
        .string()
        .optional()
        .describe(
            'Cursor for the next page, from the previous call. Pass the same other arguments with it.',
        ),
}

type SearchContentStructured = SearchContentOutput

const searchContent = {
    name: ToolNames.SEARCH_CONTENT,
    description:
        "Search a workspace's threads, comments and messages by keyword, optionally by channel, author, date or mentions of you. Returns each match's text, author, date, URL and the IDs of its thread, comment, conversation or message, paged with cursor.",
    parameters: ArgsSchema,
    outputSchema: SearchContentOutputSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async execute(args, client) {
        const {
            query,
            workspaceId,
            channelIds,
            authorIds,
            mentionSelf,
            dateFrom,
            dateTo,
            limit,
            cursor,
        } = args

        // Perform global workspace search
        const response = await client.search.search({
            query,
            workspaceId,
            channelIds,
            authorIds,
            mentionSelf,
            dateFrom,
            dateTo,
            limit,
            cursor,
        })

        const results = toRawSearchResults(response.items, 'search-content')

        const hasMore = response.hasMore
        const responseCursor = response.nextCursorMark

        // Initialize lookup maps
        const userLookup: Record<number, string> = {}
        let channelLookup: Record<string, string> = {}

        // Only fetch user and channel info if there are results
        if (results.length > 0) {
            // Collect unique user IDs and channel IDs
            const userIds = new Set<number>()
            const channelIdSet = new Set<string>()
            for (const result of results) {
                userIds.add(result.creatorId)
                if (result.type === 'thread' && result.channelId) {
                    channelIdSet.add(result.channelId)
                }
            }

            // Fetch all users and channels in parallel
            const uniqueUserIds = Array.from(userIds)
            const uniqueChannelIds = Array.from(channelIdSet)
            const [users, channels] = await Promise.all([
                resolveUsersWithLog(
                    client,
                    ToolNames.SEARCH_CONTENT,
                    'failed to resolve result author',
                    workspaceId,
                    uniqueUserIds,
                ),
                degradeAllWithLog(
                    ToolNames.SEARCH_CONTENT,
                    'failed to resolve channel',
                    uniqueChannelIds,
                    (id) => client.channels.getChannel(id),
                ),
            ])

            for (const [id, user] of users) {
                userLookup[id] = user.fullName
            }

            channelLookup = channels.reduce<Record<string, string>>((acc, channel) => {
                if (channel) acc[channel.id] = channel.name
                return acc
            }, {})
        }

        const structuredContent: SearchContentStructured = {
            type: 'search_results',
            results: toSearchResultItems(results, { workspaceId, userLookup, channelLookup }),
            hasMore,
            cursor: responseCursor,
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof SearchContentOutputSchema.shape>

export { searchContent, type SearchContentStructured }
