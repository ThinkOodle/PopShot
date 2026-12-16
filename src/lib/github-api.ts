/**
 * GitHub REST API client for the Chrome extension.
 *
 * Requests are proxied through the service worker, like the Fizzy and
 * Basecamp clients, so they run with the extension's host permissions.
 *
 * GitHub has no public API for issue image attachments (the drag-and-drop
 * upload in the web UI is not exposed), so screenshots are committed to a
 * dedicated orphan branch in the target repository and the issue embeds the
 * image from there. The branch shares no history with the repository's code.
 */

export const GITHUB_API_BASE = 'https://api.github.com'
export const GITHUB_WEB_BASE = 'https://github.com'

/** Orphan branch that holds uploaded screenshots */
export const SCREENSHOT_BRANCH = 'popshot-screenshots'

const MAX_PAGES = 50 // safety limit against a runaway Link chain

export class GitHubApiError extends Error {
  constructor(
    message: string,
    public status: number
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
  options: { method?: string; body?: unknown } = {}
): Promise<SwResponse> {
  const response = await chrome.runtime.sendMessage({
    action: 'apiRequest',
    method: options.method || 'GET',
    url,
    headers: createHeaders(token),
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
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

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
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

// ============ Screenshot storage ============

/**
 * Make sure the screenshot branch exists, creating it as an orphan branch
 * (no parent commit) when it does not.
 */
export async function ensureScreenshotBranch(token: string, fullName: string): Promise<void> {
  const base = repoPath(fullName)

  try {
    await swFetch(`${base}/git/ref/heads/${encodePath(SCREENSHOT_BRANCH)}`, token)
    return
  } catch (err) {
    if (!(err instanceof GitHubApiError) || err.status !== 404) throw err
  }

  try {
    const { data: tree } = await swFetch(`${base}/git/trees`, token, {
      method: 'POST',
      body: {
        tree: [
          {
            path: 'README.md',
            mode: '100644',
            type: 'blob',
            content:
              '# PopShot screenshots\n\nScreenshots attached to issues filed with PopShot. ' +
              'This branch is separate from the code and can be left alone.\n',
          },
        ],
      },
    })

    const { data: commit } = await swFetch(`${base}/git/commits`, token, {
      method: 'POST',
      body: {
        message: 'Start PopShot screenshot branch',
        tree: (tree as { sha: string }).sha,
        parents: [],
      },
    })

    await swFetch(`${base}/git/refs`, token, {
      method: 'POST',
      body: {
        ref: `refs/heads/${SCREENSHOT_BRANCH}`,
        sha: (commit as { sha: string }).sha,
      },
    })
  } catch (err) {
    if (err instanceof GitHubApiError) {
      // Another submission created the branch first
      if (err.status === 422 && /already exists/i.test(err.message)) return
      // The Git Data API refuses to work on a repository with no commits
      if (err.status === 409) {
        throw new GitHubApiError(
          'This repository is empty. Push a first commit before sending screenshots to it.',
          409
        )
      }
    }
    throw err
  }
}

/**
 * Commit a screenshot to the screenshot branch and return a URL that renders
 * it inside an issue. github.com raw URLs work for private repositories too,
 * for anyone who can see the repository.
 */
export async function uploadScreenshot(
  token: string,
  fullName: string,
  imageDataUrl: string,
  filename: string
): Promise<{ path: string; imageUrl: string }> {
  const base64 = imageDataUrl.split(',')[1]
  if (!base64) {
    throw new GitHubApiError('Screenshot data is not a base64 data URL', 400)
  }

  await ensureScreenshotBranch(token, fullName)

  const now = new Date()
  const month = String(now.getUTCMonth() + 1).padStart(2, '0')
  const path = `screenshots/${now.getUTCFullYear()}/${month}/${filename}`

  await swFetch(`${repoPath(fullName)}/contents/${encodePath(path)}`, token, {
    method: 'PUT',
    body: {
      message: `Add screenshot ${filename}`,
      content: base64,
      branch: SCREENSHOT_BRANCH,
    },
  })

  const { owner, repo } = parseFullName(fullName)
  const imageUrl = `${GITHUB_WEB_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/raw/${encodePath(SCREENSHOT_BRANCH)}/${encodePath(path)}`

  return { path, imageUrl }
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
