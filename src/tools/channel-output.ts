import type { Channel } from '@todoist/comms-sdk'
import { z } from 'zod'
import type { ChannelOutputFields, ListChannelsOutput } from '../utils/output-schemas.js'
import { getChannelUrl } from '../utils/url-helpers.js'

/** Channel color: an index into the app's palette, as list-channels returns it. */
const ChannelColorSchema = z.number().int().min(0)

/** Channel icon: an index into the app's icon set, as list-channels returns it. */
const ChannelIconSchema = z.number().int().min(0)

type ChannelListData = ListChannelsOutput['channels'][number]

type ChannelMutationData = ChannelOutputFields & {
    channelId: string
    workspaceId: number
    creator: number
    userIds?: number[]
}

// The fields every channel shape shares.
function getChannelCommonFields(channel: Channel) {
    return {
        name: channel.name,
        ...(channel.description != null ? { description: channel.description } : {}),
        public: channel.public,
        channelUrl: channel.url ?? getChannelUrl(channel.workspaceId, channel.id),
        ...(channel.color != null ? { color: channel.color } : {}),
        ...(channel.icon != null ? { icon: channel.icon } : {}),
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

export {
    ChannelColorSchema,
    ChannelIconSchema,
    getChannelListData,
    getChannelMutationData,
    getChannelOutputFields,
    type ChannelListData,
}
