import {
    type CommsApi,
    CommsRequestError,
    getFullCommsURL,
    NOTIFY_AUDIENCES,
    type NotifyAudience,
    THREAD_ACTIONS,
    type ThreadAction,
} from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { logOperationFailures } from '../utils/degrade.js'
import { confirmNotifyingEveryone } from '../utils/notify-everyone.js'
import { type ReplyOutput, ReplyOutputSchema } from '../utils/output-schemas.js'
import { quote } from '../utils/quote.js'
import { type ReplyTargetType, ReplyTargetTypeSchema } from '../utils/target-types.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    targetType: ReplyTargetTypeSchema.describe(
        'The type of object to reply to: thread (posts a comment) or conversation (posts a message).',
    ),
    targetId: z.string().describe('The ID of the thread or conversation to reply to.'),
    content: z
        .string()
        .min(1)
        .describe(
            'The content of the reply. Markdown. Mention people with the link syntax [Name](comms-mention://USER_ID) — e.g. [Afzal](comms-mention://29367677) — never @Name or [[Name|id]], which post as literal text. Do not put "@" in the label; the client adds it. Groups use [Name](comms-group-mention://GROUP_ID), channels [#name](comms-channel://CHANNEL_ID), threads [Title](comms-thread://THREAD_ID). Resolve IDs with get-users/get-groups/list-channels first. Mentioning inline does not notify anyone. For thread replies, also pass mentioned user IDs in recipients and group IDs in groups; conversation replies notify all participants automatically and take no notification parameters.',
        ),
    recipients: z
        .array(z.number())
        .optional()
        .describe(
            'Optional user IDs to notify (thread replies only; conversation replies ignore it and notify all participants). With no groups and no notifyAudience, omitting it notifies everyone who has interacted with the thread, and [] notifies nobody (except with threadAction close).',
        ),
    groups: z
        .array(z.string())
        .optional()
        .describe(
            'Optional array of group IDs to notify (only for thread replies). Use get-groups to discover group IDs before passing them here.',
        ),
    notifyAudience: z
        .enum(NOTIFY_AUDIENCES)
        .optional()
        .describe(
            "Optional broader audience to notify in addition to recipients and groups (only for thread replies). 'channel' notifies everyone in the channel; 'thread' notifies everyone who has interacted with the thread.",
        ),
    threadAction: z
        .enum(THREAD_ACTIONS)
        .optional()
        .describe(
            "Thread replies only. 'close' closes the thread for everyone with this reply; it then accepts no new comments until reopened. 'reopen' reopens it. Unlike mark-done, which only archives the thread in your own inbox.",
        ),
    markAsRead: z
        .boolean()
        .optional()
        .describe(
            'Mark the thread or conversation read for you through this reply (default true). Anything posted after it stays unread. false leaves your read state as it was.',
        ),
}

/**
 * The SDK call behind each thread action, the state the reply reports,
 * whether the action leaves the thread closed, and whether Comms notifies
 * everyone in the thread whatever lists the reply sends. Keyed by the SDK's
 * ThreadAction, so an action the SDK adds fails to compile here instead of
 * being posted as a plain comment.
 */
const THREAD_ACTION_STEPS = {
    close: {
        method: 'closeThread',
        result: 'Closed',
        leavesThreadClosed: true,
        notifiesEveryoneInThread: true,
    },
    reopen: {
        method: 'reopenThread',
        result: 'Reopened',
        leavesThreadClosed: false,
        notifiesEveryoneInThread: false,
    },
} as const satisfies Record<
    ThreadAction,
    {
        method: keyof CommsApi['threads']
        result: string
        leavesThreadClosed: boolean
        notifiesEveryoneInThread: boolean
    }
>

/**
 * Why Comms refused a thread reply, given whether the thread is closed:
 * a comment on a closed thread, or an action on a thread already in the state
 * the action leaves it in. Undefined when the thread's state does not explain
 * the refusal.
 */
function describeRefusal(
    threadId: string,
    threadAction: ThreadAction | undefined,
    isClosed: boolean,
): string | undefined {
    if (threadAction === undefined) {
        return isClosed
            ? `Thread ${threadId} is closed, so it does not accept new comments and the reply was not posted. Posting it means reopening the thread for everyone: only if the user wants that, send it again with threadAction: "reopen", which reopens the thread and posts the comment in one step.`
            : undefined
    }
    if (THREAD_ACTION_STEPS[threadAction].leavesThreadClosed !== isClosed) {
        return undefined
    }
    return isClosed
        ? `Thread ${threadId} is already closed, so the reply was not posted.`
        : `Thread ${threadId} is already open, so the reply was not posted. To post it, send it again without threadAction.`
}

