/**
 * GitHub REST API client for the Chrome extension.
 *
 * Requests are proxied through the service worker, like the Fizzy and
 * Basecamp clients, so they run with the extension's host permissions.
 *
 * Screenshots are uploaded as issue attachments through the user-attachments
 * endpoint, the same one the web UI's drag-and-drop and `gh issue create
 * --attach` use. It is not in GitHub's REST reference; the GitHub CLI's
 * internal/attachments package is the working example this follows. The
 * endpoint takes OAuth tokens (such as `gh auth token`) and classic personal
 * access tokens, but not fine-grained tokens, and needs write access to the
 * repository.
 */

export const GITHUB_API_BASE = 'https://api.github.com'
export const GITHUB_UPLOADS_BASE = 'https://uploads.github.com'

/** GitHub's size limit for image attachments */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

const MAX_PAGES = 50 // safety limit against a runaway Link chain

export class GitHubApiError extends Error {
  constructor(
    message: string,
    public status: number,
    /** 'upload' marks attachment failures whose message is already specific */
    public kind?: 'upload'
  ) {
    super(message)
    this.name = 'GitHubApiError'
  }
}

export interface GitHubUser {
  login: string
  name: string | null
  html_url: string
}

export interface GitHubRepo {
  id: number
  name: string
  full_name: string
  html_url: string
  private: boolean
  archived: boolean
  has_issues: boolean
  owner: { login: string; type: string }
  permissions?: { admin: boolean; push: boolean; pull: boolean; triage?: boolean; maintain?: boolean }
}

export interface GitHubLabel {
  id: number
  name: string
  color: string
  description: string | null
}

export interface GitHubIssue {
  id: number
  number: number
  title: string
  html_url: string
}

interface SwResponse {
  data: unknown
  headers?: Record<string, string>
}

/**
 * Make an API request through the service worker.
 */
async function swFetch(
  url: string,
  token: string,
  options: { method?: string; body?: unknown; bytes?: Uint8Array } = {}
): Promise<SwResponse> {
  const headers = createHeaders(token)
  let body: string | number[] | undefined
  if (options.bytes) {
    // Binary doesn't survive Chrome messaging, so send an array of numbers.
    // The service worker turns it back into bytes.
    body = Array.from(options.bytes)
    headers['Content-Type'] = 'application/octet-stream'
  } else if (options.body !== undefined) {
    body = JSON.stringify(options.body)
  }

  const response = await chrome.runtime.sendMessage({
    action: 'apiRequest',
    method: options.method || 'GET',
    url,
    headers,
    body,
  })

  if (response === undefined) {
    throw new GitHubApiError('Service worker not responding. Try refreshing the extension.', 500)
  }

  if (!response.success) {
    throw new GitHubApiError(response.error || 'GitHub API request failed', response.status || 500)
  }

  return { data: response.data, headers: response.headers }
}

function createHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

/**
 * Read the rel="next" URL from a GitHub Link header.
 */
export function parseNextLink(headers?: Record<string, string>): string | undefined {
  const link = headers?.['link'] ?? headers?.['Link']
  if (!link) return undefined
  const match = link.match(/<([^>]+)>\s*;\s*rel="next"/)
  return match ? match[1] : undefined
}

async function fetchAllPages<T>(url: string, token: string): Promise<T[]> {
  const results: T[] = []
  let nextUrl: string | undefined = url
  let pages = 0

  while (nextUrl && pages < MAX_PAGES) {
    const { data, headers } = await swFetch(nextUrl, token)
    if (!Array.isArray(data)) break
    results.push(...(data as T[]))
    nextUrl = parseNextLink(headers)
    pages++
  }

  return results
}

/**
 * Split "owner/repo" into its parts.
 */
export function parseFullName(fullName: string): { owner: string; repo: string } {
  const [owner, repo] = fullName.split('/')
  if (!owner || !repo) {
    throw new GitHubApiError(`Invalid repository name: ${fullName}`, 400)
  }
  return { owner, repo }
}

