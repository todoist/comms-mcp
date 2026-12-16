import { describeTokenFootprint } from '@todoist/mcp-core/testing'
import { encode } from 'gpt-tokenizer'
import { getMcpServer } from './mcp-server.js'

/**
 * Budget for the fixed cost every session pays before a tool runs: the `tools/list` payload
 * plus the `instructions` block. Treat it as a ratchet rather than headroom: it should move down
 * over time, and a rise needs justifying in the PR that causes it. Override it with
 * `MCP_TOKEN_BUDGET=NNNN` to experiment without editing the source; `npm run verify` ignores it.
 */
// Fitting the instructions in Claude Code's 4,096-character cap took 749 tokens off, to 13,708.
// list-conversations' paging and participantIds then added 90, and pointing to the other Todoist
// apps' MCP servers 82, to 13,880. Saying in reply's recipients that [] notifies nobody, except
// when closing, added 7, and dropping "specific" from its tool description took 1 off, to 13,886.
// list-threads, the only way to see a channel's threads without a search keyword, added 592, to
// 14,478. Returning emoji reactions on load-thread's thread and comments and on load-conversation's
// messages added 304, three copies of the reaction schema, to 14,782. reply's markAsRead, which
// marks the target read through the reply so no separate mark-read is needed, added 62: the fixed
// cost is 14,844. Marking deleted comments and messages, which the API keeps in place with "-" as
// their content, added 40: an optional content and a deleted flag on load-thread's comments and
// load-conversation's messages, to 14,884. Capping get-mentions' and search-content's authorIds at
// one, the most the search API filters by, and saying so with an example added 14, to 14,898.
// Dropping fetch-inbox's raw unreadThreads and unreadConversations for a directMention flag took 9
// off, to 14,889. Dropping the prose summaries moved their warnings into a `notes` field on eight
// tools, and gave load-conversation the participantNames only the prose had: 116 more, to 15,005.
// Trimming results to the fields that carry information, with one people list per thread or
// conversation in place of names on every item, took 556 off, to 14,449. Saying that load-thread and
// load-conversation return the newest items, with hasMore when older ones match, added 82, and the
// cursor that pages back through them 68 more, to 14,599. Paging get-users and list-channels, and
// letting list-channels find channels by name, added 216, to 14,815. Sending the total on those two,
// and a note when no active channel matches searchText, added 52, to 14,867. Paging fetch-inbox with a
// cursor, and saying unread conversations come with the first page only, added 65, to 14,932.
// Letting create-channel and update-channel set a channel's colour and icon, with each colour named
// and every icon name listed on both tools' inputs so the model needn't guess them, and returning
// both on every channel result, added 595: the fixed cost is 15,527, with the ratchet one token
// above it.
const DEFAULT_TOKEN_BUDGET = 15_528

describeTokenFootprint({
    createServer: () => getMcpServer({ token: 'test-token' }),
    countTokens: (text) => encode(text).length,
    budget: Number(process.env.MCP_TOKEN_BUDGET ?? DEFAULT_TOKEN_BUDGET),
})
