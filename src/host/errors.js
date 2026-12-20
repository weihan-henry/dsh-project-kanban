export class KanbanError extends Error {
  constructor(code, message, details = undefined, status = undefined) {
    super(message)
    this.name = 'KanbanError'
    this.code = code
    this.details = details
    this.status = status ?? STATUS_BY_CODE[code] ?? 400
  }
}

const STATUS_BY_CODE = {
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  CARD_ARCHIVED: 409,
  REVISION_CONFLICT: 409,
  CYCLE: 409,
  ACTIVE_CHILDREN: 409,
  DEPENDENCY_CONFLICT: 409,
  BOARD_CORRUPT: 422,
  WORKDIR_UNAVAILABLE: 400,
  UNKNOWN_METHOD: 404,
  FORBIDDEN: 403,
  PAYLOAD_TOO_LARGE: 413,
  INTERNAL: 500,
}

export function fail(code, message, details = undefined) {
  throw new KanbanError(code, message, details)
}

export function isKanbanError(error) {
  return error instanceof KanbanError
    || (error !== null && typeof error === 'object' && typeof error.code === 'string' && error.name === 'KanbanError')
}
