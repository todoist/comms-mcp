import { getFullCommsURL } from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { normalizeAttachments } from '../utils/attachments.js'
import { resolveUsersWithLog } from '../utils/degrade.js'
import { contentFields } from '../utils/deleted.js'
import {
    LoadConversationOutputSchema,
    type OutputAttachment,
    type OutputReaction,
} from '../utils/output-schemas.js'
import {
    fetchSessionUserId,
    normalizeReactions,
    otherReactorIds,
    toOutputReactions,
    toPeople,
} from '../utils/reactions.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    conversationId: z.string().describe('The conversation ID to load.'),
    newerThanDate: z
        .string()
        .optional()
        .describe('Get messages newer than this date (YYYY-MM-DD format).'),
    olderThanDate: z
        .string()
        .optional()
        .describe('Get messages older than this date (YYYY-MM-DD format).'),
    limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .default(30)
        .describe('Maximum number of messages to return.'),
    includeParticipants: z
        .boolean()
        .optional()
        .default(true)
        .describe('Include participant user IDs and names in the response.'),
    pinnedOnly: z
        .boolean()
        .optional()
        .describe('Return only the pinned messages. Date filters and limit are ignored.'),
}

type LoadConversationStructured = {
    type: 'conversation_data'
    conversation: {
        id: string
        workspaceId: number
        userIds: number[]
        archived?: true
        lastActive: string
        title?: string
        conversationUrl: string
    }
    messages: Array<{
        id: string
        content?: string
        deleted?: true
        creatorId: number
        posted: string
        attachments?: OutputAttachment[]
        pinnedDate?: string
        pinnedBy?: number
        reactions: OutputReaction[]
    }>
    hasMore?: true
    totalMessages: number
    people: Array<{ id: number; name: string }>
}

const loadConversation = {
    name: ToolNames.LOAD_CONVERSATION,
    description:
        "Load a conversation (direct message) with its metadata and messages, including each message's emoji reactions. Returns the newest messages that match, oldest first; hasMore means older ones match too: raise limit or set olderThanDate. Link a message by appending `m/<messageId>` to conversationUrl.",
    parameters: ArgsSchema,
    outputSchema: LoadConversationOutputSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async execute(args, client) {
        const {
            conversationId,
            newerThanDate,
            olderThanDate,
            limit,
            includeParticipants,
            pinnedOnly,
        } = args

        // Fetch conversation metadata and messages in parallel
        // One more than the limit tells whether more messages match. The API returns the
        // newest ones, oldest first, so the extra one is the oldest.
        const [conversation, fetched] = await Promise.all([
            client.conversations.getConversation(conversationId),
            pinnedOnly
                ? client.conversationMessages.getPinnedMessages(conversationId)
                : client.conversationMessages.getMessages({
                      conversationId,
                      newerThan: newerThanDate ? new Date(newerThanDate) : undefined,
                      olderThan: olderThanDate ? new Date(olderThanDate) : undefined,
                      limit: limit + 1,
                  }),
        ])
        const hasMore = !pinnedOnly && fetched.length > limit
        const messages = hasMore ? fetched.slice(fetched.length - limit) : fetched

        const reactionsByMessage = new Map(
            messages.map((m) => [m.id, normalizeReactions(m.reactions)]),
        )
        const participantIds = includeParticipants ? conversation.userIds : []

        // Every user the result names, in the order they are listed in people.
        // Reactors outside these are looked up on their own, below.
        const userIds = new Set(participantIds)
        for (const message of messages) {
            userIds.add(message.creator)
            if (message.pinnedBy) {
                userIds.add(message.pinnedBy)
            }
        }
        const reactorIds = otherReactorIds(reactionsByMessage.values(), userIds)
        const hasReactions = [...reactionsByMessage.values()].some((r) => r.length > 0)
        // A user that cannot be resolved is dropped rather than failing the whole
        // conversation; the message list matters more than every name.
        const [users, reactors, sessionUserId] = await Promise.all([
            resolveUsersWithLog(
                client,
                ToolNames.LOAD_CONVERSATION,
                'failed to resolve conversation participant',
                conversation.workspaceId,
                Array.from(userIds),
            ),
            resolveUsersWithLog(
                client,
                ToolNames.LOAD_CONVERSATION,
                'failed to resolve reactor',
                conversation.workspaceId,
                reactorIds,
            ),
            hasReactions
                ? fetchSessionUserId(client, ToolNames.LOAD_CONVERSATION)
                : Promise.resolve(undefined),
        ])
        const people = toPeople([...userIds, ...reactorIds], new Map([...users, ...reactors]))

        // Normalised once per message.
        const attachmentsByMessage = new Map(
            messages.map((m) => [m.id, normalizeAttachments(m.attachments)]),
        )

        const structuredContent: LoadConversationStructured = {
            type: 'conversation_data',
            conversation: {
                id: conversation.id,
                title: conversation.title ?? undefined,
                workspaceId: conversation.workspaceId,
                userIds: participantIds,
                ...(conversation.archived && { archived: true }),
                lastActive: conversation.lastActive.toISOString(),
                conversationUrl:
                    conversation.url ??
                    getFullCommsURL({
                        workspaceId: conversation.workspaceId,
                        conversationId: conversation.id,
                    }),
            },
            messages: messages.map((m) => ({
                id: m.id,
                ...contentFields(m),
                creatorId: m.creator,
                posted: m.posted.toISOString(),
                attachments: attachmentsByMessage.get(m.id),
                pinnedDate: m.pinnedDate?.toISOString(),
                pinnedBy: m.pinnedBy ?? undefined,
                reactions: toOutputReactions(reactionsByMessage.get(m.id) ?? [], sessionUserId),
            })),
            ...(hasMore && { hasMore: true }),
            totalMessages: conversation.messageCount ?? 0,
            people,
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof LoadConversationOutputSchema.shape>

export { loadConversation, type LoadConversationStructured }
