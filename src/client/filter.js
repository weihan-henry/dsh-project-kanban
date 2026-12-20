export const COMPARATOR_OPTIONS = [
  { value: 'lt', label: '<' },
  { value: 'gt', label: '>' },
  { value: 'eq', label: '=' },
]

export const FILTER_OPERATOR_LABELS = { '': '不限', gt: '>', lt: '<', eq: '=' }

export function createEmptyFilters() {
  return {
    tag: '',
    title: '',
    startOp: 'lt',
    startDate: '',
    endOp: 'lt',
    endDate: '',
    priorityOp: 'lt',
    priority: '',
  }
}

export function clearFilters() {
  return createEmptyFilters()
}

function isIsoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
}

function parsePriority(value) {
  const raw = typeof value === 'number' ? String(value) : String(value ?? '').trim()
  if (!/^\d+$/.test(raw)) return null
  const number = Number(raw)
  return number >= 0 && number <= 100 ? number : null
}

function compare(op, left, right) {
  if (left === null || left === undefined) return false
  if (op === 'gt') return left > right
  if (op === 'lt') return left < right
  if (op === 'eq') return left === right
  return true
}

export function normalizeFilterTag(value) {
  return String(value ?? '').trim().replace(/^#+/, '').trim().toLowerCase()
}

/** Active criteria in display order; incomplete/out-of-range inputs are ignored. */
export function activeFilterCriteria(filters) {
  const criteria = []
  if (filters === null || typeof filters !== 'object') return criteria
  const tag = normalizeFilterTag(filters.tag)
  if (tag !== '') criteria.push({ kind: 'tag', value: tag })
  const title = String(filters.title ?? '').trim()
  if (title !== '') criteria.push({ kind: 'title', value: title })
  if (['gt', 'lt', 'eq'].includes(filters.startOp) && isIsoDate(filters.startDate)) {
    criteria.push({ kind: 'startDate', op: filters.startOp, value: filters.startDate })
  }
  if (['gt', 'lt', 'eq'].includes(filters.endOp) && isIsoDate(filters.endDate)) {
    criteria.push({ kind: 'endDate', op: filters.endOp, value: filters.endDate })
  }
  const priority = parsePriority(filters.priority)
  if (['gt', 'lt', 'eq'].includes(filters.priorityOp) && priority !== null) {
    criteria.push({ kind: 'priority', op: filters.priorityOp, value: priority })
  }
  return criteria
}

export function countActiveFilters(filters) {
  return activeFilterCriteria(filters).length
}

export function matchesBoardFilter(card, filters) {
  const criteria = activeFilterCriteria(filters)
  if (criteria.length === 0) return true
  const tags = Array.isArray(card?.tags) ? card.tags : []
  for (const criterion of criteria) {
    if (criterion.kind === 'tag') {
      if (!tags.some(tag => normalizeFilterTag(tag) === criterion.value)) return false
    } else if (criterion.kind === 'title') {
      const title = typeof card?.title === 'string' ? card.title : ''
      if (!title.toLowerCase().includes(criterion.value.toLowerCase())) return false
    } else if (criterion.kind === 'startDate') {
      if (!compare(criterion.op, card?.startDate ?? null, criterion.value)) return false
    } else if (criterion.kind === 'endDate') {
      if (!compare(criterion.op, card?.endDate ?? null, criterion.value)) return false
    } else if (criterion.kind === 'priority') {
      if (!compare(criterion.op, typeof card?.priority === 'number' ? card.priority : null, criterion.value)) return false
    }
  }
  return true
}

function describeCriterion(criterion) {
  const op = criterion.op === undefined ? '' : ` ${FILTER_OPERATOR_LABELS[criterion.op]}`
  if (criterion.kind === 'tag') return `标签：${criterion.value}`
  if (criterion.kind === 'title') return `标题含：${criterion.value}`
  if (criterion.kind === 'startDate') return `开始日期${op} ${criterion.value}`
  if (criterion.kind === 'endDate') return `结束日期${op} ${criterion.value}`
  if (criterion.kind === 'priority') return `优先级${op} ${criterion.value}`
  return ''
}

export function describeFilters(filters) {
  return activeFilterCriteria(filters).map(describeCriterion)
}

/** True when the optional priority input is filled but not an integer 0–100. */
export function hasIncompleteFilters(filters) {
  const priorityText = String(filters?.priority ?? '').trim()
  if (['gt', 'lt', 'eq'].includes(filters?.priorityOp) && priorityText !== '' && parsePriority(filters.priority) === null) return true
  return false
}
