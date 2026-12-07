import { getDraftConflict } from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import {
    changedDraftError,
    DRAFT_TARGET_TYPES,
    describeTarget,
    sdkTarget,
} from '../utils/drafts.js'
import { type DeleteDraftOutput, DeleteDraftOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace the draft belongs to.'),
    targetType: z.enum(DRAFT_TARGET_TYPES).describe('From list-drafts.'),
    targetId: z.string().describe('From list-drafts.'),
    version: z
        .number()
        .int()
        .positive()
        .describe(
            'The version the user agreed to delete. If the draft changed since, nothing is deleted.',
        ),
}

const deleteDraft = {
    name: ToolNames.DELETE_DRAFT,
    description:
        "Delete one of the user's unsent drafts without posting it. The text is gone from every Comms app, so only do this when the user asks. Posts nothing and notifies no one. Deleting a draft that is already gone succeeds.",
    parameters: ArgsSchema,
    outputSchema: DeleteDraftOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    async execute(args, client) {
        const { workspaceId, targetType, targetId, version } = args
        await client.drafts
            .removeDraft({ workspaceId, ...sdkTarget(targetType, targetId), baseVersion: version })
            .catch(async (error: unknown) => {
                if (getDraftConflict(error) === null) throw error
                throw await changedDraftError(
                    client,
                    workspaceId,
                    targetType,
                    targetId,
                    version,
                    'Nothing was deleted.',
                )
            })

        const structuredContent: DeleteDraftOutput = {
            type: 'delete_draft_result',
            success: true,
            targetType,
            targetId,
        }
        return {
            textContent: [
                '# Draft Deleted',
                '',
                `**Draft:** ${describeTarget(targetType, targetId)}`,
                '',
                'The draft is deleted, or was already gone. Nothing was posted.',
            ].join('\n'),
            structuredContent,
        }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof DeleteDraftOutputSchema.shape>

export { deleteDraft }
