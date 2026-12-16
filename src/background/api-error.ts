/**
 * Parse an API error response body into a clean, user-facing message.
 *
 * Strips HTML tags so upstream error bodies (e.g. Basecamp's
 * "OAuth token expired" response, which embeds an <a href="..."> link)
 * don't leak into the UI as escaped text.
 */
export function parseApiErrorMessage(
  status: number,
  statusText: string,
  rawBody: string
): string {
  let message = `API error: ${status} ${statusText}`

  try {
    const data = JSON.parse(rawBody)
    if (typeof data === 'object' && data !== null) {
      const entries = Object.entries(data as Record<string, unknown>)
      const record = data as Record<string, unknown>
      // GitHub shape: { message, documentation_url, errors?, status? }.
      // Keep the message and any per-field error messages, drop the doc link.
      if (typeof record.message === 'string' && 'documentation_url' in record) {
        const details = Array.isArray(record.errors)
          ? record.errors
              .map(e =>
                typeof e === 'string'
                  ? e
                  : typeof (e as { message?: unknown })?.message === 'string'
                    ? (e as { message: string }).message
                    : null
              )
              .filter((m): m is string => !!m)
          : []
        message = details.length > 0 ? `${record.message}: ${details.join(', ')}` : record.message
      } else if (entries.length === 1 && entries[0][0] === 'error' && typeof entries[0][1] === 'string') {
        message = entries[0][1]
      } else if (entries.length > 0) {
        message = entries
          .map(([key, value]) =>
            typeof value === 'string' ? `${key}: ${value}` : `${key}: ${JSON.stringify(value)}`
          )
          .join(', ')
      }
    }
  } catch {
    if (rawBody) {
      message = rawBody.substring(0, 500)
    }
  }

  return stripHtml(message)
}

function stripHtml(input: string): string {
  return input.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
}
