import {
    type CommsApi,
    type SaveDraftResponse,
    generateId,
    getDraftConflict,
    type UpdateDraftArgs,
} from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import {
    changedDraftError,
    DRAFT_TARGET_TYPES,
    type DraftTargetType,
    describeTarget,
    draftGoneMessage,
    draftUrl,
    explainDestinationError,
    findDraft,
    formatDraft,
    sdkTarget,
} from '../utils/drafts.js'
import { type SaveDraftOutput, SaveDraftOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace the draft belongs to.'),
    targetType: z
        .enum(DRAFT_TARGET_TYPES)
        .describe(
            'thread for a reply draft, conversation for a message draft, new-thread for a draft of a new thread.',
        ),
    targetId: z
        .string()
        .optional()
        .describe(
            'The thread or conversation ID, or a new-thread draft’s ID. Leave out to start a new-thread draft.',
        ),
    channelId: z
        .string()
        .optional()
        .describe('new-thread only: the channel to post in. Required to start one.'),
    version: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
            'Leave out to create. To update: the version you last read with list-drafts or save-draft.',
        ),
    content: z
        .string()
        .optional()
        .describe(
            'The draft text, in the same markdown and mention syntax as reply. Required when creating. Replaces the whole text when updating.',
        ),
    title: z.string().optional().describe('new-thread only: the thread title.'),
}

type Args = z.infer<z.ZodObject<typeof ArgsSchema>>
type Result = { textContent: string; structuredContent: SaveDraftOutput }

/** Reads the draft's destination, so a missing one or one the user can't reach fails clearly. */
async function checkDestination(
    client: CommsApi,
    workspaceId: number,
    type: 'thread' | 'conversation' | 'channel',
    id: string,
): Promise<void> {
    const destination = await (
        type === 'thread'
            ? client.threads.getThread(id)
            : type === 'conversation'
              ? client.conversations.getConversation(id)
              : client.channels.getChannel(id)
    ).catch((error: unknown) => {
        throw explainDestinationError(error, `${type} ${id}`, 'No draft was saved.')
    })
    if (destination.workspaceId !== workspaceId) {
        throw new Error(
            `The ${type} ${id} is in workspace ${destination.workspaceId}, not ${workspaceId}. No draft was saved.`,
        )
    }
}

/**
 * The error for a create that found the user's own draft already there. It carries that draft's
 * text, so the model can show it to the user rather than overwrite it.
 */
async function existingDraftError(
    client: CommsApi,
    args: Args,
    targetType: DraftTargetType,
    targetId: string,
): Promise<Error> {
    const existing = await findDraft(client, args.workspaceId, targetType, targetId).catch(
        () => undefined,
    )
    const header = `The person already has a draft here (${describeTarget(targetType, targetId)}${existing ? `, version ${existing.version}` : ''}). Nothing was saved, and their draft was left as it is.`
    const body = existing ? `\n\nTheir draft:\n\n${existing.content}` : ''
    const next = `\n\nAsk the user what to do. To replace or extend their draft, call save-draft again with version ${existing ? existing.version : 'from list-drafts'}.`
    return new Error(header + body + next)
}

function savedResult(
    operation: 'create' | 'update',
    targetType: DraftTargetType,
    targetId: string,
    saved: SaveDraftResponse,
): Result {
    const target = { targetType, targetId }
    if (saved.deleted) {
        const lines = [
            `# Draft Removed`,
            '',
            `**Draft:** ${describeTarget(targetType, targetId)}`,
            '',
            operation === 'create'
                ? 'The text was empty, so no draft was saved.'
                : 'The new text was empty, so Comms discarded the draft.',
        ]
        return {
            textContent: lines.join('\n'),
            structuredContent: {
                type: 'save_draft_result',
                success: true,
                operation,
                ...target,
                saved: false,
            },
        }
    }

    const lines = [
        operation === 'create' ? '# Draft Saved' : '# Draft Updated',
        '',
        ...formatDraft(saved),
        '',
        'Nothing was posted and no one was notified. The user can finish it in Comms, or you can post it with send-draft once they ask.',
    ]
    return {
        textContent: lines.join('\n'),
        structuredContent: {
            type: 'save_draft_result',
            success: true,
            operation,
            ...target,
            saved: true,
            version: saved.version,
            url: draftUrl(saved),
        },
    }
}

