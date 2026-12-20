function todayLocal() {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function statusLabel(view, status) {
  return view.columns.find(column => column.id === status)?.title ?? status
}

function relationParts(card, view, activeChildrenByParent) {
  const partsMarkdown = []
  const partsPlain = []
  const today = todayLocal()
  if (card.archivedAt === null && card.status !== 'done' && card.endDate !== null) {
    if (card.endDate < today) {
      partsMarkdown.push(`截止 ${card.endDate}（已逾期）`)
      partsPlain.push(`截止 ${card.endDate}（已逾期）`)
    } else {
      partsMarkdown.push(`截止 ${card.endDate}`)
      partsPlain.push(`截止 ${card.endDate}`)
    }
  }
  if (card.parentId !== null) {
    partsMarkdown.push(`父卡 \`${card.parentId}\``)
    partsPlain.push(`父卡 ${card.parentId}`)
  }
  const children = activeChildrenByParent.get(card.id) ?? []
  if (children.length > 0) {
    const done = children.filter(child => child.status === 'done').length
    partsMarkdown.push(`子卡 ${done}/${children.length}`)
    partsPlain.push(`子卡 ${done}/${children.length}`)
  }
  const waitingMarkdown = []
  const waitingPlain = []
  for (const depId of card.dependsOn ?? []) {
    const dep = view.cards.find(item => item.id === depId)
    if (dep === undefined) {
      waitingMarkdown.push(`等待 \`${depId}\`（已失效）`)
      waitingPlain.push(`等待 ${depId}（已失效）`)
    } else if (dep.status !== 'done') {
      waitingMarkdown.push(`等待 \`${depId}\`（${statusLabel(view, dep.status)}）`)
      waitingPlain.push(`等待 ${depId}（${statusLabel(view, dep.status)}）`)
    }
  }
  if (waitingMarkdown.length > 0) {
    partsMarkdown.push(waitingMarkdown.join('、'))
    partsPlain.push(waitingPlain.join('、'))
  }
  return { partsMarkdown, partsPlain }
}

/**
 * Build the single aggregated quote inserted for a selection. The returned
 * `text` is raw quoted content: DSH's SessionInput.insertQuote wraps it in a
 * Markdown blockquote when the message is serialized.
 */
export function buildKanbanQuote(view, selectedIds) {
  const wanted = new Set(selectedIds)
  const columnOrder = new Map(view.columns.map((column, index) => [column.id, index]))
  const activeChildrenByParent = new Map()
  for (const card of view.cards) {
    if (card.archivedAt !== null || card.parentId === null) continue
    const list = activeChildrenByParent.get(card.parentId) ?? []
    list.push(card)
    activeChildrenByParent.set(card.parentId, list)
  }
  const cards = view.cards
    .filter(card => card.archivedAt === null && wanted.has(card.id))
    .sort((a, b) => (columnOrder.get(a.status) ?? 99) - (columnOrder.get(b.status) ?? 99)
      || a.rank - b.rank || a.id.localeCompare(b.id))
  const mdLines = []
  const plainLines = []
  for (const card of cards) {
    const status = `${card.status}（${statusLabel(view, card.status)}）`
    const { partsMarkdown, partsPlain } = relationParts(card, view, activeChildrenByParent)
    let md = `- \`${card.id}\` **[P${card.priority}] ${card.title}** — \`${status}\``
    let plain = `- [P${card.priority}] ${card.title}（${card.id}）— ${status}`
    if (partsMarkdown.length > 0) {
      md += `；${partsMarkdown.join('；')}`
      plain += `；${partsPlain.join('；')}`
    }
    mdLines.push(md)
    plainLines.push(plain)
  }
  if (cards.length === 0) return null
  const header = `**看板引用** · 工作目录 \`${view.workdirName}\` · ${cards.length} 张卡`
  return {
    count: cards.length,
    text: `${header}\n${mdLines.join('\n')}`,
    summary: {
      label: '看板引用',
      title: `${cards.length} 张卡 · ${view.workdirName}`,
      detail: '按看板顺序排列',
      body: plainLines.join('\n'),
    },
  }
}

export function composerOf(ctx, sessionId) {
  try {
    const get = typeof ctx?.get === 'function' ? ctx.get.bind(ctx) : null
    const sessions = get?.('sessions') ?? ctx?.sessions
    const scope = sessions?.scope?.(sessionId)
    if (scope === undefined) return null
    const conversation = get?.('conversation') ?? ctx?.conversation
    const input = conversation?.input?.for?.(scope)
    if (input === null || typeof input !== 'object') return null
    return input
  } catch {
    return null
  }
}

/**
 * Insert the quote through the public SessionInput facade. Never falls back to
 * setDraft or raw text: a failed insert preserves the caller's selection.
 */
export function insertKanbanQuote(ctx, sessionId, quote) {
  const input = composerOf(ctx, sessionId)
  if (input === null || typeof input.insertQuote !== 'function') return { ok: false, reason: 'unavailable' }
  try {
    const ok = input.insertQuote(quote.text, quote.summary)
    return ok ? { ok: true } : { ok: false, reason: 'busy' }
  } catch {
    return { ok: false, reason: 'error' }
  }
}