function repoPath(fullName: string): string {
  const { owner, repo } = parseFullName(fullName)
  return `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`
}

// ============ Auth ============

/**
 * Validate a token by fetching the authenticated user.
 */
export async function getAuthenticatedUser(token: string): Promise<GitHubUser> {
  const { data } = await swFetch(`${GITHUB_API_BASE}/user`, token)
  return data as GitHubUser
}

// ============ Repositories ============

/**
 * Every repository the token can see, across personal and organization
 * accounts.
 */
export async function getRepos(token: string): Promise<GitHubRepo[]> {
  return fetchAllPages<GitHubRepo>(
    `${GITHUB_API_BASE}/user/repos?per_page=100&sort=full_name&affiliation=owner,collaborator,organization_member`,
    token
  )
}

/**
 * Repositories PopShot can file into: issues enabled, not archived, and push
 * access (needed to store the screenshot on the screenshot branch).
 */
export function isReportableRepo(repo: GitHubRepo): boolean {
  return repo.has_issues && !repo.archived && !!repo.permissions?.push
}

/**
 * All labels defined in a repository.
 */
export async function getLabels(token: string, fullName: string): Promise<GitHubLabel[]> {
  return fetchAllPages<GitHubLabel>(`${repoPath(fullName)}/labels?per_page=100`, token)
}

// ============ Attachments ============

/**
 * Numeric id of a repository, which the attachment upload needs.
 */
export async function getRepoId(token: string, fullName: string): Promise<number> {
  const { data } = await swFetch(repoPath(fullName), token)
  return (data as GitHubRepo).id
}

/**
 * Decode a base64 data URL into bytes and its content type.
 */
export function dataUrlToBytes(dataUrl: string): { bytes: Uint8Array; contentType: string } {
  const [header, base64] = dataUrl.split(',')
  if (!base64 || !header.includes(';base64')) {
    throw new GitHubApiError('Screenshot data is not a base64 data URL', 400)
  }
  const contentType = header.match(/^data:([^;]+)/)?.[1] || 'image/png'
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return { bytes, contentType }
}

/**
 * Upload an image as an issue attachment and return its
 * https://github.com/user-attachments/assets/... URL. The asset follows the
 * repository's visibility: on a private repository only people who can see
 * the repository can load it.
 */
export async function uploadAttachment(
  token: string,
  repositoryId: number,
  imageDataUrl: string,
  filename: string
): Promise<string> {
  const { bytes, contentType } = dataUrlToBytes(imageDataUrl)
  if (bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new GitHubApiError(
      'The screenshot is larger than GitHub\'s 10 MB image limit. Crop it and try again.',
      413,
      'upload'
    )
  }

  const params = new URLSearchParams({
    name: filename,
    content_type: contentType,
    repository_id: String(repositoryId),
  })

  try {
    const { data } = await swFetch(`${GITHUB_UPLOADS_BASE}/user-attachments/assets?${params}`, token, {
      method: 'POST',
      bytes,
    })
    const url = (data as { url?: string } | null)?.url
    if (!url) {
      throw new GitHubApiError('GitHub returned no URL for the uploaded screenshot', 500)
    }
    return url
  } catch (err) {
    if (err instanceof GitHubApiError && (err.status === 401 || err.status === 403)) {
      throw new GitHubApiError(
        'GitHub refused the screenshot upload. Fine-grained tokens cannot upload attachments, ' +
          'so use a classic token with the repo scope.',
        err.status,
        'upload'
      )
    }
    if (err instanceof GitHubApiError && err.status === 404) {
      throw new GitHubApiError('Uploading screenshots needs write access to this repository', 404, 'upload')
    }
    throw err
  }
}

// ============ Issues ============

export async function createIssue(
  token: string,
  fullName: string,
  issue: { title: string; body: string; labels?: string[] }
): Promise<GitHubIssue> {
  const { data } = await swFetch(`${repoPath(fullName)}/issues`, token, {
    method: 'POST',
    body: issue,
  })
  return data as GitHubIssue
}
