import type { CommsApi } from '@todoist/comms-sdk'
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
 * Shapes reactions for structured output, marking the session user's own when
 * its ID is known. Names are left to the result's `people`.
 */
export function toOutputReactions(
    reactions: readonly Reaction[],
    sessionUserId: number | undefined,
): OutputReaction[] {
    return reactions.map(({ emoji, userIds }) => ({
        emoji,
        userIds,
        ...(sessionUserId !== undefined &&
            userIds.includes(sessionUserId) && { reactedByMe: true as const }),
    }))
}

/**
 * Names the given user IDs from `users`, each once and in the order given,
 * leaving out an ID that could not be resolved.
 */
export function toPeople(
    ids: Iterable<number>,
    users: ReadonlyMap<number, { fullName: string }>,
): Array<{ id: number; name: string }> {
    const people: Array<{ id: number; name: string }> = []
    for (const id of new Set(ids)) {
        const user = users.get(id)
        if (user) {
            people.push({ id, name: user.fullName })
        }
    }
    return people
}
