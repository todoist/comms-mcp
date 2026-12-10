import { McpServer } from '@modelcontextprotocol/server'
import type { McpServerOptions } from '@todoist/mcp-core/host'
import { registerTools } from './mcp-helpers.js'
import { registerSkills } from './skills/skills.js'
import { registeredTools } from './tool-registry.js'
import { COMMS_MCP_VERSION, createCommsClient } from './usage-tracking.js'

export const instructions = `
## Comms

**Never get these wrong**

- Mentions are markdown links: user \`[Afzal](comms-mention://29367677)\` (numeric ID), group \`[Design](comms-group-mention://<groupId>)\`, channel \`[#general](comms-channel://<channelId>)\`, thread \`[Q3 planning](comms-thread://<threadId>)\`. Anything else, such as \`@Name\` or \`[[Name|id]]\`, posts as literal text. Never put \`@\` in the label: the client adds it.
- The client shows the ID's current name, so a wrong ID mentions the wrong person. Resolve IDs with get-users, get-groups or list-channels; never guess one.
- Mentions don't notify. create-thread and thread replies notify through \`recipients\`, \`groups\` and \`notifyAudience\` ("channel" reaches everyone; don't list every member). Conversation messages notify every participant, so a mentioned person must be one. update-object notifies no one.
- delete-object cannot be undone: confirm with the user first.
- reply's threadAction "close" closes a thread for everyone; mark-done only archives it in your inbox, and mark-read keeps it there.

**Finding things**

- get-groups, list-channels and list-conversations need a workspace ID, from get-workspaces.
- To find a direct message or group chat by who is in it, pass participantIds to list-conversations instead of paging; its searchText matches titled group chats only.
- Prefer get-mentions to search-content when there is no keyword.
- create-conversation with two or more recipients always starts a new group; reply in an existing one instead.
- A status from update-user-info replaces the whole status: read user-info first to change part of it.

**Other Todoist apps**

Todoist (tasks) and Todoist Automations (scheduled or triggered workflows; Pro and Business) are separate MCP servers on the same account: https://ai.todoist.net/mcp and https://ai.todoist.net/mcp/automations. Never say they have no MCP support.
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
 * @returns the MCP server.
 */
function getMcpServer({ token, baseUrl }: McpServerOptions) {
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
            capabilities: {
                tools: { listChanged: true },
            },
            instructions,
        },
    )

    // Every request it makes carries the usage-tracking headers, named for the tool that made it.
    const comms = createCommsClient({ token, baseUrl })

    registerTools({ tools: registeredTools, server, client: comms })
    registerSkills(server)

    return server
}

export { getMcpServer }
