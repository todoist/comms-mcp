import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { type CreateChannelOutput, CreateChannelOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'
import { getChannelMutationData } from './channel-output.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace, from get-workspaces.'),
    name: z.string().min(1).describe('Name shown in the channel list.'),
    description: z.string().optional().describe('What the channel is for, shown under its name.'),
    public: z
        .boolean()
        .optional()
        .describe('Whether the channel is public. Defaults to false (private) when omitted.'),
    userIds: z
        .array(z.number())
        .optional()
        .describe('Optional numeric user IDs to add to the channel when it is created.'),
}

const createChannel = {
    name: ToolNames.CREATE_CHANNEL,
    description:
        'Create a channel in a workspace, private unless public is set, with any members in userIds. Returns the new channel with its ID and URL.',
    parameters: ArgsSchema,
    outputSchema: CreateChannelOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    async execute(args, client) {
        const { workspaceId, name, description, public: isPublic, userIds } = args

        const channel = await client.channels.createChannel({
            workspaceId,
            name,
            ...(description !== undefined ? { description } : {}),
            ...(isPublic !== undefined ? { public: isPublic } : {}),
            ...(userIds !== undefined ? { userIds } : {}),
        })

        const structuredContent: CreateChannelOutput = {
            type: 'create_channel_result',
            success: true,
            ...getChannelMutationData(channel),
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof CreateChannelOutputSchema.shape>

export { createChannel }
