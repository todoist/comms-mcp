import {
    type CommsApi,
    CommsRequestError,
    type Draft,
    type DraftTarget,
    getFullCommsURL,
} from '@todoist/comms-sdk'
import type { DraftOutputFields } from './output-schemas.js'

/**
 * Where a draft will be posted, as the draft tools name it: a reply on a `thread`, a message in a
 * `conversation`, or a `new-thread`, whose id is the id the thread gets when posted.
 */
export const DRAFT_TARGET_TYPES = ['thread', 'conversation', 'new-thread'] as const
export type DraftTargetType = (typeof DRAFT_TARGET_TYPES)[number]

/** The SDK's address for a draft: its kind and target id. */
export function sdkTarget(targetType: DraftTargetType, targetId: string): DraftTarget {
    switch (targetType) {
        case 'thread':
            return { kind: 'comment', threadId: targetId }
        case 'conversation':
            return { kind: 'message', conversationId: targetId }
        case 'new-thread':
            return { kind: 'thread', threadId: targetId }
    }
}

/** The tool-facing address of a draft. */
export function draftTarget(draft: Draft): { targetType: DraftTargetType; targetId: string } {
    switch (draft.kind) {
        case 'thread':
            return { targetType: 'new-thread', targetId: draft.threadId ?? '' }
        case 'comment':
            return { targetType: 'thread', targetId: draft.threadId ?? '' }
        case 'message':
            return { targetType: 'conversation', targetId: draft.conversationId ?? '' }
    }
}

/** A human label for a draft target, e.g. `reply draft on thread X`. */
export function describeTarget(targetType: DraftTargetType, targetId: string): string {
    switch (targetType) {
        case 'thread':
            return `reply draft on thread ${targetId}`
        case 'conversation':
            return `message draft in conversation ${targetId}`
        case 'new-thread':
            return `new-thread draft ${targetId}`
    }
}

/** Where the user opens the draft: the channel, thread or conversation it belongs to. */
export function draftUrl(draft: Draft): string {
    switch (draft.kind) {
        case 'thread':
            return getFullCommsURL({
                workspaceId: draft.workspaceId,
                channelId: draft.channelId ?? undefined,
            })
        case 'comment':
            return getFullCommsURL({
                workspaceId: draft.workspaceId,
                channelId: draft.channelId ?? undefined,
                threadId: draft.threadId ?? undefined,
            })
        case 'message':
            return getFullCommsURL({
                workspaceId: draft.workspaceId,
                conversationId: draft.conversationId ?? undefined,
            })
    }
}

export function toDraftOutput(draft: Draft): DraftOutputFields {
    return {
        ...draftTarget(draft),
        workspaceId: draft.workspaceId,
        ...(draft.channelId ? { channelId: draft.channelId } : {}),
        ...(draft.title ? { title: draft.title } : {}),
        content: draft.content,
        version: draft.version,
        ...(draft.kind !== 'message' ? { recipients: draft.recipients, groups: draft.groups } : {}),
        attachmentCount: draft.attachments.length,
        isClosingThread: draft.isClosingThread,
        edited: draft.edited.toISOString(),
        url: draftUrl(draft),
    }
}

/** Who the user picked to notify in Comms, which send-draft uses by default. Messages notify everyone. */
function notifyLines(draft: Draft): string[] {
    if (draft.kind === 'message') return []
    const recipients = Array.isArray(draft.recipients)
        ? draft.recipients.length > 0
            ? [`**Recipients:** ${draft.recipients.join(', ')}`]
            : []
        : [`**Recipients:** ${draft.recipients}`]
    const groups = draft.groups.length > 0 ? [`**Groups:** ${draft.groups.join(', ')}`] : []
    return [...recipients, ...groups]
}

/** Markdown lines describing one draft, for a tool's text output. */
export function formatDraft(draft: Draft): string[] {
    const { targetType, targetId } = draftTarget(draft)
    return [
        `**Draft:** ${describeTarget(targetType, targetId)} (targetType ${targetType}, targetId ${targetId})`,
        ...(draft.kind === 'thread' && draft.channelId ? [`**Channel:** ${draft.channelId}`] : []),
        `**Version:** ${draft.version}`,
        ...(draft.title ? [`**Title:** ${draft.title}`] : []),
        `**Last edited:** ${draft.edited.toISOString()}`,
        ...(draft.attachments.length > 0 ? [`**Attachments:** ${draft.attachments.length}`] : []),
        ...notifyLines(draft),
        ...(draft.isClosingThread ? ['**Closes the thread when sent:** yes'] : []),
        `**Open in Comms:** ${draftUrl(draft)}`,
        '',
        draft.content,
    ]
}

/** The message for a draft that no longer exists. */
export function draftGoneMessage(targetType: DraftTargetType, targetId: string): string {
    return `The ${describeTarget(targetType, targetId)} no longer exists: it was sent or discarded in Comms, possibly on another device. Nothing was changed. Call list-drafts to see the user's current drafts.`
}

/** Reads the user's live draft at a target, or `undefined` when there is none. */
export async function findDraft(
    client: CommsApi,
    workspaceId: number,
    targetType: DraftTargetType,
    targetId: string,
): Promise<Draft | undefined> {
    const [draft] = await client.drafts.getDrafts({
        workspaceId,
        ...sdkTarget(targetType, targetId),
    })
    return draft
}

/** Reads one of the user's drafts, or throws a clear error when it is gone. */
export async function getDraftOrThrow(
    client: CommsApi,
    workspaceId: number,
    targetType: DraftTargetType,
    targetId: string,
): Promise<Draft> {
    const draft = await findDraft(client, workspaceId, targetType, targetId)
    if (!draft) throw new Error(draftGoneMessage(targetType, targetId))
    return draft
}

/**
 * The error for a write based on a version that is no longer the stored one. `deleted` means the
 * draft was sent or discarded since; otherwise it carries the current text, so the model can show
 * it to the user rather than overwrite it.
 */
export async function changedDraftError(
    client: CommsApi,
    workspaceId: number,
    targetType: DraftTargetType,
    targetId: string,
    version: number,
    outcome: string,
): Promise<Error> {
    const current = await findDraft(client, workspaceId, targetType, targetId).catch(
        () => undefined,
    )
    if (!current) return new Error(draftGoneMessage(targetType, targetId))
    return new Error(
        [
            `The ${describeTarget(targetType, targetId)} changed after version ${version}; it is now version ${current.version}. ${outcome}`,
            '',
            'Its current text:',
            '',
            current.content,
            '',
            `Show it to the user, and use version ${current.version} if they still want this.`,
        ].join('\n'),
    )
}

/**
 * Turns a failed lookup or write against a draft's destination into an error that says what
 * went wrong: the destination doesn't exist, or the user can no longer reach it. `outcome`
 * says what happened to the draft. Other errors pass through.
 */
export function explainDestinationError(
    error: unknown,
    destination: string,
    outcome: string,
): unknown {
    if (!(error instanceof CommsRequestError)) return error
    const explained =
        error.httpStatusCode === 404
            ? `The ${destination} was not found: it may have been deleted, or the ID is wrong. ${outcome}`
            : error.httpStatusCode === 403
              ? `You no longer have access to the ${destination}. ${outcome}`
              : undefined
    return explained ? Object.assign(new Error(explained), { cause: error }) : error
}
