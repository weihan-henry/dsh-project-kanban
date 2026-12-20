import { basename } from 'node:path'
import {
  COLUMN_COLOR_PALETTE, CREATE_FIELDS, DEFAULT_PRIORITY, DEFAULT_STATUS, MAX_COLUMNS, RANK_STEP, UPDATE_FIELDS,
} from '../shared/constants.js'
import { KanbanError, fail } from './errors.js'
import {
  activeCards, activeChildren, activeDescendants, assertAllowedKeys, assertDateOrder, assertDependenciesAvailable,
  assertNoDependencyCycle, assertParentAvailable, assignRanksInOrder, childProgress, columnTitle,
  dependencyWarnings, generateCardId, generateScopedId, getCard, hasOwn, isPlainObject, isOverdue, normalizeNullableDate,
  normalizeColumnColor, nowIso, recomputeChildIds, reindexActiveColumn, requireCard, requireColumnId, requireColumnTitle, requireDescription,
  requirePriority, requireTags, requireTitle, sortActiveInColumn, todayLocal, unmetDependencies,
} from './model.js'

function randomInt(max) {
  return Math.floor(Math.random() * max)
}

function parsePosition(position) {
  if (position === undefined || position === null) return { kind: 'top' }
  if (typeof position !== 'string') fail('INVALID_INPUT', 'position must be "top", "bottom", "before:<id>", or "after:<id>"')
  if (position === 'top' || position === 'bottom') return { kind: position }
  for (const prefix of ['before:', 'after:']) {
    if (position.startsWith(prefix)) {
      const target = position.slice(prefix.length)
      if (target.length === 0) fail('INVALID_INPUT', `position "${prefix}<id>" requires a target card id`)
      return { kind: prefix.slice(0, -1), target }
    }
  }
  fail('INVALID_INPUT', 'position must be "top", "bottom", "before:<id>", or "after:<id>"')
}

function validateExpectedRevisionShape(expectedRevision) {
  if (expectedRevision !== undefined && expectedRevision !== null
    && (typeof expectedRevision !== 'string' || expectedRevision.length === 0)) {
    fail('INVALID_INPUT', 'expectedRevision must be a non-empty string when provided')
  }
}

function requireCardIds(value, label = 'cardIds') {
  if (!Array.isArray(value) || value.length === 0) fail('INVALID_INPUT', `${label} must be a non-empty array of card ids`)
  if (value.length > 100) fail('INVALID_INPUT', `${label} accepts at most 100 cards`)
  const seen = new Set()
  for (const id of value) {
    if (typeof id !== 'string' || id.length === 0) fail('INVALID_INPUT', `${label} must contain card ids`)
    if (seen.has(id)) fail('INVALID_INPUT', `${label} contains duplicate card id ${id}`)
    seen.add(id)
  }
  return [...seen]
}

/**
 * Domain service shared by the browser RPC layer and the agent tools. Every
 * mutation goes through BoardStore.mutate, so validation, queueing, optimistic
 * revisions and atomic persistence apply equally to both callers.
 */
export class KanbanService {
  constructor({ store, resolveWorkdir, clock, randomInt: random = randomInt }) {
    this.store = store
    this.resolveWorkdir = resolveWorkdir
    this.clock = clock ?? (() => new Date())
    this.randomInt = random
  }

