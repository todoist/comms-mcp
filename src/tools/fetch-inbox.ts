import type { Channel, Conversation, VisibleWorkspaceUser } from '@todoist/comms-sdk'
import { ARCHIVE_FILTER_VALUES, getFullCommsURL } from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { limitedAll } from '../utils/concurrency.js'
import { degradeAllWithLog, resolveUsersWithLog } from '../utils/degrade.js'
import { FetchInboxOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace ID to fetch inbox for.'),
    sinceDate: z
        .string()
        .optional()
        .describe('Optional date to get items since (YYYY-MM-DD format).'),
    untilDate: z
        .string()
        .optional()
        .describe('Optional date to get items until (YYYY-MM-DD format).'),
    limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .default(30)
        .describe('Maximum number of threads to return.'),
    onlyUnread: z.boolean().optional().default(false).describe('Only return unread items.'),
    cursor: z
        .string()
        .optional()
        .describe(
            'Cursor for the next page, from the previous call. Pass the same other arguments with it.',
        ),
    archiveFilter: z
        .enum(ARCHIVE_FILTER_VALUES)
        .optional()
        .default('active')
        .describe(
            'Filter inbox threads by archive status. ' +
                '"active" (default) shows only current threads, ' +
                '"archived" shows only done/archived threads, ' +
                '"all" shows both active and done threads.',
        ),
}

type FetchInboxStructured = {
    type: 'inbox_data'
    threads: Array<{
        id: string
        title: string
        channelId: string
        channelName?: string
        creator: number
        isUnread?: true
        isArchived?: true
        isClosed?: true
        isStarred?: true
        directMention?: true
        threadUrl: string
    }>
    conversations: Array<{
        id: string
        title: string
        userIds: number[]
        participantNames: string[]
        directMention?: true
        conversationUrl: string
    }>
    hasMore?: true
    cursor?: string
}

// The inbox has no cursor of its own: the next page is the threads last updated
// at or before the oldest one seen. That bound is inclusive and in whole seconds,
// so the cursor also carries every thread already returned in that second.
const InboxCursorSchema = z.object({
    tool: z.literal(ToolNames.FETCH_INBOX),
    // The arguments that shape the inbox list, so a cursor can't page a different one.
    filters: z.string(),
    olderThan: z.number().int(),
    excludeThreadIds: z.array(z.string()),
})
type InboxCursor = z.infer<typeof InboxCursorSchema>

function encodeCursor(cursor: Omit<InboxCursor, 'tool'>): string {
    return Buffer.from(JSON.stringify({ tool: ToolNames.FETCH_INBOX, ...cursor })).toString(
        'base64url',
    )
}

function decodeCursor(cursor: string, filters: string): InboxCursor {
    const message = `\`cursor\` is not a ${ToolNames.FETCH_INBOX} cursor. Pass the cursor from the previous page unchanged.`
    let decoded: unknown
    try {
        decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    } catch {
        throw new Error(message)
    }
    const parsed = InboxCursorSchema.safeParse(decoded)
    if (!parsed.success) {
        throw new Error(message)
    }
    if (parsed.data.filters !== filters) {
        throw new Error(
            '`cursor` came from a call with other arguments. Pass the same arguments with it, or leave cursor out to start again.',
        )
    }
    return parsed.data
}

function toSeconds(date: Date): number {
    return Math.floor(date.getTime() / 1000)
}

// Points past the last thread of this page, keeping the threads of earlier
// pages that share its second.
function nextCursor(
    page: Array<{ id: string; lastUpdated: Date }>,
    filters: string,
    previous?: InboxCursor,
) {
    const last = page[page.length - 1]
    if (!last) return undefined
    const olderThan = toSeconds(last.lastUpdated)
    const earlier = previous?.olderThan === olderThan ? previous.excludeThreadIds : []
    const sameSecond = page.filter((t) => toSeconds(t.lastUpdated) === olderThan).map((t) => t.id)
    return encodeCursor({ filters, olderThan, excludeThreadIds: [...earlier, ...sameSecond] })
}

// Names the conversation by its participants, falling back to the ID when none
// of them could be resolved.
function describeConversation(participantNames: string[], conversationId: string): string {
    return participantNames.length > 0
        ? `DM with ${participantNames.join(', ')}`
        : `Conversation ${conversationId}`
}

/**
 * Helper function to load conversation details with participant information
 */
async function loadConversationDetails(
    client: Parameters<CommsTool<typeof ArgsSchema>['execute']>[1],
    conversationIds: string[],
): Promise<
    Array<{
        conversation: Conversation
        participants: VisibleWorkspaceUser[]
    }>
> {
    if (conversationIds.length === 0) {
        return []
    }

    // Load all conversation metadata in parallel
    const conversations = await Promise.all(
        conversationIds.map((id) => client.conversations.getConversation(id)),
    )

    // Collect all unique user IDs from all conversations
    const allUserIds = new Set<number>()
    for (const conv of conversations) {
        for (const userId of conv.userIds) {
            allUserIds.add(userId)
        }
    }

    const workspaceId = conversations[0]?.workspaceId
    if (!workspaceId) {
        return conversations.map((conversation) => ({ conversation, participants: [] }))
    }

    // A participant that cannot be resolved is dropped rather than failing the
    // whole inbox: one unreachable user should not cost the caller every thread.
    // Logged so a dropped name stays distinguishable from a backend outage.
    const users = await resolveUsersWithLog(
        client,
        ToolNames.FETCH_INBOX,
        'failed to resolve conversation participant',
        workspaceId,
        Array.from(allUserIds),
    )

    // Map conversations to include their participants
    return conversations.map((conversation) => ({
        conversation,
        participants: conversation.userIds
            .map((id) => users.get(id))
            .filter((user): user is VisibleWorkspaceUser => !!user),
    }))
}