/** The SDK write for this target: `baseVersion` 0 creates. */
function writeArgs(
    args: Args,
    targetType: DraftTargetType,
    targetId: string,
    baseVersion: number,
): UpdateDraftArgs {
    const fields = {
        workspaceId: args.workspaceId,
        baseVersion,
        ...(args.content !== undefined ? { content: args.content } : {}),
    }
    const target = sdkTarget(targetType, targetId)
    if (target.kind === 'thread') {
        return {
            ...fields,
            ...target,
            ...(args.channelId !== undefined ? { channelId: args.channelId } : {}),
            ...(args.title !== undefined ? { title: args.title } : {}),
        }
    }
    return { ...fields, ...target }
}

async function createDraft(args: Args, client: CommsApi): Promise<Result> {
    const { targetType } = args
    if (args.content === undefined) {
        throw new Error('content is required to create a draft.')
    }
    let targetId = args.targetId
    if (targetType === 'new-thread') {
        if (args.channelId === undefined) {
            throw new Error('channelId is required to start a new-thread draft.')
        }
        await checkDestination(client, args.workspaceId, 'channel', args.channelId)
        targetId ??= generateId()
    } else {
        if (targetId === undefined) {
            throw new Error(`targetId is required: the ${targetType} ID.`)
        }
        await checkDestination(client, args.workspaceId, targetType, targetId)
    }

    const id = targetId
    const saved = await client.drafts
        .updateDraft(writeArgs(args, targetType, id, 0))
        .catch(async (error: unknown) => {
            if (getDraftConflict(error) !== null) {
                throw await existingDraftError(client, args, targetType, id)
            }
            throw explainDestinationError(error, `${targetType} ${id}`, 'No draft was saved.')
        })
    return savedResult('create', targetType, id, saved)
}

async function updateDraft(args: Args, client: CommsApi, version: number): Promise<Result> {
    const { targetType, targetId } = args
    if (targetId === undefined) {
        throw new Error('targetId is required to update a draft.')
    }
    if (args.content === undefined && args.title === undefined && args.channelId === undefined) {
        throw new Error('Pass content, title or channelId to update a draft.')
    }
    if (args.channelId !== undefined) {
        await checkDestination(client, args.workspaceId, 'channel', args.channelId)
    }
    const saved = await client.drafts
        .updateDraft(writeArgs(args, targetType, targetId, version))
        .catch(async (error: unknown) => {
            const conflict = getDraftConflict(error)
            if (conflict?.deleted) throw new Error(draftGoneMessage(targetType, targetId))
            if (conflict !== null) {
                throw await changedDraftError(
                    client,
                    args.workspaceId,
                    targetType,
                    targetId,
                    version,
                    'Nothing was saved.',
                )
            }
            throw explainDestinationError(
                error,
                `${targetType} ${targetId}`,
                'The draft was not changed.',
            )
        })
    return savedResult('update', targetType, targetId, saved)
}

const saveDraft = {
    name: ToolNames.SAVE_DRAFT,
    description: `Save an unsent draft for the user to review and send later: a reply on a thread, a message in a conversation, or a new thread in a channel. It shows up in the Comms apps. Saving posts nothing and notifies no one.

Leave out version to create; that never replaces a draft the user already has there, but fails and returns theirs so you can ask them. To update, pass the version you last read; if it changed since, nothing is saved and you get the current text.`,
    parameters: ArgsSchema,
    outputSchema: SaveDraftOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    async execute(args, client) {
        if (args.targetType !== 'new-thread') {
            if (args.channelId !== undefined) {
                throw new Error('channelId only applies to new-thread drafts.')
            }
            if (args.title !== undefined) {
                throw new Error('title only applies to new-thread drafts.')
            }
        }
        return args.version === undefined
            ? createDraft(args, client)
            : updateDraft(args, client, args.version)
    },
} satisfies CommsTool<typeof ArgsSchema, typeof SaveDraftOutputSchema.shape>

export { saveDraft }
