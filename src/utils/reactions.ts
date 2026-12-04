import type { CommsApi } from '@todoist/comms-sdk'
import { UNKNOWN_USER } from './constants.js'
import { degradeWithLog } from './degrade.js'
import type { OutputReaction } from './output-schemas.js'

/** An emoji and the users who reacted with it. */
export type Reaction = { emoji: string; userIds: number[] }

/**
 * Turns the API's `{ emoji: [userId, ...] }` map into a list in the API's order,
 * which is the order each emoji was first used, leaving out an emoji nobody is
 * left on.
 */
export function normalizeReactions(value: Record<string, number[]> | null | undefined): Reaction[] {
    return Object.entries(value ?? {})
        .filter(([, userIds]) => userIds.length > 0)
        .map(([emoji, userIds]) => ({ emoji, userIds }))
}

/**
 * The users who reacted and are not in `known`, the IDs a tool already looks up
 * for its creators and participants. A tool looks these up in a request of their
 * own: the SDK fetches a long ID list in several requests and rejects when any of
 * them fails, so sharing one lookup would let a failure over reactors cost the
 * names of everyone else as well.
 */
export function otherReactorIds(
    reactions: Iterable<readonly Reaction[]>,
    known: ReadonlySet<number>,
): number[] {
    const ids = new Set<number>()
    for (const list of reactions) {
        for (const { userIds } of list) {
            for (const id of userIds) {
                if (!known.has(id)) {
                    ids.add(id)
                }
            }
        }
    }
    return [...ids]
}

/**
 * Reads the session user's ID, which is needed only to say which reactions are
 * the user's own. A failure is logged and resolves to `undefined`, so the load
 * still returns its reactions, without `reactedByMe`.
 */
export function fetchSessionUserId(
    client: CommsApi,
    toolName: string,
): Promise<number | undefined> {
    return client.users
        .getSessionUser()
        .then((user) => user.id)
        .catch(degradeWithLog(toolName, 'failed to resolve session user', {}, undefined))
}

/**
 * Shapes reactions for structured output, naming each user with `nameOf` and
 * marking the session user's own when its ID is known.
 */
export function toOutputReactions(
    reactions: readonly Reaction[],
    nameOf: (id: number) => string | undefined,
    sessionUserId: number | undefined,
): OutputReaction[] {
    return reactions.map(({ emoji, userIds }) => ({
        emoji,
        count: userIds.length,
        users: userIds.map((id) => ({ id, name: nameOf(id) })),
        reactedByMe: sessionUserId === undefined ? undefined : userIds.includes(sessionUserId),
    }))
}

/**
 * Render a one-line `**Reactions:** 1️⃣ 2 (Ana (1), Bo (2, you)); 2️⃣ 1 (Cy (3))`
 * summary, or `undefined` when there are none, so an item without reactions costs
 * no line. Each user's ID tells apart two people with the same name, or several
 * who could not be named.
 */
export function formatReactionsLine(
    reactions: readonly OutputReaction[],
    sessionUserId: number | undefined,
): string | undefined {
    if (reactions.length === 0) {
        return undefined
    }
    const items = reactions.map(({ emoji, count, users }) => {
        const names = users.map(
            ({ id, name }) =>
                `${name ?? UNKNOWN_USER} (${id === sessionUserId ? `${id}, you` : id})`,
        )
        return `${emoji} ${count} (${names.join(', ')})`
    })
    return `**Reactions:** ${items.join('; ')}`
}