const fetchInbox = {
    name: ToolNames.FETCH_INBOX,
    description:
        'Fetch inbox view: threads, most recently updated first, which of them are unread, unread conversations, and which unread items mention the user directly. Threads are paged with limit and cursor: follow hasMore. Unread conversations come with the first page only. Use archiveFilter "all" to include threads marked as done alongside active threads.',
    parameters: ArgsSchema,
    outputSchema: FetchInboxOutputSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async execute(args, client) {
        const { workspaceId, sinceDate, untilDate, limit, onlyUnread } = args
        const archiveFilter = args.archiveFilter ?? 'active'
        const filters = JSON.stringify({
            workspaceId,
            sinceDate,
            untilDate,
            onlyUnread,
            archiveFilter,
        })
        const cursor = args.cursor ? decodeCursor(args.cursor, filters) : undefined

        const [inboxThreads, unreadThreadsData, unreadConversationsData] = await Promise.all([
            client.inbox.getInbox({
                workspaceId,
                newerThan: sinceDate ? new Date(sinceDate) : undefined,
                olderThan: cursor
                    ? new Date(cursor.olderThan * 1000)
                    : untilDate
                      ? new Date(untilDate)
                      : undefined,
                excludeThreadIds: cursor?.excludeThreadIds,
                // One more than asked for tells whether another page follows.
                limit: limit + 1,
                archiveFilter,
                onlyUnread: onlyUnread || undefined,
            }),
            client.threads.getUnread(workspaceId),
            // Unread conversations aren't paged: they come with the first page only.
            cursor ? { data: [] } : client.conversations.getUnread(workspaceId),
        ])

        const hasMore = inboxThreads.length > limit
        const pageThreads = inboxThreads.slice(0, limit)
        const unreadThreadById = new Map(unreadThreadsData.data.map((ut) => [ut.threadId, ut]))
        const threads = pageThreads.map((thread) => ({
            ...thread,
            isUnread: unreadThreadById.has(thread.id),
            directMention: unreadThreadById.get(thread.id)?.directMention === true,
            isArchived: thread.isArchived,
        }))

        // Load unread conversations if any exist
        const unreadConversations = unreadConversationsData.data
        const unreadConversationById = new Map(
            unreadConversations.map((uc) => [uc.conversationId, uc]),
        )
        const unreadConversationIds = [...unreadConversationById.keys()]

        let conversationsWithDetails: Array<{
            conversation: Conversation
            participants: VisibleWorkspaceUser[]
        }> = []

        // Only load and display conversations if there are unread ones
        if (unreadConversationIds.length > 0) {
            conversationsWithDetails = await loadConversationDetails(client, unreadConversationIds)
        }

        // Dedupe channel IDs so we hit `channels.getChannel` once per channel
        // even when the inbox page is dominated by threads from the same channel.
        // `limitedAll` caps the burst on a large inbox page.
        const uniqueChannelIds = Array.from(new Set(threads.map((t) => t.channelId)))
        const channelResponses = await degradeAllWithLog(
            ToolNames.FETCH_INBOX,
            'failed to resolve channel',
            uniqueChannelIds,
            (channelId) => client.channels.getChannel(channelId),
            { runner: limitedAll },
        )
        const channelInfo: Record<Channel['id'], Channel> = channelResponses.reduce<
            Record<Channel['id'], Channel>
        >((acc, channel) => {
            if (channel) acc[channel.id] = channel
            return acc
        }, {})

        const structuredContent: FetchInboxStructured = {
            type: 'inbox_data',
            threads: threads.map((t) => ({
                id: t.id,
                title: t.title,
                channelId: t.channelId,
                channelName: channelInfo[t.channelId]?.name,
                creator: t.creator,
                ...(t.isUnread ? { isUnread: true as const } : {}),
                ...(t.isArchived ? { isArchived: true as const } : {}),
                ...(t.closed ? { isClosed: true as const } : {}),
                ...(t.isSaved ? { isStarred: true as const } : {}),
                ...(t.directMention ? { directMention: true as const } : {}),
                threadUrl:
                    t.url ??
                    getFullCommsURL({ workspaceId, channelId: t.channelId, threadId: t.id }),
            })),
            conversations: conversationsWithDetails.map((cd) => {
                const { conversation, participants } = cd
                const participantNames = participants.map((p) => p.fullName)
                return {
                    id: conversation.id,
                    title:
                        conversation.title ||
                        describeConversation(participantNames, conversation.id),
                    userIds: conversation.userIds,
                    participantNames,
                    ...(unreadConversationById.get(conversation.id)?.directMention
                        ? { directMention: true as const }
                        : {}),
                    conversationUrl:
                        conversation.url ??
                        getFullCommsURL({
                            workspaceId: conversation.workspaceId,
                            conversationId: conversation.id,
                        }),
                }
            }),
            ...(hasMore
                ? { hasMore: true as const, cursor: nextCursor(pageThreads, filters, cursor) }
                : {}),
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof FetchInboxOutputSchema.shape>

export { fetchInbox, type FetchInboxStructured }
