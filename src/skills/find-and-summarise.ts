import type { McpSkill } from '@todoist/mcp-core/skills'

export const findAndSummarise: McpSkill = {
    name: 'find-and-summarise',
    files: {
        'SKILL.md': `---
name: find-and-summarise
description: Find Comms discussions and summarise them, either what happened in a channel or a workspace over a period, or everything said about a topic, with what was decided, what is still open and a link to each thread. Use when the user asks what happened in a channel, for a recap or digest of a period, what was decided about something, or where a topic was discussed.
---

# Find and summarise

## 1. Pin down the scope

1. **user-info** for the user's timezone, to turn "this week" or "since Monday" into dates.
2. **get-workspaces** when the user is in several and has not said which.
3. **list-channels** for the ID of a channel the user names.

A recap with no period named covers the last 7 days. A topic search with no period named covers all time.

## 2. Find the discussions

- What happened in a channel or a workspace, with no topic: **list-threads**, with channelId for one channel or without it for every channel the user can see, and newerThanDate and olderThanDate for the period. It lists threads most recently active first. Follow hasMore with the cursor until the period is covered.
- Everything about a topic: **search-content** with a keyword, narrowed with channelIds, dateFrom and dateTo. It matches words, not meaning, so try the other words people would use ("launch", "release", "ship date"). A hit can be a thread, a comment in one (threadId tells you which thread) or a message in a conversation (conversationId).
- Decisions people pinned: **load-thread** with pinnedOnly true returns only a thread's pinned comments.

Direct messages and group chats are not channel threads, so **list-threads** leaves them out. **search-content** finds them by keyword, and **load-conversation** reads one.

## 3. Read them

Read each thread with **load-thread**, passing newerThanDate at the start of the period so a long thread returns what happened in it. The thread's opening post always comes back too, for context.

When there are more threads than you can read, start with those that answer the question, or have the most comments in the period, and say which you left unread.

## 4. Summarise

- Lead with the answer. For a topic: what was decided, by whom and when, or that nothing has been decided. For a recap: the three to five things that matter most.
- Then each thread: its title linked to its threadUrl, a line or two on what happened, the outcome, and any open question with who it is waiting on.
- Report only decisions people actually made. A closed thread means someone closed it, not that it was agreed, and a thread that ended without agreement is still open.
- Name who said what, and quote only where the exact words matter.
- End with what you covered: the channels, the dates and how many threads, and anything you did not read.
`,
    },
}
