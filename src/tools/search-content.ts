import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { degradeAllWithLog, resolveUsersWithLog } from '../utils/degrade.js'
import { type SearchContentOutput, SearchContentOutputSchema } from '../utils/output-schemas.js'
import { toRawSearchResults, toSearchResultItems } from '../utils/search-results.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    query: z.string().min(1).describe('The search query string.'),
    workspaceId: z.number().describe('The workspace ID to search in.'),
    channelIds: z.array(z.string()).optional().describe('Filter by channel IDs.'),
    authorIds: z.array(z.number()).max(1).optional().describe('One author per call ([123]).'),
    mentionSelf: z.boolean().optional().describe('Filter by mentions of current user.'),
    dateFrom: z.string().optional().describe('From this UTC day (YYYY-MM-DD).'),
    dateTo: z.string().optional().describe('Through this UTC day (YYYY-MM-DD).'),
    limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        // Not lower: the API's search paging skips results on later pages, and smaller
        // pages lose more of them while hasMore still ends false.
        .default(50)
        .describe('Maximum number of results to return.'),
    cursor: z.string().optional().describe('Cursor for pagination.'),
}

type SearchContentStructured = SearchContentOutput

const searchContent = {
    name: ToolNames.SEARCH_CONTENT,
    description:
        'Search across a workspace for threads, comments, and messages. Supports filtering by channels, author, dates, and mentions.',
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
