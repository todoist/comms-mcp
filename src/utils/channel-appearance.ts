import { CHANNEL_ICON_NAMES } from '@todoist/comms-sdk'
import { z } from 'zod'

// The app's channel colours, by index. It shows any other index as grey.
const CHANNEL_COLOR_NAMES = [
    'grey',
    'blue',
    'turquoise',
    'teal blue',
    'green',
    'red',
    'berry red',
    'magenta',
    'sky blue',
    'mint green',
    'yellow',
    'salmon',
] as const

const ChannelColorSchema = z
    .number()
    .int()
    .min(0)
    .max(CHANNEL_COLOR_NAMES.length - 1)

/** Names each colour index, so a model can act on "make it green". */
const CHANNEL_COLOR_LIST = CHANNEL_COLOR_NAMES.map((name, index) => `${index} ${name}`).join(', ')

const ChannelIconNameSchema = z.enum(CHANNEL_ICON_NAMES)

export { CHANNEL_COLOR_LIST, ChannelColorSchema, ChannelIconNameSchema }
