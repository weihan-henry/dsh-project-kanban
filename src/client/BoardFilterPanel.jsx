import { h } from './react-shim.js'
import { COMPARATOR_OPTIONS, countActiveFilters, hasIncompleteFilters } from './filter.js'

function Select({ value, onChange, label, children }) {
  return (
    <select className="kb-input kb-filter-control" value={value} aria-label={label} onChange={event => onChange(event.target.value)}>
      {children}
    </select>
  )
}

export function BoardFilterPanel({ filters, onChange, onClear, onClose, allTags, visibleCount, totalCount }) {
  const activeCount = countActiveFilters(filters)
  const knownTags = [...new Set([...allTags, String(filters.tag ?? '').trim().replace(/^#+/, '')].filter(Boolean))]
  const set = patch => onChange(patch)
  return (
    <section className="kb-filter-panel" aria-label="全局筛选条件">
      <header className="kb-filter-head">
        <div className="kb-filter-heading">
          <strong>全局筛选</strong>
          <span className="kb-filter-result">{activeCount === 0 ? `全部 ${totalCount} 张` : `匹配 ${visibleCount} / ${totalCount} 张`}</span>
        </div>
        <div className="kb-filter-head-actions">
          <button type="button" className="kb-text-btn" disabled={activeCount === 0 && !hasIncompleteFilters(filters)} onClick={onClear}>清除</button>
          <button type="button" className="kb-text-btn" onClick={onClose}>收起</button>
        </div>
      </header>

      <div className="kb-filter-row">
        <label className="kb-filter-field">
          <span className="kb-filter-label">标签</span>
          <Select value={filters.tag} label="按标签筛选" onChange={tag => set({ tag })}>
            <option value="">全部标签</option>
            {knownTags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
          </Select>
        </label>
        <label className="kb-filter-field kb-filter-field-grow">
          <span className="kb-filter-label">标题词</span>
          <input
            className="kb-input kb-filter-control"
            type="search"
            value={filters.title}
            placeholder="输入标题关键词…"
            aria-label="按标题关键词筛选"
            onChange={event => set({ title: event.target.value })}
          />
        </label>
      </div>

      <div className="kb-filter-field kb-filter-field-full">
        <span className="kb-filter-label">开始日期</span>
        <div className="kb-filter-op-pair">
          <select className="kb-input kb-filter-control kb-filter-op" value={filters.startOp} aria-label="开始日期比较方式"
            onChange={event => set({ startOp: event.target.value })}>
            {COMPARATOR_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <input
            className="kb-input kb-filter-control kb-filter-value"
            type="date"
            value={filters.startDate}
            aria-label="开始日期筛选值"
            onChange={event => set({ startDate: event.target.value })}
          />
        </div>
      </div>

      <div className="kb-filter-field kb-filter-field-full">
        <span className="kb-filter-label">结束日期</span>
        <div className="kb-filter-op-pair">
          <select className="kb-input kb-filter-control kb-filter-op" value={filters.endOp} aria-label="结束日期比较方式"
            onChange={event => set({ endOp: event.target.value })}>
            {COMPARATOR_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <input
            className="kb-input kb-filter-control kb-filter-value"
            type="date"
            value={filters.endDate}
            aria-label="结束日期筛选值"
            onChange={event => set({ endDate: event.target.value })}
          />
        </div>
      </div>

      <div className="kb-filter-field kb-filter-field-full">
        <span className="kb-filter-label">优先级（P0–100）</span>
        <div className="kb-filter-op-pair">
          <select className="kb-input kb-filter-control kb-filter-op" value={filters.priorityOp} aria-label="优先级比较方式"
            onChange={event => set({ priorityOp: event.target.value })}>
            {COMPARATOR_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <input
            className="kb-input kb-filter-control kb-filter-value"
            type="number"
            inputMode="numeric"
            min="0"
            max="100"
            step="1"
            value={filters.priority}
            placeholder="留空不限；输入 0–100"
            aria-label="优先级筛选值"
            onChange={event => set({ priority: event.target.value })}
          />
        </div>
      </div>

      <div className="kb-filter-foot">
        {hasIncompleteFilters(filters)
          ? <span className="kb-filter-warn" role="status">优先级需为 0–100 的整数；留空表示不限制该条件。</span>
          : <span className="kb-filter-tip">比较方式为 &lt;、&gt;、=；日期或优先级留空表示不限。多个条件需同时满足。</span>}
      </div>
    </section>
  )
}
