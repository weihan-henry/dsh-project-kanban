import { h, Fragment, useState, useEffect, useLayoutEffect, useMemo, useRef } from './react-shim.js'
import cssText from './styles.css'
import { COLUMN_COLOR_PALETTE, DEFAULT_COLUMN_COLOR_OPTIONS } from '../shared/constants.js'
import { kanbanApi } from './api.js'
import { BoardContextMenu } from './ContextMenu.jsx'
import { BoardFilterPanel } from './BoardFilterPanel.jsx'
import { placeQuoteBubble } from './bubble.js'
import { errorText } from './errors.js'
import { countActiveFilters, createEmptyFilters, describeFilters, matchesBoardFilter } from './filter.js'
import { useFocusTrap } from './focus.js'
import { buildKanbanQuote, insertKanbanQuote } from './quote.js'
import { CardDrawer, priorityClass } from './CardDrawer.jsx'

function localToday() {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function BoardIcon({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="2.5" y="3" width="4.2" height="14" rx="1.3" fill="currentColor" opacity=".95" />
      <rect x="7.9" y="3" width="4.2" height="14" rx="1.3" fill="currentColor" opacity=".68" />
      <rect x="13.3" y="3" width="4.2" height="14" rx="1.3" fill="currentColor" opacity=".42" />
    </svg>
  )
}

function QuoteIcon({ size = 15 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.6 8.2c0-2.2 1.1-3.8 3.2-4.7l.5 1.1c-1.1.6-1.7 1.4-1.8 2.5h1.9v3.6H2.6V8.2Zm6.1 0c0-2.2 1.1-3.8 3.2-4.7l.5 1.1c-1.1.6-1.7 1.4-1.8 2.5h1.9v3.6H8.7V8.2Z" fill="currentColor" />
    </svg>
  )
}

function sortByRank(cards) {
  return [...cards].sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
}

const DEFAULT_COLUMN_IDS = ['todo', 'doing', 'review', 'done', 'backlog']
const CUSTOM_COLUMN_COLORS = COLUMN_COLOR_PALETTE
const COLUMN_COLOR_OPTIONS = [
  ...COLUMN_COLOR_PALETTE.map(value => ({ value, label: value, css: value })),
  ...DEFAULT_COLUMN_COLOR_OPTIONS.map(option => ({ value: option.value, label: option.label, css: option.css })),
]

function defaultColorForColumn(columnId) {
  return DEFAULT_COLUMN_COLOR_OPTIONS.find(option => option.value === `default:${columnId}`)?.value ?? null
}

function resolveColumnColor(color) {
  if (typeof color !== 'string' || color === '') return undefined
  if (color.startsWith('default:')) return DEFAULT_COLUMN_COLOR_OPTIONS.find(option => option.value === color)?.css
  return color
}

function columnAccentStyle(columnId, columns) {
  const column = columns.find(item => item.id === columnId)
  const resolved = resolveColumnColor(column?.color)
  if (resolved) return { '--kb-col': resolved }
  if (DEFAULT_COLUMN_IDS.includes(columnId)) return undefined
  const customColumns = columns.filter(column => !DEFAULT_COLUMN_IDS.includes(column.id))
  const index = customColumns.findIndex(column => column.id === columnId)
  if (index < 0) return undefined
  return { '--kb-col': CUSTOM_COLUMN_COLORS[index % CUSTOM_COLUMN_COLORS.length] }
}

function archivedColumnAccentStyle(column, columns) {
  const resolved = resolveColumnColor(column?.color)
  if (resolved) return { '--kb-col': resolved }
  if (DEFAULT_COLUMN_IDS.includes(column?.id)) return { '--kb-col': `var(--kb-${column.id})` }
  return columnAccentStyle(column?.id, columns)
}

function validateInitialDrawer(mode, view, cardId) {
  if (view === null || view.invalidFile) return false
  if (mode === 'edit' && !view.cards.some(card => card.id === cardId && card.archivedAt === null)) return false
  return true
}

export function KanbanPane({ appCtx, tabCtx = null, sessionId, active = true }) {
  const [view, setView] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [syncError, setSyncError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [selectedIds, setSelectedIds] = useState([])
  const [drawer, setDrawer] = useState(null)
  const [completionPrompt, setCompletionPrompt] = useState(null)
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [purgeConfirmId, setPurgeConfirmId] = useState(null)
  const [toast, setToast] = useState(null)
  const [marquee, setMarquee] = useState(null)
  const [dropTarget, setDropTarget] = useState(null)
  const [dragCardId, setDragCardId] = useState(null)
  const [contextMenu, setContextMenu] = useState(null)
  const [deletePrompt, setDeletePrompt] = useState(null)
  const [filters, setFilters] = useState(createEmptyFilters)
  const [filterOpen, setFilterOpen] = useState(false)
  const [columnDeletePrompt, setColumnDeletePrompt] = useState(null)
  const [renamingColumn, setRenamingColumn] = useState(null)
  const [quoteBubbleAnchor, setQuoteBubbleAnchor] = useState(null)
  const [quoteBubblePosition, setQuoteBubblePosition] = useState(null)
  const [bubbleResizeTick, setBubbleResizeTick] = useState(0)

  const rootRef = useRef(null)
  const wrapRef = useRef(null)
  const scrollRef = useRef(null)
  const viewRef = useRef(view)
  const selectedRef = useRef(selectedIds)
  const drawerRef = useRef(drawer)
  const busyRef = useRef(busy)
  const sessionRef = useRef(sessionId)
  const activeRef = useRef(active)
  const completionPromptRef = useRef(completionPrompt)
  const refreshRef = useRef(null)
  const dragCardRef = useRef(null)
  const lastDragEndRef = useRef(0)
  const toastTimerRef = useRef(null)
  const toastIdRef = useRef(0)
  const readSeqRef = useRef(0)
  const quoteButtonRef = useRef(null)
  const focusQuoteRef = useRef(false)
  const promptRef = useRef(null)
  const promptCancelRef = useRef(null)
  const deletePromptRef = useRef(deletePrompt)
  const deleteModalRef = useRef(null)
  const deleteCancelRef = useRef(null)
  const menuSeqRef = useRef(0)
  const columnDeleteRef = useRef(columnDeletePrompt)
  const columnDeleteModalRef = useRef(null)
  const columnDeleteCancelRef = useRef(null)
  const selectionBarRef = useRef(null)

  viewRef.current = view
  selectedRef.current = selectedIds
  drawerRef.current = drawer
  busyRef.current = busy
  sessionRef.current = sessionId
  activeRef.current = active
  completionPromptRef.current = completionPrompt
  deletePromptRef.current = deletePrompt
  columnDeleteRef.current = columnDeletePrompt

  function updateSelection(ids) {
    const unique = [...new Set(ids)]
    selectedRef.current = unique
    setSelectedIds(unique)
  }

  function updateDrawer(next) {
    drawerRef.current = next
    setDrawer(next)
  }

  function showToast(text, kind = 'info') {
    const id = ++toastIdRef.current
    setToast({ id, text, kind })
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => {
      setToast(current => current?.id === id ? null : current)
    }, kind === 'error' ? 5600 : kind === 'warning' ? 4600 : 3200)
  }

  function applyView(next) {
    const previous = viewRef.current
    viewRef.current = next
    setView(next)
    const activeIds = new Set(next.cards.filter(card => card.archivedAt === null).map(card => card.id))
    const kept = selectedRef.current.filter(id => activeIds.has(id))
    if (kept.length !== selectedRef.current.length) updateSelection(kept)
    if (drawerRef.current?.mode === 'edit' && !next.cards.some(card => card.id === drawerRef.current.cardId && card.archivedAt === null)) {
      updateDrawer(null)
      showToast('正在编辑的卡片已不存在或已归档，详情已关闭。', 'warning')
    }
    return previous
  }

  async function refreshBoard() {
    const sid = sessionRef.current
    if (!sid) return null
    const seq = ++readSeqRef.current
    try {
      const next = await kanbanApi.getBoard(sid)
      if (sessionRef.current !== sid || seq !== readSeqRef.current) return null
      const previous = viewRef.current
      if (previous === null || previous.revision !== next.revision
        || JSON.stringify(previous.invalidFile ?? null) !== JSON.stringify(next.invalidFile ?? null)) {
        applyView(next)
      }
      setSyncError(null)
      setLoadError(null)
      return next
    } catch (error) {
      if (sessionRef.current !== sid || seq !== readSeqRef.current) return null
      if (viewRef.current === null) {
        setLoadError({ code: error?.code, message: error?.message, details: error?.details })
      } else {
        setSyncError('同步暂时中断，正在重试…')
      }
      return null
    }
  }
  refreshRef.current = refreshBoard

  async function handleMutationError(error, silentCodes = []) {
    if (error?.code === 'REVISION_CONFLICT' || error?.code === 'BOARD_CORRUPT') {
      const next = await refreshRef.current?.()
      if (next !== null && next !== undefined && drawerRef.current !== null) {
        updateDrawer({ ...drawerRef.current, baseRevision: next.revision })
      }
    }
    if (!silentCodes.includes(error?.code)) showToast(errorText(error, viewRef.current?.cards ?? []), 'error')
  }

  async function executeMutation(call, revisionOverride = undefined, options = {}) {
    if (busyRef.current) return { ok: false, error: { code: 'BUSY', message: '上一步操作还在保存，请稍候。' } }
    const sid = sessionRef.current
    const current = viewRef.current
    if (!sid || current === null) {
      return { ok: false, error: { code: 'WORKDIR_UNAVAILABLE', message: '看板尚未加载。' } }
    }
    const revision = revisionOverride !== undefined ? revisionOverride : current.revision
    busyRef.current = true
    setBusy(true)
    // Any poll that started before this write must not apply its older snapshot.
    readSeqRef.current += 1
    try {
      const result = await call(sid, revision)
      if (sessionRef.current !== sid) return { ok: false, error: { code: 'INTERNAL', message: '会话已切换。' } }
      if (result?.view) applyView(result.view)
      return { ok: true, result }
    } catch (error) {
      if (sessionRef.current === sid) await handleMutationError(error, options.silentCodes ?? [])
      return { ok: false, error }
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    let live = true
    updateDrawer(null)
    updateSelection([])
    viewRef.current = null
    setView(null)
    setLoadError(null)
    setSyncError(null)
    setArchivedOpen(false)
    setPurgeConfirmId(null)
    setCompletionPrompt(null)
    setMarquee(null)
    setDropTarget(null)
    setDragCardId(null)
    setContextMenu(null)
    setDeletePrompt(null)
    setColumnDeletePrompt(null)
    setRenamingColumn(null)
    setLoading(true)
    const seq = ++readSeqRef.current
    if (sessionId) {
      kanbanApi.getBoard(sessionId).then(next => {
        if (!live || sessionRef.current !== sessionId || seq !== readSeqRef.current) return
        applyView(next)
        setLoadError(null)
        setLoading(false)
      }).catch(error => {
        if (!live || sessionRef.current !== sessionId || seq !== readSeqRef.current) return
        setLoadError({ code: error?.code, message: error?.message, details: error?.details })
        setLoading(false)
      })
    } else {
      setLoading(false)
    }
    return () => { live = false }
  }, [sessionId])

  useEffect(() => {
    if (!active || !sessionId) return undefined
    if (viewRef.current !== null) void refreshRef.current?.()
    const tick = () => {
      if (!activeRef.current || busyRef.current || completionPromptRef.current !== null) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void refreshRef.current?.()
    }
    const timer = window.setInterval(tick, 1800)
    const onFocus = () => { tick() }
    const onVisibility = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') tick() }
    window.addEventListener('focus', onFocus)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [active, sessionId])

  useEffect(() => {
    if (archivedOpen && view !== null && view.archivedCount === 0 && (view.archivedColumnCount ?? 0) === 0) setArchivedOpen(false)
  }, [archivedOpen, view])

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
  }, [])

  useEffect(() => {
    if (completionPrompt === null) return undefined
    const onKey = (event) => {
      if (event.isComposing === true || event.keyCode === 229) return
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setCompletionPrompt(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [completionPrompt])

  useFocusTrap(promptRef, {
    active: completionPrompt !== null,
    initialFocusRef: promptCancelRef,
  })

  useFocusTrap(deleteModalRef, {
    active: deletePrompt !== null,
    initialFocusRef: deleteCancelRef,
  })

  useFocusTrap(columnDeleteModalRef, {
    active: columnDeletePrompt !== null,
    initialFocusRef: columnDeleteCancelRef,
  })

  useEffect(() => {
    if (contextMenu === null) return undefined
    const onPointerDown = (event) => {
      if (!(event.target instanceof Element) || event.target.closest('.kb-menu') === null) setContextMenu(null)
    }
    const onKey = (event) => {
      if (event.isComposing === true || event.keyCode === 229) return
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setContextMenu(null)
    }
    const dismiss = () => setContextMenu(null)
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
    }
  }, [contextMenu])

  useEffect(() => {
    if (!focusQuoteRef.current || selectedIds.length === 0) return
    focusQuoteRef.current = false
    const timer = window.setTimeout(() => {
      try { quoteButtonRef.current?.focus({ preventScroll: true }) } catch { /* best effort */ }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [selectedIds])

  useEffect(() => {
    const editingId = renamingColumn?.id ?? null
    if (editingId === null) return undefined
    const onPointerDown = (event) => {
      if (!(event.target instanceof Element) || event.target.closest('[data-kb-rename-ui]') === null) {
        setRenamingColumn(null)
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [renamingColumn?.id ?? null])

  useEffect(() => {
    if (selectedIds.length === 0 && quoteBubbleAnchor !== null) setQuoteBubbleAnchor(null)
  }, [selectedIds, quoteBubbleAnchor])

  useEffect(() => {
    if (quoteBubbleAnchor === null) return undefined
    const onResize = () => setBubbleResizeTick(tick => tick + 1)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [quoteBubbleAnchor])

  useLayoutEffect(() => {
    if (quoteBubbleAnchor === null) {
      setQuoteBubblePosition(previous => previous === null ? previous : null)
      return
    }
    const root = rootRef.current
    const bar = selectionBarRef.current
    if (root === null || bar === null) return
    const rootRect = root.getBoundingClientRect()
    const width = bar.offsetWidth
    const height = bar.offsetHeight
    if (width === 0 || height === 0) return
    const { left, top } = placeQuoteBubble({
      anchorX: quoteBubbleAnchor.x,
      anchorY: quoteBubbleAnchor.y,
      bubbleWidth: width,
      bubbleHeight: height,
      rootWidth: rootRect.width,
      rootHeight: rootRect.height,
    })
    setQuoteBubblePosition(previous => previous !== null && previous.left === left && previous.top === top ? previous : { left, top })
  }, [quoteBubbleAnchor, selectedIds.length, bubbleResizeTick])

  const columns = view?.columns ?? []
  const cards = view?.cards ?? []
  const activeCards = useMemo(() => cards.filter(card => card.archivedAt === null), [cards])
  const visibleCards = useMemo(() => activeCards.filter(card => matchesBoardFilter(card, filters)), [activeCards, filters])
  const allProjectTags = useMemo(() => {
    const counts = new Map()
    for (const card of cards) {
      for (const raw of card.tags ?? []) {
        const tag = String(raw)
        const key = tag.toLowerCase()
        const entry = counts.get(key) ?? { tag, count: 0 }
        entry.count += 1
        counts.set(key, entry)
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN')).map(entry => entry.tag)
  }, [cards])
  const filterCount = countActiveFilters(filters)
  const filterDescriptions = describeFilters(filters)
  const archivedCards = useMemo(() => cards.filter(card => card.archivedAt !== null), [cards])
  const archivedColumns = useMemo(() => view?.archivedColumns ?? [], [view])
  const archivedColumnCardIds = useMemo(() => new Set(archivedColumns.flatMap(record => record.cardIds)), [archivedColumns])
  const looseArchivedCards = useMemo(() => archivedCards.filter(card => !archivedColumnCardIds.has(card.id)), [archivedCards, archivedColumnCardIds])
  const archivedEntryCount = archivedColumns.length + looseArchivedCards.length
  const cardsById = useMemo(() => new Map(cards.map(card => [card.id, card])), [cards])
  const cardById = (id) => cardsById.get(id)
  const columnOrder = useMemo(() => new Map(columns.map((column, index) => [column.id, index])), [columns])
  const columnCards = useMemo(() => {
    const map = new Map(columns.map(column => [column.id, []]))
    for (const card of visibleCards) map.get(card.status)?.push(card)
    for (const [id, list] of map) map.set(id, sortByRank(list))
    return map
  }, [visibleCards, columns])
  const activeChildrenByParent = useMemo(() => {
    const map = new Map()
    for (const card of activeCards) {
      if (card.parentId === null) continue
      const list = map.get(card.parentId) ?? []
      list.push(card)
      map.set(card.parentId, list)
    }
    return map
  }, [activeCards])
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const drawerCard = drawer?.mode === 'edit' ? cardById(drawer.cardId) : undefined
  const corrupt = view?.invalidFile !== undefined && view?.invalidFile !== null
  const today = localToday()

  useEffect(() => {
    const visibleIds = new Set(visibleCards.map(card => card.id))
    const current = selectedRef.current
    const next = current.filter(id => visibleIds.has(id))
    if (next.length !== current.length) updateSelection(next)
  }, [visibleCards])

  function clearBoardFilters() {
    setFilters(createEmptyFilters())
  }

  function toggleSelect(cardId, viaKeyboard = false) {
    const current = selectedRef.current
    const adding = !current.includes(cardId)
    updateSelection(adding ? [...current, cardId] : current.filter(id => id !== cardId))
    if (viaKeyboard && adding) focusQuoteRef.current = true
  }

  function clearSelection() {
    updateSelection([])
  }

  function openCreate(status = 'todo', parentId = null) {
    const current = viewRef.current
    if (current === null || current.invalidFile) {
      showToast('看板文件有误，暂时不能新建卡片。', 'error')
      return
    }
    setCompletionPrompt(null)
    setPurgeConfirmId(null)
    const nextStatus = current.columns.some(column => column.id === status) ? status : current.columns[0]?.id ?? status
    updateDrawer({
      mode: 'create',
      initial: { status: nextStatus, parentId },
      baseRevision: current.revision,
      nonce: Date.now(),
    })
  }

  function openEdit(cardId) {
    const current = viewRef.current
    if (current === null || current.invalidFile || !current.cards.some(card => card.id === cardId && card.archivedAt === null)) {
      showToast(current?.invalidFile ? '看板文件有误，暂时不能编辑。' : '卡片不存在或已归档。', 'error')
      return
    }
    setCompletionPrompt(null)
    setPurgeConfirmId(null)
    updateDrawer({ mode: 'edit', cardId, baseRevision: current.revision, nonce: Date.now() })
  }

  async function saveDrawer(payload) {
    const activeDrawer = drawerRef.current
    if (activeDrawer === null) return { ok: false, error: { code: 'NOT_FOUND', message: '卡片详情已关闭。' } }
    const result = await executeMutation(
      (sid, revision) => activeDrawer.mode === 'create'
        ? kanbanApi.createCard(sid, payload, revision)
        : kanbanApi.updateCard(sid, activeDrawer.cardId, payload, revision),
      activeDrawer.baseRevision,
    )
    if (result.ok) {
      const id = activeDrawer.cardId ?? result.result.card?.id ?? ''
      const warnings = result.result.warnings ?? []
      updateDrawer(null)
      if (warnings.length > 0) showToast(`已保存 ${id}；仍有 ${warnings.length} 项前置依赖未完成`, 'warning')
      else showToast(activeDrawer.mode === 'create' ? `已创建卡片 ${id}` : `已保存 ${id}`, 'success')
    }
    return result
  }

  async function requestMove(cardId, status, position = 'top') {
    const card = viewRef.current?.cards.find(item => item.id === cardId)
    if (card === undefined) return { ok: false, error: { code: 'NOT_FOUND', message: '卡片不存在。' } }
    const result = await executeMutation(
      (sid, revision) => kanbanApi.moveCard(sid, cardId, status, position, false, revision),
      undefined,
      { silentCodes: ['ACTIVE_CHILDREN'] },
    )
    if (result.ok) {
      if (drawerRef.current?.mode === 'edit' && drawerRef.current.cardId === cardId) {
        updateDrawer({ ...drawerRef.current, baseRevision: result.result.view.revision })
      }
      const completed = result.result.completedChildIds?.length ?? 0
      const warnings = result.result.warnings ?? []
      if (completed > 0) showToast(`已移动，并一并完成 ${completed} 张子卡`, 'success')
      else if (warnings.length > 0) showToast(`已移动；仍有 ${warnings.length} 项前置依赖未完成`, 'warning')
      return result
    }
    if (result.error?.code === 'ACTIVE_CHILDREN') {
      setCompletionPrompt({
        cardId,
        status,
        position,
        children: result.error.details?.children ?? [],
      })
    }
    return result
  }

  async function confirmCompletion() {
    const prompt = completionPromptRef.current
    if (prompt === null) return
    const result = await executeMutation((sid, revision) => kanbanApi.moveCard(sid, prompt.cardId, prompt.status, prompt.position, true, revision))
    setCompletionPrompt(null)
    if (result.ok) {
      if (drawerRef.current?.mode === 'edit' && drawerRef.current.cardId === prompt.cardId) {
        updateDrawer({ ...drawerRef.current, baseRevision: result.result.view.revision })
      }
      const completed = result.result.completedChildIds?.length ?? 0
      const warnings = result.result.warnings ?? []
      if (warnings.length > 0) showToast(`已移动并完成 ${completed} 张子卡；仍有 ${warnings.length} 项前置依赖未完成`, 'warning')
      else showToast(`已移动，并一并完成 ${completed} 张子卡`, 'success')
    }
  }

  async function archiveFromDrawer(cardId) {
    const result = await executeMutation((sid, revision) => kanbanApi.archiveCard(sid, cardId, true, revision))
    if (result.ok) {
      updateDrawer(null)
      showToast(`已归档 ${cardId}，可在「已归档」中恢复`, 'success')
    }
    return result
  }

  async function restoreArchived(cardId) {
    const result = await executeMutation((sid, revision) => kanbanApi.archiveCard(sid, cardId, false, revision))
    if (result.ok) {
      setPurgeConfirmId(null)
      showToast(`已恢复 ${cardId}`, 'success')
    }
  }

  async function purgeArchived(cardId) {
    if (purgeConfirmId !== cardId) {
      setPurgeConfirmId(cardId)
      return
    }
    const result = await executeMutation((sid, revision) => kanbanApi.purgeCard(sid, cardId, revision))
    setPurgeConfirmId(null)
    if (result.ok) showToast(`已永久删除 ${cardId}`, 'success')
  }

  function handleQuote() {
    const current = viewRef.current
    const sid = sessionRef.current
    if (current === null || !sid) return
    const quote = buildKanbanQuote(current, selectedRef.current)
    if (quote === null) {
      showToast('请选择至少一张未归档的卡片。', 'warning')
      return
    }
    // BSB hands its own client context to the tab component; using it first
    // follows the same proven path as better-sidebar's own side-chat quote
    // chips. The plugin root context is the fallback for the native tab.
    let result = insertKanbanQuote(tabCtx ?? appCtx, sid, quote)
    if (!result.ok && result.reason === 'unavailable' && tabCtx !== null && tabCtx !== appCtx) {
      result = insertKanbanQuote(appCtx, sid, quote)
    }
    if (result.ok) {
      updateSelection([])
      showToast(`已引用 ${quote.count} 张卡到聊天输入框`, 'success')
    } else if (result.reason === 'busy') {
      showToast('当前对话正在提交或输入框暂时锁定，选择已保留，请稍后再试。', 'warning')
    } else {
      showToast('找不到当前会话的聊天输入框，引用未插入，选择已保留。', 'error')
    }
  }

  function handleRootKeyDown(event) {
    if (event.key !== 'Escape') return
    if (columnDeleteRef.current !== null) {
      setColumnDeletePrompt(null)
      return
    }
    if (deletePromptRef.current !== null) {
      setDeletePrompt(null)
      return
    }
    if (completionPromptRef.current !== null) {
      setCompletionPrompt(null)
      return
    }
    if (drawerRef.current !== null) return
    if (selectedRef.current.length > 0) updateSelection([])
  }

  function handleBoardPointerDown(event) {
    if (event.pointerType === 'touch' || event.button !== 0) return
    if (event.target.closest('[data-kcard-id], button, a, input, select, textarea, [data-kb-no-marquee]')) return
    // Vertical scrollbars inside a column belong to that column, not to the
    // marquee gesture. Clicks outside its client box (classic scrollbar) pass through.
    const innerScroller = event.target.closest?.('.kb-col-cards')
    if (innerScroller !== null && innerScroller !== undefined) {
      const rect = innerScroller.getBoundingClientRect()
      const localX = event.clientX - rect.left - innerScroller.clientLeft
      const localY = event.clientY - rect.top - innerScroller.clientTop
      if (localX >= innerScroller.clientWidth || localY >= innerScroller.clientHeight) return
    }
    const scroller = scrollRef.current
    const wrap = wrapRef.current
    if (scroller === null || wrap === null) return
    const startRect = scroller.getBoundingClientRect()
    if (event.clientY >= startRect.bottom - 16) return // leave the horizontal scrollbar alone
    // A marquee is a pointer gesture, not a text selection. Suppress the
    // browser's native selection before it can highlight column headings or
    // anything else under the drag rectangle.
    event.preventDefault()
    const nativeSelection = typeof window.getSelection === 'function' ? window.getSelection() : null
    if (nativeSelection !== null && nativeSelection.rangeCount > 0) {
      const anchorNode = nativeSelection.anchorNode
      if (anchorNode !== null && rootRef.current?.contains(anchorNode)) nativeSelection.removeAllRanges()
    }
    const startX = event.clientX
    const startY = event.clientY
    const base = (event.ctrlKey || event.metaKey) ? [...selectedRef.current] : []
    let moved = false
    let lastX = startX
    let lastY = startY
    let selectedCount = base.length

    const computeRect = (clientX, clientY) => {
      const wrapRect = wrap.getBoundingClientRect()
      const left = Math.max(0, Math.min(startX, clientX) - wrapRect.left)
      const top = Math.max(0, Math.min(startY, clientY) - wrapRect.top)
      const right = Math.min(wrapRect.width, Math.max(startX, clientX) - wrapRect.left)
      const bottom = Math.min(wrapRect.height, Math.max(startY, clientY) - wrapRect.top)
      return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
    }

    const onMove = (moveEvent) => {
      if (!moved && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5) return
      if (!moved) {
        moved = true
        rootRef.current?.focus({ preventScroll: true })
      }
      lastX = moveEvent.clientX
      lastY = moveEvent.clientY
      const scrollerRect = scroller.getBoundingClientRect()
      if (moveEvent.clientX > scrollerRect.right - 28) scroller.scrollLeft += 14
      else if (moveEvent.clientX < scrollerRect.left + 28) scroller.scrollLeft -= 14
      const rect = computeRect(moveEvent.clientX, moveEvent.clientY)
      setMarquee(rect)
      const wrapRect = wrap.getBoundingClientRect()
      const selectionRect = {
        left: wrapRect.left + rect.left,
        top: wrapRect.top + rect.top,
        right: wrapRect.left + rect.left + rect.width,
        bottom: wrapRect.top + rect.top + rect.height,
      }
      const visibleRect = scroller.getBoundingClientRect()
      const next = new Set(base)
      scroller.querySelectorAll('[data-kcard-id]').forEach(element => {
        const cardRect = element.getBoundingClientRect()
        const visible = Math.min(cardRect.right, visibleRect.right) - Math.max(cardRect.left, visibleRect.left) > 0
          && Math.min(cardRect.bottom, visibleRect.bottom) - Math.max(cardRect.top, visibleRect.top) > 0
        if (visible && cardRect.left < selectionRect.right && cardRect.right > selectionRect.left
          && cardRect.top < selectionRect.bottom && cardRect.bottom > selectionRect.top) {
          next.add(element.getAttribute('data-kcard-id'))
        }
      })
      updateSelection([...next])
      selectedCount = next.size
    }

    const onUp = (upEvent) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      setMarquee(null)
      if (!moved) {
        if (!(upEvent.ctrlKey || upEvent.metaKey)) clearSelection()
        return
      }
      if (upEvent.type !== 'pointerup') return
      if (selectedCount === 0) {
        setQuoteBubbleAnchor(null)
        return
      }
      const rootEl = rootRef.current
      if (rootEl === null) return
      const rootRect = rootEl.getBoundingClientRect()
      const wrapRect = wrap.getBoundingClientRect()
      // The bubble appears next to the corner where the marquee disappeared
      // (the last drag point, clamped to the board viewport).
      const anchorX = Math.max(wrapRect.left, Math.min(lastX, wrapRect.right))
      const anchorY = Math.max(wrapRect.top, Math.min(lastY, wrapRect.bottom))
      setQuoteBubbleAnchor({
        x: Math.max(0, Math.min(anchorX - rootRect.left, rootRect.width)),
        y: Math.max(0, Math.min(anchorY - rootRect.top, rootRect.height)),
      })
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  function handleCardClick(event, card) {
    if (Date.now() - lastDragEndRef.current < 180) return
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      toggleSelect(card.id)
      return
    }
    openEdit(card.id)
  }

  function handleCardKeyDown(event, card) {
    if (event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    if (event.ctrlKey || event.metaKey) toggleSelect(card.id, true)
    else openEdit(card.id)
  }

  function handleCardDragStart(event, card) {
    if (viewRef.current?.invalidFile || busyRef.current) {
      event.preventDefault()
      return
    }
    if (event.target.closest('button, a, input, select, textarea')) {
      event.preventDefault()
      return
    }
    event.dataTransfer.effectAllowed = 'move'
    try { event.dataTransfer.setData('text/plain', card.id) } catch { /* dataTransfer may be read-only in synthetic events */ }
    dragCardRef.current = card.id
    setDragCardId(card.id)
    setDropTarget(null)
  }

  function handleCardDragEnd() {
    dragCardRef.current = null
    lastDragEndRef.current = Date.now()
    setDragCardId(null)
    setDropTarget(null)
  }

  function computeDropInfo(event, columnId, columnElement) {
    const scroller = scrollRef.current
    if (scroller !== null) {
      const rect = scroller.getBoundingClientRect()
      if (event.clientX > rect.right - 40) scroller.scrollLeft += 18
      else if (event.clientX < rect.left + 40) scroller.scrollLeft -= 18
    }
    const nodes = [...columnElement.querySelectorAll(`[data-kcol-cards="${columnId}"] > [data-kcard-id]`)]
      .filter(element => element.getAttribute('data-kcard-id') !== dragCardRef.current)
    let index = 0
    for (const element of nodes) {
      const rect = element.getBoundingClientRect()
      if (event.clientY > rect.top + rect.height / 2) index += 1
      else break
    }
    const position = index === 0
      ? 'top'
      : index >= nodes.length
        ? 'bottom'
        : `before:${nodes[index].getAttribute('data-kcard-id')}`
    return { index, position }
  }

  function handleColumnDragOver(event, columnId) {
    if (dragCardRef.current === null || viewRef.current?.invalidFile) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const info = computeDropInfo(event, columnId, event.currentTarget)
    setDropTarget(previous => previous !== null && previous.columnId === columnId && previous.index === info.index
      ? previous
      : { columnId, index: info.index })
  }

  function handleColumnDrop(event, columnId) {
    if (dragCardRef.current === null) return
    event.preventDefault()
    const cardId = dragCardRef.current
    const info = computeDropInfo(event, columnId, event.currentTarget)
    dragCardRef.current = null
    lastDragEndRef.current = Date.now()
    setDragCardId(null)
    setDropTarget(null)
    void requestMove(cardId, columnId, info.position)
  }

  function restoreBlockersFor(card) {
    const blockers = []
    const current = viewRef.current
    if (current !== null && !current.columns.some(column => column.id === card.status)) {
      const archivedColumn = (current.archivedColumns ?? []).find(record => record.column.id === card.status)
      blockers.push(`所在列「${archivedColumn?.column.title ?? card.status}」`)
    }
    if (card.parentId !== null) {
      const parent = cardsById.get(card.parentId)
      if (parent === undefined || parent.archivedAt !== null) {
        blockers.push(parent === undefined ? `父卡 ${card.parentId}` : `父卡「${parent.title}」(${parent.id})`)
      }
    }
    for (const depId of card.dependsOn) {
      const dep = cardsById.get(depId)
      if (dep === undefined || dep.archivedAt !== null) {
        blockers.push(dep === undefined ? `依赖 ${depId}` : `依赖「${dep.title}」(${dep.id})`)
      }
    }
    return blockers
  }

  function handleBoardContextMenu(event) {
    if (drawerRef.current !== null || completionPromptRef.current !== null || deletePromptRef.current !== null || columnDeleteRef.current !== null) return
    const target = event.target
    const cardElement = target.closest?.('[data-kcard-id]') ?? null
    const current = viewRef.current
    if (current === null) return
    if (cardElement === null && target.closest?.('button, a, input, select, textarea')) return
    event.preventDefault()
    if (current.invalidFile) {
      showToast('看板文件有误，暂时不能执行卡片操作。', 'error')
      return
    }
    if (busyRef.current) return
    const rootRect = rootRef.current?.getBoundingClientRect()
    if (rootRect === undefined) return
    if (cardElement === null) {
      const columnId = target.closest?.('[data-kb-column]')?.getAttribute('data-kb-column') ?? current.columns[0]?.id ?? 'todo'
      const x = Math.max(8, Math.min(event.clientX - rootRect.left, rootRect.width - 236 - 8))
      const y = Math.max(8, Math.min(event.clientY - rootRect.top, rootRect.height - 192))
      setContextMenu({ id: ++menuSeqRef.current, kind: 'blank', columnId, x, y })
      return
    }
    const cardId = cardElement.getAttribute('data-kcard-id')
    const activeIds = new Set(current.cards.filter(card => card.archivedAt === null).map(card => card.id))
    let cardIds
    if (selectedRef.current.includes(cardId)) {
      cardIds = selectedRef.current.filter(id => activeIds.has(id))
    } else {
      cardIds = [cardId]
      updateSelection(cardIds)
    }
    if (cardIds.length === 0) return
    const x = Math.max(8, Math.min(event.clientX - rootRect.left, rootRect.width - 236 - 8))
    const y = Math.max(8, Math.min(event.clientY - rootRect.top, rootRect.height - 286))
    setContextMenu({ id: ++menuSeqRef.current, kind: 'cards', cardIds, x, y })
  }

  function handleMenuNewCard(columnId) {
    setContextMenu(null)
    openCreate(columnId)
  }

  function handleMenuQuote() {
    setContextMenu(null)
    handleQuote()
  }

  async function handleJoinParent(cardIds, parentId) {
    setContextMenu(null)
    const result = await executeMutation((sid, revision) => kanbanApi.setParent(sid, cardIds, parentId, revision))
    if (result.ok) {
      const parent = result.result.view.cards.find(card => card.id === parentId)
      showToast(`已将 ${cardIds.length} 张卡片加入「${parent?.title ?? parentId}」下`, 'success')
    }
  }

  async function handleAssignChildren(parentId, childIds) {
    setContextMenu(null)
    const result = await executeMutation((sid, revision) => kanbanApi.setParent(sid, childIds, parentId, revision))
    if (result.ok) showToast(`已分配 ${childIds.length} 张子卡`, 'success')
  }

  async function handleDuplicateCards(cardIds) {
    setContextMenu(null)
    const result = await executeMutation((sid, revision) => kanbanApi.duplicateCards(sid, cardIds, revision))
    if (result.ok) {
      updateSelection(result.result.createdIds)
      showToast(`已复制 ${result.result.createdIds.length} 张卡片`, 'success')
    }
  }

  function handleDeleteCards(cardIds) {
    setContextMenu(null)
    setDeletePrompt({ cardIds: [...cardIds] })
  }

  async function confirmDeleteCards() {
    const prompt = deletePromptRef.current
    if (prompt === null) return
    const result = await executeMutation((sid, revision) => kanbanApi.archiveCards(sid, prompt.cardIds, revision))
    setDeletePrompt(null)
    if (result.ok) showToast(`已删除 ${result.result.archivedIds.length} 张卡片，可在「已归档」恢复`, 'success')
  }

  function startRenameColumn(column) {
    if (busyRef.current) return
    setRenamingColumn({ id: column.id, title: column.title, color: column.color ?? defaultColorForColumn(column.id) })
  }

  function cancelColumnEdit() {
    if (!busyRef.current) setRenamingColumn(null)
  }

  function previewColumnColor(color) {
    if (busyRef.current) return
    setRenamingColumn(previous => previous !== null ? { ...previous, color } : previous)
  }

  async function saveColumnEdit() {
    const renaming = renamingColumn
    if (renaming === null || busyRef.current) return
    const column = viewRef.current?.columns.find(item => item.id === renaming.id)
    if (column === undefined) {
      setRenamingColumn(null)
      return
    }
    const title = renaming.title.trim()
    const nextColor = renaming.color ?? null
    const currentColor = column.color ?? defaultColorForColumn(column.id)
    if (title === '') {
      showToast('列名不能为空，未保存', 'error')
      return
    }
    if (title === column.title && nextColor === currentColor) {
      setRenamingColumn(null)
      return
    }
    const result = await executeMutation((sid, revision) => kanbanApi.renameColumn(sid, column.id, title, nextColor, revision))
    if (result.ok) {
      setRenamingColumn(null)
      const titleChanged = title !== column.title
      const colorChanged = nextColor !== currentColor
      showToast(titleChanged && colorChanged
        ? '列名与颜色已更新'
        : titleChanged
          ? `列名已改为「${result.result.column.title}」`
          : '列颜色已更新', 'success')
    }
  }

  async function handleInsertColumn(side, nearColumnId) {
    setContextMenu(null)
    const result = await executeMutation((sid, revision) => kanbanApi.insertColumn(sid, nearColumnId, side, undefined, revision))
    if (result.ok) {
      const column = result.result.column
      setRenamingColumn({ id: column.id, title: column.title, color: column.color ?? defaultColorForColumn(column.id) })
      showToast(`已${side === 'left' ? '在左侧' : '在右侧'}插入新列，修改后点 √ 保存`, 'success')
    }
  }

  function handleDeleteColumnRequest(columnId) {
    setContextMenu(null)
    const current = viewRef.current
    const column = current?.columns.find(item => item.id === columnId)
    if (column === undefined) return
    const cardCount = current.cards.filter(card => card.archivedAt === null && card.status === column.id).length
    setColumnDeletePrompt({ columnId: column.id, title: column.title, cardCount })
  }

  async function confirmArchiveColumn() {
    const prompt = columnDeleteRef.current
    if (prompt === null) return
    const result = await executeMutation((sid, revision) => kanbanApi.archiveColumn(sid, prompt.columnId, revision))
    setColumnDeletePrompt(null)
    if (result.ok) {
      if (renamingColumn?.id === prompt.columnId) setRenamingColumn(null)
      showToast(`已归档列「${prompt.title}」及 ${result.result.archivedCardIds.length} 张卡片，可在「已归档」中恢复`, 'success')
    }
  }

  async function restoreArchivedColumn(archiveId) {
    const result = await executeMutation((sid, revision) => kanbanApi.restoreColumn(sid, archiveId, revision))
    if (result.ok) showToast(`已恢复列「${result.result.column.title}」及 ${result.result.restoredCardIds.length} 张卡片`, 'success')
  }

  function retryLoad() {
    setLoadError(null)
    setLoading(true)
    refreshRef.current?.().finally(() => setLoading(false))
  }

  let content
  if (!sessionId) {
    content = (
      <div className="kb-center">
        <div className="kb-center-title">先打开一个会话</div>
        <p>项目看板按会话的工作目录归档；打开会话后，再从这里打开看板。</p>
      </div>
    )
  } else if (loading) {
    content = (
      <div className="kb-center" role="status">
        <span className="kb-spinner" aria-hidden="true" />
        <div className="kb-center-title">正在读取看板…</div>
      </div>
    )
  } else if (view === null) {
    content = (
      <div className="kb-center" role="alert">
        <div className="kb-center-title">看板暂时打不开</div>
        <p>{loadError ? errorText(loadError) : '无法读取看板数据。'}</p>
        {loadError?.details?.path && <code className="kb-error-path">{loadError.details.path}</code>}
        <button type="button" className="kb-btn kb-btn-primary" onClick={retryLoad}>重试</button>
      </div>
    )
  } else {
    content = (
      <>
        <header className="kb-header">
          <div className="kb-head-copy">
            <div className="kb-head-title-row">
              <span className="kb-head-icon"><BoardIcon size={17} /></span>
              <h2>项目看板</h2>
              <span className="kb-total-pill">{filterCount > 0 ? `${visibleCards.length} / ${activeCards.length}` : activeCards.length} 张</span>
            </div>
          </div>
          <div className="kb-head-actions">
            <button type="button" className={`kb-btn kb-btn-ghost kb-btn-small kb-filter-toggle ${filterOpen || filterCount > 0 ? 'is-active' : ''}`}
              aria-expanded={filterOpen} aria-pressed={filterOpen} disabled={view === null}
              title="按标签、标题词、开始/结束日期、优先级全局筛选"
              onClick={() => setFilterOpen(open => !open)}>
              筛选{filterCount > 0 ? ` ${filterCount}` : ''}
            </button>
            <button type="button" className="kb-btn kb-btn-primary kb-btn-small" disabled={busy || corrupt} onClick={() => openCreate(columns[0]?.id ?? 'todo')}>
              <span aria-hidden="true">＋</span> 新建
            </button>
            <button type="button" className={`kb-btn kb-btn-ghost kb-btn-small ${archivedOpen ? 'is-active' : ''}`} aria-pressed={archivedOpen}
              disabled={archivedEntryCount === 0} title={archivedEntryCount === 0 ? '暂无已归档内容' : '查看已归档的列与卡片，可恢复或永久删除卡片'}
              onClick={() => { setArchivedOpen(open => !open); setPurgeConfirmId(null) }}>
              已归档{archivedEntryCount > 0 ? ` ${archivedEntryCount}` : ''}
            </button>
          </div>
        </header>

        {filterOpen && (
          <BoardFilterPanel
            filters={filters}
            onChange={patch => setFilters(previous => ({ ...previous, ...patch }))}
            onClear={clearBoardFilters}
            onClose={() => setFilterOpen(false)}
            allTags={allProjectTags}
            visibleCount={visibleCards.length}
            totalCount={activeCards.length}
          />
        )}

        {filterCount > 0 && (
          <div className="kb-filter-bar" role="status" aria-label="当前生效的筛选条件">
            <span className="kb-filter-bar-label">筛选中</span>
            {filterDescriptions.map(text => <span key={text} className="kb-filter-chip">{text}</span>)}
            <span className="kb-filter-bar-count">{visibleCards.length}/{activeCards.length}</span>
            <button type="button" className="kb-filter-clear" onClick={clearBoardFilters}>清除筛选</button>
          </div>
        )}

        <div className="kb-guide" role="note">
          <span><kbd>Ctrl/⌘</kbd> + 点击切换选择</span>
          <span className="kb-guide-sep" aria-hidden="true">·</span>
          <span>在空白处拖拽框选，随后引用到聊天</span>
        </div>

        {view.invalidFile && (
          <div className="kb-banner kb-banner-error" role="alert">
            <strong>看板文件有误，已禁止写入。</strong>
            <span>{view.invalidFile.message}</span>
          </div>
        )}
        {syncError && <div className="kb-banner kb-banner-muted" role="status">{syncError}</div>}

        {archivedOpen && (archivedColumns.length > 0 || looseArchivedCards.length > 0) && (
          <section className="kb-archived" aria-label="已归档内容">
            <div className="kb-archived-head">
              <strong>已归档 · {archivedEntryCount}</strong>
              <button type="button" className="kb-text-btn" onClick={() => setArchivedOpen(false)}>收起</button>
            </div>
            {archivedColumns.length > 0 && (
              <div className="kb-archived-cols">
                {[...archivedColumns].sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '')).map(record => {
                  const recordCards = record.cardIds.map(id => cardsById.get(id)).filter(Boolean)
                    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
                  return (
                    <div key={record.id} className="kb-archived-col">
                      <div className="kb-archived-col-head">
                        <span className="kb-mini-dot" style={archivedColumnAccentStyle(record.column, columns) ?? { '--kb-col': 'var(--kb-muted)' }} aria-hidden="true" />
                        <span className="kb-archived-col-title" title={record.column.title}>{record.column.title}</span>
                        <span className="kb-archived-col-count">整列 · {recordCards.length} 张</span>
                        <span className="kb-archived-spacer" />
                        <button type="button" className="kb-mini-btn" disabled={busy} title="恢复这一列以及归档时带入的全部卡片"
                          onClick={() => restoreArchivedColumn(record.id)}>恢复整列</button>
                      </div>
                      {recordCards.length > 0 && (
                        <div className="kb-archived-col-cards">
                          {recordCards.map(card => (
                            <div key={card.id} className="kb-archived-subcard">
                              <span className="kb-archived-subtitle" title={card.title}>{card.title}</span>
                              <code className="kb-archived-id">{card.id}</code>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {looseArchivedCards.length > 0 && (
              <div className="kb-archived-list">
                {[...looseArchivedCards].sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '')).map(card => {
                  const blockers = restoreBlockersFor(card)
                  return (
                    <div key={card.id} className="kb-archived-item">
                      <span className={`kb-mini-dot kb-col-dot-${card.status}`} style={columnAccentStyle(card.status, columns)} aria-hidden="true" />
                      <span className="kb-archived-title" title={card.title}>{card.title}</span>
                      <code className="kb-archived-id">{card.id}</code>
                      <span className="kb-archived-spacer" />
                      <button type="button" className="kb-mini-btn" disabled={busy || blockers.length > 0}
                        title={blockers.length > 0 ? `需先恢复：${blockers.join('、')}` : '恢复卡片'}
                        onClick={() => restoreArchived(card.id)}>恢复</button>
                      <button type="button" className={`kb-mini-btn kb-mini-danger ${purgeConfirmId === card.id ? 'is-confirming' : ''}`} disabled={busy}
                        onClick={() => purgeArchived(card.id)}>
                        {purgeConfirmId === card.id ? '确认永久删除' : '删除'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )}

        <div className="kb-board-wrap" ref={wrapRef}>
          <div className="kb-scroll" ref={scrollRef} onPointerDown={handleBoardPointerDown} onContextMenu={handleBoardContextMenu} role="region" aria-label="项目看板列，可左右滚动">
            <div className="kb-columns">
              {columns.map(column => {
                const list = columnCards.get(column.id) ?? []
                const others = list.filter(card => card.id !== dragCardId)
                const dropHere = dropTarget?.columnId === column.id
                const insertBeforeId = dropHere && dropTarget.index < others.length ? others[dropTarget.index].id : null
                const showBottomLine = dropHere && dropTarget.index >= others.length
                return (
                  <section key={column.id} className={`kb-column kb-col-${column.id}`} data-kb-column={column.id}
                    style={renamingColumn?.id === column.id && resolveColumnColor(renamingColumn.color)
                      ? { '--kb-col': resolveColumnColor(renamingColumn.color) }
                      : columnAccentStyle(column.id, columns)}
                    onDragOver={event => handleColumnDragOver(event, column.id)}
                    onDrop={event => handleColumnDrop(event, column.id)}>
                    <header className="kb-col-head">
                      <span className="kb-col-dot" aria-hidden="true" />
                      {renamingColumn?.id === column.id ? (
                        <>
                          <input
                            data-kb-rename-ui=""
                            className="kb-input kb-col-rename-input"
                            type="text"
                            value={renamingColumn.title}
                            maxLength={30}
                            autoFocus
                            aria-label={`重命名列 ${column.title}`}
                            placeholder="输入列名"
                            onFocus={event => event.target.select()}
                            onChange={event => setRenamingColumn(previous => ({ ...(previous ?? { id: column.id, color: column.color ?? null }), title: event.target.value }))}
                            onKeyDown={event => {
                              if (event.isComposing || event.keyCode === 229) return
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                event.stopPropagation()
                              } else if (event.key === 'Escape') {
                                event.preventDefault()
                                event.stopPropagation()
                                cancelColumnEdit()
                              }
                            }}
                          />
                          <button type="button" data-kb-rename-ui="" className="kb-col-edit-btn kb-col-edit-cancel"
                            aria-label="取消修改列" title="取消修改（Esc）" disabled={busy} onClick={cancelColumnEdit}>×</button>
                          <button type="button" data-kb-rename-ui="" className="kb-col-edit-btn kb-col-edit-save"
                            aria-label="保存列名和颜色" title="保存" disabled={busy} onClick={() => { void saveColumnEdit() }}>✓</button>
                        </>
                      ) : (
                        <>
                          <h3 onDoubleClick={() => startRenameColumn(column)} title="双击重命名列">{column.title}</h3>
                          <button type="button" className="kb-col-rename-btn" aria-label={`重命名列 ${column.title}`} title="重命名列"
                            disabled={busy || corrupt} onClick={() => startRenameColumn(column)}>✎</button>
                        </>
                      )}
                      <span className="kb-col-count" aria-label={`${list.length} 张卡片`}>{list.length}</span>
                      {renamingColumn?.id === column.id && (
                        <div data-kb-rename-ui="" className="kb-col-palette" role="radiogroup" aria-label="选择列颜色" onMouseDown={event => event.preventDefault()}>
                          {COLUMN_COLOR_OPTIONS.map(option => {
                            const active = renamingColumn.color === option.value
                            return (
                              <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                aria-label={`列颜色 ${option.label}`}
                                title={option.label}
                                className={`kb-color-swatch ${active ? 'is-active' : ''}`}
                                style={{ backgroundColor: option.css }}
                                disabled={busy}
                                onClick={() => previewColumnColor(option.value)}
                              />
                            )
                          })}
                        </div>
                      )}
                    </header>
                    <div className="kb-col-cards" data-kcol-cards={column.id}>
                      {list.map(card => {
                        const isSelected = selectedSet.has(card.id)
                        const isDragging = card.id === dragCardId
                        const children = activeChildrenByParent.get(card.id) ?? []
                        const doneChildren = children.filter(child => child.status === 'done').length
                        const overdue = card.status !== 'done' && card.endDate !== null && card.endDate < today
                        const blockedCount = card.dependsOn.filter(depId => {
                          const dep = cardsById.get(depId)
                          return dep === undefined || dep.status !== 'done'
                        }).length
                        const parent = card.parentId === null ? undefined : cardsById.get(card.parentId)
                        const tags = Array.isArray(card.tags) ? card.tags : []
                        const hasMeta = card.endDate !== null || children.length > 0 || blockedCount > 0 || card.description.trim() !== ''
                        return (
                          <Fragment key={card.id}>
                            {insertBeforeId === card.id && <div className="kb-drop-line" aria-hidden="true" />}
                            <article
                              className={`kb-card ${isSelected ? 'is-selected' : ''} ${isDragging ? 'is-dragging' : ''}`}
                              data-kcard-id={card.id}
                              role="button"
                              tabIndex={0}
                              draggable
                              aria-label={`${card.title}，优先级 P${card.priority}，${column.title}${isSelected ? '，已选中' : ''}`}
                              onClick={event => handleCardClick(event, card)}
                              onKeyDown={event => handleCardKeyDown(event, card)}
                              onDragStart={event => handleCardDragStart(event, card)}
                              onDragEnd={handleCardDragEnd}
                            >
                              <div className="kb-card-top">
                                <span className={`kb-prio kb-prio-${priorityClass(card.priority)}`}>P{card.priority}</span>
                                <span className="kb-card-title">{card.title}</span>
                                {isSelected
                                  ? <span className="kb-card-check" aria-hidden="true">✓</span>
                                  : <span className="kb-grip" aria-hidden="true" title="拖拽移动">⋮⋮</span>}
                              </div>
                              {tags.length > 0 && (
                                <div className="kb-card-tags" aria-label="卡片标签">
                                  {tags.slice(0, 4).map(tag => <span key={tag} className="kb-card-tag">#{tag}</span>)}
                                  {tags.length > 4 && <span className="kb-card-tag kb-card-tag-more">+{tags.length - 4}</span>}
                                </div>
                              )}
                              {parent !== undefined && (
                                <div className="kb-card-parent" title={`父卡：${parent.title}`}>↳ {parent.title}</div>
                              )}
                              {hasMeta && (
                                <div className="kb-card-meta">
                                  {card.endDate !== null && <span className={`kb-meta-chip ${overdue ? 'is-overdue' : ''}`}>{overdue ? '已逾期 ' : '截止 '}{card.endDate.slice(5)}</span>}
                                  {children.length > 0 && <span className={`kb-meta-chip kb-meta-child ${doneChildren === children.length ? 'is-done' : ''}`}>子卡 {doneChildren}/{children.length}</span>}
                                  {blockedCount > 0 && <span className="kb-meta-chip is-warn">等待 {blockedCount}</span>}
                                  {card.description.trim() !== '' && <span className="kb-meta-chip kb-meta-doc" title="含 Markdown 描述">≡</span>}
                                </div>
                              )}
                            </article>
                          </Fragment>
                        )
                      })}
                      {showBottomLine && <div className="kb-drop-line" aria-hidden="true" />}
                      {list.length === 0 && !dropHere && <div className="kb-col-empty">{filterCount > 0 ? '无匹配卡片' : '暂无卡片'}</div>}
                      <button type="button" className="kb-col-add" disabled={busy || corrupt} onClick={() => openCreate(column.id)}>
                        <span aria-hidden="true">＋</span> 添加卡片
                      </button>
                    </div>
                  </section>
                )
              })}
            </div>
          </div>
          {marquee !== null && (
            <div className="kb-marquee" aria-hidden="true" style={{ left: `${marquee.left}px`, top: `${marquee.top}px`, width: `${marquee.width}px`, height: `${marquee.height}px` }} />
          )}
        </div>

        {selectedIds.length > 0 && (
          <div
            ref={selectionBarRef}
            className={`kb-selection-bar ${quoteBubbleAnchor !== null && quoteBubblePosition !== null ? 'is-anchored' : ''}`}
            style={quoteBubbleAnchor !== null && quoteBubblePosition !== null
              ? { left: `${quoteBubblePosition.left}px`, top: `${quoteBubblePosition.top}px` }
              : undefined}
            role="status"
          >
            <span className="kb-selected-count">已选 <b>{selectedIds.length}</b> 张</span>
            <button ref={quoteButtonRef} type="button" className="kb-quote-btn" disabled={busy} onClick={handleQuote}>
              <QuoteIcon size={14} /> 引用到聊天（{selectedIds.length}）
            </button>
            <button type="button" className="kb-sel-cancel" onClick={clearSelection}>取消</button>
          </div>
        )}

        {contextMenu !== null && (
          <BoardContextMenu
            key={contextMenu.id}
            menu={contextMenu}
            cards={cards}
            columns={columns}
            busy={busy}
            onClose={() => setContextMenu(null)}
            onNewCard={handleMenuNewCard}
            onJoinParent={handleJoinParent}
            onAssignChildren={handleAssignChildren}
            onDuplicate={handleDuplicateCards}
            onDelete={handleDeleteCards}
            onInsertColumn={handleInsertColumn}
            onDeleteColumn={handleDeleteColumnRequest}
            onQuote={handleMenuQuote}
          />
        )}

        {drawer !== null && (
          (drawer.mode === 'create' || drawerCard !== undefined) && (
            <CardDrawer
              key={`${drawer.mode}:${drawer.cardId ?? 'new'}:${drawer.nonce}`}
              mode={drawer.mode}
              card={drawer.mode === 'edit' ? drawerCard : undefined}
              initial={drawer.initial}
              columns={columns}
              cards={cards}
              activeCards={activeCards}
              busy={busy}
              keyboardSuspended={completionPrompt !== null}
              onSave={saveDrawer}
              onClose={() => updateDrawer(null)}
              onMove={requestMove}
              onArchive={archiveFromDrawer}
              onOpenCard={openEdit}
              onCreateChild={parentId => openCreate('todo', parentId)}
            />
          )
        )}

        {columnDeletePrompt !== null && (
          <div className="kb-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setColumnDeletePrompt(null) }}>
            <div ref={columnDeleteModalRef} tabIndex={-1} className="kb-modal" role="alertdialog" aria-modal="true" aria-labelledby="kb-column-delete-title">
              <h3 id="kb-column-delete-title">删除整列「{columnDeletePrompt.title}」？</h3>
              <p>这一列以及其中的 {columnDeletePrompt.cardCount} 张卡片都会移到「已归档」。之后可在“已归档”里用“恢复整列”把它们一起恢复。</p>
              {columnDeletePrompt.columnId === 'done' && <p className="kb-modal-note">这是默认的完成列；删除后其他列不再具有“完成”状态。</p>}
              <div className="kb-modal-actions">
                <button ref={columnDeleteCancelRef} type="button" className="kb-btn kb-btn-ghost" onClick={() => setColumnDeletePrompt(null)}>取消</button>
                <button type="button" className="kb-btn kb-btn-danger" disabled={busy} onClick={confirmArchiveColumn}>
                  {busy ? '归档中…' : '确认删除整列'}
                </button>
              </div>
            </div>
          </div>
        )}

        {deletePrompt !== null && (
          <div className="kb-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setDeletePrompt(null) }}>
            <div ref={deleteModalRef} tabIndex={-1} className="kb-modal" role="alertdialog" aria-modal="true" aria-labelledby="kb-delete-title">
              <h3 id="kb-delete-title">删除 {deletePrompt.cardIds.length} 张卡片？</h3>
              <p>删除后会移到「已归档」，可随时恢复。若有未选中的子卡或依赖引用，操作会被阻止。</p>
              <div className="kb-modal-actions">
                <button ref={deleteCancelRef} type="button" className="kb-btn kb-btn-ghost" onClick={() => setDeletePrompt(null)}>取消</button>
                <button type="button" className="kb-btn kb-btn-danger" disabled={busy} onClick={confirmDeleteCards}>
                  {busy ? '删除中…' : `删除 ${deletePrompt.cardIds.length} 张卡片`}
                </button>
              </div>
            </div>
          </div>
        )}

        {completionPrompt !== null && (
          <div className="kb-modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setCompletionPrompt(null) }}>
            <div ref={promptRef} tabIndex={-1} className="kb-modal" role="alertdialog" aria-modal="true" aria-labelledby="kb-completion-title">
              <h3 id="kb-completion-title">还有未完成的子卡</h3>
              <p>
                把父卡移入「{columns.find(column => column.id === completionPrompt.status)?.title ?? completionPrompt.status}」前，需要先完成
                <b> {completionPrompt.children.length} 张</b>未完成的卡片（含下级子卡）：
              </p>
              <ul className="kb-prompt-list">
                {completionPrompt.children.map(child => (
                  <li key={child.id}><span>{child.title}</span><code>{child.id}</code></li>
                ))}
              </ul>
              <div className="kb-modal-actions">
                <button ref={promptCancelRef} type="button" className="kb-btn kb-btn-ghost" onClick={() => setCompletionPrompt(null)}>取消</button>
                <button type="button" className="kb-btn kb-btn-primary" disabled={busy} onClick={confirmCompletion}>
                  {busy ? '处理中…' : '一并完成子卡并移动'}
                </button>
              </div>
            </div>
          </div>
        )}

        {toast !== null && (
          <div className={`kb-toast kb-toast-${toast.kind}`} role={toast.kind === 'error' ? 'alert' : 'status'}>
            {toast.text}
          </div>
        )}
      </>
    )
  }

  return (
    <div className="kb-root" ref={rootRef} tabIndex={-1} onKeyDown={handleRootKeyDown} data-kb-root>
      <style>{cssText}</style>
      {content}
    </div>
  )
}
