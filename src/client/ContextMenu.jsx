import { h, Fragment, useMemo, useState } from './react-shim.js'
import { priorityClass } from './CardDrawer.jsx'

function compareCards(columns) {
  const order = new Map(columns.map((column, index) => [column.id, index]))
  return (a, b) => (order.get(a.status) ?? 99) - (order.get(b.status) ?? 99) || a.rank - b.rank || a.id.localeCompare(b.id)
}

function collectDescendants(cards, rootIds) {
  const result = new Set()
  const stack = [...rootIds]
  while (stack.length > 0) {
    const id = stack.pop()
    for (const card of cards) {
      if (card.parentId === id && !result.has(card.id)) {
        result.add(card.id)
        stack.push(card.id)
      }
    }
  }
  return result
}

function collectAncestors(cards, id) {
  const byId = new Map(cards.map(card => [card.id, card]))
  const result = new Set()
  let cursor = byId.get(id)
  while (cursor?.parentId !== null && cursor?.parentId !== undefined) {
    if (result.has(cursor.parentId)) break
    result.add(cursor.parentId)
    cursor = byId.get(cursor.parentId)
  }
  return result
}

export function BoardContextMenu({
  menu, cards, columns, busy, onClose, onNewCard, onJoinParent, onAssignChildren, onDuplicate, onDelete,
  onInsertColumn, onDeleteColumn, onQuote,
}) {
  const [mode, setMode] = useState('root')
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState([])
  const compare = useMemo(() => compareCards(columns), [columns])
  const activeCards = useMemo(() => cards.filter(card => card.archivedAt === null).sort(compare), [cards, compare])
  const selected = useMemo(() => (menu.cardIds ?? []).map(id => cards.find(card => card.id === id)).filter(Boolean), [cards, menu.cardIds])
  const single = menu.kind === 'cards' && (menu.cardIds?.length ?? 0) === 1

  const parentCandidates = useMemo(() => {
    if (menu.kind !== 'cards') return []
    const ids = menu.cardIds ?? []
    const excluded = new Set([...ids, ...collectDescendants(cards, ids)])
    const candidates = activeCards.filter(card => !excluded.has(card.id))
    const unchangedParent = selected.length > 0 && selected.every(card => card.parentId === selected[0].parentId)
      ? selected[0].parentId
      : null
    return candidates.filter(card => card.id !== unchangedParent)
  }, [activeCards, cards, menu, selected])

  const childCandidates = useMemo(() => {
    if (menu.kind !== 'cards' || !single || selected.length === 0) return []
    const main = selected[0]
    const ancestors = collectAncestors(cards, main.id)
    const existingChildren = new Set(cards.filter(card => card.parentId === main.id).map(card => card.id))
    return activeCards.filter(card => card.id !== main.id && !ancestors.has(card.id) && !existingChildren.has(card.id))
  }, [activeCards, cards, menu, selected, single])

  const normalizedQuery = query.trim().toLowerCase()
  const filterCandidate = (card) => normalizedQuery === ''
    || card.title.toLowerCase().includes(normalizedQuery)
    || card.id.toLowerCase().includes(normalizedQuery)
  const visibleParents = parentCandidates.filter(filterCandidate)
  const visibleChildren = childCandidates.filter(filterCandidate)
  const columnTitle = id => columns.find(column => column.id === id)?.title ?? id
  const targetColumn = columns.find(column => column.id === menu.columnId) ?? columns[0]

  function switchMode(next) {
    setMode(next)
    setQuery('')
    setPicked([])
  }

  function togglePicked(id) {
    setPicked(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id])
  }

  let body
  if (menu.kind === 'blank') {
    body = (
      <>
        <button type="button" className="kb-menu-item" role="menuitem" disabled={busy || targetColumn === undefined}
          onClick={() => onNewCard(targetColumn?.id ?? '')}>
          <span className="kb-menu-icon" aria-hidden="true">＋</span>
          <span>新建卡片</span>
          <span className="kb-menu-hint">{targetColumn?.title ?? ''}</span>
        </button>
        <div className="kb-menu-divider" role="separator" />
        <button type="button" className="kb-menu-item" role="menuitem" disabled={busy || targetColumn === undefined}
          onClick={() => onInsertColumn('right', targetColumn.id)}>
          <span className="kb-menu-icon" aria-hidden="true">→</span>
          <span>往右插入一列</span>
        </button>
        <button type="button" className="kb-menu-item" role="menuitem" disabled={busy || targetColumn === undefined}
          onClick={() => onInsertColumn('left', targetColumn.id)}>
          <span className="kb-menu-icon" aria-hidden="true">←</span>
          <span>往左插入一列</span>
        </button>
        <button type="button" className="kb-menu-item is-danger" role="menuitem"
          disabled={busy || targetColumn === undefined || columns.length <= 1}
          title={columns.length <= 1 ? '至少保留一列，最后一列不能删除' : `归档整列「${targetColumn?.title ?? ''}」及其中卡片`}
          onClick={() => onDeleteColumn(targetColumn.id)}>
          <span className="kb-menu-icon" aria-hidden="true">×</span>
          <span>删除列</span>
          <span className="kb-menu-hint">{targetColumn?.title ?? ''}</span>
        </button>
      </>
    )
  } else if (mode === 'root') {
    body = (
      <>
        <div className="kb-menu-head">
          <span className="kb-menu-title">{single ? '卡片操作' : `已选 ${menu.cardIds.length} 张卡片`}</span>
          <span className="kb-menu-sub">{selected[0]?.title ?? ''}</span>
        </div>
        <button type="button" className="kb-menu-item" role="menuitem" disabled={busy} onClick={() => onQuote(menu.cardIds)}>
          <span className="kb-menu-icon" aria-hidden="true">❝</span>
          <span>引用到聊天</span>
        </button>
        <button type="button" className="kb-menu-item" role="menuitem" disabled={busy} onClick={() => switchMode('parent')}>
          <span className="kb-menu-icon" aria-hidden="true">↳</span>
          <span>作为子卡加入到…</span>
        </button>
        {single && (
          <button type="button" className="kb-menu-item" role="menuitem" disabled={busy} onClick={() => switchMode('child')}>
            <span className="kb-menu-icon" aria-hidden="true">＋</span>
            <span>分配子卡…</span>
          </button>
        )}
        <button type="button" className="kb-menu-item" role="menuitem" disabled={busy} onClick={() => onDuplicate(menu.cardIds)}>
          <span className="kb-menu-icon" aria-hidden="true">⧉</span>
          <span>{single ? '复制' : `复制 ${menu.cardIds.length} 张`}</span>
        </button>
        <div className="kb-menu-divider" role="separator" />
        <button type="button" className="kb-menu-item is-danger" role="menuitem" disabled={busy} onClick={() => onDelete(menu.cardIds)}>
          <span className="kb-menu-icon" aria-hidden="true">×</span>
          <span>{single ? '删除' : `删除 ${menu.cardIds.length} 张`}</span>
        </button>
      </>
    )
  } else if (mode === 'parent') {
    body = (
      <>
        <div className="kb-menu-head kb-menu-head-picker">
          <button type="button" className="kb-menu-back" aria-label="返回卡片菜单" title="返回" onClick={() => switchMode('root')}>‹</button>
          <div className="kb-menu-heading">
            <span className="kb-menu-title">选择父卡</span>
            <span className="kb-menu-sub">将 {menu.cardIds.length} 张卡加入其下</span>
          </div>
        </div>
        <input className="kb-input kb-menu-search" type="search" value={query} autoFocus placeholder="搜索标题或 ID…"
          aria-label="搜索父卡" onChange={event => setQuery(event.target.value)} />
        <div className="kb-menu-list">
          {visibleParents.length === 0 && <div className="kb-menu-empty">{parentCandidates.length === 0 ? '没有可选的父卡' : '没有匹配的卡片'}</div>}
          {visibleParents.map(card => (
            <button key={card.id} type="button" className="kb-menu-option" role="menuitem" disabled={busy} onClick={() => onJoinParent(menu.cardIds, card.id)}>
              <span className={`kb-prio kb-prio-${priorityClass(card.priority)}`}>P{card.priority}</span>
              <span className="kb-menu-option-main">
                <span className="kb-menu-option-title">{card.title}</span>
                <span className="kb-menu-option-meta">{columnTitle(card.status)} · {card.id}</span>
              </span>
            </button>
          ))}
        </div>
      </>
    )
  } else {
    body = (
      <>
        <div className="kb-menu-head kb-menu-head-picker">
          <button type="button" className="kb-menu-back" aria-label="返回卡片菜单" title="返回" onClick={() => switchMode('root')}>‹</button>
          <div className="kb-menu-heading">
            <span className="kb-menu-title">分配子卡</span>
            <span className="kb-menu-sub">分配到「{selected[0]?.title ?? ''}」下</span>
          </div>
        </div>
        <input className="kb-input kb-menu-search" type="search" value={query} autoFocus placeholder="搜索标题或 ID…"
          aria-label="搜索子卡" onChange={event => setQuery(event.target.value)} />
        <div className="kb-menu-list">
          {visibleChildren.length === 0 && <div className="kb-menu-empty">{childCandidates.length === 0 ? '没有可分配的子卡' : '没有匹配的卡片'}</div>}
          {visibleChildren.map(card => {
            const checked = picked.includes(card.id)
            return (
              <button key={card.id} type="button" className={`kb-menu-option kb-menu-check ${checked ? 'is-checked' : ''}`} role="menuitemcheckbox" aria-checked={checked}
                disabled={busy} onClick={() => togglePicked(card.id)}>
                <span className="kb-menu-checkbox" aria-hidden="true">{checked ? '✓' : ''}</span>
                <span className="kb-menu-option-main">
                  <span className="kb-menu-option-title">{card.title}</span>
                  <span className="kb-menu-option-meta">{columnTitle(card.status)} · {card.parentId === null ? '顶层' : `当前父卡 ${card.parentId}`} · {card.id}</span>
                </span>
              </button>
            )
          })}
        </div>
        <div className="kb-menu-footer">
          <button type="button" className="kb-btn kb-btn-primary kb-btn-small" disabled={busy || picked.length === 0}
            onClick={() => onAssignChildren(menu.cardIds[0], picked)}>
            {busy ? '处理中…' : `分配所选（${picked.length}）`}
          </button>
        </div>
      </>
    )
  }

  return (
    <div className="kb-menu" role="menu" aria-label="卡片右键菜单" style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
      onPointerDown={event => event.stopPropagation()}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}>
      {body}
    </div>
  )
}
