import {
  ALLOWED_COLUMN_COLORS, COLUMN_COLOR_PALETTE, DEFAULT_COLUMNS, DEFAULT_PRIORITY, DEFAULT_STATUS, ID_ALPHABET, ID_PATTERN,
  MAX_COLUMNS, MAX_COLUMN_TITLE_CHARS, MAX_DESCRIPTION_BYTES, MAX_TAG_CHARS, MAX_TAGS_PER_CARD, MAX_TITLE_CHARS, PRIORITY_MAX, PRIORITY_MIN, RANK_STEP, SCHEMA_VERSION,
} from '../shared/constants.js'
import { KanbanError, fail } from './errors.js'

export function newEmptyBoard() {
  return {
    schemaVersion: SCHEMA_VERSION,
    boardId: 'default',
    revision: 0,
    columns: DEFAULT_COLUMNS.map(column => ({ id: column.id, title: column.title })),
    archivedColumns: [],
    cards: [],
  }
}

export function nowIso(clock) {
  return (clock?.() ?? new Date()).toISOString()
}

export function todayLocal(clock) {
  const date = clock?.() ?? new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function generateCardId(existingIds, randomInt = defaultRandomInt) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    let suffix = ''
    for (let i = 0; i < 6; i++) suffix += ID_ALPHABET[randomInt(ID_ALPHABET.length)]
    const id = `K-${suffix}`
    if (!existingIds.has(id)) return id
  }
  throw new KanbanError('INTERNAL', 'Unable to allocate a unique card id')
}

export function generateScopedId(prefix, existingIds, randomInt = defaultRandomInt) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    let suffix = ''
    for (let i = 0; i < 6; i++) suffix += ID_ALPHABET[randomInt(ID_ALPHABET.length)]
    const id = `${prefix}${suffix}`
    if (!existingIds.has(id)) return id
  }
  throw new KanbanError('INTERNAL', `Unable to allocate a unique ${prefix} id`)
}

function defaultRandomInt(max) {
  return Math.floor(Math.random() * max)
}

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

export function assertAllowedKeys(object, allowed, label) {
  if (!isPlainObject(object)) fail('INVALID_INPUT', `${label} must be an object`)
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) fail('INVALID_INPUT', `Unknown or read-only field "${key}" in ${label}`)
  }
}

export function requireNonEmptyString(value, label, maxChars = 500) {
  if (typeof value !== 'string') fail('INVALID_INPUT', `${label} must be a string`)
  const trimmed = value.trim()
  if (trimmed.length === 0) fail('INVALID_INPUT', `${label} must not be blank`)
  if (trimmed.length > maxChars) fail('INVALID_INPUT', `${label} must be at most ${maxChars} characters`)
  return trimmed
}

export function requireTitle(value) {
  if (typeof value !== 'string') fail('INVALID_INPUT', 'title must be a string')
  const title = value.trim()
  if (title.length === 0) fail('INVALID_INPUT', 'title must not be blank')
  if ([...title].length > MAX_TITLE_CHARS) fail('INVALID_INPUT', `title must be at most ${MAX_TITLE_CHARS} characters`)
  return title
}

export function requireDescription(value) {
  if (typeof value !== 'string') fail('INVALID_INPUT', 'description must be a string')
  if (Buffer.byteLength(value, 'utf8') > MAX_DESCRIPTION_BYTES) {
    fail('INVALID_INPUT', `description must be at most ${MAX_DESCRIPTION_BYTES} UTF-8 bytes`)
  }
  return value
}

