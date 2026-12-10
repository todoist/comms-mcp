import { readFileSync } from 'node:fs'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { ChannelsClient, ThreadsClient } from '@todoist/comms-sdk'
import { afterEach, vi } from 'vitest'
import { getMcpServer, instructions } from './mcp-server.js'
import { createMockChannel, createMockThread, TEST_IDS } from './utils/test-helpers.js'

const packageVersion = (
    JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
        version: string
    }
).version

describe('instructions', () => {
    // Claude Code keeps only the first 4,096 characters of a server's instructions and drops the
    // rest without saying so.
    it('fit within the 4,096 characters Claude Code keeps', () => {
        expect(instructions.length).toBeLessThanOrEqual(4096)
    })

    // Platform compatibility checks warn past 2 KB of UTF-8, the point they hold Claude Code
    // clients to, so the instructions stay under it.
    it('fit within 2 KB of UTF-8', () => {
        expect(Buffer.byteLength(instructions, 'utf8')).toBeLessThanOrEqual(2048)
    })

    // A wrong mention reaches the wrong person, and a client that truncates keeps the start, so
    // the mention syntax and its rules come before any routing detail.
    it('give the mention syntax and its rules before the tool guidance', () => {
        const mentionSyntax = instructions.indexOf('comms-mention://')
        const notifyRule = instructions.indexOf("Mentions don't notify.")

        expect(mentionSyntax).toBeGreaterThan(-1)
        expect(mentionSyntax).toBeLessThan(200)
        expect(notifyRule).toBeGreaterThan(-1)
        expect(notifyRule).toBeLessThan(instructions.indexOf('**Finding things**'))
    })

    // A model with only this server connected otherwise tells the user the other apps have no MCP
    // support.
    it('point to the MCP servers of the other Todoist apps', () => {
        expect(instructions.match(/https:\/\/ai\.todoist\.net\/mcp[\w/]*/g)).toEqual([
            'https://ai.todoist.net/mcp',
            'https://ai.todoist.net/mcp/automations',
        ])
    })
})

describe('getMcpServer', () => {
    async function getServerVersion() {
        const server = getMcpServer({ token: 'test-token' })
        const client = new Client({ name: 'test-client', version: '1.0.0' })
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
        await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])

        try {
            return client.getServerVersion()
        } finally {
            await client.close()
            await server.close()
        }
    }

    it('reports the package version to clients', async () => {
        expect(await getServerVersion()).toMatchObject({
            name: 'comms-mcp-server',
            version: packageVersion,
        })
    })

    // Clients and connector directories show these before any tool is listed or called.
    it('gives clients a title, a description and a website', async () => {
        expect(await getServerVersion()).toMatchObject({
            title: 'Todoist Comms',
            websiteUrl: 'https://github.com/todoist/comms-mcp',
            description: expect.stringMatching(/^The official Comms MCP server: lets an agent/),
        })
    })

    // Directories show the icon beside the server's name and want a vector or at least 128px. It
    // is served from this repository, so moving the file breaks the link.
    it('advertises a 512px icon that this repository serves', async () => {
        const repoPrefix = 'https://raw.githubusercontent.com/todoist/comms-mcp/main/'
        const { icons } = (await getServerVersion()) ?? {}

        expect(icons).toEqual([
            { src: `${repoPrefix}assets/icon.png`, mimeType: 'image/png', sizes: ['512x512'] },
        ])
        const iconPath = icons?.[0]?.src.slice(repoPrefix.length) ?? ''
        const png = readFileSync(new URL(`../${iconPath}`, import.meta.url))
        // A PNG's IHDR chunk holds its width and height at bytes 16 and 20.
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([512, 512])
    })
})

// Clients that declare form elicitation don't reliably put the question to the user: headless and
// SDK-hosted Claude Code answers `cancel` at once, other clients never answer, and an unattended run
// has nobody to ask. So no tool asks, and a write goes through as it does for a client that cannot
// ask: https://github.com/todoist/todoist-mcp/issues/822
describe('confirmations over MCP', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    /**
     * Calls a tool over MCP with a client that cancels every question it is asked, as headless
     * Claude Code does, or that declares no elicitation at all. Returns the questions it was asked.
     */
    async function callAnswering(
        answer: 'cancel' | 'cannot ask',
        name: string,
        args: Record<string, unknown>,
    ) {
        const questions: string[] = []
        const server = getMcpServer({ token: 'test-token' })
        const client = new Client(
            { name: 'test-client', version: '1.0.0' },
            answer === 'cannot ask' ? {} : { capabilities: { elicitation: {} } },
        )
        if (answer === 'cancel') {
            client.setRequestHandler('elicitation/create', async (request) => {
                questions.push(request.params.message)
                return { action: 'cancel' }
            })
        }
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
        await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
        try {
            const result = await client.callTool({ name, arguments: args })
            return { questions, result }
        } finally {
            await client.close()
            await server.close()
        }
    }

    it.each(['cancel', 'cannot ask'] as const)(
        'should delete without asking when the client answers %s',
        async (answer) => {
            // Only the question names the thread, so nothing should look it up.
            const getThread = vi
                .spyOn(ThreadsClient.prototype, 'getThread')
                .mockResolvedValue(createMockThread({ title: 'Q3 planning' }))
            const deleteThread = vi
                .spyOn(ThreadsClient.prototype, 'deleteThread')
                .mockResolvedValue(undefined as never)

            const { questions, result } = await callAnswering(answer, 'delete-object', {
                targetType: 'thread',
                targetId: TEST_IDS.THREAD_1,
            })

            expect(questions).toEqual([])
            expect(getThread).not.toHaveBeenCalled()
            expect(deleteThread).toHaveBeenCalledWith(TEST_IDS.THREAD_1)
            expect(result.structuredContent).toEqual({
                type: 'delete_thread_result',
                success: true,
                targetType: 'thread',
                threadId: TEST_IDS.THREAD_1,
            })
        },
    )

    it('should notify everyone in a large channel without asking when the client cancels every question', async () => {
        // The channel is only looked up to decide whether to ask, so nothing should look it up.
        const getChannel = vi.spyOn(ChannelsClient.prototype, 'getChannel').mockResolvedValue(
            createMockChannel({
                name: 'Design',
                userIds: Array.from({ length: 11 }, (_, index) => index + 1),
            }),
        )
        const createThread = vi
            .spyOn(ThreadsClient.prototype, 'createThread')
            .mockResolvedValue(createMockThread())

        const { questions, result } = await callAnswering('cancel', 'create-thread', {
            channelId: TEST_IDS.CHANNEL_1,
            title: 'Q3 kickoff',
            content: 'Agenda inside',
            notifyAudience: 'channel',
        })

        expect(questions).toEqual([])
        expect(getChannel).not.toHaveBeenCalled()
        expect(createThread).toHaveBeenCalledWith({
            channelId: TEST_IDS.CHANNEL_1,
            title: 'Q3 kickoff',
            content: 'Agenda inside',
            recipients: undefined,
            groups: undefined,
            notifyAudience: 'channel',
        })
        expect(result.isError).toBeUndefined()
    })
})
