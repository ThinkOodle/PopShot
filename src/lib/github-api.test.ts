import { describe, it, expect, beforeEach } from 'vitest'
import { resetAllMocks, setMessageHandler } from '../test/chrome-mock'
import {
  getRepos,
  isReportableRepo,
  uploadAttachment,
  dataUrlToBytes,
  MAX_ATTACHMENT_BYTES,
  parseFullName,
  type GitHubRepo,
} from './github-api'

interface ApiMessage {
  method: string
  url: string
  headers: Record<string, string>
  body?: string
}

const makeRepo = (overrides: Partial<GitHubRepo> = {}): GitHubRepo => ({
  id: 1,
  name: 'site',
  full_name: 'acme/site',
  html_url: 'https://github.com/acme/site',
  private: true,
  archived: false,
  has_issues: true,
  owner: { login: 'acme', type: 'Organization' },
  permissions: { admin: false, push: true, pull: true },
  ...overrides,
})

describe('github-api', () => {
  beforeEach(() => {
    resetAllMocks()
  })

  describe('getRepos', () => {
    it('follows rel="next" Link headers and sends GitHub headers', async () => {
      const urls: string[] = []
      let headers: Record<string, string> = {}
      setMessageHandler((message: unknown) => {
        const msg = message as ApiMessage
        urls.push(msg.url)
        headers = msg.headers
        if (msg.url.includes('page=2')) {
          return { success: true, data: [makeRepo({ id: 2, full_name: 'acme/two' })], headers: {} }
        }
        return {
          success: true,
          data: [makeRepo()],
          headers: { link: '<https://api.github.com/user/repos?page=2>; rel="next"' },
        }
      })

      const repos = await getRepos('tok')

      expect(repos.map(r => r.full_name)).toEqual(['acme/site', 'acme/two'])
      expect(urls[1]).toBe('https://api.github.com/user/repos?page=2')
      expect(headers.Authorization).toBe('Bearer tok')
      expect(headers['X-GitHub-Api-Version']).toBe('2022-11-28')
    })
  })

  describe('isReportableRepo', () => {
    it('needs issues, push access, and an active repo', () => {
      expect(isReportableRepo(makeRepo())).toBe(true)
      expect(isReportableRepo(makeRepo({ has_issues: false }))).toBe(false)
      expect(isReportableRepo(makeRepo({ archived: true }))).toBe(false)
      expect(isReportableRepo(makeRepo({ permissions: { admin: false, push: false, pull: true } }))).toBe(false)
    })
  })

  describe('parseFullName', () => {
    it('splits owner and repo', () => {
      expect(parseFullName('acme/site')).toEqual({ owner: 'acme', repo: 'site' })
    })

    it('rejects names without a slash', () => {
      expect(() => parseFullName('acme')).toThrow('Invalid repository name')
    })
  })

  describe('dataUrlToBytes', () => {
    it('decodes base64 and keeps the content type', () => {
      expect(dataUrlToBytes('data:image/png;base64,AQID')).toEqual({
        bytes: new Uint8Array([1, 2, 3]),
        contentType: 'image/png',
      })
    })

    it('rejects a data URL that is not base64', () => {
      expect(() => dataUrlToBytes('data:image/png,abc')).toThrow('not a base64 data URL')
    })
  })

  describe('uploadAttachment', () => {
    it('posts the bytes to the user-attachments endpoint and returns the asset URL', async () => {
      let call: (ApiMessage & { body?: unknown }) | undefined
      setMessageHandler((message: unknown) => {
        call = message as ApiMessage
        return { success: true, data: { url: 'https://github.com/user-attachments/assets/abc' } }
      })

      const url = await uploadAttachment('tok', 42, 'data:image/png;base64,AQID', 'shot.png')

      expect(url).toBe('https://github.com/user-attachments/assets/abc')
      expect(call!.method).toBe('POST')
      expect(call!.url).toBe(
        'https://uploads.github.com/user-attachments/assets?name=shot.png&content_type=image%2Fpng&repository_id=42'
      )
      expect(call!.headers['Content-Type']).toBe('application/octet-stream')
      expect(call!.headers.Authorization).toBe('Bearer tok')
      expect(call!.body).toEqual([1, 2, 3])
    })

    it('explains a refused token', async () => {
      setMessageHandler(() => ({ success: false, status: 403, error: 'Forbidden' }))

      await expect(uploadAttachment('tok', 42, 'data:image/png;base64,AQID', 'shot.png')).rejects.toMatchObject({
        message: expect.stringContaining('classic token'),
        kind: 'upload',
      })
    })

    it('explains missing write access', async () => {
      setMessageHandler(() => ({ success: false, status: 404, error: 'Not Found' }))

      await expect(uploadAttachment('tok', 42, 'data:image/png;base64,AQID', 'shot.png')).rejects.toThrow(
        'needs write access'
      )
    })

    it('refuses an image over the 10 MB limit before uploading', async () => {
      let called = false
      setMessageHandler(() => {
        called = true
        return { success: true, data: { url: 'x' } }
      })
      const big = 'data:image/png;base64,' + btoa('a'.repeat(MAX_ATTACHMENT_BYTES + 3))

      await expect(uploadAttachment('tok', 42, big, 'shot.png')).rejects.toThrow('10 MB')
      expect(called).toBe(false)
    })

    it('fails when GitHub returns no URL', async () => {
      setMessageHandler(() => ({ success: true, data: {} }))

      await expect(uploadAttachment('tok', 42, 'data:image/png;base64,AQID', 'shot.png')).rejects.toThrow(
        'no URL'
      )
    })
  })
})
