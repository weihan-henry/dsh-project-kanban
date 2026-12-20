import { h, useEffect, useMemo, useRef, useState } from './react-shim.js'
import { errorText } from './errors.js'
import { useFocusTrap } from './focus.js'
import { MarkdownEditor } from './MarkdownEditor.jsx'
import { MAX_TAG_CHARS, MAX_TAGS_PER_CARD } from '../shared/constants.js'

function sameIdSet(a, b) {
  if (a.length !== b.length) return false
  const left = [...a].sort()
  const right = [...b].sort()
  return left.every((value, index) => value === right[index])
}

function validateForm({ title, priority, startDate, endDate, description }) {
  const trimmed = title.trim()
  if (trimmed === '') return '标题不能为空'
  if ([...trimmed].length > 200) return '标题最多 200 个字符'
  if (!/^\d+$/.test(priority)) return '优先级需为 0–100 的整数'
  const number = Number(priority)
  if (number < 0 || number > 100) return '优先级需为 0–100 的整数（0 最高）'
  if (startDate !== '' && endDate !== '' && endDate < startDate) return '结束日期不能早于开始日期'
  try {
    if (new TextEncoder().encode(description).length > 64 * 1024) return '描述过长（最多 64 KiB）'
  } catch {
    // The server enforces the byte limit as well.
  }
  return ''
}

