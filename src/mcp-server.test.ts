import { readFileSync } from 'node:fs'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createMcpHandler, type McpHttpHandler } from '@modelcontextprotocol/server'
import { ChannelsClient, ThreadsClient } from '@todoist/comms-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

    // A wrong mention reaches the wrong person, so the syntax comes before the tool guidance and
    // survives any shorter limit.
    it('give the mention syntax and its rules before the tool guidance', () => {
        const lastRule = instructions.indexOf("3. Mentions render; they don't notify.")

        expect(lastRule).toBeGreaterThan(-1)
        expect(lastRule).toBeLessThan(instructions.indexOf('### Tools'))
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

    // The MCP Registry listing is a second copy of how the server presents itself, published by
    // the release workflow, so it must not drift from what clients see.
    it('is listed in the MCP Registry as it presents itself to clients', async () => {
        const listing = JSON.parse(readFileSync(new URL('../server.json', import.meta.url), 'utf8'))
        const { title, websiteUrl, icons } = (await getServerVersion()) ?? {}

        expect(listing).toMatchObject({
            name: 'net.todoist/comms',
            title,
            websiteUrl,
            icons,
            repository: { url: 'https://github.com/todoist/comms-mcp', source: 'github' },
            remotes: [{ type: 'streamable-http', url: 'https://ai.todoist.net/mcp/comms' }],
        })
    })
})

/** A 2026-07-28 request, with the envelope these clients send on every request. */
function modernRequest(method: string, params: Record<string, unknown> = {}) {
    return new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': method,
        },
        body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method,
            params: {
                ...params,
                _meta: {
                    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                    'io.modelcontextprotocol/clientInfo': {
                        name: 'mcp-server-test',
                        version: '1.0.0',
                    },
                    'io.modelcontextprotocol/clientCapabilities': {},
                },
            },
        }),
    })
}

function sseMessages(text: string) {
    return text
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => JSON.parse(line.slice('data: '.length)))
}

/** Sends one 2026-07-28 request to a server built with `options` and returns its result. */
async function modernResult(
    method: string,
    options: { listChanged?: boolean } = {},
): Promise<Record<string, unknown>> {
    const handler = createMcpHandler(() => getMcpServer({ token: 'test-token', ...options }))
    try {
        const response = await handler.fetch(modernRequest(method))
        const text = await response.text()
        const [message] = text.startsWith('{') ? [JSON.parse(text)] : sseMessages(text)
        return message.result
    } finally {
        await handler.close()
    }
}

describe('change notifications', () => {
    /**
     * Listens for a change to any list and reads the stream's first event, the acknowledgement,
     * leaving the stream open. `readToEnd` reads on until it closes and returns every message.
     */
    async function listen(handler: McpHttpHandler) {
        const response = await handler.fetch(
            modernRequest('subscriptions/listen', {
                notifications: {
                    toolsListChanged: true,
                    promptsListChanged: true,
                    resourcesListChanged: true,
                },
            }),
        )
        expect(response.status).toBe(200)
        const reader = response.body?.getReader()
        if (!reader) {
            throw new Error('The listen was answered without a stream')
        }
        const decoder = new TextDecoder()
        let text = ''
        async function read() {
            const chunk = await reader?.read()
            text += decoder.decode(chunk?.value, { stream: !chunk?.done })
            return !chunk?.done
        }
        while (!text.includes('\n\n') && (await read())) {}
        const [ack] = sseMessages(text.slice(0, text.indexOf('\n\n')))
        async function readToEnd() {
            while (await read()) {}
            return sseMessages(text)
        }
        return { ack, reader, readToEnd }
    }

    // Pinned whole: a listen is acknowledged only for what the client asked about, so it can't
    // show anything else the server advertises. The server has no prompts, so it advertises none.
    it('should advertise the lists as fixed only when told to', async () => {
        const extensions = { 'io.modelcontextprotocol/skills': {} }

        expect((await modernResult('server/discover')).capabilities).toEqual({
            tools: { listChanged: true },
            resources: { listChanged: true },
            extensions,
        })
        expect(
            (await modernResult('server/discover', { listChanged: false })).capabilities,
        ).toEqual({
            tools: { listChanged: false },
            resources: { listChanged: false },
            extensions,
        })
    })

    // This server never sends a change notification, so a stream held open for one only ties up
    // a connection until the client gives up on it.
    it('should end a listen stream at once when the lists are advertised as fixed', async () => {
        const handler = createMcpHandler(() =>
            getMcpServer({ token: 'test-token', listChanged: false }),
        )
        try {
            const { ack, readToEnd } = await listen(handler)
            expect(ack.params.notifications).toEqual({})

            expect(await readToEnd()).toEqual([
                expect.objectContaining({ method: 'notifications/subscriptions/acknowledged' }),
                expect.objectContaining({
                    result: expect.objectContaining({ resultType: 'complete' }),
                }),
            ])
        } finally {
            await handler.close()
        }
    })

    it('should offer a change to the lists it serves by default', async () => {
        const handler = createMcpHandler(() => getMcpServer({ token: 'test-token' }))
        try {
            const { ack, reader } = await listen(handler)
            await reader.cancel()

            expect(ack.params.notifications).toEqual({
                toolsListChanged: true,
                resourcesListChanged: true,
            })
        } finally {
            await handler.close()
        }
    })
})

// The lists change only when a new version is deployed, so a client can keep them for an hour
// instead of fetching them again before every use.
describe('catalogue caching', () => {
    it.each(['server/discover', 'tools/list', 'resources/list', 'resources/templates/list'])(
        'should let a client keep %s for an hour, to itself',
        async (method) => {
            expect(await modernResult(method)).toMatchObject({
                ttlMs: 3_600_000,
                cacheScope: 'private',
            })
        },
    )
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
