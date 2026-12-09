// The API keeps a deleted comment or message in place, with "-" as its content and
// `deleted: true`. This keeps that placeholder out of load-thread's and
// load-conversation's output. search-content and get-mentions don't use it yet.

type DeletableEntry = { content: string; deleted?: boolean | null }

/**
 * The content fields of a comment or message in the structured output. A deleted one has
 * no content left, so it gets `deleted: true` instead of the "-".
 */
export function contentFields(
    entry: DeletableEntry,
): { content: string; deleted?: never } | { content?: never; deleted: true } {
    return entry.deleted ? { deleted: true } : { content: entry.content }
}
