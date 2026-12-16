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

  it('uploads the screenshot as an attachment, then files the issue with it and the labels', async () => {
    const calls: ApiMessage[] = []
    setMessageHandler((message: unknown) => {
      const msg = message as ApiMessage
      calls.push(msg)
      if (msg.url === 'https://api.github.com/repos/acme/site') {
        return { success: true, data: { id: 777, full_name: 'acme/site' } }
      }
      if (msg.url.startsWith('https://uploads.github.com/')) {
        return { success: true, data: { url: 'https://github.com/user-attachments/assets/abc' } }
      }
      if (msg.url.endsWith('/issues')) {
        return { success: true, data: { id: 1, number: 42, title: 'Broken nav', html_url: 'https://github.com/acme/site/issues/42' } }
      }
      return { success: false, status: 500, error: `unexpected ${msg.url}` }
    })

    const result = await githubIntegration.submitReport({
      title: 'Broken nav',
      description: '<p>Menu overlaps</p>',
      imageDataUrl: 'data:image/png;base64,AQID',
      destinationId: 'acme/site',
      accountId: 'acme',
      tagIds: ['bug'],
      metadataHtml: '',
    })

    expect(result).toEqual({ id: '42', url: 'https://github.com/acme/site/issues/42', title: 'Broken nav' })

    const upload = calls.find(c => c.url.startsWith('https://uploads.github.com/'))!
    expect(upload.url).toContain('repository_id=777')

    const issue = JSON.parse(calls.find(c => c.url.endsWith('/issues'))!.body!)
    expect(issue).toEqual({
      title: 'Broken nav',
      body: '<p>Menu overlaps</p>\n\n![Screenshot](https://github.com/user-attachments/assets/abc)',
      labels: ['bug'],
    })

    // The screenshot must be uploaded before the issue is created
    expect(calls.indexOf(upload)).toBeLessThan(calls.findIndex(c => c.url.endsWith('/issues')))
  })

  it('keeps the upload error message instead of the generic token hint', async () => {
    setMessageHandler((message: unknown) => {
      const msg = message as ApiMessage
      if (msg.url.startsWith('https://uploads.github.com/')) {
        return { success: false, status: 401, error: 'Bad credentials' }
      }
      return { success: true, data: { id: 777 } }
    })

    const err = await githubIntegration
      .uploadImage('data:image/png;base64,AQID', 'shot.png', 'acme/site')
      .catch(e => e)

    expect(err).toBeInstanceOf(IntegrationError)
    expect(err.message).toContain('classic token')
  })

  it('turns a 401 into a Settings hint', async () => {
    setMessageHandler(() => ({ success: false, status: 401, error: 'Bad credentials' }))

    const err = await githubIntegration.getDestinations().catch(e => e)

    expect(err).toBeInstanceOf(IntegrationError)
    expect(err.message).toContain('Update it in Settings')
    expect(err.status).toBe(401)
  })
})