export function CardDrawer({
  mode, card, initial, columns, cards, activeCards, busy,
  keyboardSuspended = false, onSave, onClose, onMove, onArchive, onOpenCard, onCreateChild,
}) {
  const seedRef = useRef(null)
  if (seedRef.current === null) {
    const source = mode === 'edit' ? card : null
    seedRef.current = {
      title: source?.title ?? '',
      description: source?.description ?? '',
      status: mode === 'create' ? (initial?.status ?? 'todo') : source.status,
      priority: String(source?.priority ?? 50),
      parentId: source?.parentId ?? initial?.parentId ?? '',
      startDate: source?.startDate ?? '',
      endDate: source?.endDate ?? '',
      dependsOn: [...(source?.dependsOn ?? [])],
      tags: [...(source?.tags ?? [])],
    }
  }
  const seed = seedRef.current
  const [title, setTitle] = useState(seed.title)
  const [description, setDescription] = useState(seed.description)
  const [status, setStatus] = useState(seed.status)
  const [priority, setPriority] = useState(seed.priority)
  const [parentId, setParentId] = useState(seed.parentId)
  const [startDate, setStartDate] = useState(seed.startDate)
  const [endDate, setEndDate] = useState(seed.endDate)
  const [dependsOn, setDependsOn] = useState(seed.dependsOn)
  const [tags, setTags] = useState(seed.tags)
  const [tagInput, setTagInput] = useState('')
  const [tagError, setTagError] = useState('')
  const [formError, setFormError] = useState('')
  const [discardConfirm, setDiscardConfirm] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [moving, setMoving] = useState(false)
  const [depsOpen, setDepsOpen] = useState(false)
  const dialogRef = useRef(null)
  const titleRef = useRef(null)
  const priorityRef = useRef(null)
  const endDateRef = useRef(null)
  const discardRef = useRef(null)

  useFocusTrap(dialogRef, {
    active: true,
    suspended: keyboardSuspended,
    initialFocusRef: mode === 'create' ? titleRef : null,
  })

  const dirty = title !== seed.title
    || description !== seed.description
    || priority !== seed.priority
    || parentId !== seed.parentId
    || startDate !== seed.startDate
    || endDate !== seed.endDate
    || !sameIdSet(dependsOn, seed.dependsOn)
    || !sameIdSet(tags, seed.tags)
    || (mode === 'create' && status !== seed.status)

  const columnIndex = useMemo(() => new Map(columns.map((column, index) => [column.id, index])), [columns])
  const sortedCards = useMemo(() => [...cards].sort((a, b) => (columnIndex.get(a.status) ?? 99) - (columnIndex.get(b.status) ?? 99)
    || a.rank - b.rank || a.id.localeCompare(b.id)), [cards, columnIndex])
  const descendants = useMemo(() => {
    const result = new Set()
    if (mode !== 'edit' || card === undefined) return result
    const childrenByParent = new Map()
    for (const item of cards) {
      if (item.parentId === null) continue
      const list = childrenByParent.get(item.parentId) ?? []
      list.push(item.id)
      childrenByParent.set(item.parentId, list)
    }
    const stack = [...(childrenByParent.get(card.id) ?? [])]
    while (stack.length > 0) {
      const id = stack.pop()
      if (result.has(id)) continue
      result.add(id)
      stack.push(...(childrenByParent.get(id) ?? []))
    }
    return result
  }, [cards, card, mode])
  const parentOptions = useMemo(() => sortedCards.filter(item => item.archivedAt === null
    && item.id !== card?.id && !descendants.has(item.id)), [sortedCards, card, descendants])
  const dependencyOptions = useMemo(() => sortedCards.filter(item => item.archivedAt === null && item.id !== card?.id), [sortedCards, card])
  const cardsById = useMemo(() => new Map(cards.map(item => [item.id, item])), [cards])
  const projectTags = useMemo(() => {
    const counts = new Map()
    for (const item of cards) {
      for (const raw of item.tags ?? []) {
        const tag = String(raw)
        const key = tag.toLowerCase()
        const entry = counts.get(key) ?? { tag, count: 0 }
        entry.count += 1
        counts.set(key, entry)
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN')).map(entry => entry.tag)
  }, [cards])
  const selectedTagKeys = new Set(tags.map(tag => tag.toLowerCase()))
  const availableTagOptions = projectTags.filter(tag => !selectedTagKeys.has(tag.toLowerCase()))
  const selectedDependencyCards = dependsOn.map(id => cardsById.get(id) ?? { id, title: '已失效卡片', priority: null, status: null, archivedAt: null })
  const availableDependencyOptions = dependencyOptions.filter(item => !dependsOn.includes(item.id))
  const parentCard = card?.parentId === null || card?.parentId === undefined ? undefined : cards.find(item => item.id === card.parentId)
  const directChildren = mode === 'edit' && card !== undefined
    ? cards.filter(item => item.parentId === card.id && item.archivedAt === null).sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id))
    : []
  const siblings = mode === 'edit' && card !== undefined
    ? sortedCards.filter(item => item.archivedAt === null && item.status === card.status)
    : []
  const siblingIndex = card === undefined ? -1 : siblings.findIndex(item => item.id === card.id)
  const activeBlockers = mode === 'edit' && card !== undefined
    ? cards.filter(item => item.archivedAt === null && item.id !== card.id
      && (item.parentId === card.id || item.dependsOn.includes(card.id)))
    : []
  const archiveBlocked = directChildren.length > 0 || activeBlockers.length > 0
  const archiveBlockedTitle = archiveBlocked
    ? `归档前需先处理：${[...directChildren, ...activeBlockers].map(item => `${item.title}（${item.id}）`).join('、')}`
    : '归档后可在“已归档”中恢复'
  const lockedByDraft = dirty || busy || moving

  const requestCloseRef = useRef(null)
  requestCloseRef.current = () => {
    if (busy || moving) return
    if (dirty) setDiscardConfirm(true)
    else onClose()
  }

  useEffect(() => {
    const onKey = (event) => {
      if (keyboardSuspended) return
      if (event.isComposing === true || event.keyCode === 229) return
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (discardConfirm) {
        setDiscardConfirm(false)
        return
      }
      requestCloseRef.current?.()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [discardConfirm, keyboardSuspended])

  useEffect(() => {
    if (!discardConfirm) return undefined
    const timer = window.setTimeout(() => {
      const target = discardRef.current?.querySelector('button')
      try { target?.focus({ preventScroll: true }) } catch { /* best effort */ }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [discardConfirm])

  if (mode === 'edit' && card === undefined) return null

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy || moving) return
    const message = validateForm({ title, priority, startDate, endDate, description })
    if (message !== '') {
      setFormError(message)
      if (message.includes('标题')) titleRef.current?.focus()
      else if (message.includes('优先级')) priorityRef.current?.focus()
      else if (message.includes('日期')) endDateRef.current?.focus()
      return
    }
    setFormError('')
    const payload = {
      title: title.trim(),
      description,
      priority: Number(priority),
      parentId: parentId === '' ? null : parentId,
      startDate: startDate === '' ? null : startDate,
      endDate: endDate === '' ? null : endDate,
      dependsOn: [...dependsOn],
      tags: [...tags],
    }
    if (mode === 'create') payload.status = status
    const result = await onSave(payload)
    if (!result?.ok) setFormError(errorText(result?.error, cards))
  }

  async function handleStatusChange(event) {
    const next = event.target.value
    if (mode === 'create') {
      setStatus(next)
      return
    }
    if (next === card.status) return
    setFormError('')
    setMoving(true)
    const result = await onMove(card.id, next)
    setMoving(false)
    if (!result?.ok && result?.error?.code !== 'ACTIVE_CHILDREN') setFormError(errorText(result?.error, cards))
  }

  async function handleMoveRelative(delta) {
    if (mode !== 'edit' || card === undefined || busy || moving) return
    const neighbor = siblings[siblingIndex + delta]
    if (neighbor === undefined) return
    const position = delta < 0 ? `before:${neighbor.id}` : `after:${neighbor.id}`
    setFormError('')
    setMoving(true)
    const result = await onMove(card.id, card.status, position)
    setMoving(false)
    if (!result?.ok && result?.error?.code !== 'ACTIVE_CHILDREN') setFormError(errorText(result?.error, cards))
  }

  async function handleArchive() {
    if (busy || moving) return
    if (!confirmArchive) {
      setConfirmArchive(true)
      return
    }
    setFormError('')
    const result = await onArchive(card.id)
    if (!result?.ok) {
      setFormError(errorText(result?.error, cards))
      setConfirmArchive(false)
    }
  }

  function addDependency(id) {
    if (id === '') return
    setDependsOn(previous => previous.includes(id) ? previous : [...previous, id])
    if (formError !== '') setFormError('')
  }

  function removeDependency(id) {
    setDependsOn(previous => previous.filter(value => value !== id))
  }

  function addTag(rawValue) {
    const tag = String(rawValue ?? '').trim().replace(/^#+/, '').replace(/\s+/g, ' ')
    if (tag === '') return
    if ([...tag].length > MAX_TAG_CHARS) {
      setTagError(`单个标签最多 ${MAX_TAG_CHARS} 个字符`)
      return
    }
    if (/[\u0000-\u001f\u007f,]/.test(tag)) {
      setTagError('标签不能包含控制字符或逗号')
      return
    }
    if (tags.length >= MAX_TAGS_PER_CARD) {
      setTagError(`每张卡片最多 ${MAX_TAGS_PER_CARD} 个标签`)
      return
    }
    if (tags.some(existing => existing.toLowerCase() === tag.toLowerCase())) {
      if (tagInput !== '') setTagInput('')
      setTagError(`标签「${tag}」已经添加过了`)
      return
    }
    setTags(previous => [...previous, tag])
    setTagInput('')
    setTagError('')
    if (formError !== '') setFormError('')
  }

  function removeTag(tag) {
    setTags(previous => previous.filter(item => item !== tag))
    setTagError('')
  }

  function handleOverlayMouseDown(event) {
    if (event.target === event.currentTarget) requestCloseRef.current?.()
  }

  const statusControl = (
    <label className="kb-field">
      <span className="kb-label">状态</span>
      <select className="kb-input" value={mode === 'edit' ? card.status : status} onChange={handleStatusChange} disabled={busy || moving}>
        {columns.map(column => <option key={column.id} value={column.id}>{column.title}</option>)}
      </select>
      {mode === 'edit' && <span className="kb-hint">切换后立即移动卡片</span>}
    </label>
  )

  return (
    <div className="kb-drawer-backdrop" onMouseDown={handleOverlayMouseDown}>
      <aside ref={dialogRef} tabIndex={-1} className="kb-drawer" role="dialog" aria-modal="true" aria-label={mode === 'create' ? '新建卡片' : '编辑卡片'} onMouseDown={event => event.stopPropagation()}>
        <form className="kb-drawer-form" onSubmit={handleSubmit} noValidate>
          <header className="kb-drawer-head">
            <div className="kb-drawer-title">
              <h3>{mode === 'create' ? '新建卡片' : '卡片详情'}</h3>
              {mode === 'edit' && <code className="kb-cardid">{card.id}</code>}
            </div>
            <button type="button" className="kb-icon-btn" aria-label="关闭卡片详情" title="关闭" onClick={() => requestCloseRef.current?.()}>×</button>
          </header>

          <div className="kb-drawer-body">
            <label className="kb-field">
              <span className="kb-label">标题 <em>*</em></span>
              <input ref={titleRef} className="kb-input" type="text" value={title} maxLength={200} placeholder="这张卡要完成什么？"
                aria-invalid={formError !== '' ? 'true' : undefined} aria-describedby={formError !== '' ? 'kb-form-error' : undefined}
                onChange={event => { setTitle(event.target.value); if (formError !== '') setFormError('') }} />
            </label>

            {mode === 'edit' && (
              <div className="kb-relations">
                <div className="kb-relation-line">
                  <span className="kb-relation-key">父卡</span>
                  {card.parentId === null
                    ? <span className="kb-muted">无（顶层卡片）</span>
                    : <button type="button" className="kb-link" disabled={lockedByDraft} onClick={() => onOpenCard(card.parentId)}>
                        {parentCard?.title ?? '已失效父卡'} <code>{card.parentId}</code>
                      </button>}
                </div>
                <div className="kb-relation-line kb-relation-children">
                  <span className="kb-relation-key">子卡</span>
                  <div className="kb-child-list">
                    {directChildren.length === 0 && <span className="kb-muted">暂无子卡</span>}
                    {directChildren.map(child => (
                      <button key={child.id} type="button" className="kb-link kb-child-link" disabled={lockedByDraft} onClick={() => onOpenCard(child.id)}>
                        <span className={`kb-mini-dot kb-col-dot-${child.status}`} />{child.title} <code>{child.id}</code>
                      </button>
                    ))}
                  </div>
                  <button type="button" className="kb-mini-btn" disabled={lockedByDraft} title={dirty ? '请先保存或放弃当前修改' : '新建一张以当前卡片为父卡的子卡'}
                    onClick={() => onCreateChild(card.id)}>＋ 添加子卡</button>
                </div>
              </div>
            )}

            <div className="kb-form-grid">
              <label className="kb-field">
                <span className="kb-label">优先级 <em>P0 最高</em></span>
                <div className="kb-priority-input">
                  <span className="kb-priority-prefix">P</span>
                  <input ref={priorityRef} className="kb-input" type="number" inputMode="numeric" min="0" max="100" step="1" value={priority}
                    aria-invalid={formError !== '' ? 'true' : undefined} aria-describedby={formError !== '' ? 'kb-form-error' : undefined}
                    onChange={event => { setPriority(event.target.value); if (formError !== '') setFormError('') }} />
                </div>
                <span className="kb-hint">0–100，数字越小越优先</span>
              </label>
              {statusControl}
            </div>

            {mode === 'edit' && card !== undefined && (
              <div className="kb-order-row">
                <span className="kb-label">列内顺序 <em>也可在详情外直接拖拽</em></span>
                <div className="kb-order-actions">
                  <button type="button" className="kb-mini-btn" disabled={busy || moving || siblingIndex <= 0}
                    title="在当前列中上移一位" onClick={() => handleMoveRelative(-1)}>↑ 上移</button>
                  <button type="button" className="kb-mini-btn" disabled={busy || moving || siblingIndex < 0 || siblingIndex >= siblings.length - 1}
                    title="在当前列中下移一位" onClick={() => handleMoveRelative(1)}>↓ 下移</button>
                </div>
              </div>
            )}

            <label className="kb-field">
              <span className="kb-label">上级卡片 <em>可选</em></span>
              <select className="kb-input" value={parentId} onChange={event => setParentId(event.target.value)}>
                <option value="">无（顶层卡片）</option>
                {parentOptions.map(item => (
                  <option key={item.id} value={item.id}>{item.title}（{item.id}）</option>
                ))}
              </select>
            </label>

            <div className="kb-form-grid">
              <label className="kb-field">
                <span className="kb-label">开始日期 <em>可选</em></span>
                <input className="kb-input" type="date" value={startDate}
                  aria-invalid={formError !== '' ? 'true' : undefined} aria-describedby={formError !== '' ? 'kb-form-error' : undefined}
                  onChange={event => { setStartDate(event.target.value); if (formError !== '') setFormError('') }} />
              </label>
              <label className="kb-field">
                <span className="kb-label">结束日期 <em>可选</em></span>
                <input ref={endDateRef} className="kb-input" type="date" value={endDate}
                  aria-invalid={formError !== '' ? 'true' : undefined} aria-describedby={formError !== '' ? 'kb-form-error' : undefined}
                  onChange={event => { setEndDate(event.target.value); if (formError !== '') setFormError('') }} />
              </label>
            </div>

            <div className="kb-field kb-deps-field">
              <button type="button" className="kb-deps-toggle" aria-expanded={depsOpen} onClick={() => setDepsOpen(open => !open)}>
                <span className="kb-label">前置依赖 <em>可选 · 本卡等待这些卡完成</em></span>
                <span className="kb-deps-count">{dependsOn.length === 0 ? '未设置' : `已选 ${dependsOn.length} 张`}</span>
                <span className="kb-deps-chev" aria-hidden="true">{depsOpen ? '▾' : '▸'}</span>
              </button>
              {selectedDependencyCards.length > 0 && (
                <div className="kb-dep-chips">
                  {selectedDependencyCards.map(item => (
                    <span key={item.id} className="kb-dep-chip">
                      {item.priority !== null && <span className={`kb-prio kb-prio-${priorityClass(item.priority)}`}>P{item.priority}</span>}
                      <span className="kb-dep-chip-title">{item.title}</span>
                      {depsOpen && (
                        <button type="button" className="kb-dep-chip-remove" aria-label={`移除前置依赖 ${item.title}`} title="移除"
                          onClick={() => removeDependency(item.id)}>×</button>
                      )}
                    </span>
                  ))}
                </div>
              )}
              {depsOpen && (
                <div className="kb-deps-panel">
                  <label className="kb-field">
                    <span className="kb-label">添加前置依赖</span>
                    <select className="kb-input kb-dep-select" value="" disabled={busy || moving || availableDependencyOptions.length === 0}
                      onChange={event => addDependency(event.target.value)}>
                      <option value="">{availableDependencyOptions.length === 0 ? '没有更多可选卡片' : '选择前置依赖卡片…'}</option>
                      {availableDependencyOptions.map(item => (
                        <option key={item.id} value={item.id}>
                          [P{item.priority}] {item.title} · {columns.find(column => column.id === item.status)?.title ?? item.status}
                        </option>
                      ))}
                    </select>
                  </label>
                  <span className="kb-hint">从下拉菜单选择后立即加入；点已选标签右侧的 × 可移除。</span>
                </div>
              )}
            </div>

            <div className="kb-field kb-tags-field">
              <span className="kb-label">标签 <em>可选 · 可添加多个</em></span>
              {tags.length > 0 && (
                <div className="kb-tag-chips">
                  {tags.map(tag => (
                    <span key={tag} className="kb-tag-chip">
                      <span className="kb-tag-hash" aria-hidden="true">#</span>
                      <span className="kb-tag-text">{tag}</span>
                      <button type="button" className="kb-tag-remove" aria-label={`移除标签 ${tag}`} title="移除标签"
                        disabled={busy || moving} onClick={() => removeTag(tag)}>×</button>
                    </span>
                  ))}
                </div>
              )}
              <div className="kb-tag-controls">
                <select className="kb-input kb-tag-select" value="" disabled={busy || moving || availableTagOptions.length === 0}
                  aria-label="从项目已有标签中选择" onChange={event => addTag(event.target.value)}>
                  <option value="">{availableTagOptions.length === 0 ? '暂无其他项目标签，可在下方新建' : '选择本项目已有标签…'}</option>
                  {availableTagOptions.map(tag => <option key={tag} value={tag}>{tag}</option>)}
                </select>
                <div className="kb-tag-add">
                  <input className="kb-input kb-tag-input" type="text" value={tagInput} maxLength={32} disabled={busy || moving}
                    placeholder="输入新标签后按 Enter" aria-label="手动输入新标签"
                    onChange={event => { setTagInput(event.target.value); if (tagError !== '') setTagError('') }}
                    onKeyDown={event => {
                      if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
                        event.preventDefault()
                        addTag(tagInput)
                      }
                    }} />
                  <button type="button" className="kb-btn kb-btn-ghost kb-btn-small" disabled={busy || moving || tagInput.trim() === ''}
                    onClick={() => addTag(tagInput)}>添加</button>
                </div>
              </div>
              {tagError !== '' && <span className="kb-tag-error" role="alert">{tagError}</span>}
              <span className="kb-hint">可从下拉菜单快速选择本项目出现过的标签，也可手动输入新标签；一张卡最多 {MAX_TAGS_PER_CARD} 个。</span>
            </div>

            <div className="kb-field">
              <div className="kb-desc-head">
                <span className="kb-label">描述 <em>Markdown</em></span>
              </div>
              <MarkdownEditor
                value={description}
                disabled={busy || moving}
                onChange={next => { setDescription(next); if (formError !== '') setFormError('') }}
              />
            </div>

          </div>

          <div className="kb-drawer-bottom">
            {formError !== '' && <div id="kb-form-error" className="kb-form-error" role="alert" aria-live="assertive">{formError}</div>}
            <footer className="kb-drawer-foot">
              {mode === 'edit' && (
                <button type="button" className={`kb-btn kb-btn-danger-ghost ${confirmArchive ? 'is-confirming' : ''}`} disabled={busy || moving || archiveBlocked}
                  title={archiveBlockedTitle} onClick={handleArchive}>
                  {confirmArchive ? '确认归档' : '归档…'}
                </button>
              )}
              <span className="kb-foot-spacer" />
              <button type="button" className="kb-btn kb-btn-ghost" disabled={busy || moving} onClick={() => requestCloseRef.current?.()}>取消</button>
              <button type="submit" className="kb-btn kb-btn-primary" disabled={busy || moving}>{busy ? '保存中…' : mode === 'create' ? '创建卡片' : '保存'}</button>
            </footer>
          </div>
        </form>

        {discardConfirm && (
          <div ref={discardRef} tabIndex={-1} className="kb-discard" role="alertdialog" aria-label="放弃未保存的修改">
            <span>有未保存的修改，确定放弃并关闭吗？</span>
            <button type="button" className="kb-btn kb-btn-ghost kb-btn-small" onClick={() => setDiscardConfirm(false)}>继续编辑</button>
            <button type="button" className="kb-btn kb-btn-danger kb-btn-small" onClick={onClose}>放弃并关闭</button>
          </div>
        )}
      </aside>
    </div>
  )
}

export function priorityClass(priority) {
  if (priority === 0) return 'red'
  if (priority <= 15) return 'warm'
  if (priority <= 35) return 'cool'
  return 'muted'
}
