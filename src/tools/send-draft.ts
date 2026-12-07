import {
    type CommsApi,
    type Draft,
    EVERYONE,
    NOTIFY_AUDIENCES,
    type NotifyAudience,
} from '@todoist/comms-sdk'
import type { InputRequiredToolResult, ToolRequest } from '@todoist/mcp-core'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import {
    DRAFT_TARGET_TYPES,
    describeTarget,
    explainDestinationError,
    getDraftOrThrow,
} from '../utils/drafts.js'
import { type SendDraftOutput, SendDraftOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'
import { postThread } from './create-thread.js'
import { postReply } from './reply.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace the draft belongs to.'),
    targetType: z.enum(DRAFT_TARGET_TYPES).describe('From list-drafts.'),
    targetId: z.string().describe('From list-drafts.'),
    version: z
        .number()
        .int()
        .positive()
        .describe(
            'The version of the draft the user approved. If it changed since, nothing is posted and you get the current text to show them.',
        ),
    recipients: z
        .array(z.number())
        .optional()
        .describe(
            "Thread and reply drafts only: user IDs to notify, as in create-thread and reply. Leave out recipients, groups and notifyAudience to use the draft's own.",
        ),
    groups: z
        .array(z.string())
        .optional()
        .describe(
            'Thread and reply drafts only: group IDs to notify, as in create-thread and reply.',
        ),
    notifyAudience: z
        .enum(NOTIFY_AUDIENCES)
        .optional()
        .describe('Thread and reply drafts only: as in create-thread and reply.'),
}

type Args = z.infer<z.ZodObject<typeof ArgsSchema>>
type Posted = { postedId: string; postedUrl: string; text: string }
type Audience = { recipients?: number[]; groups?: string[]; notifyAudience?: NotifyAudience }

/** Refuses a draft this tool can't post as the user wrote it, before anything is posted. */
function checkSendable(draft: Draft, args: Args, label: string): void {
    const notEverything = [
        draft.attachments.length > 0 ? `${draft.attachments.length} attachment(s)` : undefined,
        draft.taskLinks.length > 0 ? `${draft.taskLinks.length} task link(s)` : undefined,
    ].filter(Boolean)
    if (notEverything.length > 0) {
        throw new Error(
            `The ${label} has ${notEverything.join(' and ')}, which send-draft can't post. Nothing was posted; ask the user to send it from Comms.`,
        )
    }
    if (draft.content.trim() === '') {
        throw new Error(`The ${label} has no text yet, so nothing was posted.`)
    }
    if (draft.kind === 'thread' && !draft.title?.trim()) {
        throw new Error(
            `The ${label} has no title, and a thread needs one. Nothing was posted; add one with save-draft first.`,
        )
    }
    if (draft.kind === 'thread' && !draft.channelId) {
        throw new Error(`The ${label} has no channel. Nothing was posted.`)
    }
    if (draft.kind === 'message' && namesAudience(args)) {
        throw new Error(
            'recipients, groups and notifyAudience only apply to thread and reply drafts; a conversation message notifies every participant.',
        )
    }
}

function namesAudience(args: Args): boolean {
    return (
        args.recipients !== undefined ||
        args.groups !== undefined ||
        args.notifyAudience !== undefined
    )
}

/**
 * Who to notify: what the call names, or else whoever the user picked in the draft. A broadcast
 * marker becomes the matching notifyAudience. A draft that picked nobody gets the defaults of
 * create-thread and reply.
 */
function audience(draft: Draft, args: Args): Audience {
    if (namesAudience(args)) {
        return {
            recipients: args.recipients,
            groups: args.groups,
            notifyAudience: args.notifyAudience,
        }
    }
    const groups = draft.groups.length > 0 ? draft.groups : undefined
    if (!Array.isArray(draft.recipients)) {
        return {
            groups,
            notifyAudience: draft.recipients === EVERYONE ? 'channel' : 'thread',
        }
    }
    return { recipients: draft.recipients.length > 0 ? draft.recipients : undefined, groups }
}

