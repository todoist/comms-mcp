import { getFullCommsURL, NOTIFY_AUDIENCES } from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { confirmNotifyingEveryone } from '../utils/notify-everyone.js'
import { type CreateThreadOutput, CreateThreadOutputSchema } from '../utils/output-schemas.js'
import { quote } from '../utils/quote.js'
import { ToolNames } from '../utils/tool-names.js'

const ArgsSchema = {
    channelId: z.string().describe('The channel, from list-channels.'),
    title: z.string().min(1).describe('Thread title, shown in the inbox and channel.'),
    content: z
        .string()
        .min(1)
        .describe(
            'The first post of the thread, in Markdown. Mention people with the link syntax [Name](comms-mention://USER_ID) — e.g. [Afzal](comms-mention://29367677) — never @Name or [[Name|id]], which post as literal text. Do not put "@" in the label; the client adds it. Groups use [Name](comms-group-mention://GROUP_ID), channels [#name](comms-channel://CHANNEL_ID), threads [Title](comms-thread://THREAD_ID). Resolve IDs with get-users/get-groups/list-channels first. Mentioning inline does not notify anyone — also pass mentioned user IDs in recipients and mentioned group IDs in groups.',
        ),
    recipients: z
        .array(z.number())
        .optional()
        .describe(
            "Optional array of individual user IDs to notify. To notify everyone in the channel, prefer notifyAudience: 'channel' instead of enumerating every member here. If omitted (with no groups and no notifyAudience), Comms applies the channel's defaults, which is everyone in the channel. Note: workspace users who have not joined this channel will not be notified — add their IDs explicitly if you want to reach them.",
        ),
    displayInInbox: z
        .boolean()
        .optional()
        .describe(
            "If true, unarchives the thread after creation so it appears in the author's Inbox. Defaults to false. Can also be enabled for all calls by setting the COMMS_CREATE_THREAD_DISPLAY_IN_INBOX=true environment variable (local MCP only).",
        ),
    groups: z
        .array(z.string())
        .optional()
        .describe(
            'Optional array of group IDs to notify. Use get-groups to discover group IDs before passing them here.',
        ),
    notifyAudience: z
        .enum(NOTIFY_AUDIENCES)
        .optional()
        .describe(
            "Optional broader audience to notify in addition to recipients and groups. 'channel' tags the thread with \"Everyone in channel\" — use this to reach everyone instead of listing individual recipients. 'thread' (everyone who has interacted) has no effect when creating a thread, since a new thread has no interactions yet — use it on reply instead.",
        ),
}

const createThread = {
    name: ToolNames.CREATE_THREAD,
    description:
        "Start a thread in a channel, notifying the channel's default audience unless recipients, groups or notifyAudience say otherwise. Returns the new thread with its ID, URL and who was notified.",
    parameters: ArgsSchema,
    outputSchema: CreateThreadOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    async execute(args, client, request?) {
        const { channelId, title, content, recipients, groups, notifyAudience, displayInInbox } =
            args

        // A thread that names no audience gets the channel's defaults, which may be everyone.
        const namesNoAudience =
            recipients === undefined && groups === undefined && notifyAudience === undefined
        // Called directly, with no MCP request, the tool cannot ask, so it looks nothing up.
        if (request && (notifyAudience === 'channel' || namesNoAudience)) {
            const pending = await confirmNotifyingEveryone(client, request, {
                channelId,
                audience: notifyAudience === 'channel' ? 'always' : 'if-channel-default',
                describePost: async () => `posts the thread "${quote(title)}"`,
            })
            if (pending) return pending
        }

        const thread = await client.threads.createThread({
            channelId,
            title,
            content,
            recipients,
            groups,
            notifyAudience,
        })

        const wantsInboxDisplay =
            displayInInbox === true ||
            (displayInInbox === undefined &&
                process.env.COMMS_CREATE_THREAD_DISPLAY_IN_INBOX === 'true')

        let displayedInInbox = false
        if (wantsInboxDisplay) {
            // Unarchive so the thread appears in the author's Inbox.
            // Failure here is non-fatal — the thread itself was created successfully.
            try {
                await client.inbox.unarchiveThread(thread.id)
                displayedInInbox = true
            } catch (error) {
                console.error(`Error unarchiving thread ${thread.id} for Inbox display:`, {
                    threadId: thread.id,
                    error,
                })
            }
        }

        const postedValue = thread.posted
        const created = postedValue
            ? typeof postedValue === 'string'
                ? new Date(postedValue)
                : postedValue
            : new Date()

        const threadUrl =
            thread.url ??
            getFullCommsURL({
                workspaceId: thread.workspaceId,
                channelId: thread.channelId,
                threadId: thread.id,
            })

        // Only 'channel' takes effect at thread creation. 'thread' (everyone who
        // has interacted) is discarded by the backend — a new thread has no
        // interactions yet — so it never becomes an applied audience here. Report
        // the applied audience, not the request, so machine consumers aren't told
        // an audience was notified when it wasn't.
        const appliedAudience = notifyAudience === 'channel' ? notifyAudience : undefined

        const notes: string[] = []
        if (notifyAudience === 'thread') {
            notes.push(
                "notifyAudience 'thread' had no effect: a new thread has no one who has interacted yet.",
            )
        }
        if (!displayedInInbox) {
            notes.push(
                'Threads you create do not appear in your own Inbox by default — only recipients see them there. Find the thread in the channel view or via its URL.',
            )
        }

        const structuredContent: CreateThreadOutput = {
            type: 'create_thread_result',
            success: true,
            threadId: thread.id,
            title: thread.title,
            channelId: thread.channelId,
            workspaceId: thread.workspaceId,
            content: thread.content,
            creator: thread.creator,
            created: created.toISOString(),
            threadUrl,
            ...(recipients ? { recipients } : {}),
            ...(groups ? { groups } : {}),
            ...(appliedAudience ? { notifyAudience: appliedAudience } : {}),
            ...(notes.length > 0 ? { notes } : {}),
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof CreateThreadOutputSchema.shape>

export { createThread }