/** Normalize one tag: trim, strip leading '#', collapse whitespace. */
export function normalizeTag(value) {
  if (typeof value !== 'string') fail('INVALID_INPUT', 'each tag must be a string')
  const tag = value.trim().replace(/^#+/, '').replace(/\s+/g, ' ')
  if (tag.length === 0) fail('INVALID_INPUT', 'tag must not be blank')
  if ([...tag].length > MAX_TAG_CHARS) fail('INVALID_INPUT', `each tag must be at most ${MAX_TAG_CHARS} characters`)
  if (/[\u0000-\u001f\u007f,]/.test(tag)) fail('INVALID_INPUT', 'tag contains invalid characters')
  return tag
}

/** Validate a complete tags array; duplicates are compared case-insensitively. */
export function requireTags(value) {
  if (!Array.isArray(value)) fail('INVALID_INPUT', 'tags must be an array of strings')
  if (value.length > MAX_TAGS_PER_CARD) fail('INVALID_INPUT', `tags must contain at most ${MAX_TAGS_PER_CARD} entries`)
  const result = []
  const seen = new Set()
  for (const raw of value) {
    const tag = normalizeTag(raw)
    const key = tag.toLowerCase()
    if (seen.has(key)) fail('INVALID_INPUT', `tags contains duplicate tag ${tag}`)
    seen.add(key)
    result.push(tag)
  }
  return result
}

export function requirePriority(value) {
  if (typeof value !== 'number' || !Number.isInteger(value)) fail('INVALID_INPUT', 'priority must be an integer from 0 to 100')
  if (value < PRIORITY_MIN || value > PRIORITY_MAX) fail('INVALID_INPUT', 'priority must be an integer from 0 to 100')
  return value
}

export function requireColumnTitle(value) {
  if (typeof value !== 'string') fail('INVALID_INPUT', 'column title must be a string')
  const title = value.trim()
  if (title.length === 0) fail('INVALID_INPUT', 'column title must not be blank')
  if ([...title].length > MAX_COLUMN_TITLE_CHARS) fail('INVALID_INPUT', `column title must be at most ${MAX_COLUMN_TITLE_CHARS} characters`)
  if (/[\u0000-\u001f\u007f]/.test(title)) fail('INVALID_INPUT', 'column title contains invalid characters')
  return title
}

export function isValidColumnId(id) {
  return typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(id)
}

export function normalizeColumnColor(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || !ALLOWED_COLUMN_COLORS.includes(value)) {
    fail('INVALID_INPUT', `column color must be one of: ${ALLOWED_COLUMN_COLORS.join(', ')}`)
  }
  return value
}

export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function normalizeNullableDate(value, label) {
  if (value === null || value === undefined) return null
  if (!isValidDate(value)) fail('INVALID_INPUT', `${label} must be null or a valid YYYY-MM-DD date`)
  return value
}

export function assertDateOrder(startDate, endDate) {
  if (startDate !== null && endDate !== null && endDate < startDate) {
    fail('INVALID_INPUT', 'endDate must be on or after startDate')
  }
}

export function requireColumnId(board, status) {
  if (typeof status !== 'string' || !board.columns.some(column => column.id === status)) {
    fail('INVALID_INPUT', `status must be one of: ${board.columns.map(column => column.id).join(', ')}`)
  }
  return status
}

export function columnTitle(board, status) {
  return board.columns.find(column => column.id === status)?.title ?? status
}

export function getCard(board, id) {
  return board.cards.find(card => card.id === id)
}

export function requireCard(board, id) {
  if (typeof id !== 'string' || id.length === 0) fail('INVALID_INPUT', 'id must be a non-empty string')
  const card = getCard(board, id)
  if (card === undefined) fail('NOT_FOUND', `Card ${id} was not found`)
  return card
}

export function activeCards(board) {
  return board.cards.filter(card => card.archivedAt === null)
}

export function activeChildren(board, parentId) {
  return board.cards.filter(card => card.parentId === parentId && card.archivedAt === null)
}

/** Every active descendant below a card, depth-first in card order. */
export function activeDescendants(board, parentId) {
  const result = []
  const visit = (id) => {
    for (const child of activeChildren(board, id)) {
      result.push(child)
      visit(child.id)
    }
  }
  visit(parentId)
  return result
}

export function sortActiveInColumn(board, columnId) {
  return activeCards(board)
    .filter(card => card.status === columnId)
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
}

export function recomputeChildIds(board) {
  const childrenByParent = new Map(board.cards.map(card => [card.id, []]))
  for (const card of board.cards) {
    if (card.parentId !== null) childrenByParent.get(card.parentId)?.push(card.id)
  }
  for (const card of board.cards) card.childIds = childrenByParent.get(card.id) ?? []
}

export function assertParentAvailable(board, cardId, parentId) {
  if (parentId === null) return
  if (parentId === cardId) fail('CYCLE', 'A card cannot be its own parent')
  const parent = getCard(board, parentId)
  if (parent === undefined) fail('NOT_FOUND', `Parent card ${parentId} was not found`)
  if (parent.archivedAt !== null) fail('DEPENDENCY_CONFLICT', `Parent card ${parentId} is archived`)
  const seen = new Set([cardId])
  let cursor = parent
  while (cursor !== undefined) {
    if (seen.has(cursor.id)) fail('CYCLE', `Setting parent to ${parentId} would create a hierarchy cycle`)
    seen.add(cursor.id)
    cursor = cursor.parentId === null ? undefined : getCard(board, cursor.parentId)
  }
}