/**
 * Comms refuses a comment on a closed thread, closing a closed thread and
 * reopening an open one with a 403 and its generic forbidden error code, the
 * same answer it gives when the channel limits who can comment. So on a 403
 * this reads the thread to say which it was. Any other error, a refusal the
 * thread's state does not explain, or a failed lookup keeps the original error.
 */
async function explainRefusedReply(
    client: CommsApi,
    threadId: string,
    threadAction: ThreadAction | undefined,
    error: unknown,
): Promise<unknown> {
    if (!(error instanceof CommsRequestError) || error.httpStatusCode !== 403) {
        return error
    }
    const thread = await client.threads.getThread(threadId).catch(() => undefined)
    const isClosed = thread?.closed
    const message =
        typeof isClosed === 'boolean'
            ? describeRefusal(threadId, threadAction, isClosed)
            : undefined
    // Assigned rather than passed to the constructor: the es2021 lib has no `cause` option.
    return message ? Object.assign(new Error(message), { cause: error }) : error
}

/**
 * Marks the target read for the person replying, through the reply just posted.
 * Comms leaves the poster's own unread marker where it was when they post, so a
 * reply to something unread would otherwise leave it unread. Marking through the
 * reply itself, not the target's latest comment or message, keeps anything
 * posted after it unread.
 *
 * Returns why it failed, or undefined once marked. The reply is already posted,
 * so a failure is reported rather than thrown: an error would read as a failed
 * post and invite a second one.
 */
async function markReadThroughReply(
    targetType: ReplyTargetType,
    targetId: string,
    markRead: () => Promise<unknown>,
): Promise<string | undefined> {
    try {
        await markRead()
        return undefined
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logOperationFailures(ToolNames.REPLY, [], {
            warnings: [{ item: targetId, op: 'markRead', error: message }],
            context: { targetType },
        })
        return message
    }
}

