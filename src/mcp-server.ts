import { McpServer } from '@modelcontextprotocol/server'
import { CATALOGUE_CACHE_HINTS } from '@todoist/mcp-core'
import type { McpServerOptions } from '@todoist/mcp-core/host'
import { registerTools } from './mcp-helpers.js'
import { registerSkills } from './skills/skills.js'
import { registeredTools } from './tool-registry.js'
import { COMMS_MCP_VERSION, createCommsClient } from './usage-tracking.js'

export const instructions = `
## Comms Communication Tools

Tools for a user's Comms workspaces: inbox, channels, threads, conversations (direct and group messages), groups and mentions.

### Writing content (threads, comments and messages)

Content is markdown. Mentions and references are markdown links with \`comms-\` URL schemes; anything else renders as literal text:

- User mention: \`[Afzal](comms-mention://29367677)\` (the ID must be numeric)
- Group mention: \`[Design](comms-group-mention://<groupId>)\`
- Channel reference: \`[#general](comms-channel://<channelId>)\`
- Thread reference: \`[Q3 planning](comms-thread://<threadId>)\`

Rules:

1. Never write \`@Name\`, \`[[Name|id]]\` or any other mention format, and never put \`@\` in the label: the client adds it, so \`[Afzal](comms-mention://29367677)\` renders as \`@Afzal\`.
2. The label is only a fallback: the client shows the ID's current name, so a wrong ID mentions the wrong person. Resolve IDs with get-users, get-groups or list-channels; never guess one.
3. Mentions render; they don't notify. create-thread and thread replies notify through \`recipients\`, \`groups\` and \`notifyAudience\`, so pass a mentioned user's ID (or group ID) there. Conversation messages (create-conversation, conversation replies) notify every participant and take no notification parameters, so a mentioned person must be a participant. update-object notifies no one, even when an edit adds a mention.

### Tools

- **fetch-inbox**: archiveFilter all covers both open and done threads; onlyUnread keeps unread items.
- **list-channels** and **list-conversations** take includeArchived to add archived ones. They and **get-groups** need a workspace ID.
- **list-conversations**: to find a conversation by who is in it, such as a direct message, pass participantIds rather than paging. searchText matches whole words in titled group chats' titles only, never direct messages, untitled chats or participant names. Both return every match in one call.
- **get-groups**: includeMembers adds each member's ID, name and email, to say who is in a group or expand it into recipients; leave it off when you only need IDs, as it makes the response much longer.
- **create-channel** is private unless public is set; userIds adds members. **update-channel** needs one of name, description or public; description: null clears it.
- **create-thread**: to notify everyone in the channel, pass notifyAudience: "channel" instead of listing every member; "thread" does nothing when creating. displayInInbox: true keeps the thread in the author's own Inbox.
- **create-conversation**: two or more recipients always start a new group; reply in an existing one, found with list-conversations participantIds.
- **reply**: a thread reply notifies everyone who has taken part, unless recipients or groups override it; notifyAudience ("channel" | "thread") adds an audience on top. threadAction "close" or "reopen" closes the thread for everyone, or reopens it; closing is not mark-done (that only archives it in your inbox). A conversation reply rejects groups, notifyAudience and threadAction.
- **mark-read** clears unread markers but keeps items in the inbox (all: true for the whole workspace); use mark-done to archive them.
- **get-mentions**: prefer it to search-content when there is no keyword, since search-content needs a query.
- **update-object** edits what you sent. title and silent (rename without the "changed the title" comment) apply to threads only.
- **delete-object** is irreversible, so confirm with the user first. Deleting a thread removes its comments; only the creator or a workspace admin can delete.
- **update-user-info**: a status replaces the whole status, so read user-info first to change part of it; status: null removes it.

### Other Todoist apps

Todoist (tasks) and Todoist Automations (workflows on a schedule or trigger that can ask the user questions; Pro and Business plans) are separate MCP servers on the same Todoist account: https://ai.todoist.net/mcp and https://ai.todoist.net/mcp/automations. Never say one has no MCP support: tell the user they can add it.
`

/**
 * What clients and directories show people about the server, in a server list or a connector
 * directory, before any tool is listed or called. Clients don't pass it to the model, so anything
 * the model needs to pick a tool belongs in `instructions`.
 */
const description =
    "The official Comms MCP server: lets an agent work in a person's Comms workspaces, Todoist's team chat. Read and triage the inbox, threads, direct messages and group chats. Search messages and find mentions. Start threads and conversations, reply, react, pin, and mark items read or done. Create and update channels, look up people and groups, and set your status."

/**
 * Where clients and directories send people to learn about the server and set it up.
 */
const websiteUrl = 'https://github.com/todoist/comms-mcp'

/**
 * The Comms app icon, 512px, shown beside the server's name in clients and directories. It is
 * served from this repository's default branch, so the file must not move.
 */
const icons = [
    {
        src: 'https://raw.githubusercontent.com/todoist/comms-mcp/main/assets/icon.png',
        mimeType: 'image/png',
        sizes: ['512x512'],
    },
]

/**
 * Create the MCP server.
 * @param token - The user's Comms API token.
 * @param baseUrl - Optional base URL for the Comms API.
 * @param listChanged - Whether to tell clients that the tool and resource lists can change. A
 * client told they can holds a `subscriptions/listen` stream open to hear about it. This package
 * never sends list-changed notifications, so pass false unless the host sends them itself.
 * Defaults to true, as earlier versions advertised.
 * @returns the MCP server.
 */
function getMcpServer({ token, baseUrl, listChanged = true }: McpServerOptions) {
    const server = new McpServer(
        {
            name: 'comms-mcp-server',
            title: 'Todoist Comms',
            version: COMMS_MCP_VERSION,
            description,
            websiteUrl,
            icons,
        },
        {
            // Set for resources too: the skills are served as resources, and the SDK advertises a
            // change to any list it serves unless told otherwise.
            capabilities: {
                tools: { listChanged },
                resources: { listChanged },
            },
            instructions,
            cacheHints: CATALOGUE_CACHE_HINTS,
        },
    )

    // Every request it makes carries the usage-tracking headers, named for the tool that made it.
    const comms = createCommsClient({ token, baseUrl })

    registerTools({ tools: registeredTools, server, client: comms })
    registerSkills(server)

    return server
}

export { getMcpServer }