export function assertDependenciesAvailable(board, cardId, dependsOn) {
  if (!Array.isArray(dependsOn)) fail('INVALID_INPUT', 'dependsOn must be an array of card ids')
  const unique = []
  const seen = new Set()
  for (const depId of dependsOn) {
    if (typeof depId !== 'string' || depId.length === 0) fail('INVALID_INPUT', 'dependsOn must contain card ids')
    if (seen.has(depId)) fail('INVALID_INPUT', `dependsOn contains duplicate card id ${depId}`)
    seen.add(depId)
    if (depId === cardId) fail('CYCLE', 'A card cannot depend on itself')
    const target = getCard(board, depId)
    if (target === undefined) fail('NOT_FOUND', `Dependency card ${depId} was not found`)
    if (target.archivedAt !== null) fail('DEPENDENCY_CONFLICT', `Dependency card ${depId} is archived`)
    unique.push(depId)
  }
  return unique
}

export function assertNoDependencyCycle(board, startId) {
  const visiting = new Set()
  const done = new Set()
  const visit = (id) => {
    if (visiting.has(id)) fail('CYCLE', 'Dependencies would form a cycle')
    if (done.has(id)) return
    visiting.add(id)
    const card = getCard(board, id)
    for (const dep of card?.dependsOn ?? []) visit(dep)
    visiting.delete(id)
    done.add(id)
  }
  visit(startId)
}

export function assertNoParentCycles(board) {
  const done = new Set()
  const check = (id, trail) => {
    if (trail.has(id)) fail('BOARD_CORRUPT', `Parent hierarchy contains a cycle at ${id}`)
    if (done.has(id)) return
    trail.add(id)
    const card = getCard(board, id)
    if (card?.parentId !== null && card?.parentId !== undefined) {
      if (getCard(board, card.parentId) === undefined) fail('BOARD_CORRUPT', `Card ${id} references missing parent ${card.parentId}`)
      check(card.parentId, trail)
    }
    trail.delete(id)
    done.add(id)
  }
  for (const card of board.cards) check(card.id, new Set())
}

export function assertNoDependencyCycles(board) {
  const visiting = new Set()
  const done = new Set()
  const visit = (id) => {
    if (visiting.has(id)) fail('BOARD_CORRUPT', `Dependency graph contains a cycle involving ${id}`)
    if (done.has(id)) return
    visiting.add(id)
    const card = getCard(board, id)
    for (const dep of card?.dependsOn ?? []) visit(dep)
    visiting.delete(id)
    done.add(id)
  }
  for (const card of board.cards) visit(card.id)
}

export function assignRanksInOrder(board, columnId, orderedIds) {
  const byId = new Map(board.cards.map(card => [card.id, card]))
  orderedIds.forEach((id, index) => {
    const card = byId.get(id)
    if (card !== undefined) card.rank = (index + 1) * RANK_STEP
  })
}

export function reindexActiveColumn(board, columnId) {
  assignRanksInOrder(board, columnId, sortActiveInColumn(board, columnId).map(card => card.id))
}

export function childProgress(board, cardId) {
  const children = activeChildren(board, cardId)
  return {
    total: children.length,
    done: children.filter(child => child.status === 'done').length,
  }
}

export function unmetDependencies(board, card) {
  return (card.dependsOn ?? [])
    .map(depId => getCard(board, depId))
    .filter(dep => dep !== undefined && dep.status !== 'done')
    .map(dep => ({ id: dep.id, title: dep.title, status: dep.status }))
}

export function dependencyWarnings(board, card) {
  return unmetDependencies(board, card).map(dep => ({
    type: 'unmet_dependency',
    cardId: card.id,
    dependencyId: dep.id,
    dependencyTitle: dep.title,
    dependencyStatus: dep.status,
  }))
}

export function isOverdue(card, today) {
  return card.archivedAt === null && card.status !== 'done' && card.endDate !== null && card.endDate < today
}

/**
 * Validate a board read from disk. It deliberately does not repair anything:
 * invalid external edits must surface as an error instead of being rewritten.
 */
