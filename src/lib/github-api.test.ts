import { describe, it, expect, beforeEach } from 'vitest'
import { resetAllMocks, setMessageHandler } from '../test/chrome-mock'
import {
  getRepos,
  isReportableRepo,
  ensureScreenshotBranch,
  uploadScreenshot,
  parseFullName,
  SCREENSHOT_BRANCH,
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

  describe('ensureScreenshotBranch', () => {
    it('does nothing when the branch exists', async () => {
      const calls: ApiMessage[] = []
      setMessageHandler((message: unknown) => {
        calls.push(message as ApiMessage)
        return { success: true, data: { ref: `refs/heads/${SCREENSHOT_BRANCH}` } }
      })

      await ensureScreenshotBranch('tok', 'acme/site')

      expect(calls).toHaveLength(1)
      expect(calls[0].url).toBe(`https://api.github.com/repos/acme/site/git/ref/heads/${SCREENSHOT_BRANCH}`)
    })

    it('creates an orphan branch when missing', async () => {
      const calls: ApiMessage[] = []
      setMessageHandler((message: unknown) => {
        const msg = message as ApiMessage
        calls.push(msg)
        if (msg.url.includes('/git/ref/heads/')) return { success: false, status: 404, error: 'Not Found' }
        if (msg.url.endsWith('/git/trees')) return { success: true, data: { sha: 'tree-sha' } }
        if (msg.url.endsWith('/git/commits')) return { success: true, data: { sha: 'commit-sha' } }
        return { success: true, data: {} }
      })

      await ensureScreenshotBranch('tok', 'acme/site')

      const commit = calls.find(c => c.url.endsWith('/git/commits'))!
      expect(JSON.parse(commit.body!)).toMatchObject({ tree: 'tree-sha', parents: [] })
      const ref = calls.find(c => c.url.endsWith('/git/refs'))!
      expect(JSON.parse(ref.body!)).toEqual({
        ref: `refs/heads/${SCREENSHOT_BRANCH}`,
        sha: 'commit-sha',
      })
    })

    it('treats a branch created by a parallel submit as success', async () => {
      setMessageHandler((message: unknown) => {
        const msg = message as ApiMessage
        if (msg.url.includes('/git/ref/heads/')) return { success: false, status: 404, error: 'Not Found' }
        if (msg.url.endsWith('/git/refs')) {
          return { success: false, status: 422, error: 'Reference already exists' }
        }
        return { success: true, data: { sha: 'x' } }
      })

      await expect(ensureScreenshotBranch('tok', 'acme/site')).resolves.toBeUndefined()
    })

    it('explains the empty repository error', async () => {
      setMessageHandler((message: unknown) => {
        const msg = message as ApiMessage
        if (msg.url.includes('/git/ref/heads/')) return { success: false, status: 404, error: 'Not Found' }
        return { success: false, status: 409, error: 'Git Repository is empty.' }
      })

      await expect(ensureScreenshotBranch('tok', 'acme/site')).rejects.toThrow('This repository is empty')
    })
  })

  describe('uploadScreenshot', () => {
    it('commits the base64 image to the screenshot branch and returns a github.com raw URL', async () => {
      const calls: ApiMessage[] = []
      setMessageHandler((message: unknown) => {
        calls.push(message as ApiMessage)
        return { success: true, data: {} }
      })

      const { path, imageUrl } = await uploadScreenshot(
        'tok',
        'acme/site',
        'data:image/png;base64,AAAA',
        'shot.png'
      )

      expect(path).toMatch(/^screenshots\/\d{4}\/\d{2}\/shot\.png$/)
      expect(imageUrl).toBe(`https://github.com/acme/site/raw/${SCREENSHOT_BRANCH}/${path}`)

      const put = calls.find(c => c.method === 'PUT')!
      expect(put.url).toBe(`https://api.github.com/repos/acme/site/contents/${path}`)
      expect(JSON.parse(put.body!)).toMatchObject({ content: 'AAAA', branch: SCREENSHOT_BRANCH })
    })
  })
})
