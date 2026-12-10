import type { Channel } from '@todoist/comms-sdk'
import type { ChannelOutputFields, ListChannelsOutput } from '../utils/output-schemas.js'
import { getChannelUrl } from '../utils/url-helpers.js'

type ChannelListData = ListChannelsOutput['channels'][number]

type ChannelMutationData = ChannelOutputFields & {
    channelId: string
    workspaceId: number
    creator: number
    userIds?: number[]
}

function getChannelOutputFields(channel: Channel): ChannelOutputFields {
    return {
        name: channel.name,
        ...(channel.description != null ? { description: channel.description } : {}),
        public: channel.public,
        archived: channel.archived,
        created: channel.created.toISOString(),
        channelUrl: channel.url ?? getChannelUrl(channel.workspaceId, channel.id),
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
        name: channel.name,
        ...(channel.description != null ? { description: channel.description } : {}),
        public: channel.public,
        ...(channel.archived ? { archived: true } : {}),
        channelUrl: channel.url ?? getChannelUrl(channel.workspaceId, channel.id),
        creatorId: channel.creator,
        ...(channel.color != null ? { color: channel.color } : {}),
    }
}

export { getChannelListData, getChannelMutationData, getChannelOutputFields, type ChannelListData }
