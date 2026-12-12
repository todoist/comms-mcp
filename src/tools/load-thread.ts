import { getFullCommsURL } from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { normalizeAttachments } from '../utils/attachments.js'
import { resolveUsersWithLog } from '../utils/degrade.js'
import { contentFields } from '../utils/deleted.js'
import { fetchOlderPage } from '../utils/older-page.js'
import {
    LoadThreadOutputSchema,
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

// Applied here too: a caller of execute that skips the schema gets no default.
const DEFAULT_LIMIT = 30

const ArgsSchema = {
    threadId: z.string().describe('The thread ID to load.'),
    newerThanDate: z
        .string()
        .optional()
        .describe('Get comments newer than this date (YYYY-MM-DD format).'),
    olderThanDate: z
        .string()
        .optional()
        .describe('Get comments older than this date (YYYY-MM-DD format).'),
    limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .default(DEFAULT_LIMIT)
        .describe('Maximum number of comments to return.'),
    cursor: z
        .string()
        .optional()
        .describe(
            'Cursor for older comments, from the previous call. Pass the same other arguments with it.',
        ),
    includeParticipants: z
        .boolean()
        .optional()
        .default(true)
        .describe('Include participant user IDs in the response.'),
    pinnedOnly: z
        .boolean()
        .optional()
        .describe('Return only the pinned comments. Date filters, limit and cursor are ignored.'),
}

type LoadThreadStructured = {
    type: 'thread_data'
    thread: {
        id: string
        title: string
        content: string
        channelId: string
        channelName?: string
        workspaceId: number
        creator: number
        posted: string
        commentCount: number
        isArchived?: true
        inInbox?: true
        isClosed?: true
        participants?: number[]
        threadUrl: string
        attachments?: OutputAttachment[]
        reactions: OutputReaction[]
    }
    comments: Array<{
        id: string
        content?: string
        deleted?: true
        creator: number
        posted: string
        attachments?: OutputAttachment[]
        pinnedDate?: string
        pinnedBy?: number
        reactions: OutputReaction[]
    }>
    hasMore?: true
    cursor?: string
    totalComments: number
    people: Array<{ id: number; name: string }>
}

const loadThread = {
    name: ToolNames.LOAD_THREAD,
    description:
        'Load a thread with its metadata and comments, including emoji reactions on the thread and each comment. Returns the newest comments that match, oldest first; hasMore means older ones match too: pass cursor to get them. Link a comment by appending `c/<commentId>` to threadUrl.',
    parameters: ArgsSchema,
    outputSchema: LoadThreadOutputSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async execute(args, client) {
        const {
            threadId,
            newerThanDate,
            olderThanDate,
            limit: requestedLimit,
            cursor,
            includeParticipants,
            pinnedOnly,
        } = args
        const limit = requestedLimit ?? DEFAULT_LIMIT

        // Fetch thread metadata and comments in parallel
        const [thread, page] = await Promise.all([
            client.threads.getThread(threadId),
            pinnedOnly
                ? client.comments.getPinnedComments(threadId)
                : fetchOlderPage({
                      toolName: ToolNames.LOAD_THREAD,
                      limit,
                      cursor,
                      olderThan: olderThanDate ? new Date(olderThanDate) : undefined,
                      fetch: (bound) =>
                          client.comments.getComments({
                              threadId,
                              newerThan: newerThanDate ? new Date(newerThanDate) : undefined,
                              ...bound,
                          }),
                  }),
        ])
        const {
            items: comments,
            hasMore,
            cursor: nextCursor,
        } = Array.isArray(page) ? { items: page, hasMore: false, cursor: undefined } : page

        const threadReactions = normalizeReactions(thread.reactions)
        const reactionsByComment = new Map(
            comments.map((c) => [c.id, normalizeReactions(c.reactions)]),
        )
        const participants = includeParticipants ? (thread.participants ?? undefined) : undefined

        // Every user the result names, in the order they are listed in people.
        const userIds = new Set<number>([thread.creator])
        for (const participantId of participants ?? []) {
            userIds.add(participantId)
        }
        for (const comment of comments) {
            userIds.add(comment.creator)
            if (comment.pinnedBy) {
                userIds.add(comment.pinnedBy)
            }
        }
        const reactorIds = otherReactorIds(
            [threadReactions, ...reactionsByComment.values()],
            userIds,
        )
        const hasReactions =
            threadReactions.length > 0 || [...reactionsByComment.values()].some((r) => r.length > 0)

        // Fetch channel and all user info in parallel
        const [channel, users, reactors, sessionUserId] = await Promise.all([
            client.channels.getChannel(thread.channelId),
            // IDs that can't be resolved are simply absent from the lookup, so a
            // single inaccessible user doesn't fail the whole thread.
            resolveUsersWithLog(
                client,
                ToolNames.LOAD_THREAD,
                'failed to resolve thread participant',
                thread.workspaceId,
                Array.from(userIds),
            ),
            resolveUsersWithLog(
                client,
                ToolNames.LOAD_THREAD,
                'failed to resolve reactor',
                thread.workspaceId,
                reactorIds,
            ),
            hasReactions
                ? fetchSessionUserId(client, ToolNames.LOAD_THREAD)
                : Promise.resolve(undefined),
        ])

        const people = toPeople([...userIds, ...reactorIds], new Map([...users, ...reactors]))

        // Normalised once per thread and comment.
        const threadAttachments = normalizeAttachments(thread.attachments)
        const attachmentsByComment = new Map(
            comments.map((c) => [c.id, normalizeAttachments(c.attachments)]),
        )

        const structuredContent: LoadThreadStructured = {
            type: 'thread_data',
            thread: {
                id: thread.id,
                title: thread.title,
                content: thread.content,
                channelId: thread.channelId,
                channelName: channel.name,
                workspaceId: thread.workspaceId,
                creator: thread.creator,
                posted: thread.posted.toISOString(),
                commentCount: thread.commentCount,
                ...(thread.isArchived && { isArchived: true }),
                ...(thread.inInbox && { inInbox: true }),
                ...(thread.closed && { isClosed: true }),
                participants,
                threadUrl:
                    thread.url ??
                    getFullCommsURL({
                        workspaceId: thread.workspaceId,
                        channelId: thread.channelId,
                        threadId: thread.id,
                    }),
                attachments: threadAttachments,
                reactions: toOutputReactions(threadReactions, sessionUserId),
            },
            comments: comments.map((c) => ({
                id: c.id,
                ...contentFields(c),
                creator: c.creator,
                posted: c.posted.toISOString(),
                attachments: attachmentsByComment.get(c.id),
                pinnedDate: c.pinnedDate?.toISOString(),
                pinnedBy: c.pinnedBy ?? undefined,
                reactions: toOutputReactions(reactionsByComment.get(c.id) ?? [], sessionUserId),
            })),
            ...(hasMore && { hasMore: true, cursor: nextCursor }),
            totalComments: thread.commentCount,
            people,
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof LoadThreadOutputSchema.shape>

export { loadThread, type LoadThreadStructured }
