import type { Channel } from '@todoist/comms-sdk'
import { ChannelColorSchema } from '../utils/channel-appearance.js'
import type { ChannelOutputFields, ListChannelsOutput } from '../utils/output-schemas.js'
import { getChannelUrl } from '../utils/url-helpers.js'

type ChannelListData = ListChannelsOutput['channels'][number]

type ChannelMutationData = ChannelOutputFields & {
    channelId: string
    workspaceId: number
    creator: number
    userIds?: number[]
}

// The app shows a colour outside its palette as grey (0), so report it as one.
function getChannelColor(channelId: string, color: number): number {
    if (ChannelColorSchema.safeParse(color).success) {
        return color
    }
    console.error('Channel colour outside the palette, reported as grey (0)', { channelId, color })
    return 0
}

// The fields every channel shape shares.
function getChannelCommonFields(channel: Channel) {
    return {
        name: channel.name,
        ...(channel.description != null ? { description: channel.description } : {}),
        public: channel.public,
        channelUrl: channel.url ?? getChannelUrl(channel.workspaceId, channel.id),
        ...(channel.color != null ? { color: getChannelColor(channel.id, channel.color) } : {}),
        ...(channel.iconName != null ? { iconName: channel.iconName } : {}),
    }
}

function getChannelOutputFields(channel: Channel): ChannelOutputFields {
    return {
        ...getChannelCommonFields(channel),
        archived: channel.archived,
        created: channel.created.toISOString(),
    }
}

function getChannelMutationData(channel: Channel): ChannelMutationData {
    return {
        channelId: channel.id,
        workspaceId: channel.workspaceId,
        creator: channel.creator,
        ...getChannelOutputFields(channel),
        ...(channel.userIds != null ? { userIds: channel.userIds } : {}),
    }
}

// A trimmed shape for listing many channels: no creation date, and `archived`
// only when true. Create and update keep the full shape above.
function getChannelListData(channel: Channel): ChannelListData {
    return {
        id: channel.id,
        ...getChannelCommonFields(channel),
        ...(channel.archived ? { archived: true } : {}),
        creatorId: channel.creator,
    }
}

export { getChannelListData, getChannelMutationData, getChannelOutputFields, type ChannelListData }
