import { KanbanError, fail, isKanbanError } from './errors.js'
import { isPlainObject } from './model.js'

const API_PREFIX = '/project-kanban/api/'
const MAX_RPC_BODY_BYTES = 1024 * 1024

function writeJson(res, status, body) {
  if (res.headersSent) {
    res.destroy?.()
    return
  }
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

function writeError(res, error) {
  if (isKanbanError(error)) {
    const body = { code: error.code, message: error.message }
    if (error.details !== undefined) body.details = error.details
    writeJson(res, error.status ?? 400, { ok: false, error: body })
    return
  }
  writeJson(res, 500, {
    ok: false,
    error: { code: 'INTERNAL', message: error instanceof Error ? error.message : 'Internal error' },
  })
}

async function readJsonBody(req, limit = MAX_RPC_BODY_BYTES) {
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk)
    total += buffer.length
    if (total > limit) fail('PAYLOAD_TOO_LARGE', 'Request body is too large')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    fail('INVALID_INPUT', 'Request body is not valid JSON')
  }
}

export function buildKanbanApi(service) {
  const sessionOf = (payload) => {
    if (!isPlainObject(payload)) fail('INVALID_INPUT', 'Request payload must be an object')
    if (typeof payload.sessionId !== 'string' || payload.sessionId.trim() === '') {
      fail('INVALID_INPUT', 'sessionId is required')
    }
    return payload.sessionId
  }
  return {
    async getBoard(payload) {
      return service.getBoard(sessionOf(payload))
    },
    async createCard(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, ...args } = payload
      return service.createCard(sessionId, args)
    },
    async updateCard(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, id, changes, expectedRevision } = payload
      return service.updateCard(sessionId, { id, changes, expectedRevision })
    },
    async moveCard(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, id, status, position, completeChildren, expectedRevision } = payload
      return service.moveCard(sessionId, { id, status, position, completeChildren, expectedRevision })
    },
    async archiveCard(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, id, archived, expectedRevision } = payload
      return service.archiveCard(sessionId, { id, archived, expectedRevision })
    },
    async setParent(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, cardIds, parentId, expectedRevision } = payload
      return service.setParent(sessionId, { cardIds, parentId, expectedRevision })
    },
    async duplicateCards(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, cardIds, expectedRevision } = payload
      return service.duplicateCards(sessionId, { cardIds, expectedRevision })
    },
    async archiveCards(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, cardIds, expectedRevision } = payload
      return service.archiveCards(sessionId, { cardIds, expectedRevision })
    },
    async insertColumn(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, nearColumnId, side, title, expectedRevision } = payload
      return service.insertColumn(sessionId, { nearColumnId, side, title, expectedRevision })
    },
    async renameColumn(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, id, title, color, expectedRevision } = payload
      return service.renameColumn(sessionId, { id, title, color, expectedRevision })
    },
    async setColumnColor(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, id, color, expectedRevision } = payload
      return service.renameColumn(sessionId, { id, color, expectedRevision })
    },
    async archiveColumn(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, columnId, expectedRevision } = payload
      return service.archiveColumn(sessionId, { columnId, expectedRevision })
    },
    async restoreColumn(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, archiveId, expectedRevision } = payload
      return service.restoreColumn(sessionId, { archiveId, expectedRevision })
    },
    async purgeCard(payload) {
      const sessionId = sessionOf(payload)
      const { sessionId: _ignored, id, expectedRevision } = payload
      return service.purgeCard(sessionId, { id, expectedRevision })
    },
  }
}

export function registerKanbanRoutes(ctx, service, fence) {
  const api = buildKanbanApi(service)
  ctx.effect(() => ctx.webServer.register({
    auth: 'anonymous',
    kind: 'prefix',
    path: '/project-kanban/api',
    handler: async (req, res) => {
      try {
        if (!fence(req)) {
          writeJson(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: 'Forbidden' } })
          return
        }
        if (req.method !== 'POST') {
          writeJson(res, 405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use POST' } })
          return
        }
        const pathname = new URL(req.url ?? '/', 'http://dsh.internal').pathname
        const method = pathname.startsWith(API_PREFIX) ? pathname.slice(API_PREFIX.length) : ''
        if (method === '' || method.includes('/')) {
          writeJson(res, 404, { ok: false, error: { code: 'UNKNOWN_METHOD', message: 'Unknown Kanban API method' } })
          return
        }
        const handler = Object.hasOwn(api, method) ? api[method] : undefined
        if (typeof handler !== 'function') {
          writeJson(res, 404, { ok: false, error: { code: 'UNKNOWN_METHOD', message: `Unknown Kanban API method "${method}"` } })
          return
        }
        const payload = await readJsonBody(req)
        const value = await handler(payload)
        writeJson(res, 200, { ok: true, value })
      } catch (error) {
        writeError(res, error)
      }
    },
  }), 'project-kanban: /project-kanban/api routes')
}
