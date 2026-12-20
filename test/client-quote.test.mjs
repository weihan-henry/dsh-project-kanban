import assert from 'node:assert/strict'
import test from 'node:test'
import { buildKanbanQuote, composerOf, insertKanbanQuote } from '../src/client/quote.js'

function view() {
  const columns = [
    { id: 'todo', title: 'Todo' },
    { id: 'doing', title: '正在做' },
    { id: 'review', title: '待验收' },
    { id: 'done', title: '完成' },
    { id: 'backlog', title: 'Backlog' },
  ]
  const base = {
    description: 'SECRET LONG DESCRIPTION', rank: 1024, parentId: null, childIds: [], dependsOn: [],
    startDate: null, endDate: null, archivedAt: null, createdAt: '2026-12-20T00:00:00.000Z', updatedAt: '2026-12-20T00:00:00.000Z', completedAt: null,
  }
  const cards = [
    { ...base, id: 'K-AAAAAA', title: '完成前置', status: 'review', priority: 5, rank: 1024, endDate: '2026-12-21' },
    { ...base, id: 'K-BBBBBB', title: '父卡', status: 'doing', priority: 10, rank: 1024, childIds: ['K-CCCCCC'], endDate: '2026-12-24' },
    { ...base, id: 'K-CCCCCC', title: '子卡', status: 'todo', priority: 20, rank: 2048, parentId: 'K-BBBBBB', dependsOn: ['K-AAAAAA'] },
    { ...base, id: 'K-DDDDDD', title: '已归档', status: 'todo', priority: 0, archivedAt: '2026-12-19T00:00:00.000Z' },
    { ...base, id: 'K-EEEEEE', title: '等待归档依赖', status: 'todo', priority: 90, rank: 1024, dependsOn: ['K-DDDDDD'] },
  ]
  return {
    workdir: 'C:\\work\\demo',
    workdirName: 'demo',
    revision: '1-abc',
    columns,
    cards,
    archivedCount: 1,
  }
}

test('buildKanbanQuote aggregates selected active cards in board order', () => {
  const result = buildKanbanQuote(view(), ['K-EEEEEE', 'K-CCCCCC', 'K-BBBBBB', 'K-DDDDDD', 'unknown'])
  assert.equal(result.count, 3)
  assert.ok(result.text.startsWith('**看板引用** · 工作目录 `demo` · 3 张卡\n'))
  const lines = result.text.split('\n')
  assert.equal(lines.length, 4)
  assert.ok(lines.every(line => !line.startsWith('>')))
  // Todo cards come first in rank order, then Doing.
  assert.ok(lines[1].includes('`K-EEEEEE`'))
  assert.ok(lines[1].includes('等待 `K-DDDDDD`（Todo）'))
  assert.ok(lines[2].includes('`K-CCCCCC` **[P20] 子卡** — `todo（Todo）`'))
  assert.ok(lines[2].includes('父卡 `K-BBBBBB`'))
  assert.ok(lines[2].includes('等待 `K-AAAAAA`（待验收）'))
  assert.ok(lines[3].includes('`K-BBBBBB` **[P10] 父卡** — `doing（正在做）`'))
  assert.ok(lines[3].includes('子卡 0/1'))
  assert.ok(lines[3].includes('截止 2026-12-24'))
  // The archived card is excluded; the active card that referenced it surfaces the missing dependency.
  assert.ok(!result.text.includes('K-DDDDDD` **[P0]'))
  assert.ok(!result.text.includes('SECRET LONG DESCRIPTION'))
  assert.equal(result.summary.label, '看板引用')
  assert.equal(result.summary.title, '3 张卡 · demo')
  assert.ok(result.summary.body.includes('[P20] 子卡（K-CCCCCC）'))
  assert.ok(result.summary.body.includes('子卡 0/1'))
})

test('buildKanbanQuote returns null for empty or filtered selections and marks overdue cards', () => {
  assert.equal(buildKanbanQuote(view(), []), null)
  assert.equal(buildKanbanQuote(view(), ['K-DDDDDD']), null)
  const v = view()
  v.cards.find(card => card.id === 'K-BBBBBB').endDate = '2000-01-01'
  const result = buildKanbanQuote(v, ['K-BBBBBB'])
  assert.ok(result.text.includes('截止 2000-01-01（已逾期）'))
  assert.ok(result.summary.body.includes('已逾期'))
})

test('insertKanbanQuote uses the public SessionInput.insertQuote facade and never pastes plain text', () => {
  const calls = []
  let mode = 'ok'
  const input = {
    insertQuote(text, summary) {
      calls.push({ text, summary })
      if (mode === 'throw') throw new Error('boom')
      return mode === 'ok'
    },
    setDraft() { throw new Error('must not be used') },
  }
  const scope = { sessionId: 's1' }
  const ctx = {
    sessions: { scope: id => id === 's1' ? scope : undefined },
    get: name => name === 'conversation' ? { input: { for: actx => actx === scope ? input : null } } : undefined,
  }
  assert.equal(composerOf(ctx, 's1'), input)
  assert.equal(composerOf(ctx, 'missing'), null)
  assert.equal(composerOf({}, 's1'), null)
  const quote = buildKanbanQuote(view(), ['K-BBBBBB'])
  assert.deepEqual(insertKanbanQuote(ctx, 's1', quote), { ok: true })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].text, quote.text)
  assert.deepEqual(calls[0].summary, quote.summary)
  mode = 'busy'
  assert.deepEqual(insertKanbanQuote(ctx, 's1', quote), { ok: false, reason: 'busy' })
  mode = 'throw'
  assert.deepEqual(insertKanbanQuote(ctx, 's1', quote), { ok: false, reason: 'error' })
  assert.deepEqual(insertKanbanQuote(ctx, 'missing', quote), { ok: false, reason: 'unavailable' })
  assert.deepEqual(insertKanbanQuote({}, 's1', quote), { ok: false, reason: 'unavailable' })
})

test('composerOf resolves sessions through ctx.get even when a gated ctx.sessions getter would throw', () => {
  const input = { insertQuote: () => true }
  const scope = { sessionId: 's1' }
  const ctx = {
    get(name) {
      if (name === 'sessions') return { scope: id => id === 's1' ? scope : undefined }
      if (name === 'conversation') return { input: { for: actx => actx === scope ? input : null } }
      return undefined
    },
  }
  Object.defineProperty(ctx, 'sessions', {
    get() { throw new Error('service not declared in inject') },
  })
  assert.equal(composerOf(ctx, 's1'), input)
  const quote = buildKanbanQuote(view(), ['K-BBBBBB'])
  assert.deepEqual(insertKanbanQuote(ctx, 's1', quote), { ok: true })
})
