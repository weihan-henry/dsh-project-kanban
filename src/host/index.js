import { isAbsolute, resolve } from 'node:path'
import { KanbanError } from './errors.js'
import { registerKanbanRoutes } from './rpc.js'
import { KanbanService } from './service.js'
import { BoardStore, resolveKanbanRoot } from './store.js'
import { createKanbanTools } from './tools.js'

export const name = 'dsh-project-kanban'
export const inject = ['webServer', 'sessions', 'connection', 'tools']

/**
 * Resolve the canonical work directory for a Session. Live Sessions answer
 * from the host's committed working directory; detached Sessions fall back to
 * their immutable stored header. Clients never supply the directory itself.
 */
export async function resolveSessionWorkdir(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    throw new KanbanError('INVALID_INPUT', 'A valid session id is required')
  }
  let cwd
  const session = typeof ctx.sessions?.get === 'function' ? ctx.sessions.get(sessionId) : undefined
  if (session !== undefined) {
    try {
      cwd = ctx.get('workingDirectory')?.get(session)
    } catch {
      cwd = undefined
    }
    if (typeof cwd !== 'string' || cwd === '') cwd = session.header?.cwd
  }
  if (typeof cwd !== 'string' || cwd === '') {
    const persistence = ctx.get('sessionPersistence')
    if (typeof persistence?.stat === 'function') {
      try {
        const snapshot = await persistence.stat(sessionId)
        if (typeof snapshot?.header?.cwd === 'string' && snapshot.header.cwd !== '') cwd = snapshot.header.cwd
      } catch {
        // Fall through to the host defaults below.
      }
    }
  }
  if (typeof cwd !== 'string' || cwd === '') {
    try {
      cwd = ctx.get('workingDirectory')?.defaultDirectory
    } catch {
      cwd = undefined
    }
  }
  if (typeof cwd !== 'string' || cwd === '' || !isAbsolute(cwd)) {
    throw new KanbanError('WORKDIR_UNAVAILABLE', `Could not resolve a working directory for session ${sessionId}`)
  }
  return resolve(cwd)
}

function admitted(verdict) {
  return !(verdict !== null && typeof verdict === 'object' && 'rejection' in verdict)
}

export function apply(ctx) {
  let admit
  ctx.inject(['connection.authentication'], (providerCtx) => {
    const connection = providerCtx.connection
    const call = connection.admit
    admit = (req) => admitted(call.call(connection, req))
  })
  const fence = (req) => {
    if (admit === undefined) {
      throw new KanbanError('FORBIDDEN', 'Connection admission is not ready', undefined, 503)
    }
    return admit(req)
  }

  const store = new BoardStore({ rootDir: resolveKanbanRoot() })
  const service = new KanbanService({
    store,
    resolveWorkdir: (sessionId) => resolveSessionWorkdir(ctx, sessionId),
  })

  registerKanbanRoutes(ctx, service, fence)
  for (const tool of createKanbanTools(service)) {
    ctx.effect(() => ctx.tools.register(tool), `project-kanban: tool ${tool.name}`)
  }
  ctx.logger?.info?.('dsh-project-kanban: board root is %s', store.rootDir)
}