  async #workdir(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.trim() === '') fail('INVALID_INPUT', 'A valid session id is required')
    let workdir
    try {
      workdir = await this.resolveWorkdir(sessionId)
    } catch (error) {
      if (error instanceof KanbanError) throw error
      throw new KanbanError('WORKDIR_UNAVAILABLE', `Could not resolve the working directory for session ${sessionId}`)
    }
    if (typeof workdir !== 'string' || workdir.trim() === '') {
      fail('WORKDIR_UNAVAILABLE', `Could not resolve the working directory for session ${sessionId}`)
    }
    return workdir
  }

  #view(board, meta) {
    const view = {
      workdir: meta.location.workdir,
      workdirName: basename(meta.location.workdir) || meta.location.workdir,
      boardFile: meta.location.boardFile,
      revision: meta.token,
      columns: board.columns.map(column => ({ ...column })),
      archivedColumns: structuredClone(board.archivedColumns ?? []),
      cards: structuredClone(board.cards),
      archivedCount: board.cards.filter(card => card.archivedAt !== null).length,
      archivedColumnCount: (board.archivedColumns ?? []).length,
    }
    if (meta.invalidFile) view.invalidFile = { ...meta.invalidFile }
    return view
  }

  #assertExpected(expectedRevision, currentToken) {
    validateExpectedRevisionShape(expectedRevision)
    if (expectedRevision === undefined || expectedRevision === null) return
    if (expectedRevision !== currentToken) {
      fail('REVISION_CONFLICT', 'The board changed since it was read. Refresh and retry.', {
        currentRevision: currentToken,
      })
    }
  }

  #summary(board, card) {
    return {
      id: card.id,
      title: card.title,
      status: card.status,
      priority: card.priority,
      parentId: card.parentId,
      tags: [...(card.tags ?? [])],
      archivedAt: card.archivedAt,
    }
  }

  #compactCard(board, card, today) {
    const progress = childProgress(board, card.id)
    return {
      id: card.id,
      title: card.title,
      status: card.status,
      priority: card.priority,
      parentId: card.parentId,
      childCount: progress.total,
      doneChildCount: progress.done,
      dependsOn: [...card.dependsOn],
      tags: [...(card.tags ?? [])],
      unmetDependencies: unmetDependencies(board, card),
      startDate: card.startDate,
      endDate: card.endDate,
      archivedAt: card.archivedAt,
      overdue: isOverdue(card, today),
    }
  }

  #fullCard(board, card, today) {
    const children = board.cards.filter(child => child.parentId === card.id)
    const prerequisites = card.dependsOn.map(depId => getCard(board, depId)).filter(Boolean)
    const blocks = board.cards.filter(other => other.dependsOn.includes(card.id))
    const progress = childProgress(board, card.id)
    return {
      ...structuredClone(card),
      childProgress: progress,
      children: children.map(child => this.#summary(board, child)),
      prerequisites: prerequisites.map(dep => this.#summary(board, dep)),
      blocks: blocks.map(other => this.#summary(board, other)),
      unmetDependencies: unmetDependencies(board, card),
      overdue: isOverdue(card, today),
    }
  }

  async getBoard(sessionId) {
    const workdir = await this.#workdir(sessionId)
    return this.store.read(workdir, (board, meta) => this.#view(board, meta))
  }

  async listCards(sessionId, args = {}) {
    assertAllowedKeys(args, ['status', 'parentId', 'query', 'includeArchived'], 'list arguments')
    const workdir = await this.#workdir(sessionId)
    const today = todayLocal(this.clock)
    return this.store.read(workdir, (board, meta) => {
      const includeArchived = args.includeArchived === true
      if (args.includeArchived !== undefined && typeof args.includeArchived !== 'boolean') fail('INVALID_INPUT', 'includeArchived must be a boolean')
      if (args.status !== undefined) requireColumnId(board, args.status)
      if (args.parentId !== undefined && typeof args.parentId !== 'string') fail('INVALID_INPUT', 'parentId must be a card id string')
      if (args.query !== undefined && typeof args.query !== 'string') fail('INVALID_INPUT', 'query must be a string')
      const query = args.query?.trim().toLowerCase() ?? ''
      const columnOrder = new Map(board.columns.map((column, index) => [column.id, index]))
      let cards = board.cards.filter(card => includeArchived || card.archivedAt === null)
      if (args.status !== undefined) cards = cards.filter(card => card.status === args.status)
      if (args.parentId !== undefined) cards = cards.filter(card => card.parentId === args.parentId)
      if (query !== '') cards = cards.filter(card => card.title.toLowerCase().includes(query) || card.id.toLowerCase().includes(query))
      cards = [...cards].sort((a, b) => (columnOrder.get(a.status) ?? 99) - (columnOrder.get(b.status) ?? 99)
        || a.rank - b.rank || a.id.localeCompare(b.id))
      const active = activeCards(board)
      const columns = board.columns.map(column => ({
        id: column.id,
        title: column.title,
        count: active.filter(card => card.status === column.id).length,
      }))
      const result = {
        workdir: meta.location.workdir,
        workdirName: basename(meta.location.workdir) || meta.location.workdir,
        revision: meta.token,
        columns,
        total: cards.length,
        cards: cards.map(card => this.#compactCard(board, card, today)),
      }
      if (meta.invalidFile) result.invalidFile = { ...meta.invalidFile }
      return result
    })
  }

  async getCard(sessionId, args) {
    assertAllowedKeys(args, ['id'], 'card lookup')
    const workdir = await this.#workdir(sessionId)
    const today = todayLocal(this.clock)
    return this.store.read(workdir, (board, meta) => {
      const card = requireCard(board, args.id)
      const result = {
        workdir: meta.location.workdir,
        workdirName: basename(meta.location.workdir) || meta.location.workdir,
        revision: meta.token,
        card: this.#fullCard(board, card, today),
      }
      if (meta.invalidFile) result.invalidFile = { ...meta.invalidFile }
      return result
    })
  }

  async createCard(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'createCard arguments must be an object')
    const { expectedRevision, ...input } = args
    validateExpectedRevisionShape(expectedRevision)
    assertAllowedKeys(input, CREATE_FIELDS, 'card input')
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(expectedRevision, meta.token)
      const title = requireTitle(input.title)
      const description = input.description === undefined ? '' : requireDescription(input.description)
      const defaultStatus = draft.columns.some(column => column.id === DEFAULT_STATUS) ? DEFAULT_STATUS : draft.columns[0].id
      const status = input.status === undefined ? defaultStatus : requireColumnId(draft, input.status)
      const priority = input.priority === undefined ? DEFAULT_PRIORITY : requirePriority(input.priority)
      const startDate = normalizeNullableDate(input.startDate, 'startDate')
      const endDate = normalizeNullableDate(input.endDate, 'endDate')
      assertDateOrder(startDate, endDate)
      const parentId = input.parentId === undefined ? null : input.parentId
      if (parentId !== null && typeof parentId !== 'string') fail('INVALID_INPUT', 'parentId must be a card id or null')
      const id = generateCardId(new Set(draft.cards.map(card => card.id)), this.randomInt)
      if (parentId !== null) assertParentAvailable(draft, id, parentId)
      const dependsOn = input.dependsOn === undefined ? [] : assertDependenciesAvailable(draft, id, input.dependsOn)
      const tags = input.tags === undefined ? [] : requireTags(input.tags)
      const card = {
        id,
        title,
        description,
        status,
        rank: 0,
        priority,
        parentId,
        childIds: [],
        dependsOn,
        tags,
        startDate,
        endDate,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
        completedAt: status === 'done' ? now : null,
      }
      draft.cards.push(card)
      const ordered = [card.id, ...sortActiveInColumn(draft, status).filter(other => other.id !== card.id).map(other => other.id)]
      assignRanksInOrder(draft, status, ordered)
      return { cardId: card.id, warnings: dependencyWarnings(draft, card) }
    })
    const card = getCard(res.board, res.result.cardId)
    return {
      view: this.#view(res.board, res),
      card: structuredClone(card),
      warnings: res.result.warnings,
    }
  }

  async updateCard(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'updateCard arguments must be an object')
    assertAllowedKeys(args, ['id', 'changes', 'expectedRevision'], 'update request')
    validateExpectedRevisionShape(args.expectedRevision)
    if (typeof args.id !== 'string' || args.id.length === 0) fail('INVALID_INPUT', 'id must be a non-empty string')
    if (!isPlainObject(args.changes)) fail('INVALID_INPUT', 'changes must be an object')
    assertAllowedKeys(args.changes, UPDATE_FIELDS, 'changes')
    if (Object.keys(args.changes).length === 0) fail('INVALID_INPUT', 'changes must contain at least one field')
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const card = requireCard(draft, args.id)
      if (card.archivedAt !== null) fail('CARD_ARCHIVED', `Card ${card.id} is archived; restore it before editing`)
      const changes = args.changes
      let changed = false
      if (hasOwn(changes, 'title')) {
        const title = requireTitle(changes.title)
        if (title !== card.title) { card.title = title; changed = true }
      }
      if (hasOwn(changes, 'description')) {
        const description = requireDescription(changes.description)
        if (description !== card.description) { card.description = description; changed = true }
      }
      if (hasOwn(changes, 'priority')) {
        const priority = requirePriority(changes.priority)
        if (priority !== card.priority) { card.priority = priority; changed = true }
      }
      if (hasOwn(changes, 'startDate') || hasOwn(changes, 'endDate')) {
        const startDate = hasOwn(changes, 'startDate') ? normalizeNullableDate(changes.startDate, 'startDate') : card.startDate
        const endDate = hasOwn(changes, 'endDate') ? normalizeNullableDate(changes.endDate, 'endDate') : card.endDate
        assertDateOrder(startDate, endDate)
        if (startDate !== card.startDate || endDate !== card.endDate) {
          card.startDate = startDate
          card.endDate = endDate
          changed = true
        }
      }
      if (hasOwn(changes, 'parentId')) {
        const parentId = changes.parentId
        if (parentId !== null && typeof parentId !== 'string') fail('INVALID_INPUT', 'parentId must be a card id or null')
        if (parentId !== card.parentId) {
          assertParentAvailable(draft, card.id, parentId)
          card.parentId = parentId
          changed = true
        }
      }
      if (hasOwn(changes, 'dependsOn')) {
        const dependsOn = assertDependenciesAvailable(draft, card.id, changes.dependsOn)
        const same = dependsOn.length === card.dependsOn.length && dependsOn.every((id, index) => id === card.dependsOn[index])
        if (!same) {
          card.dependsOn = dependsOn
          assertNoDependencyCycle(draft, card.id)
          changed = true
        }
      }
      if (hasOwn(changes, 'tags')) {
        const tags = requireTags(changes.tags)
        const currentTags = card.tags ?? []
        const same = tags.length === currentTags.length && tags.every((tag, index) => tag === currentTags[index])
        if (!same) {
          card.tags = tags
          changed = true
        }
      }
      if (changed) card.updatedAt = now
      return { cardId: card.id, warnings: dependencyWarnings(draft, card), changed }
    })
    const card = getCard(res.board, res.result.cardId)
    return {
      view: this.#view(res.board, res),
      card: structuredClone(card),
      warnings: res.result.warnings,
      changed: res.result.changed,
    }
  }

  async moveCard(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'moveCard arguments must be an object')
    assertAllowedKeys(args, ['id', 'status', 'position', 'completeChildren', 'expectedRevision'], 'move request')
    validateExpectedRevisionShape(args.expectedRevision)
    if (typeof args.id !== 'string' || args.id.length === 0) fail('INVALID_INPUT', 'id must be a non-empty string')
    const targetStatus = args.status
    const position = parsePosition(args.position)
    if (args.completeChildren !== undefined && typeof args.completeChildren !== 'boolean') fail('INVALID_INPUT', 'completeChildren must be a boolean')
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      requireColumnId(draft, targetStatus)
      const card = requireCard(draft, args.id)
      if (card.archivedAt !== null) fail('CARD_ARCHIVED', `Card ${card.id} is archived; restore it before moving`)
      const unfinished = activeDescendants(draft, card.id).filter(child => child.status !== 'done')
      if (targetStatus === 'done' && unfinished.length > 0 && args.completeChildren !== true) {
        fail('ACTIVE_CHILDREN', `Card ${card.id} has unfinished subcards or descendants: ${unfinished.map(child => `${child.id} (${child.status})`).join(', ')}`, {
          cardId: card.id,
          children: unfinished.map(child => ({ id: child.id, title: child.title, status: child.status })),
        })
      }
      const touchedColumns = new Set()
      const completedChildIds = []
      if (targetStatus === 'done' && args.completeChildren === true) {
        const visit = (parentId) => {
          for (const child of activeChildren(draft, parentId)) {
            visit(child.id)
            if (child.status !== 'done' || child.completedAt === null) {
              if (child.status !== 'done') {
                touchedColumns.add(child.status)
                child.status = 'done'
                completedChildIds.push(child.id)
              }
              if (child.completedAt === null) child.completedAt = now
              child.updatedAt = now
            }
          }
        }
        visit(card.id)
      }
      const sourceStatus = card.status
      touchedColumns.add(sourceStatus)
      touchedColumns.add(targetStatus)
      card.status = targetStatus
      if (targetStatus === 'done') {
        if (card.completedAt === null) card.completedAt = now
      } else {
        card.completedAt = null
      }
      card.updatedAt = now

      for (const columnId of touchedColumns) {
        if (columnId !== targetStatus) reindexActiveColumn(draft, columnId)
      }
      const others = sortActiveInColumn(draft, targetStatus).filter(other => other.id !== card.id).map(other => other.id)
      let index
      if (position.kind === 'top') index = 0
      else if (position.kind === 'bottom') index = others.length
      else {
        if (position.target === card.id) fail('INVALID_INPUT', 'position target cannot be the moved card itself')
        const targetIndex = others.indexOf(position.target)
        if (targetIndex === -1) fail('INVALID_INPUT', `Position target ${position.target} must be an active card in column ${targetStatus}`)
        index = position.kind === 'before' ? targetIndex : targetIndex + 1
      }
      const ordered = [...others]
      ordered.splice(index, 0, card.id)
      assignRanksInOrder(draft, targetStatus, ordered)
      return { cardId: card.id, warnings: dependencyWarnings(draft, card), completedChildIds }
    })
    const card = getCard(res.board, res.result.cardId)
    return {
      view: this.#view(res.board, res),
      card: structuredClone(card),
      warnings: res.result.warnings,
      completedChildIds: res.result.completedChildIds,
    }
  }

  /**
   * Move one or more cards under the same parent in one atomic mutation.
   * Used by the context-menu "作为子卡加入到…" and "分配子卡" actions.
   */
  async setParent(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'setParent arguments must be an object')
    assertAllowedKeys(args, ['cardIds', 'parentId', 'expectedRevision'], 'setParent request')
    validateExpectedRevisionShape(args.expectedRevision)
    const cardIds = requireCardIds(args.cardIds)
    if (args.parentId !== null && typeof args.parentId !== 'string') fail('INVALID_INPUT', 'parentId must be a card id or null')
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const cards = cardIds.map(id => {
        const card = requireCard(draft, id)
        if (card.archivedAt !== null) fail('CARD_ARCHIVED', `Card ${card.id} is archived; restore it before changing its parent`)
        return card
      })
      if (args.parentId !== null) {
        const parent = requireCard(draft, args.parentId)
        if (parent.archivedAt !== null) fail('DEPENDENCY_CONFLICT', `Parent card ${args.parentId} is archived`)
        if (cardIds.includes(args.parentId)) fail('CYCLE', 'A card cannot be added under itself or under another selected card')
      }
      const updatedIds = []
      const warnings = []
      for (const card of cards) {
        if (card.parentId === args.parentId) continue
        assertParentAvailable(draft, card.id, args.parentId)
        card.parentId = args.parentId
        card.updatedAt = now
        updatedIds.push(card.id)
        warnings.push(...dependencyWarnings(draft, card))
      }
      return { updatedIds, warnings }
    })
    return {
      view: this.#view(res.board, res),
      updatedIds: res.result.updatedIds,
      warnings: res.result.warnings,
    }
  }

  /**
   * Duplicate one or more cards atomically. Copies land at the top of their
   * column; when a parent and its descendants are copied together, the copied
   * hierarchy is preserved. Dependencies stay pointed at the original cards.
   */
  async duplicateCards(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'duplicateCards arguments must be an object')
    assertAllowedKeys(args, ['cardIds', 'expectedRevision'], 'duplicate request')
    validateExpectedRevisionShape(args.expectedRevision)
    const cardIds = requireCardIds(args.cardIds)
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const originals = cardIds.map(id => {
        const card = requireCard(draft, id)
        if (card.archivedAt !== null) fail('CARD_ARCHIVED', `Card ${card.id} is archived and cannot be copied`)
        return card
      })
      const depthOf = (card) => {
        const seen = new Set()
        let depth = 0
        let cursor = card
        while (cursor?.parentId !== null && cursor?.parentId !== undefined && !seen.has(cursor.id)) {
          seen.add(cursor.id)
          cursor = getCard(draft, cursor.parentId)
          depth += 1
        }
        return depth
      }
      const ordered = [...originals].sort((a, b) => depthOf(a) - depthOf(b))
      const existingIds = new Set(draft.cards.map(card => card.id))
      const idMap = new Map()
      const created = []
      for (const original of ordered) {
        const id = generateCardId(existingIds, this.randomInt)
        existingIds.add(id)
        idMap.set(original.id, id)
        const parentId = original.parentId !== null && idMap.has(original.parentId)
          ? idMap.get(original.parentId)
          : original.parentId
        if (parentId !== null) assertParentAvailable(draft, id, parentId)
        const suffix = '（副本）'
        const baseTitle = [...original.title].slice(0, Math.max(1, 200 - [...suffix].length)).join('').trimEnd()
        const copy = {
          ...original,
          id,
          title: `${baseTitle}${suffix}`,
          parentId,
          childIds: [],
          dependsOn: [...original.dependsOn],
          tags: [...(original.tags ?? [])],
          completedAt: original.status === 'done' ? now : null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
          rank: 0,
        }
        draft.cards.push(copy)
        created.push(copy)
      }
      const touchedColumns = new Set(created.map(card => card.status))
      for (const columnId of touchedColumns) {
        const fresh = created.filter(card => card.status === columnId).map(card => card.id)
        const rest = sortActiveInColumn(draft, columnId).filter(card => !fresh.includes(card.id)).map(card => card.id)
        assignRanksInOrder(draft, columnId, [...fresh, ...rest])
      }
      return {
        createdIds: created.map(card => card.id),
        warnings: created.flatMap(card => dependencyWarnings(draft, card)),
      }
    })
    const createdCards = res.result.createdIds.map(id => structuredClone(getCard(res.board, id)))
    return {
      view: this.#view(res.board, res),
      createdIds: res.result.createdIds,
      cards: createdCards,
      warnings: res.result.warnings,
    }
  }

  /**
   * Archive several cards atomically. References between cards in the same
   * selection do not block each other; active cards outside the selection do.
   */
  async archiveCards(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'archiveCards arguments must be an object')
    assertAllowedKeys(args, ['cardIds', 'expectedRevision'], 'batch archive request')
    validateExpectedRevisionShape(args.expectedRevision)
    const cardIds = requireCardIds(args.cardIds)
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const selected = cardIds.map(id => {
        const card = requireCard(draft, id)
        if (card.archivedAt !== null) fail('CARD_ARCHIVED', `Card ${card.id} is already archived`)
        return card
      })
      const selectedSet = new Set(cardIds)
      const active = activeCards(draft)
      const externalChildren = active.filter(card => card.parentId !== null && selectedSet.has(card.parentId) && !selectedSet.has(card.id))
      if (externalChildren.length > 0) {
        fail('ACTIVE_CHILDREN', `Selected cards still have active subcards outside the selection: ${externalChildren.map(card => card.id).join(', ')}`, {
          cardId: selected[0].id,
          children: externalChildren.map(card => ({ id: card.id, title: card.title, status: card.status })),
        })
      }
      const externalReferences = active.filter(card => !selectedSet.has(card.id)
        && (card.parentId !== null && selectedSet.has(card.parentId) || card.dependsOn.some(depId => selectedSet.has(depId))))
      if (externalReferences.length > 0) {
        fail('DEPENDENCY_CONFLICT', `Selected cards are still referenced by: ${externalReferences.map(card => card.id).join(', ')}`, {
          referencedBy: externalReferences.map(card => card.id),
        })
      }
      for (const card of selected) {
        card.archivedAt = now
        card.updatedAt = now
      }
      for (const columnId of new Set(selected.map(card => card.status))) reindexActiveColumn(draft, columnId)
      return { archivedIds: selected.map(card => card.id) }
    })
    return { view: this.#view(res.board, res), archivedIds: res.result.archivedIds }
  }

  async archiveCard(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'archiveCard arguments must be an object')
    assertAllowedKeys(args, ['id', 'archived', 'expectedRevision'], 'archive request')
    validateExpectedRevisionShape(args.expectedRevision)
    if (typeof args.id !== 'string' || args.id.length === 0) fail('INVALID_INPUT', 'id must be a non-empty string')
    if (typeof args.archived !== 'boolean') fail('INVALID_INPUT', 'archived must be a boolean')
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const card = requireCard(draft, args.id)
      if (args.archived) {
        if (card.archivedAt !== null) fail('INVALID_INPUT', `Card ${card.id} is already archived`)
        const children = activeChildren(draft, card.id)
        if (children.length > 0) {
          fail('ACTIVE_CHILDREN', `Card ${card.id} still has active subcards: ${children.map(child => child.id).join(', ')}`, {
            cardId: card.id,
            children: children.map(child => ({ id: child.id, title: child.title, status: child.status })),
          })
        }
        const referencedBy = activeCards(draft)
          .filter(other => other.id !== card.id && (other.parentId === card.id || other.dependsOn.includes(card.id)))
          .map(other => other.id)
        if (referencedBy.length > 0) {
          fail('DEPENDENCY_CONFLICT', `Card ${card.id} is still referenced by: ${referencedBy.join(', ')}`, {
            cardId: card.id,
            referencedBy,
          })
        }
        card.archivedAt = now
        card.updatedAt = now
        reindexActiveColumn(draft, card.status)
        return { cardId: card.id, warnings: [] }
      }
      if (card.archivedAt === null) fail('INVALID_INPUT', `Card ${card.id} is already active`)
      if (!draft.columns.some(column => column.id === card.status)) {
        fail('INVALID_INPUT', `Card ${card.id} belongs to an archived column; restore the whole column first`)
      }
      const blockers = []
      if (card.parentId !== null) {
        const parent = getCard(draft, card.parentId)
        if (parent === undefined || parent.archivedAt !== null) blockers.push(card.parentId)
      }
      for (const depId of card.dependsOn) {
        const dep = getCard(draft, depId)
        if (dep === undefined || dep.archivedAt !== null) blockers.push(depId)
      }
      if (blockers.length > 0) {
        fail('DEPENDENCY_CONFLICT', `Cannot restore ${card.id}: archived or missing related cards: ${blockers.join(', ')}`, {
          cardId: card.id,
          blockers,
        })
      }
      card.archivedAt = null
      card.updatedAt = now
      const activeInColumn = sortActiveInColumn(draft, card.status).filter(other => other.id !== card.id)
      card.rank = (activeInColumn[0]?.rank ?? RANK_STEP) - RANK_STEP
      return { cardId: card.id, warnings: dependencyWarnings(draft, card) }
    })
    const card = getCard(res.board, res.result.cardId)
    return {
      view: this.#view(res.board, res),
      card: structuredClone(card),
      warnings: res.result.warnings,
    }
  }

  async purgeCard(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'purgeCard arguments must be an object')
    assertAllowedKeys(args, ['id', 'expectedRevision'], 'purge request')
    validateExpectedRevisionShape(args.expectedRevision)
    if (typeof args.id !== 'string' || args.id.length === 0) fail('INVALID_INPUT', 'id must be a non-empty string')
    const workdir = await this.#workdir(sessionId)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const card = requireCard(draft, args.id)
      if (card.archivedAt === null) fail('INVALID_INPUT', `Card ${card.id} must be archived before it can be permanently deleted`)
      const referencedBy = draft.cards
        .filter(other => other.id !== card.id && (other.parentId === card.id || other.dependsOn.includes(card.id)))
        .map(other => other.id)
      if (referencedBy.length > 0) {
        fail('DEPENDENCY_CONFLICT', `Card ${card.id} is still referenced by: ${referencedBy.join(', ')}`, {
          cardId: card.id,
          referencedBy,
        })
      }
      draft.cards = draft.cards.filter(other => other.id !== card.id)
      for (const record of draft.archivedColumns ?? []) {
        record.cardIds = record.cardIds.filter(id => id !== card.id)
      }
      return { removedId: card.id }
    })
    return { view: this.#view(res.board, res), removedId: res.result.removedId }
  }

  /** Insert a new custom column immediately left or right of an existing column. */
  async insertColumn(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'insertColumn arguments must be an object')
    assertAllowedKeys(args, ['nearColumnId', 'side', 'title', 'expectedRevision'], 'insert column request')
    validateExpectedRevisionShape(args.expectedRevision)
    if (typeof args.nearColumnId !== 'string' || args.nearColumnId.length === 0) fail('INVALID_INPUT', 'nearColumnId must be a column id')
    if (args.side !== 'left' && args.side !== 'right') fail('INVALID_INPUT', 'side must be "left" or "right"')
    if (args.title !== undefined && typeof args.title !== 'string') fail('INVALID_INPUT', 'title must be a string')
    const workdir = await this.#workdir(sessionId)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const nearIndex = draft.columns.findIndex(column => column.id === args.nearColumnId)
      if (nearIndex < 0) fail('NOT_FOUND', `Column ${args.nearColumnId} was not found`)
      if (draft.columns.length >= MAX_COLUMNS) fail('INVALID_INPUT', `A board can have at most ${MAX_COLUMNS} columns`)
      let title
      if (args.title === undefined) {
        const existingTitles = new Set(draft.columns.map(column => column.title.toLowerCase()))
        let counter = 1
        do {
          title = counter === 1 ? '新列' : `新列 ${counter}`
          counter += 1
        } while (existingTitles.has(title.toLowerCase()))
      } else {
        title = requireColumnTitle(args.title)
      }
      const existingIds = new Set([
        ...draft.columns.map(column => column.id),
        ...(draft.archivedColumns ?? []).map(record => record.column.id),
      ])
      const usedColors = new Set([
        ...draft.columns.map(item => item.color),
        ...(draft.archivedColumns ?? []).map(record => record.column.color),
      ].filter(Boolean))
      const color = COLUMN_COLOR_PALETTE.find(candidate => !usedColors.has(candidate))
        ?? COLUMN_COLOR_PALETTE[draft.columns.length % COLUMN_COLOR_PALETTE.length]
      const column = { id: generateScopedId('col-', existingIds, this.randomInt), title, color }
      const index = args.side === 'left' ? nearIndex : nearIndex + 1
      draft.columns.splice(index, 0, column)
      return { column: { ...column }, index }
    })
    return { view: this.#view(res.board, res), column: res.result.column, index: res.result.index }
  }

  /** Rename an active column; IDs and cards are untouched. */
  async renameColumn(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'renameColumn arguments must be an object')
    assertAllowedKeys(args, ['id', 'title', 'color', 'expectedRevision'], 'rename column request')
    validateExpectedRevisionShape(args.expectedRevision)
    if (typeof args.id !== 'string' || args.id.length === 0) fail('INVALID_INPUT', 'id must be a column id')
    const hasTitle = hasOwn(args, 'title') && args.title !== undefined
    const hasColor = hasOwn(args, 'color') && args.color !== undefined
    if (!hasTitle && !hasColor) fail('INVALID_INPUT', 'title or color is required')
    if (hasTitle && typeof args.title !== 'string') fail('INVALID_INPUT', 'column title must be a string')
    const workdir = await this.#workdir(sessionId)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      requireColumnId(draft, args.id)
      const column = draft.columns.find(item => item.id === args.id)
      if (hasTitle) column.title = requireColumnTitle(args.title)
      if (hasColor) {
        const color = normalizeColumnColor(args.color)
        if (color === null) delete column.color
        else column.color = color
      }
      return { column: { ...column } }
    })
    return { view: this.#view(res.board, res), column: res.result.column }
  }

  /**
   * Archive a whole column together with every active card in it. The column
   * record keeps their order and IDs so it can later be restored as a unit.
   * Active cards outside the column must not depend on or parent its cards.
   */
  async archiveColumn(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'archiveColumn arguments must be an object')
    assertAllowedKeys(args, ['columnId', 'expectedRevision'], 'archive column request')
    validateExpectedRevisionShape(args.expectedRevision)
    if (typeof args.columnId !== 'string' || args.columnId.length === 0) fail('INVALID_INPUT', 'columnId must be a column id')
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const columnIndex = draft.columns.findIndex(column => column.id === args.columnId)
      if (columnIndex < 0) fail('NOT_FOUND', `Column ${args.columnId} was not found`)
      if (draft.columns.length <= 1) fail('INVALID_INPUT', 'The last remaining column cannot be archived')
      const column = draft.columns[columnIndex]
      const active = activeCards(draft)
      const selected = active.filter(card => card.status === column.id)
      const selectedSet = new Set(selected.map(card => card.id))
      const externalChildren = active.filter(card => card.parentId !== null && selectedSet.has(card.parentId) && !selectedSet.has(card.id))
      if (externalChildren.length > 0) {
        fail('ACTIVE_CHILDREN', `Column ${column.title} still has active subcards in other columns: ${externalChildren.map(card => card.id).join(', ')}`, {
          cardId: column.id,
          children: externalChildren.map(card => ({ id: card.id, title: card.title, status: card.status })),
        })
      }
      const externalReferences = active.filter(card => !selectedSet.has(card.id)
        && ((card.parentId !== null && selectedSet.has(card.parentId)) || card.dependsOn.some(depId => selectedSet.has(depId))))
      if (externalReferences.length > 0) {
        fail('DEPENDENCY_CONFLICT', `Column ${column.title} is still referenced by cards in other columns: ${externalReferences.map(card => card.id).join(', ')}`, {
          referencedBy: externalReferences.map(card => card.id),
        })
      }
      for (const card of selected) {
        card.archivedAt = now
        card.updatedAt = now
      }
      draft.columns.splice(columnIndex, 1)
      const archiveId = generateScopedId('ac-', new Set((draft.archivedColumns ?? []).map(record => record.id)), this.randomInt)
      const record = {
        id: archiveId,
        column: { ...column },
        index: columnIndex,
        archivedAt: now,
        cardIds: selected.map(card => card.id),
      }
      draft.archivedColumns = [...(draft.archivedColumns ?? []), record]
      return { archiveId, column: { ...column }, archivedCardIds: [...record.cardIds] }
    })
    return {
      view: this.#view(res.board, res),
      archiveId: res.result.archiveId,
      column: res.result.column,
      archivedCardIds: res.result.archivedCardIds,
    }
  }

  /** Restore an archived column, its position and all cards archived with it. */
  async restoreColumn(sessionId, args) {
    if (!isPlainObject(args)) fail('INVALID_INPUT', 'restoreColumn arguments must be an object')
    assertAllowedKeys(args, ['archiveId', 'expectedRevision'], 'restore column request')
    validateExpectedRevisionShape(args.expectedRevision)
    if (typeof args.archiveId !== 'string' || args.archiveId.length === 0) fail('INVALID_INPUT', 'archiveId must be a string')
    const workdir = await this.#workdir(sessionId)
    const now = nowIso(this.clock)
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token)
      const records = draft.archivedColumns ?? []
      const recordIndex = records.findIndex(record => record.id === args.archiveId)
      if (recordIndex < 0) fail('NOT_FOUND', `Archived column ${args.archiveId} was not found`)
      const record = records[recordIndex]
      if (draft.columns.length >= MAX_COLUMNS) fail('INVALID_INPUT', `A board can have at most ${MAX_COLUMNS} columns`)
      if (draft.columns.some(column => column.id === record.column.id)) fail('INVALID_INPUT', `Column id ${record.column.id} already exists`)
      const restoredCards = record.cardIds.map(id => getCard(draft, id)).filter(Boolean)
      const restoreSet = new Set(restoredCards.map(card => card.id))
      const blockers = []
      for (const card of restoredCards) {
        if (card.parentId !== null && !restoreSet.has(card.parentId)) {
          const parent = getCard(draft, card.parentId)
          if (parent === undefined || parent.archivedAt !== null) blockers.push(card.parentId)
        }
        for (const depId of card.dependsOn) {
          if (restoreSet.has(depId)) continue
          const dependency = getCard(draft, depId)
          if (dependency === undefined || dependency.archivedAt !== null) blockers.push(depId)
        }
      }
      if (blockers.length > 0) {
        const uniqueBlockers = [...new Set(blockers)]
        fail('DEPENDENCY_CONFLICT', `Cannot restore column ${record.column.title}: archived or missing related cards: ${uniqueBlockers.join(', ')}`, { blockers: uniqueBlockers })
      }
      const insertIndex = Math.max(0, Math.min(record.index, draft.columns.length))
      draft.columns.splice(insertIndex, 0, { ...record.column })
      draft.archivedColumns = records.filter((_, index) => index !== recordIndex)
      const ordered = [...restoredCards].sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
      for (const card of ordered) {
        card.archivedAt = null
        card.updatedAt = now
      }
      assignRanksInOrder(draft, record.column.id, ordered.map(card => card.id))
      return { column: { ...record.column }, restoredCardIds: ordered.map(card => card.id) }
    })
    return {
      view: this.#view(res.board, res),
      column: res.result.column,
      restoredCardIds: res.result.restoredCardIds,
    }
  }
}
