// The API keeps a deleted comment or message in place, with "-" as its content and
// `deleted: true`. These helpers keep that placeholder out of load-thread's and
// load-conversation's output. search-content and get-mentions don't use them yet.

type DeletableEntry = { content: string; deleted?: boolean | null }

/** Marks a deleted comment or message after its heading in the text output. */
export function deletedMarker(entry: DeletableEntry): string {
    return entry.deleted ? ' (deleted)' : ''
}

/** The body of a comment or message in the text output: a note in place of a deleted one's "-". */
export function entryBody(entry: DeletableEntry, kind: 'comment' | 'message'): string {
    return entry.deleted ? `_This ${kind} was deleted._` : entry.content
}

/**
 * The content fields of a comment or message in the structured output. A deleted one has
 * no content left, so it gets `deleted: true` instead of the "-".
 */
export function contentFields(
    entry: DeletableEntry,
): { content: string; deleted?: never } | { content?: never; deleted: true } {
    return entry.deleted ? { deleted: true } : { content: entry.content }
}
