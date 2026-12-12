import { normalizeAttachments } from './attachments.js'

const validAttachment = {
    attachmentId: 'abc-123',
    urlType: 'file',
    fileName: 'report.pdf',
    fileSize: 4096,
    title: 'Report',
    url: 'https://comms.todoist.com/files/abc/report.pdf',
}

describe('normalizeAttachments', () => {
    it('returns undefined for non-array input', () => {
        expect(normalizeAttachments(undefined)).toBeUndefined()
        expect(normalizeAttachments(null)).toBeUndefined()
        expect(normalizeAttachments('nope')).toBeUndefined()
        expect(normalizeAttachments({ attachmentId: 'x', urlType: 'file' })).toBeUndefined()
    })

    it('returns undefined for an empty array', () => {
        expect(normalizeAttachments([])).toBeUndefined()
    })

    it('drops non-object items', () => {
        expect(normalizeAttachments([1, 'a', null, [], undefined])).toBeUndefined()
    })

    it('drops the null fields the API sends for absent values', () => {
        expect(
            normalizeAttachments([
                { attachmentId: 'a', urlType: 'file', fileName: null, title: 'Notes', image: null },
            ]),
        ).toEqual([{ attachmentId: 'a', urlType: 'file', title: 'Notes' }])
    })

    it('drops objects missing the required attachmentId / urlType fields', () => {
        expect(normalizeAttachments([{}])).toBeUndefined()
        expect(normalizeAttachments([new Date()])).toBeUndefined()
        expect(normalizeAttachments([{ attachmentId: 'x' }])).toBeUndefined()
        expect(normalizeAttachments([{ urlType: 'file' }])).toBeUndefined()
        expect(normalizeAttachments([{ attachmentId: 1, urlType: 'file' }])).toBeUndefined()
    })

    it('keeps only the valid attachments from a mixed array', () => {
        const result = normalizeAttachments([validAttachment, {}, 'nope'])
        expect(result).toHaveLength(1)
        expect(result?.[0]).toMatchObject({ attachmentId: 'abc-123', urlType: 'file' })
    })
})
