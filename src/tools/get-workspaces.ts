import type { CommsApi, WorkspacePlan } from '@todoist/comms-sdk'
import type { CommsTool } from '../comms-tool.js'
import { degradeAllWithLog } from '../utils/degrade.js'
import { GetWorkspacesOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'
import { getConversationUrl, getWorkspaceUrl } from '../utils/url-helpers.js'

const ArgsSchema = {}

type WorkspaceData = {
    id: number
    name: string
    creator: number
    creatorName?: string
    created: string
    url: string
    defaultConversation?: string
    defaultConversationTitle?: string
    defaultConversationUrl?: string
    plan?: WorkspacePlan
    avatarId?: string
    avatarUrls?: {
        s35: string
        s60: string
        s195: string
        s640: string
    }
}

type GetWorkspacesStructured = Record<string, unknown> & {
    type: 'get_workspaces'
    workspaces: WorkspaceData[]
}

async function generateWorkspacesList(client: CommsApi): Promise<GetWorkspacesStructured> {
    const workspaces = await client.workspaces.getWorkspaces()

    if (workspaces.length === 0) {
        return { type: 'get_workspaces', workspaces: [] }
    }

    // Collect default conversation IDs (paired with the workspace they belong to)
    // and unique creator IDs (paired with workspace IDs so we can do per-workspace
    // user lookups).
    const defaultConversationPairs: Array<{ workspaceId: number; conversationId: string }> = []
    const creatorPairs: Array<{ workspaceId: number; creatorId: number }> = []

    for (const workspace of workspaces) {
        if (workspace.defaultConversation) {
            defaultConversationPairs.push({
                workspaceId: workspace.id,
                conversationId: workspace.defaultConversation,
            })
        }
        creatorPairs.push({ workspaceId: workspace.id, creatorId: workspace.creator })
    }

    // Fetch default conversations
    const conversationLookup: Record<string, string> = {}
    if (defaultConversationPairs.length > 0) {
        const conversations = await degradeAllWithLog(
            ToolNames.GET_WORKSPACES,
            'failed to resolve default conversation',
            defaultConversationPairs,
            ({ conversationId }) => client.conversations.getConversation(conversationId),
        )
        for (let i = 0; i < defaultConversationPairs.length; i++) {
            const pair = defaultConversationPairs[i]
            const conversation = conversations[i]
            if (pair && conversation) {
                const title =
                    conversation.title ||
                    `Conversation with users: ${conversation.userIds.join(', ')}`
                conversationLookup[pair.conversationId] = title
            }
        }
    }

    // Fetch all workspace creators
    const creatorLookup: Record<number, string> = {}
    if (creatorPairs.length > 0) {
        const users = await degradeAllWithLog(
            ToolNames.GET_WORKSPACES,
            'failed to resolve workspace creator',
            creatorPairs,
            ({ workspaceId, creatorId }) =>
                client.workspaceUsers.getUserById({ workspaceId, userId: creatorId }),
        )
        for (let i = 0; i < creatorPairs.length; i++) {
            const pair = creatorPairs[i]
            const user = users[i]
            if (pair && user) {
                creatorLookup[pair.creatorId] = user.fullName
            }
        }
    }

    const structuredContent: GetWorkspacesStructured = {
        type: 'get_workspaces',
        workspaces: workspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            creator: workspace.creator,
            ...(creatorLookup[workspace.creator] && {
                creatorName: creatorLookup[workspace.creator],
            }),
            created: workspace.created.toISOString(),
            url: getWorkspaceUrl(workspace.id),
            ...(workspace.defaultConversation && {
                defaultConversation: workspace.defaultConversation,
            }),
            ...(workspace.defaultConversation &&
                conversationLookup[workspace.defaultConversation] && {
                    defaultConversationTitle: conversationLookup[workspace.defaultConversation],
                }),
            ...(workspace.defaultConversation && {
                defaultConversationUrl: getConversationUrl(
                    workspace.id,
                    workspace.defaultConversation,
                ),
            }),
            ...(workspace.plan && { plan: workspace.plan }),
            ...(workspace.avatarId && { avatarId: workspace.avatarId }),
            ...(workspace.avatarUrls && { avatarUrls: workspace.avatarUrls }),
        })),
    }

    return structuredContent
}

const getWorkspaces = {
    name: ToolNames.GET_WORKSPACES,
    description:
        "List the workspaces the user belongs to: each one's ID, which most tools need, name, creator, creation date, URL, default conversation and plan.",
    parameters: ArgsSchema,
    outputSchema: GetWorkspacesOutputSchema.shape,
    annotations: {
        title: 'Comms: List Your Workspaces',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
    },
    async execute(_args, client) {
        return { structuredContent: await generateWorkspacesList(client) }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof GetWorkspacesOutputSchema.shape>

export { getWorkspaces, type GetWorkspacesStructured }