const reply = {
    name: ToolNames.REPLY,
    description:
        'Post a reply to a thread (as a comment) or conversation (as a message), marking it read for you through the reply. Thread replies notify everyone who has interacted with the thread by default unless user recipients, groups, or a notifyAudience are provided. Pass threadAction to close or reopen the thread with the reply.',
    parameters: ArgsSchema,
    outputSchema: ReplyOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    async execute(args, client, request?) {
        const {
            targetType,
            targetId,
            content,
            recipients,
            groups,
            notifyAudience,
            threadAction,
            markAsRead = true,
        } = args

        if (targetType === 'conversation' && groups !== undefined) {
            throw new Error('groups can only be used when replying to a thread.')
        }
        if (targetType === 'conversation' && notifyAudience !== undefined) {
            throw new Error('notifyAudience can only be used when replying to a thread.')
        }
        if (targetType === 'conversation' && threadAction !== undefined) {
            throw new Error(
                'threadAction can only be used when replying to a thread; conversations cannot be closed.',
            )
        }

        // Called directly, with no MCP request, the tool cannot ask, so it looks nothing up.
        if (request && targetType === 'thread' && notifyAudience === 'channel') {
            const thread = await client.threads.getThread(targetId)
            // A reply the thread would refuse is refused now, before the user is asked about it.
            const refusal =
                typeof thread.closed === 'boolean'
                    ? describeRefusal(targetId, threadAction, thread.closed)
                    : undefined
            if (refusal) throw new Error(refusal)
            const pending = await confirmNotifyingEveryone(client, request, {
                channelId: thread.channelId,
                audience: 'always',
                describePost: async () => `replies to the thread "${quote(thread.title)}"`,
            })
            if (pending) return pending
        }

        const groupsToNotify =
            targetType === 'thread' && groups && groups.length > 0 ? groups : undefined
        const appliedAudience: NotifyAudience | undefined =
            targetType === 'thread'
                ? (notifyAudience ??
                  (recipients === undefined && !groupsToNotify ? 'thread' : undefined))
                : undefined
        // An explicit empty recipients list with no other audience notifies nobody. The direct
        // mention lists go out empty too: left out, Comms reads them from the content, and a
        // group mention there notifies the group. An action that notifies everyone in the
        // thread, such as closing, is never silent.
        const notifiesNobody =
            targetType === 'thread' &&
            !(threadAction && THREAD_ACTION_STEPS[threadAction].notifiesEveryoneInThread) &&
            recipients?.length === 0 &&
            !groupsToNotify &&
            !appliedAudience

        let replyId: string
        let created: Date
        let replyUrl: string
        // Undefined when Comms gave no position to mark the reply read through.
        let markRead: (() => Promise<unknown>) | undefined

        if (targetType === 'thread') {
            const notification = notifiesNobody
                ? {
                      content,
                      recipients: [],
                      groups: [],
                      directMentions: [],
                      directGroupMentions: [],
                      notifyAudience: undefined,
                  }
                : {
                      content,
                      recipients,
                      groups: groupsToNotify,
                      notifyAudience: appliedAudience,
                  }
            const comment = await (
                threadAction
                    ? client.threads[THREAD_ACTION_STEPS[threadAction].method]({
                          id: targetId,
                          ...notification,
                      })
                    : client.comments.createComment({ threadId: targetId, ...notification })
            ).catch(async (error: unknown) => {
                throw await explainRefusedReply(client, targetId, threadAction, error)
            })
            replyId = comment.id
            const { objIndex } = comment
            markRead =
                typeof objIndex === 'number'
                    ? () => client.threads.markRead({ id: targetId, objIndex })
                    : undefined
            replyUrl =
                comment.url ??
                getFullCommsURL({
                    workspaceId: comment.workspaceId,
                    channelId: comment.channelId,
                    threadId: comment.threadId,
                    commentId: comment.id,
                })
            const postedValue = comment.posted
            created = postedValue
                ? typeof postedValue === 'string'
                    ? new Date(postedValue)
                    : postedValue
                : new Date()
        } else {
            const message = await client.conversationMessages.createMessage({
                conversationId: targetId,
                content,
            })
            replyId = message.id
            markRead = () => client.conversations.markRead({ id: targetId, messageId: message.id })
            replyUrl =
                message.url ??
                getFullCommsURL({
                    workspaceId: message.workspaceId,
                    conversationId: message.conversationId,
                    messageId: message.id,
                })
            const postedValue = message.posted
            created = postedValue
                ? typeof postedValue === 'string'
                    ? new Date(postedValue)
                    : postedValue
                : new Date()
        }

        const markReadError = !markAsRead
            ? undefined
            : markRead
              ? await markReadThroughReply(targetType, targetId, markRead)
              : 'Comms returned the comment without its position in the thread'
        const markedAsRead = markAsRead && markReadError === undefined

        const lines: string[] = [
            `# Reply Posted`,
            '',
            `**Target:** ${targetType === 'thread' ? `Thread ${targetId}` : `Conversation ${targetId}`}`,
            `**Reply ID:** ${replyId}`,
            `**Created:** ${created.toISOString()}`,
            ...(threadAction
                ? [`**Thread state:** ${THREAD_ACTION_STEPS[threadAction].result}`]
                : []),
            ...(notifiesNobody ? ['**Notified:** nobody'] : []),
            ...(markedAsRead ? ['**Marked as read:** yes'] : []),
            ...(markReadError !== undefined
                ? [
                      `**Marked as read:** no (${markReadError}). The reply was posted; use mark-read to mark the ${targetType} read.`,
                  ]
                : []),
            '',
            '## Content',
            '',
            content,
        ]

        const structuredContent: ReplyStructured = {
            type: 'reply_result',
            success: true,
            targetType,
            targetId,
            replyId,
            content,
            created: created.toISOString(),
            replyUrl,
            ...(targetType === 'thread' && recipients ? { recipients } : {}),
            ...(groupsToNotify ? { groups: groupsToNotify } : {}),
            ...(appliedAudience ? { notifyAudience: appliedAudience } : {}),
            ...(threadAction ? { threadAction } : {}),
            markedAsRead,
        }

        return {
            textContent: lines.join('\n'),
            structuredContent,
        }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof ReplyOutputSchema.shape>

type ReplyStructured = ReplyOutput

export { reply, type ReplyStructured }
