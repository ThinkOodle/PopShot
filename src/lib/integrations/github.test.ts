import { describe, it, expect, beforeEach } from 'vitest'
import { resetAllMocks, setMessageHandler, setMockStorage } from '../../test/chrome-mock'
import { githubIntegration } from './github'
import { IntegrationError } from './types'

interface ApiMessage {
  method: string
  url: string
  body?: string
}

describe('GitHubIntegration', () => {
  beforeEach(() => {
    resetAllMocks()
    setMockStorage({ integrationCredentials: { github: { token: 'tok', login: 'terry' } } })
  })

  it('is configured when a token is stored', async () => {
    expect(await githubIntegration.isConfigured()).toBe(true)
    setMockStorage({})
    expect(await githubIntegration.isConfigured()).toBe(false)
  })

  it('lists only repositories that can receive issues, keyed by full name', async () => {
    setMessageHandler(() => ({
      success: true,
      headers: {},
      data: [
        {
          id: 1, name: 'site', full_name: 'acme/site', html_url: 'https://github.com/acme/site',
          private: true, archived: false, has_issues: true,
          owner: { login: 'acme', type: 'Organization' },
          permissions: { admin: false, push: true, pull: true },
        },
        {
          id: 2, name: 'old', full_name: 'acme/old', html_url: 'https://github.com/acme/old',
          private: true, archived: true, has_issues: true,
          owner: { login: 'acme', type: 'Organization' },
          permissions: { admin: false, push: true, pull: true },
        },
      ],
    }))

    const destinations = await githubIntegration.getDestinations()

    expect(destinations).toEqual([
      { id: 'acme/site', name: 'site', accountId: 'acme', accountName: 'acme', url: 'https://github.com/acme/site' },
    ])
  })

  it('uses label names as tag ids', async () => {
    setMessageHandler(() => ({
      success: true,
      headers: {},
      data: [{ id: 9, name: 'bug', color: 'd73a4a', description: null }],
    }))

    expect(await githubIntegration.getLabels('acme/site')).toEqual([{ id: 'bug', name: 'bug' }])
  })

  it('uploads the screenshot, then files the issue with the image and labels', async () => {
    const calls: ApiMessage[] = []
    setMessageHandler((message: unknown) => {
      const msg = message as ApiMessage
      calls.push(msg)
      if (msg.url.endsWith('/issues')) {
        return { success: true, data: { id: 1, number: 42, title: 'Broken nav', html_url: 'https://github.com/acme/site/issues/42' } }
      }
      return { success: true, data: { ref: 'exists' } }
    })

    const result = await githubIntegration.submitReport({
      title: 'Broken nav',
      description: '<p>Menu overlaps</p>',
      imageDataUrl: 'data:image/png;base64,AAAA',
      destinationId: 'acme/site',
      accountId: 'acme',
      tagIds: ['bug'],
      metadataHtml: '',
    })

    expect(result).toEqual({ id: '42', url: 'https://github.com/acme/site/issues/42', title: 'Broken nav' })

    const issue = JSON.parse(calls.find(c => c.url.endsWith('/issues'))!.body!)
    expect(issue.title).toBe('Broken nav')
    expect(issue.labels).toEqual(['bug'])
    expect(issue.body).toMatch(/^<p>Menu overlaps<\/p>\n\n!\[Screenshot\]\(https:\/\/github\.com\/acme\/site\/raw\/popshot-screenshots\/screenshots\/.+\.png\)$/)

    // The screenshot must be stored before the issue is created
    const putIndex = calls.findIndex(c => c.method === 'PUT')
    const issueIndex = calls.findIndex(c => c.url.endsWith('/issues'))
    expect(putIndex).toBeGreaterThan(-1)
    expect(putIndex).toBeLessThan(issueIndex)
  })

  it('turns a 401 into a Settings hint', async () => {
    setMessageHandler(() => ({ success: false, status: 401, error: 'Bad credentials' }))

    const err = await githubIntegration.getDestinations().catch(e => e)

    expect(err).toBeInstanceOf(IntegrationError)
    expect(err.message).toContain('Update it in Settings')
    expect(err.status).toBe(401)
  })
})
