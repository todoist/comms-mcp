import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { degradeAllWithLog, resolveUsersWithLog } from '../utils/degrade.js'
import { type GetMentionsOutput, GetMentionsOutputSchema } from '../utils/output-schemas.js'
import { toRawSearchResults, toSearchResultItems } from '../utils/search-results.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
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

type GetMentionsStructured = GetMentionsOutput

const getMentions = {
    name: ToolNames.GET_MENTIONS,
    description:
        "Fetch threads, comments and messages that mention you, optionally by channel, author or date, with no keyword needed. Returns each one's text, author, date, URL and IDs, paged with cursor.",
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
