import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import {
    DRAFT_TARGET_TYPES,
    draftTarget,
    formatDraft,
    sdkTarget,
    toDraftOutput,
} from '../utils/drafts.js'
import { type ListDraftsOutput, ListDraftsOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace ID to list drafts for.'),
    targetType: z
        .enum(DRAFT_TARGET_TYPES)
        .optional()
        .describe(
            'Optional. Only reply drafts (thread), message drafts (conversation) or new-thread drafts (new-thread).',
        ),
    targetId: z
        .string()
        .optional()
        .describe(
            'Optional, with targetType. Only the draft for this thread or conversation, e.g. to find the user’s reply draft on a thread.',
        ),
}

const listDrafts = {
    name: ToolNames.LIST_DRAFTS,
    description:
        "List and read the user's unsent drafts in a workspace, newest edit first: new threads, thread replies and conversation messages, with their full text and version. Drafts are private to the user and the same ones the Comms apps show. Reading them posts nothing and notifies no one.",
    parameters: ArgsSchema,
    outputSchema: ListDraftsOutputSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async execute(args, client) {
        const { workspaceId, targetType, targetId } = args
        if (targetId !== undefined && targetType === undefined) {
            throw new Error('targetId needs targetType (thread, conversation or new-thread).')
        }

        const all = await client.drafts.getDrafts(
            targetType !== undefined && targetId !== undefined
                ? { workspaceId, ...sdkTarget(targetType, targetId) }
                : { workspaceId },
        )
        const drafts = all
            .filter(
                (draft) => targetType === undefined || draftTarget(draft).targetType === targetType,
            )
            .sort((a, b) => b.edited.getTime() - a.edited.getTime())

        const lines: string[] = [`# Drafts`, '', `**Workspace:** ${workspaceId}`, '']
        if (drafts.length === 0) {
            lines.push('No drafts found.')
        }
        for (const [index, draft] of drafts.entries()) {
            lines.push(`## Draft ${index + 1}`, '', ...formatDraft(draft), '')
        }

        const structuredContent: ListDraftsOutput = {
            type: 'list_drafts_result',
            workspaceId,
            drafts: drafts.map(toDraftOutput),
            totalCount: drafts.length,
        }

        return { textContent: lines.join('\n').trimEnd(), structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof ListDraftsOutputSchema.shape>

export { listDrafts }