/**
 * Posts the draft through create-thread or reply, so it notifies exactly as they do, with
 * `draftVersion`, so Comms discards the draft in the same transaction. A comment or message gets
 * a new id: posting under one id from two devices would silently drop the second post. A new
 * thread is posted under the draft's target id on purpose; that is the thread's id.
 */
async function post(
    draft: Draft,
    args: Args,
    client: CommsApi,
    request?: ToolRequest,
): Promise<Posted | InputRequiredToolResult> {
    const draftVersion = args.version
    const notify = audience(draft, args)
    if (draft.kind === 'thread') {
        const result = await postThread(
            {
                id: draft.threadId ?? undefined,
                channelId: draft.channelId ?? '',
                title: draft.title ?? '',
                content: draft.content,
                ...notify,
                draftVersion,
            },
            client,
            request,
        )
        if (result.inputRequired) return { inputRequired: result.inputRequired }
        const thread = result.structuredContent
        if (!thread) throw new Error('create-thread returned no result.')
        return {
            postedId: thread.threadId,
            postedUrl: thread.threadUrl,
            text: result.textContent ?? '',
        }
    }
    const result = await postReply(
        draft.kind === 'comment'
            ? {
                  targetType: 'thread',
                  targetId: draft.threadId ?? '',
                  content: draft.content,
                  ...notify,
                  threadAction: draft.isClosingThread ? 'close' : undefined,
                  draftVersion,
              }
            : {
                  targetType: 'conversation',
                  targetId: draft.conversationId ?? '',
                  content: draft.content,
                  draftVersion,
              },
        client,
        request,
    )
    if (result.inputRequired) return { inputRequired: result.inputRequired }
    const posted = result.structuredContent
    if (!posted) throw new Error('reply returned no result.')
    return { postedId: posted.replyId, postedUrl: posted.replyUrl, text: result.textContent ?? '' }
}

const sendDraft = {
    name: ToolNames.SEND_DRAFT,
    description:
        "Post one of the user's drafts where it belongs; Comms discards the draft as it posts. Only when the user explicitly asks, after they have seen its current text. Notifies whoever the user picked in the draft, unless you pass recipients, groups or notifyAudience. Pass the version they approved: if the draft changed since, nothing is posted.",
    parameters: ArgsSchema,
    outputSchema: SendDraftOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    async execute(args, client, request?) {
        const { workspaceId, targetType, targetId, version } = args
        const label = describeTarget(targetType, targetId)
        const draft = await getDraftOrThrow(client, workspaceId, targetType, targetId)
        if (draft.version !== version) {
            throw new Error(
                [
                    `The ${label} changed after version ${version}; it is now version ${draft.version}. Nothing was posted.`,
                    '',
                    'Its current text:',
                    '',
                    draft.content,
                    '',
                    `Show it to the user. If they want it sent as it is now, call send-draft again with version ${draft.version}.`,
                ].join('\n'),
            )
        }
        checkSendable(draft, args, label)

        const destination =
            draft.kind === 'thread' ? `channel ${draft.channelId}` : `${targetType} ${targetId}`
        const posted = await post(draft, args, client, request).catch((error: unknown) => {
            throw explainDestinationError(
                error,
                destination,
                'Nothing was posted, and the draft was kept.',
            )
        })
        // The user still has to answer a question before anything is posted.
        if (!('postedId' in posted)) return posted

        const structuredContent: SendDraftOutput = {
            type: 'send_draft_result',
            success: true,
            targetType,
            targetId,
            kind: draft.kind,
            postedId: posted.postedId,
            postedUrl: posted.postedUrl,
            content: draft.content,
        }
        const lines = [
            `# Draft Sent`,
            '',
            `**Draft:** ${label}, version ${version}. Comms discarded it with the post, unless it was changed again meanwhile.`,
            '',
            posted.text,
        ]
        return { textContent: lines.join('\n'), structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof SendDraftOutputSchema.shape>

export { sendDraft }
