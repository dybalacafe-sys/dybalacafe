import { NextApiResponse } from 'next'

export function isPrismaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const record = err as { name?: unknown; code?: unknown }
  if (typeof record.name === 'string' && record.name.startsWith('PrismaClient')) {
    return true
  }
  if (typeof record.code === 'string' && /^P\d{4}$/.test(record.code)) {
    return true
  }
  return false
}

/**
 * Consistent JSON error response for API route catch blocks.
 * Logs raw errors server-side and returns generic 500 messages to clients.
 */
export function handleApiError(res: NextApiResponse, err: unknown, context: string) {
  console.error(`[API ${context}]`, err)
  if (isPrismaError(err)) {
    return res.status(500).json({ error: 'Internal server error' })
  }
  const message = err instanceof Error ? err.message : 'Internal server error'
  if (message.startsWith('Forbidden')) {
    return res.status(403).json({ error: message })
  }
  return res.status(500).json({ error: 'Internal server error' })
}

/**
 * Consistent JSON error response for mutation catch blocks that surface domain 400/409 errors
 * while masking Prisma/database internals behind a generic 500 response.
 */
export function handleMutationError(
  res: NextApiResponse,
  err: unknown,
  context: string,
  fallbackMessage: string,
  conflictSubstrings: string[] = []
) {
  console.error(`[API ${context}]`, err)
  if (isPrismaError(err)) {
    return res.status(500).json({ error: 'Internal server error' })
  }
  const message = err instanceof Error ? err.message : fallbackMessage
  if (message.startsWith('Forbidden')) {
    return res.status(403).json({ error: message })
  }
  if (conflictSubstrings.some((s) => message.includes(s))) {
    return res.status(409).json({ error: message })
  }
  return res.status(400).json({ error: message })
}
