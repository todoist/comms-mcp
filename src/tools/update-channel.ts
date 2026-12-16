import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import {
    CHANNEL_COLOR_LIST,
    ChannelColorSchema,
    ChannelIconNameSchema,
} from '../utils/channel-appearance.js'
import { type UpdateChannelOutput, UpdateChannelOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'
import { getChannelMutationData } from './channel-output.js'

const ArgsSchema = {
    channelId: z.string().describe('The channel ID to update.'),
    name: z.string().min(1).optional().describe('Optional new channel name.'),
    description: z
        .string()
        .nullable()
        .optional()
        .describe('Optional new channel description. Pass null to clear the description.'),
    public: z.boolean().optional().describe('Optional visibility update for the channel.'),
    color: ChannelColorSchema.optional().describe(
        `Optional new channel colour, by index: ${CHANNEL_COLOR_LIST}.`,
    ),
    iconName: ChannelIconNameSchema.nullable()
        .optional()
        .describe('Optional new channel icon. Pass null to reset it to the default # icon.'),
}

const updateChannel = {
    name: ToolNames.UPDATE_CHANNEL,
    description:
        'Update a workspace channel. Pass channelId and at least one of name, description, public, color, or iconName. Pass description: null to clear the description.',
    parameters: ArgsSchema,
    outputSchema: UpdateChannelOutputSchema.shape,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    async execute(args, client) {
        const { channelId, ...fields } = args

        if (Object.values(fields).every((value) => value === undefined)) {
            throw new Error(
                'At least one of `name`, `description`, `public`, `color`, or `iconName` must be provided.',
            )
        }

        const channel = await client.channels.updateChannel({ id: channelId, ...fields })

        const structuredContent: UpdateChannelOutput = {
            type: 'update_channel_result',
            success: true,
            ...getChannelMutationData(channel),
        }

        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof UpdateChannelOutputSchema.shape>

export { updateChannel }
