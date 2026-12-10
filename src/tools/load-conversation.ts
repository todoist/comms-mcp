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
        .default(50)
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
        participantNames?: string[]
        archived: boolean
        lastActive: string
        title?: string
        conversationUrl: string
    }
    messages: Array<{
        id: string
        content?: string
        deleted?: true
        creatorId: number
        creatorName?: string
        conversationId: string
        posted: string
        messageUrl: string
        attachments?: OutputAttachment[]
        pinnedDate?: string
        pinnedBy?: number
        reactions: OutputReaction[]
    }>
    totalMessages: number
}

const loadConversation = {
    name: ToolNames.LOAD_CONVERSATION,
    description:
        "Load a conversation (direct message) with its metadata and messages, including each message's emoji reactions. Supports filtering by timestamp and pagination.",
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
        const [conversation, messages] = await Promise.all([
            client.conversations.getConversation(conversationId),
            pinnedOnly
                ? client.conversationMessages.getPinnedMessages(conversationId)
                : client.conversationMessages.getMessages({
                      conversationId,
                      newerThan: newerThanDate ? new Date(newerThanDate) : undefined,
                      olderThan: olderThanDate ? new Date(olderThanDate) : undefined,
                      limit,
                  }),
        ])

        const reactionsByMessage = new Map(
            messages.map((m) => [m.id, normalizeReactions(m.reactions)]),
        )

        // Reactors outside the participants are looked up on their own, below.
        const userIds = new Set(conversation.userIds)
        const reactorIds = otherReactorIds(reactionsByMessage.values(), userIds)
        const hasReactions = [...reactionsByMessage.values()].some((r) => r.length > 0)
        // A participant that cannot be resolved is dropped rather than failing the
        // whole conversation; the message list matters more than every name.
        const [participants, reactors, sessionUserId] = await Promise.all([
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
        const userInfo = new Map([...participants, ...reactors])

        // Normalised once per message.
        const attachmentsByMessage = new Map(
            messages.map((m) => [m.id, normalizeAttachments(m.attachments)]),
        )
        const outputReactionsByMessage = new Map(
            messages.map((m) => [
                m.id,
                toOutputReactions(
                    reactionsByMessage.get(m.id) ?? [],
                    (id) => userInfo.get(id)?.fullName,
                    sessionUserId,
                ),
            ]),
        )

        const structuredContent: LoadConversationStructured = {
            type: 'conversation_data',
            conversation: {
                id: conversation.id,
                title: conversation.title ?? undefined,
                workspaceId: conversation.workspaceId,
                userIds: includeParticipants ? conversation.userIds : [],
                participantNames: includeParticipants
                    ? // An unresolved name falls back to its ID, so names line up with userIds.
                      conversation.userIds.map((id) => userInfo.get(id)?.fullName ?? String(id))
                    : undefined,
                archived: conversation.archived,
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
                creatorName: userInfo.get(m.creator)?.fullName,
                conversationId: m.conversationId,
                posted: m.posted.toISOString(),
                messageUrl:
                    m.url ??
                    getFullCommsURL({
                        workspaceId: m.workspaceId,
                        conversationId: m.conversationId,
                        messageId: m.id,
                    }),
                attachments: attachmentsByMessage.get(m.id),
                pinnedDate: m.pinnedDate?.toISOString(),
                pinnedBy: m.pinnedBy ?? undefined,
                reactions: outputReactionsByMessage.get(m.id) ?? [],
            })),
            totalMessages: conversation.messageCount ?? 0,
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof LoadConversationOutputSchema.shape>

export { loadConversation, type LoadConversationStructured }
