import type { McpServer } from '@modelcontextprotocol/server'
import type { CommsApi } from '@todoist/comms-sdk'
import { vi } from 'vitest'
import { z } from 'zod'
import type { CommsTool } from './comms-tool.js'
import { registerTools } from './mcp-helpers.js'

function buildTool() {
    return {
        name: 'schema-tool',
        description: 'Tool with cached schemas',
        parameters: { limit: z.number().default(10), date: z.string().pipe(z.iso.date()) },
        outputSchema: { date: z.string().pipe(z.iso.date()) },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
        execute: vi.fn<CommsTool<z.ZodRawShape>['execute']>(),
    }
}

function captureRegistration(tool: ReturnType<typeof buildTool>, client = {} as CommsApi) {
    const mock = vi.fn<McpServer['registerTool']>()
    registerTools({
        tools: [tool],
        server: { registerTool: mock } as unknown as McpServer,
        client,
    })
    const registration = mock.mock.calls[0]!
    return { callback: registration[2] }
}

describe('registerTools', () => {
    it('logs a failing tool without its arguments, which carry message content', async () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
        const tool = buildTool()
        const failure = new Error('Thread not found')
        tool.execute.mockRejectedValue(failure)
        const { callback } = captureRegistration(tool)
        const args = { limit: 10, date: '2026-09-06', content: 'Private plans for the offsite' }
        const context = {} as Parameters<typeof callback>[1]

        const result = await callback(args, context)

        expect(result).toEqual({
            content: [{ type: 'text', text: 'Thread not found' }],
            isError: true,
        })
        expect(consoleError).toHaveBeenCalledWith('Error executing tool schema-tool:', failure)
        expect(JSON.stringify(consoleError.mock.calls)).not.toContain('Private plans')
        consoleError.mockRestore()
    })

    it('keeps execution clients isolated when servers share schemas', async () => {
        const tool = buildTool()
        tool.execute.mockResolvedValue({})
        const firstClient = {} as CommsApi
        const secondClient = {} as CommsApi
        const first = captureRegistration(tool, firstClient)
        const second = captureRegistration(tool, secondClient)
        const args = { limit: 10, date: '2026-09-06' }
        // The tool never asks the user anything, so nothing reads the SDK request context.
        const context = {} as Parameters<typeof first.callback>[1]
        await first.callback(args, context)
        await second.callback(args, context)
        // No request for asking the user is passed while ASK_BEFORE_IRREVERSIBLE_WRITES is off.
        expect(tool.execute.mock.calls).toEqual([
            [args, firstClient],
            [args, secondClient],
        ])
    })
})

describe('result content', () => {
    async function call() {
        const mock = vi.fn<McpServer['registerTool']>()
        registerTools({
            tools: [
                {
                    name: 'find-thing',
                    description: 'Finds a thing.',
                    parameters: {},
                    outputSchema: { id: z.string(), note: z.string().optional() },
                    annotations: {
                        readOnlyHint: true,
                        destructiveHint: false,
                        idempotentHint: true,
                    },
                    execute: async () => ({
                        structuredContent: { id: 't1', note: null as unknown as undefined },
                    }),
                },
            ],
            server: { registerTool: mock } as unknown as McpServer,
            client: {} as CommsApi,
        })
        const callback = mock.mock.calls[0]![2] as (args: object, ctx: object) => Promise<unknown>
        return callback({}, {})
    }

    it('sends the payload as structured content and mirrors it as JSON text', async () => {
        expect(await call()).toEqual({
            content: [{ type: 'text', text: '{"id":"t1"}' }],
            structuredContent: { id: 't1' },
        })
    })
})
