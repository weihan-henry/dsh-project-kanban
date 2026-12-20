export class KanbanApiError extends Error {
  constructor(code, message, details = undefined, status = 0) {
    super(message)
    this.name = 'KanbanApiError'
    this.code = code
    this.details = details
    this.status = status
  }
}

function apiUrl(method) {
  const base = new URL(document.baseURI)
  base.search = ''
  base.hash = ''
  if (!base.pathname.endsWith('/')) base.pathname += '/'
  return new URL(`project-kanban/api/${method}`, base.href).href
}

async function rpc(method, payload) {
  let response
  try {
    response = await fetch(apiUrl(method), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
  } catch {
    throw new KanbanApiError('NETWORK', '无法连接看板服务，请检查 DSH 是否在运行。')
  }
  let data
  try {
    data = await response.json()
  } catch {
    throw new KanbanApiError('NETWORK', `看板服务返回了无法解析的响应（HTTP ${response.status}）。`, undefined, response.status)
  }
  if (!response.ok || !data?.ok) {
    const info = data?.error ?? {}
    throw new KanbanApiError(
      typeof info.code === 'string' ? info.code : 'INTERNAL',
      typeof info.message === 'string' ? info.message : `请求失败（HTTP ${response.status}）`,
      info.details,
      response.status,
    )
  }
  return data.value
}

export const kanbanApi = {
  getBoard: sessionId => rpc('getBoard', { sessionId }),
  createCard: (sessionId, input, expectedRevision) => rpc('createCard', { sessionId, ...input, expectedRevision }),
  updateCard: (sessionId, id, changes, expectedRevision) => rpc('updateCard', { sessionId, id, changes, expectedRevision }),
  moveCard: (sessionId, id, status, position, completeChildren, expectedRevision) => rpc('moveCard', {
    sessionId, id, status, position, completeChildren, expectedRevision,
  }),
  archiveCard: (sessionId, id, archived, expectedRevision) => rpc('archiveCard', { sessionId, id, archived, expectedRevision }),
  setParent: (sessionId, cardIds, parentId, expectedRevision) => rpc('setParent', { sessionId, cardIds, parentId, expectedRevision }),
  duplicateCards: (sessionId, cardIds, expectedRevision) => rpc('duplicateCards', { sessionId, cardIds, expectedRevision }),
  archiveCards: (sessionId, cardIds, expectedRevision) => rpc('archiveCards', { sessionId, cardIds, expectedRevision }),
  insertColumn: (sessionId, nearColumnId, side, title, expectedRevision) => rpc('insertColumn', { sessionId, nearColumnId, side, title, expectedRevision }),
  renameColumn: (sessionId, id, title, color, expectedRevision) => rpc('renameColumn', { sessionId, id, title, color, expectedRevision }),
  setColumnColor: (sessionId, id, color, expectedRevision) => rpc('setColumnColor', { sessionId, id, color, expectedRevision }),
  archiveColumn: (sessionId, columnId, expectedRevision) => rpc('archiveColumn', { sessionId, columnId, expectedRevision }),
  restoreColumn: (sessionId, archiveId, expectedRevision) => rpc('restoreColumn', { sessionId, archiveId, expectedRevision }),
  purgeCard: (sessionId, id, expectedRevision) => rpc('purgeCard', { sessionId, id, expectedRevision }),
}
