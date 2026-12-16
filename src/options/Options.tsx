import { useState, useEffect } from 'react'
import { 
  getIntegrationCredentials, 
  setFizzyCredentials, 
  clearFizzyCredentials,
  clearBasecampCredentials,
  setGitHubCredentials,
  clearGitHubCredentials,
  type IntegrationCredentials,
  type GitHubCredentials,
} from '../lib/storage'
import { getAuthenticatedUser, getRepos, isReportableRepo } from '../lib/github-api'

export function Options() {
  const [credentials, setCredentials] = useState<IntegrationCredentials>({})
  const [loading, setLoading] = useState(true)

  // Load credentials on mount
  useEffect(() => {
    loadCredentials()
  }, [])

  const loadCredentials = async () => {
    const creds = await getIntegrationCredentials()
    setCredentials(creds)
    setLoading(false)
  }

  if (loading) {
    return (
      <div className="options">
        <div className="loading">Loading...</div>
      </div>
    )
  }

  return (
    <div className="options">
      <header className="options-header">
        <h1>PopShot Settings</h1>
        <p className="subtitle">Configure your integrations</p>
      </header>

      <main className="options-content">
        <FizzySettings 
          credentials={credentials.fizzy} 
          onUpdate={loadCredentials} 
        />

        <BasecampSettings 
          credentials={credentials.basecamp} 
          onUpdate={loadCredentials} 
        />

        <GitHubSettings
          credentials={credentials.github}
          onUpdate={loadCredentials}
        />

        <section className="section">
          <h2>URL Default Boards</h2>
          <p className="help-text">
            Configure default destinations for specific URLs. When you capture a screenshot from a matching URL, 
            the destination will be pre-selected automatically.
          </p>
          <p className="coming-soon">Coming soon in a future update.</p>
        </section>
      </main>

      <footer className="options-footer">
        <p>PopShot v{chrome.runtime.getManifest().version}</p>
      </footer>
    </div>
  )
}

// ============ Fizzy Settings ============

interface FizzySettingsProps {
  credentials?: { apiKey: string }
  onUpdate: () => void
}

