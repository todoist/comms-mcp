import { getFullCommsURL } from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { ReactOutputSchema } from '../utils/output-schemas.js'
import { type ReactionTargetType, ReactionTargetTypeSchema } from '../utils/target-types.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    targetType: ReactionTargetTypeSchema.describe(
        'What targetId is: a thread, a thread comment, or a conversation message.',
    ),
    targetId: z
        .string()
        .describe(
            'The thread, comment or message, from load-thread, load-conversation or search results.',
        ),
    emoji: z.string().min(1).describe('A Unicode emoji, e.g. 👍.'),
    operation: z
        .enum(['add', 'remove'])
        .default('add')
        .describe('add your reaction, or remove the one you added.'),
}

type ReactStructured = {
    type: 'reaction_result'
    success: boolean
    operation: 'add' | 'remove'
    targetType: ReactionTargetType
    targetId: string
    emoji: string
    targetUrl: string
}

const react = {
    name: ToolNames.REACT,
    description:
        "Add or remove your emoji reaction on a thread, comment or conversation message. Notifies no one. Returns the reaction and the target's URL.",
    parameters: ArgsSchema,
    outputSchema: ReactOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    async execute(args, client) {
        const { targetType, targetId, emoji, operation } = args

        let targetUrl: string

        // Fetch target metadata to get URL
        if (targetType === 'thread') {
            const thread = await client.threads.getThread(targetId)
            targetUrl =
                thread.url ??
                getFullCommsURL({
                    workspaceId: thread.workspaceId,
                    channelId: thread.channelId,
                    threadId: thread.id,
                })
        } else if (targetType === 'comment') {
            const comment = await client.comments.getComment(targetId)
            targetUrl =
                comment.url ??
                getFullCommsURL({
                    workspaceId: comment.workspaceId,
                    channelId: comment.channelId,
                    threadId: comment.threadId,
                    commentId: comment.id,
                })
        } else {
            // message
            const message = await client.conversationMessages.getMessage(targetId)
            targetUrl =
                message.url ??
                getFullCommsURL({
                    workspaceId: message.workspaceId,
                    conversationId: message.conversationId,
                    messageId: message.id,
                })
        }

        // Map targetType to the appropriate API parameter
        const apiParams: {
            threadId?: string
            commentId?: string
            messageId?: string
            reaction: string
        } = { reaction: emoji }

        if (targetType === 'thread') {
            apiParams.threadId = targetId
        } else if (targetType === 'comment') {
            apiParams.commentId = targetId
        } else {
            apiParams.messageId = targetId
        }

        // Perform the reaction operation
        if (operation === 'add') {
            await client.reactions.add({ ...apiParams, reaction: emoji })
        } else {
            await client.reactions.remove({ ...apiParams, reaction: emoji })
        }

        const structuredContent: ReactStructured = {
            type: 'reaction_result',
            success: true,
            operation,
            targetType,
            targetId,
            emoji,
            targetUrl,
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof ReactOutputSchema.shape>

export { react, type ReactStructured }