export function validateStoredBoard(board) {
  const corrupt = (message) => { throw new KanbanError('BOARD_CORRUPT', message) }
  if (!isPlainObject(board)) corrupt('Board file must contain a JSON object')
  if (board.schemaVersion !== SCHEMA_VERSION) corrupt(`Unsupported schemaVersion ${String(board.schemaVersion)}; expected ${SCHEMA_VERSION}`)
  if (typeof board.boardId !== 'string' || board.boardId.length === 0) corrupt('boardId must be a non-empty string')
  if (!Number.isInteger(board.revision) || board.revision < 0) corrupt('revision must be a non-negative integer')
  if (!Array.isArray(board.columns) || board.columns.length === 0 || board.columns.length > MAX_COLUMNS) corrupt(`columns must contain between 1 and ${MAX_COLUMNS} columns`)
  const activeColumnIds = new Set()
  board.columns.forEach((column, index) => {
    if (!isPlainObject(column)) corrupt(`columns[${index}] must be an object`)
    if (!isValidColumnId(column.id)) corrupt(`columns[${index}].id is invalid`)
    if (activeColumnIds.has(column.id)) corrupt(`Duplicate column id ${column.id}`)
    activeColumnIds.add(column.id)
    if (typeof column.title !== 'string' || column.title.trim() === '' || [...column.title].length > MAX_COLUMN_TITLE_CHARS || column.title !== column.title.trim() || /[\u0000-\u001f\u007f]/.test(column.title)) corrupt(`columns[${index}].title is invalid`)
    if (column.color !== undefined && (typeof column.color !== 'string' || !ALLOWED_COLUMN_COLORS.includes(column.color))) corrupt(`columns[${index}].color is invalid`)
  })
  const archivedColumns = board.archivedColumns ?? []
  if (!Array.isArray(archivedColumns)) corrupt('archivedColumns must be an array')
  if (!Array.isArray(board.cards)) corrupt('cards must be an array')
  const archivedColumnIds = new Set()
  const archivedRecordIds = new Set()
  const archivedColumnCardIds = new Set()
  const existingCardIds = new Set(board.cards.map(card => card?.id))
  for (const record of archivedColumns) {
    if (!isPlainObject(record)) corrupt('Each archived column must be an object')
    if (typeof record.id !== 'string' || record.id.length === 0 || archivedRecordIds.has(record.id)) corrupt('Invalid or duplicate archived column record id')
    archivedRecordIds.add(record.id)
    if (!isPlainObject(record.column) || !isValidColumnId(record.column.id) || activeColumnIds.has(record.column.id) || archivedColumnIds.has(record.column.id)) corrupt('Invalid or duplicate archived column id')
    if (typeof record.column.title !== 'string' || record.column.title.trim() === '' || [...record.column.title].length > MAX_COLUMN_TITLE_CHARS) corrupt('Invalid archived column title')
    if (record.column.color !== undefined && (typeof record.column.color !== 'string' || !ALLOWED_COLUMN_COLORS.includes(record.column.color))) corrupt('Invalid archived column color')
    if (typeof record.archivedAt !== 'string' || Number.isNaN(Date.parse(record.archivedAt))) corrupt('Invalid archived column archivedAt')
    if (!Number.isInteger(record.index) || record.index < 0) corrupt('Invalid archived column index')
    if (!Array.isArray(record.cardIds) || record.cardIds.some(id => typeof id !== 'string' || !existingCardIds.has(id))) corrupt('Invalid archived column cardIds')
    archivedColumnIds.add(record.column.id)
    for (const id of record.cardIds) {
      if (archivedColumnCardIds.has(id)) corrupt(`Card ${id} belongs to more than one archived column`)
      archivedColumnCardIds.add(id)
    }
  }
  const ids = new Set()
  for (const card of board.cards) {
    if (!isPlainObject(card)) corrupt('Each card must be an object')
    if (typeof card.id !== 'string' || !ID_PATTERN.test(card.id)) corrupt(`Invalid card id ${String(card.id)}`)
    if (ids.has(card.id)) corrupt(`Duplicate card id ${card.id}`)
    ids.add(card.id)
  }
  const expectedChildIds = new Map(board.cards.map(card => [card.id, []]))
  for (const card of board.cards) {
    if (card.parentId !== null) {
      if (typeof card.parentId !== 'string' || !ids.has(card.parentId)) corrupt(`Card ${card.id} references missing parent ${String(card.parentId)}`)
      expectedChildIds.get(card.parentId).push(card.id)
    }
  }
  for (const card of board.cards) {
    const where = `Card ${card.id}`
    if (typeof card.title !== 'string' || card.title.trim() === '' || [...card.title].length > MAX_TITLE_CHARS || card.title !== card.title.trim()) corrupt(`${where} has an invalid title`)
    if (typeof card.description !== 'string' || Buffer.byteLength(card.description, 'utf8') > MAX_DESCRIPTION_BYTES) corrupt(`${where} has an invalid description`)
    if (typeof card.status !== 'string' || (!activeColumnIds.has(card.status) && !archivedColumnIds.has(card.status))) corrupt(`${where} has invalid status ${String(card.status)}`)
    if (card.archivedAt === null && !activeColumnIds.has(card.status)) corrupt(`${where} is active but its column ${card.status} is archived`)
    if (typeof card.rank !== 'number' || !Number.isFinite(card.rank)) corrupt(`${where} has an invalid rank`)
    if (!Number.isInteger(card.priority) || card.priority < PRIORITY_MIN || card.priority > PRIORITY_MAX) corrupt(`${where} has an invalid priority`)
    if (card.parentId !== null && (typeof card.parentId !== 'string' || !ids.has(card.parentId))) corrupt(`${where} has an invalid parentId`)
    if (!Array.isArray(card.childIds) || card.childIds.some(id => typeof id !== 'string')) corrupt(`${where} has invalid childIds`)
    const expected = expectedChildIds.get(card.id)
    if (card.childIds.length !== expected.length || card.childIds.some((id, index) => id !== expected[index])) corrupt(`${where} has childIds inconsistent with parentId`)
    if (!Array.isArray(card.dependsOn) || card.dependsOn.some(id => typeof id !== 'string' || !ids.has(id))) corrupt(`${where} has invalid dependsOn`)
    if (new Set(card.dependsOn).size !== card.dependsOn.length) corrupt(`${where} has duplicate dependsOn entries`)
    if (card.dependsOn.includes(card.id)) corrupt(`${where} depends on itself`)
    if (card.startDate !== null && !isValidDate(card.startDate)) corrupt(`${where} has invalid startDate`)
    if (card.endDate !== null && !isValidDate(card.endDate)) corrupt(`${where} has invalid endDate`)
    if (card.startDate !== null && card.endDate !== null && card.endDate < card.startDate) corrupt(`${where} ends before it starts`)
    if (card.tags !== undefined) {
      if (!Array.isArray(card.tags) || card.tags.length > MAX_TAGS_PER_CARD) corrupt(`${where} has invalid tags`)
      const seenTags = new Set()
      for (const tag of card.tags) {
        if (typeof tag !== 'string' || tag.length === 0 || tag !== tag.trim() || [...tag].length > MAX_TAG_CHARS || /[\u0000-\u001f\u007f,]/.test(tag)) {
          corrupt(`${where} has an invalid tag`)
        }
        const key = tag.toLowerCase()
        if (seenTags.has(key)) corrupt(`${where} has duplicate tags`)
        seenTags.add(key)
      }
    }
    for (const field of ['createdAt', 'updatedAt']) {
      if (typeof card[field] !== 'string' || Number.isNaN(Date.parse(card[field]))) corrupt(`${where} has invalid ${field}`)
    }
    for (const field of ['archivedAt', 'completedAt']) {
      if (card[field] !== null && (typeof card[field] !== 'string' || Number.isNaN(Date.parse(card[field])))) corrupt(`${where} has invalid ${field}`)
    }
  }
  assertNoParentCycles(board)
  assertNoDependencyCycles(board)
  for (const card of board.cards) {
    if (card.archivedAt === null) {
      if (card.parentId !== null && getCard(board, card.parentId)?.archivedAt !== null) corrupt(`Active card ${card.id} has an archived parent`)
      for (const depId of card.dependsOn) {
        if (getCard(board, depId)?.archivedAt !== null) corrupt(`Active card ${card.id} depends on archived card ${depId}`)
      }
    }
  }
  for (const record of archivedColumns) {
    for (const id of record.cardIds) {
      const card = getCard(board, id)
      if (card.archivedAt === null || card.status !== record.column.id) corrupt(`Card ${id} is inconsistent with its archived column`)
    }
  }
  return board
}

export function defaultCardDefaults() {
  return { status: DEFAULT_STATUS, priority: DEFAULT_PRIORITY }
}