function FizzySettings({ credentials, onUpdate }: FizzySettingsProps) {
  const [apiKey, setApiKey] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const hasStoredKey = !!credentials?.apiKey

  const handleSave = async () => {
    if (!apiKey) {
      setMessage({ type: 'error', text: 'Please enter an API key' })
      return
    }

    setSaving(true)
    setMessage(null)

    try {
      await setFizzyCredentials({ apiKey })
      // Also store in legacy location for backwards compatibility
      await chrome.storage.local.set({ apiKey })
      setMessage({ type: 'success', text: 'API key saved successfully!' })
      setApiKey('')
      onUpdate()
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to save API key' })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    const creds = await getIntegrationCredentials()
    const storedKey = creds.fizzy?.apiKey

    if (!storedKey) {
      setMessage({ type: 'error', text: 'Please save an API key first' })
      return
    }

    setTesting(true)
    setMessage(null)

    try {
      const response = await fetch('https://app.fizzy.do/my/identity', {
        headers: {
          'Authorization': `Bearer ${storedKey}`,
          'Accept': 'application/json',
        },
      })

      if (response.ok) {
        const data = await response.json()
        const accountCount = data.accounts?.length || 0
        setMessage({ 
          type: 'success', 
          text: `Connected! Found ${accountCount} account${accountCount === 1 ? '' : 's'}.` 
        })
      } else if (response.status === 401) {
        setMessage({ type: 'error', text: 'Invalid API key. Please check and try again.' })
      } else {
        setMessage({ type: 'error', text: `API error: ${response.status} ${response.statusText}` })
      }
    } catch (error) {
      setMessage({ type: 'error', text: 'Failed to connect to Fizzy. Check your internet connection.' })
    } finally {
      setTesting(false)
    }
  }

  const handleClear = async () => {
    await clearFizzyCredentials()
    await chrome.storage.local.remove(['apiKey'])
    setApiKey('')
    setMessage({ type: 'success', text: 'Fizzy disconnected' })
    onUpdate()
  }

  return (
    <section className="section">
      <div className="section-header">
        <h2><FizzyIcon /> Fizzy</h2>
        {hasStoredKey && <span className="connected-badge">Connected</span>}
      </div>
      
      <p className="help-text">
        Connect to Fizzy to send bug reports. You'll need a Personal Access Token with Read + Write permissions.
      </p>

      {message && (
        <div className={`message ${message.type}`}>
          {message.text}
        </div>
      )}

      {!hasStoredKey && (
        <div className="api-key-instructions">
          <h3>How to get your API key:</h3>
          <ol>
            <li>Go to <a href="https://app.fizzy.do" target="_blank" rel="noopener noreferrer">app.fizzy.do</a> and sign in</li>
            <li>Navigate to <strong>My Profile</strong></li>
            <li>Under <strong>Developer</strong>, click <strong>Personal access tokens</strong></li>
            <li>Click <strong>Generate new access token</strong></li>
            <li>Select <strong>Read + Write</strong> permission</li>
            <li>Copy the token and paste it below</li>
          </ol>
        </div>
      )}

      {hasStoredKey ? (
        <div className="connected-info">
          <p>Your Fizzy account is connected and ready to use.</p>
          <div className="button-group">
            <button 
              className="secondary-btn" 
              onClick={handleTest}
              disabled={testing}
            >
              {testing ? 'Testing...' : 'Test Connection'}
            </button>
            <button 
              className="danger-btn" 
              onClick={handleClear}
            >
              Disconnect
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="form-group">
            <label htmlFor="fizzy-api-key">Personal Access Token</label>
            <input
              type="password"
              id="fizzy-api-key"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Enter your Fizzy API key"
              disabled={saving}
            />
          </div>

          <div className="button-group">
            <button 
              className="primary-btn" 
              onClick={handleSave}
              disabled={saving || !apiKey}
            >
              {saving ? 'Saving...' : 'Connect Fizzy'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

// ============ Basecamp Settings ============

interface BasecampSettingsProps {
  credentials?: {
    accessToken?: string
    accountName?: string
    expiresAt?: string
    /** All connected accounts; absent on records from before multi-account support */
    accounts?: { id: string; name: string }[]
  }
  onUpdate: () => void
}

function BasecampSettings({ credentials, onUpdate }: BasecampSettingsProps) {
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [testing, setTesting] = useState(false)
  // Set true only when the user runs Test Connection and it fails, so the
  // Reconnect shortcut is hidden in the happy path and only appears when the
  // user has a reason to recover without disconnecting + reconnecting.
  const [testFailed, setTestFailed] = useState(false)

  const isConnected = !!(credentials?.accessToken)
  const isExpired = credentials?.expiresAt && new Date(credentials.expiresAt) <= new Date()
  const showReconnect = isConnected && (isExpired || testFailed)

  // Start OAuth flow. Credentials ship with the extension, so there is nothing
  // to collect or save first - this is a single click.
  const handleConnect = async () => {
    setConnecting(true)
    setMessage(null)

    try {
      // Send message to service worker to launch OAuth flow
      // (chrome.identity is only available in service worker context)
      console.log('[Options] Sending basecampOAuthStart message...')
      const response = await chrome.runtime.sendMessage({
        action: 'basecampOAuthStart',
      })
      console.log('[Options] Got response:', response)

      if (response?.success) {
        setMessage({ type: 'success', text: `Connected to Basecamp as ${response.accountName}!` })
        setTestFailed(false)
        onUpdate()
      } else {
        throw new Error(response?.error || 'Failed to connect to Basecamp')
      }
    } catch (err) {
      console.error('[Options] Error:', err)
      const errorMessage = err instanceof Error ? err.message : 'Failed to connect to Basecamp'
      setMessage({ type: 'error', text: errorMessage })
    } finally {
      setConnecting(false)
    }
  }

  const handleTest = async () => {
    if (!credentials?.accessToken) {
      setMessage({ type: 'error', text: 'Not connected to Basecamp' })
      return
    }

    setTesting(true)
    setMessage(null)

    try {
      const response = await chrome.runtime.sendMessage({
        action: 'basecampTestConnection',
        accessToken: credentials.accessToken,
      })

      if (response === undefined) {
        throw new Error('Service worker not responding. Try reloading the extension.')
      }

      if (response?.success) {
        const projectCount = response.projectCount ?? 0
        setMessage({
          type: 'success',
          text: `Connected! Found ${projectCount} project${projectCount === 1 ? '' : 's'}.`
        })
        setTestFailed(false)
      } else {
        throw new Error(response?.error || 'Failed to test connection')
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to connect to Basecamp'
      setMessage({ type: 'error', text: errorMessage })
      setTestFailed(true)
    } finally {
      setTesting(false)
    }
  }

  const handleDisconnect = async () => {
    await clearBasecampCredentials()
    setTestFailed(false)
    setMessage({ type: 'success', text: 'Basecamp disconnected' })
    onUpdate()
  }

  return (
    <section className="section">
      <div className="section-header">
        <h2><BasecampIcon /> Basecamp</h2>
        {isConnected && !isExpired && <span className="connected-badge">Connected</span>}
        {isConnected && isExpired && <span className="expired-badge">Expired</span>}
      </div>
      
      <p className="help-text">
        Connect to Basecamp to create to-dos with screenshots directly in your projects.
      </p>

      {message && (
        <div className={`message ${message.type}`}>
          {message.text}
        </div>
      )}

      {connecting && (
        <div className="connecting-state">
          <div className="spinner-small" />
          <span>Connecting to Basecamp...</span>
        </div>
      )}

      {isConnected && !connecting ? (
        <div className="connected-info">
          <p>
            Connected to{' '}
            <strong>
              {credentials?.accounts?.length
                ? credentials.accounts.map(a => a.name).join(', ')
                : credentials?.accountName || 'Basecamp'}
            </strong>
          </p>
          {isExpired && (
            <p className="warning-text">Your session has expired. Please reconnect.</p>
          )}

          <div className="button-group">
            {!isExpired && (
              <button
                className="secondary-btn"
                onClick={handleTest}
                disabled={testing}
              >
                {testing ? 'Testing...' : 'Test Connection'}
              </button>
            )}
            {showReconnect && (
              <button
                className={isExpired ? 'primary-btn' : 'secondary-btn'}
                onClick={handleConnect}
                disabled={connecting}
              >
                Reconnect
              </button>
            )}
            <button
              className="danger-btn"
              onClick={handleDisconnect}
            >
              Disconnect
            </button>
          </div>
        </div>
      ) : !connecting && (
        <>
          <p className="field-hint">
            Sign in with your Basecamp account to let PopShot create to-dos and
            cards on your behalf.
          </p>

          <div className="button-group">
            <button
              className="primary-btn basecamp-btn"
              onClick={handleConnect}
              disabled={connecting}
            >
              Connect to Basecamp
            </button>
          </div>
        </>
      )}
    </section>
  )
}

// ============ GitHub Settings ============

interface GitHubSettingsProps {
  credentials?: GitHubCredentials
  onUpdate: () => void
}

function GitHubSettings({ credentials, onUpdate }: GitHubSettingsProps) {
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const isConnected = !!credentials?.token

  // Check the token before saving so a typo never gets stored
  const handleSave = async () => {
    const trimmed = token.trim()
    if (!trimmed) {
      setMessage({ type: 'error', text: 'Please enter a token' })
      return
    }
    // GitHub's attachment upload refuses fine-grained tokens, so catch them
    // here instead of at the first submit.
    if (trimmed.startsWith('github_pat_')) {
      setMessage({
        type: 'error',
        text: 'Fine-grained tokens cannot upload screenshots to GitHub. Use a classic token with the repo scope.',
      })
      return
    }

    setSaving(true)
    setMessage(null)

    try {
      const user = await getAuthenticatedUser(trimmed)
      await setGitHubCredentials({ token: trimmed, login: user.login })
      setMessage({ type: 'success', text: `Connected to GitHub as ${user.login}!` })
      setToken('')
      onUpdate()
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Failed to connect to GitHub'
      setMessage({ type: 'error', text: `Could not connect: ${text}` })
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    if (!credentials?.token) return

    setTesting(true)
    setMessage(null)

    try {
      const user = await getAuthenticatedUser(credentials.token)
      const repos = await getRepos(credentials.token)
      const usable = repos.filter(isReportableRepo).length
      setMessage({
        type: 'success',
        text: `Connected as ${user.login}. ${usable} repositor${usable === 1 ? 'y' : 'ies'} can receive issues.`,
      })
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Failed to connect to GitHub'
      setMessage({ type: 'error', text })
    } finally {
      setTesting(false)
    }
  }

  const handleDisconnect = async () => {
    await clearGitHubCredentials()
    setMessage({ type: 'success', text: 'GitHub disconnected' })
    onUpdate()
  }

  return (
    <section className="section">
      <div className="section-header">
        <h2><GitHubIcon /> GitHub</h2>
        {isConnected && <span className="connected-badge">Connected</span>}
      </div>

      <p className="help-text">
        Connect to GitHub to file screenshots as issues. The screenshot is attached to the
        issue the same way as dragging an image into GitHub.
      </p>

      {message && (
        <div className={`message ${message.type}`}>
          {message.text}
        </div>
      )}

      {!isConnected && (
        <div className="api-key-instructions">
          <h3>How to get a token:</h3>
          <ol>
            <li>
              Go to{' '}
              <a href="https://github.com/settings/tokens/new?scopes=repo&description=PopShot" target="_blank" rel="noopener noreferrer">
                GitHub → Settings → Tokens (classic)
              </a>
            </li>
            <li>Keep the <strong>repo</strong> scope checked and pick an expiration</li>
            <li>Generate the token, copy it, and paste it below</li>
          </ol>
          <p className="field-hint">
            Use a classic token. GitHub does not let fine-grained tokens upload attachments.
            If you use the GitHub CLI, the output of <code>gh auth token</code> also works.
            You need write access to a repository to file into it.
          </p>
        </div>
      )}

      {isConnected ? (
        <div className="connected-info">
          <p>
            Connected as <strong>{credentials?.login || 'GitHub user'}</strong>
          </p>
          <div className="button-group">
            <button className="secondary-btn" onClick={handleTest} disabled={testing}>
              {testing ? 'Testing...' : 'Test Connection'}
            </button>
            <button className="danger-btn" onClick={handleDisconnect}>
              Disconnect
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="form-group">
            <label htmlFor="github-token">Personal Access Token</label>
            <input
              type="password"
              id="github-token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="ghp_..."
              disabled={saving}
            />
          </div>

          <div className="button-group">
            <button className="primary-btn" onClick={handleSave} disabled={saving || !token.trim()}>
              {saving ? 'Checking...' : 'Connect GitHub'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

// ============ Icons ============

function FizzyIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <circle cx="12" cy="12" r="10" />
    </svg>
  )
}

function GitHubIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
    </svg>
  )
}

function BasecampIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke="currentColor" strokeWidth="2" fill="none" />
    </svg>
  )
}
