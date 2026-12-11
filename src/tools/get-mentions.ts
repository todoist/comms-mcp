import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { degradeAllWithLog, resolveUsersWithLog } from '../utils/degrade.js'
import { type GetMentionsOutput, GetMentionsOutputSchema } from '../utils/output-schemas.js'
import { toRawSearchResults, toSearchResultItems } from '../utils/search-results.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace ID to search in.'),
    channelIds: z.array(z.string()).optional().describe('Filter by channel IDs.'),
    authorIds: z.array(z.number()).max(1).optional().describe('One author per call ([123]).'),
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

type GetMentionsStructured = GetMentionsOutput

const getMentions = {
    name: ToolNames.GET_MENTIONS,
    description:
        'Fetch threads, comments, and messages that mention the current user. Supports filtering by channel, author, and date range. Use this instead of search-content when no keyword query is needed.',
    parameters: ArgsSchema,
    outputSchema: GetMentionsOutputSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async execute(args, client) {
        const { workspaceId, channelIds, authorIds, dateFrom, dateTo, limit, cursor } = args

        const response = await client.search.search({
            workspaceId,
            mentionSelf: true,
            channelIds,
            authorIds,
            dateFrom,
            dateTo,
            limit,
            cursor,
        })

        const results = toRawSearchResults(response.items, 'get-mentions')

        const hasMore = response.hasMore
        const responseCursor = response.nextCursorMark

        const userLookup: Record<number, string> = {}
        let channelLookup: Record<string, string> = {}

        if (results.length > 0) {
            const userIds = new Set<number>()
            const channelIdSet = new Set<string>()
            for (const result of results) {
                userIds.add(result.creatorId)
                if (result.type === 'thread' && result.channelId) {
                    channelIdSet.add(result.channelId)
                }
            }

            const uniqueUserIds = Array.from(userIds)
            const uniqueChannelIds = Array.from(channelIdSet)
            const [users, channels] = await Promise.all([
                resolveUsersWithLog(
                    client,
                    ToolNames.GET_MENTIONS,
                    'failed to resolve mention author',
                    workspaceId,
                    uniqueUserIds,
                ),
                degradeAllWithLog(
                    ToolNames.GET_MENTIONS,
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

        const structuredContent: GetMentionsStructured = {
            type: 'mentions_results',
            results: toSearchResultItems(results, { workspaceId, userLookup, channelLookup }),
            hasMore,
            cursor: responseCursor,
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof GetMentionsOutputSchema.shape>

export { getMentions, type GetMentionsStructured }
