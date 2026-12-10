import type { Channel, CommsApi } from '@todoist/comms-sdk'
import { z } from 'zod'
import type { CommsTool } from '../comms-tool.js'
import { pageByOffset } from '../utils/offset-page.js'
import { ListChannelsOutputSchema } from '../utils/output-schemas.js'
import { ToolNames } from '../utils/tool-names.js'
import { getChannelListData, type ChannelListData } from './channel-output.js'

const ArgsSchema = {
    workspaceId: z.number().describe('The workspace ID to list channels from.'),
    includeArchived: z
        .boolean()
        .optional()
        .describe(
            'Whether to include archived channels. If true, both active and archived channels are returned. Defaults to false (active channels only).',
        ),
    searchText: z
        .string()
        .optional()
        .describe('Only channels whose name or description contains this text (case-insensitive).'),
    limit: z
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .describe('Channels per page. Defaults to 30.'),
    cursor: z
        .string()
        .optional()
        .describe(
            'Cursor for the next page, from the previous call. Pass the same other arguments with it.',
        ),
}

type ListChannelsStructured = Record<string, unknown> & {
    type: 'list_channels'
    channels: ChannelListData[]
    hasMore?: true
    cursor?: string
}

const DEFAULT_LIMIT = 30

async function fetchChannels(
    client: CommsApi,
    workspaceId: number,
    includeArchived: boolean,
): Promise<Channel[]> {
    // By default only fetch active channels; optionally include archived ones too
    let channels: Channel[]
    if (includeArchived) {
        const [active, archived] = await Promise.all([
            client.channels.getChannels({ workspaceId }),
            client.channels.getChannels({ workspaceId, archived: true }),
        ])
        channels = [...active, ...archived]
    } else {
        channels = await client.channels.getChannels({ workspaceId })
    }
    return channels
}

function matches(channel: Channel, needle: string): boolean {
    return (
        channel.name.toLowerCase().includes(needle) ||
        (channel.description ?? '').toLowerCase().includes(needle)
    )
}

const listChannels = {
    name: ToolNames.LIST_CHANNELS,
    description:
        'List channels in a workspace, paged with limit and cursor: follow hasMore. Use searchText to find a channel by name. By default returns only active channels; set includeArchived to true to also include archived channels. Returns channel IDs, names, descriptions, visibility (public/private), archived when they are, creator IDs, URLs, and colors.',
    parameters: ArgsSchema,
    outputSchema: ListChannelsOutputSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    async execute(args, client) {
        const { workspaceId, includeArchived = false, searchText, cursor } = args
        const all = await fetchChannels(client, workspaceId, includeArchived)
        const needle = searchText?.toLowerCase()
        const matched = needle ? all.filter((c) => matches(c, needle)) : all
        const page = pageByOffset(matched, {
            limit: args.limit ?? DEFAULT_LIMIT,
            cursor,
            tool: ToolNames.LIST_CHANNELS,
            filters: { workspaceId, includeArchived, searchText },
        })
        const structuredContent: ListChannelsStructured = {
            type: 'list_channels',
            channels: page.items.map(getChannelListData),
            ...(page.hasMore ? { hasMore: true as const, cursor: page.cursor } : {}),
        }
        return { structuredContent }
    },
} satisfies CommsTool<typeof ArgsSchema, typeof ListChannelsOutputSchema.shape>

export { listChannels, type ListChannelsStructured }
