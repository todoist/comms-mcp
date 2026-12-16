import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import {
    CHANNEL_COLOR_LIST,
    ChannelColorSchema,
    ChannelIconNameSchema,
} from '../utils/channel-appearance.js'
import { type CreateChannelOutput, CreateChannelOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'
import { getChannelMutationData } from './channel-output.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace ID where the channel should be created.'),
    name: z.string().min(1).describe('The channel name.'),
    description: z.string().optional().describe('Optional channel description.'),
    public: z
        .boolean()
        .optional()
        .describe('Whether the channel is public. Defaults to false (private) when omitted.'),
    userIds: z
        .array(z.number())
        .optional()
        .describe('Optional numeric user IDs to add to the channel when it is created.'),
    color: ChannelColorSchema.optional().describe(
        `Optional channel colour, by index: ${CHANNEL_COLOR_LIST}.`,
    ),
    iconName: ChannelIconNameSchema.optional().describe(
        'Optional channel icon. Leave it out for the default # icon.',
    ),
}

const createChannel = {
    name: ToolNames.CREATE_CHANNEL,
    description:
        'Create a channel in a workspace. Requires a workspace ID and channel name. Optionally set description, visibility, colour, icon, and initial user IDs.',
    parameters: ArgsSchema,
    outputSchema: CreateChannelOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    async execute(args, client) {
        const { workspaceId, name, description, public: isPublic, userIds, color, iconName } = args

        const channel = await client.channels.createChannel({
            workspaceId,
            name,
            ...(description !== undefined ? { description } : {}),
            ...(isPublic !== undefined ? { public: isPublic } : {}),
            ...(userIds !== undefined ? { userIds } : {}),
            ...(color !== undefined ? { color } : {}),
            ...(iconName !== undefined ? { iconName } : {}),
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
