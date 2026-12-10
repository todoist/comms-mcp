import type { CommsApi } from '@todoist/comms-sdk'
import type { QuestionContext } from '@todoist/mcp-core'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { DeleteObjectOutputSchema, type DeleteObjectStructured } from '../utils/output-schemas.js'
import { quote } from '../utils/quote.js'
import { DeleteTargetTypeSchema } from '../utils/target-types.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    targetType: DeleteTargetTypeSchema.describe(
        'What targetId is: a thread, a thread comment, or a conversation message.',
    ),
    targetId: z
        .string()
        .describe(
            'The thread, comment or message to delete, from load-thread, load-conversation or search results.',
        ),
}

type Args = z.infer<z.ZodObject<typeof ArgsSchema>>
type Branch = { structuredContent: DeleteObjectStructured }

/** The structured result of a delete, whether it happened (`success`) or the user declined. */
function deleteResult({ targetType, targetId }: Args, success: boolean): DeleteObjectStructured {
    switch (targetType) {
        case 'thread':
            return { type: 'delete_thread_result', success, targetType, threadId: targetId }
        case 'comment':
            return { type: 'delete_comment_result', success, targetType, commentId: targetId }
        case 'message':
            return { type: 'delete_message_result', success, targetType, messageId: targetId }
    }
}

async function deleteThreadBranch(args: Args, client: CommsApi): Promise<Branch> {
    await client.threads.deleteThread(args.targetId)

    return { structuredContent: deleteResult(args, true) }
}

async function deleteCommentBranch(args: Args, client: CommsApi): Promise<Branch> {
    await client.comments.deleteComment(args.targetId)

    return { structuredContent: deleteResult(args, true) }
}

async function deleteMessageBranch(args: Args, client: CommsApi): Promise<Branch> {
    await client.conversationMessages.deleteMessage(args.targetId)

    return { structuredContent: deleteResult(args, true) }
}

const CANNOT_UNDO = "This can't be undone."
/**
 * The question put to the user before a delete, naming what would go. Looked up only to ask.
 * The name only makes the question clearer, so a lookup that fails names the object by its ID
 * instead of stopping a delete the user may well confirm.
 */
async function describeDeletion(
    client: CommsApi,
    { targetType, targetId }: Args,
    lookUp: QuestionContext['lookUp'],
): Promise<string> {
    switch (targetType) {
        case 'thread': {
            const thread = await lookUp('thread', () => client.threads.getThread(targetId))
            const named = thread
                ? `the thread "${quote(thread.title)}"`
                : `this thread (id=${targetId})`
            return `Delete ${named} and all its comments? ${CANNOT_UNDO}`
        }
        case 'comment': {
            const comment = await lookUp('comment', () => client.comments.getComment(targetId))
            const named = comment
                ? `the comment "${quote(comment.content)}"`
                : `this comment (id=${targetId})`
            return `Delete ${named}? ${CANNOT_UNDO}`
        }
        case 'message': {
            const message = await lookUp('message', () =>
                client.conversationMessages.getMessage(targetId),
            )
            const named = message
                ? `the message "${quote(message.content)}"`
                : `this message (id=${targetId})`
            return `Delete ${named}? ${CANNOT_UNDO}`
        }
    }
}

const deleteObject = {
    name: ToolNames.DELETE_OBJECT,
    description:
        "Permanently delete a thread with all its comments, a single comment, or a conversation message. It cannot be undone, so confirm with the user first. Only the creator or a workspace admin can delete. Returns the deleted object's ID.",
    parameters: ArgsSchema,
    outputSchema: DeleteObjectOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    async execute(args, client, request?) {
        const { targetType, targetId } = args

        const confirmation = (await request?.confirm({
            key: 'delete',
            message: ({ lookUp }) => describeDeletion(client, args, lookUp),
        })) ?? { status: 'unavailable' }
        if (confirmation.status === 'asking') return confirmation.result

        // Delete only on a yes, or for a client that cannot ask: anything else deletes nothing.
        if (confirmation.status !== 'confirmed' && confirmation.status !== 'unavailable') {
            return {
                structuredContent: {
                    ...deleteResult(args, false),
                    notes: [
                        `Not deleted: the user declined to delete the ${targetType} (id=${targetId}). Don't try again unless they ask.`,
                    ],
                },
            }
        }

        return targetType === 'thread'
            ? await deleteThreadBranch(args, client)
            : targetType === 'comment'
              ? await deleteCommentBranch(args, client)
              : await deleteMessageBranch(args, client)
    },
} satisfies CommsTool<typeof ArgsSchema, typeof DeleteObjectOutputSchema.shape>

export { deleteObject }
