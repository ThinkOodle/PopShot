/**
 * GitHub Integration
 *
 * Files bug reports as GitHub issues. Destinations are repositories, tags are
 * the repository's labels, and the screenshot is uploaded as an issue
 * attachment (see github-api.ts).
 */

import type {
  Integration,
  Destination,
  SubDestination,
  Tag,
  UploadResult,
  BugReport,
  SubmissionResult,
} from './types'
import { IntegrationError } from './types'
import {
  getAuthenticatedUser,
  getRepos,
  getLabels,
  isReportableRepo,
  getRepoId,
  uploadAttachment,
  createIssue,
  GitHubApiError,
} from '../github-api'
import { getIntegrationCredentials } from '../storage'

export class GitHubIntegration implements Integration {
  readonly type = 'github' as const
  readonly name = 'GitHub'
  readonly icon = 'github'

  async isConfigured(): Promise<boolean> {
    const credentials = await getIntegrationCredentials()
    return !!credentials.github?.token
  }

  async validateCredentials(): Promise<boolean> {
    const credentials = await getIntegrationCredentials()
    if (!credentials.github?.token) return false

    try {
      await getAuthenticatedUser(credentials.github.token)
      return true
    } catch {
      return false
    }
  }

  /**
   * Repositories the token can push to and file issues in. The destination
   * id is the "owner/repo" full name and the account is the owner.
   */
  async getDestinations(): Promise<Destination[]> {
    const token = await this.getToken()
    const repos = await this.wrap(() => getRepos(token))

    return repos.filter(isReportableRepo).map(repo => ({
      id: repo.full_name,
      name: repo.name,
      accountId: repo.owner.login,
      accountName: repo.owner.login,
      url: repo.html_url,
    }))
  }

  async getSubDestinations(_destinationId: string, _accountId?: string): Promise<SubDestination[]> {
    return []
  }

  /**
   * Labels are per repository, so the generic getTags has nothing to return.
   * Use getLabels with the selected repository instead.
   */
  async getTags(): Promise<Tag[]> {
    return []
  }

  /**
   * Labels for one repository. The tag id is the label name, which is what
   * the issues API takes.
   */
  async getLabels(fullName: string): Promise<Tag[]> {
    const token = await this.getToken()
    const labels = await this.wrap(() => getLabels(token, fullName))
    return labels.map(label => ({ id: label.name, name: label.name }))
  }

  supportsTags(): boolean {
    return true
  }

  requiresSubDestination(): boolean {
    return false
  }

  /**
   * Upload needs a repository. The third argument carries the "owner/repo"
   * full name here, since attachments are scoped to a repository. The
   * returned sgid is the attachment URL.
   */
  async uploadImage(imageDataUrl: string, filename: string, fullName?: string): Promise<UploadResult> {
    if (!fullName) {
      throw new IntegrationError('A repository is required to upload to GitHub', 'github')
    }
    const token = await this.getToken()
    const url = await this.wrap(async () => {
      const repositoryId = await getRepoId(token, fullName)
      return uploadAttachment(token, repositoryId, imageDataUrl, filename)
    })
    return { sgid: url, filename, contentType: 'image/png' }
  }

  async submitReport(report: BugReport): Promise<SubmissionResult> {
    const token = await this.getToken()
    const fullName = report.destinationId

    const filename = `screenshot-${Date.now()}.png`
    const upload = await this.uploadImage(report.imageDataUrl, filename, fullName)

    // GitHub Markdown renders the HTML description as-is. The blank line
    // ends the HTML block so the image line is parsed as Markdown.
    const body = [report.description || '', this.getImageEmbedHtml(upload)]
      .filter(Boolean)
      .join('\n\n')

    const issue = await this.wrap(() =>
      createIssue(token, fullName, {
        title: report.title,
        body,
        labels: report.tagIds && report.tagIds.length > 0 ? report.tagIds : undefined,
      })
    )

    return {
      id: String(issue.number),
      url: issue.html_url,
      title: issue.title,
    }
  }

  getImageEmbedHtml(upload: UploadResult): string {
    return `![Screenshot](${upload.sgid})`
  }

  // ============ Private helpers ============

  private async getToken(): Promise<string> {
    const credentials = await getIntegrationCredentials()
    if (!credentials.github?.token) {
      throw new IntegrationError('GitHub is not configured', 'github')
    }
    return credentials.github.token
  }

  /**
   * Turn API errors into IntegrationErrors with a useful message for the
   * common token problems.
   */
  private async wrap<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (err) {
      if (err instanceof GitHubApiError) {
        if (err.kind === 'upload') {
          throw new IntegrationError(err.message, 'github', err.status)
        }
        if (err.status === 401) {
          throw new IntegrationError(
            'GitHub rejected the token. Update it in Settings.',
            'github',
            401
          )
        }
        if (err.status === 403 || err.status === 404) {
          throw new IntegrationError(
            `${err.message}. Check that the token can read and write this repository's issues.`,
            'github',
            err.status
          )
        }
        throw new IntegrationError(err.message, 'github', err.status)
      }
      throw err
    }
  }
}

export const githubIntegration = new GitHubIntegration()
