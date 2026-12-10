import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { PIN_OPS, PinOutputSchema } from '../utils/output-schemas.js'
import { PinTargetTypeSchema } from '../utils/target-types.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    targetType: PinTargetTypeSchema.describe(
        'What targetId is: a thread comment, or a conversation message.',
    ),
    targetId: z
        .string()
        .describe('The comment or message, from load-thread, load-conversation or search results.'),
    operation: z.enum(PIN_OPS).default('pin').describe('pin it for everyone, or unpin it.'),
}

const pin = {
    name: ToolNames.PIN,
    description:
        'Pin a thread comment or a conversation message, so it shows at the top for everyone in the thread or conversation, or unpin it. Returns when and by whom it was pinned, and its URL.',
    parameters: ArgsSchema,
    outputSchema: PinOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    async execute(args, client) {
        // `npm run tool` passes args without schema parsing, so the default isn't applied there.
        const { targetType, targetId, operation = 'pin' } = args

        const calls = {
            comment: {
                pin: () => client.comments.pinComment(targetId),
                unpin: () => client.comments.unpinComment(targetId),
            },
            message: {
                pin: () => client.conversationMessages.pinMessage(targetId),
                unpin: () => client.conversationMessages.unpinMessage(targetId),
            },
        }
        const target = await calls[targetType][operation]()

        const pinnedDate = target.pinnedDate?.toISOString()

        return {
            structuredContent: {
                type: 'pin_result' as const,
                success: true,
                operation,
                targetType,
                targetId,
                pinnedDate,
                pinnedBy: target.pinnedBy ?? undefined,
                targetUrl: target.url,
            },
        }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof PinOutputSchema.shape>

export { pin }
