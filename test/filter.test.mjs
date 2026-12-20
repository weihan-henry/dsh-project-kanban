import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearFilters, countActiveFilters, createEmptyFilters, describeFilters, hasIncompleteFilters,
  matchesBoardFilter, normalizeFilterTag,
} from '../src/client/filter.js'

const cards = [
  { id: 'K-1', title: '修复 Canvas 缩放', priority: 10, tags: ['bug', 'UI'], startDate: '2026-12-01', endDate: '2026-12-10' },
  { id: 'K-2', title: '增加导出功能', priority: 50, tags: ['feature'], startDate: '2026-12-15', endDate: null },
  { id: 'K-3', title: '更新文档', priority: 80, tags: [], startDate: null, endDate: '2026-12-31' },
]

test('empty filters match every card and clearFilters resets every field', () => {
  const empty = createEmptyFilters()
  assert.equal(countActiveFilters(empty), 0)
  assert.equal(cards.every(card => matchesBoardFilter(card, empty)), true)
  const filters = { tag: 'bug', title: 'x', startOp: 'gt', startDate: '2026-01-01', priorityOp: 'lt', priority: '5' }
  assert.deepEqual(clearFilters(), empty)
  assert.notEqual(filters, empty)
})

test('tag and title keyword filters are case-insensitive and combine with AND', () => {
  const filters = { ...createEmptyFilters(), tag: ' #BUG ' }
  assert.equal(normalizeFilterTag(' #BUG '), 'bug')
  assert.deepEqual(cards.filter(card => matchesBoardFilter(card, filters)).map(card => card.id), ['K-1'])
  assert.deepEqual(cards.filter(card => matchesBoardFilter(card, { ...createEmptyFilters(), title: 'canvas' })).map(card => card.id), ['K-1'])
  assert.deepEqual(cards.filter(card => matchesBoardFilter(card, { ...createEmptyFilters(), title: '功能', tag: 'BUG' })).map(card => card.id), [])
})

test('start and end date comparators support greater than, less than and equal; null dates never match', () => {
  const withStart = patch => cards.filter(card => matchesBoardFilter(card, { ...createEmptyFilters(), ...patch })).map(card => card.id)
  assert.deepEqual(withStart({ startOp: 'gt', startDate: '2026-12-01' }), ['K-2'])
  assert.deepEqual(withStart({ startOp: 'lt', startDate: '2026-12-15' }), ['K-1'])
  assert.deepEqual(withStart({ startOp: 'eq', startDate: '2026-12-15' }), ['K-2'])
  assert.deepEqual(withStart({ endOp: 'gt', endDate: '2026-12-10' }), ['K-3'])
  assert.deepEqual(withStart({ endOp: 'lt', endDate: '2026-12-10' }), [])
  assert.deepEqual(withStart({ endOp: 'eq', endDate: '2026-12-10' }), ['K-1'])
})

test('priority comparators support greater than, less than and equal', () => {
  const withPriority = patch => cards.filter(card => matchesBoardFilter(card, { ...createEmptyFilters(), ...patch })).map(card => card.id)
  assert.deepEqual(withPriority({ priorityOp: 'gt', priority: '50' }), ['K-3'])
  assert.deepEqual(withPriority({ priorityOp: 'lt', priority: '50' }), ['K-1'])
  assert.deepEqual(withPriority({ priorityOp: 'eq', priority: '50' }), ['K-2'])
  assert.deepEqual(withPriority({ priorityOp: 'gt', priority: '10' }), ['K-2', 'K-3'])
})

test('multiple criteria are ANDed; incomplete or out-of-range inputs are ignored and reported', () => {
  const filters = { ...createEmptyFilters(), tag: 'bug', title: '修复', startOp: 'gt', startDate: '', priorityOp: 'gt', priority: '5' }
  assert.deepEqual(cards.filter(card => matchesBoardFilter(card, filters)).map(card => card.id), ['K-1'])
  assert.equal(countActiveFilters(filters), 3)
  assert.deepEqual(describeFilters(filters), ['标签：bug', '标题含：修复', '优先级 > 5'])
  assert.equal(hasIncompleteFilters(filters), false)
  assert.equal(countActiveFilters({ ...createEmptyFilters(), priorityOp: 'gt', priority: '101' }), 0)
  assert.equal(hasIncompleteFilters({ ...createEmptyFilters(), priorityOp: 'gt', priority: '101' }), true)
  assert.equal(hasIncompleteFilters({ ...createEmptyFilters(), startOp: 'gt', startDate: '' }), false)
  assert.equal(hasIncompleteFilters({ ...createEmptyFilters(), priority: '150' }), true)
  assert.equal(hasIncompleteFilters({ ...createEmptyFilters(), priority: '' }), false)
  assert.equal(hasIncompleteFilters({ ...createEmptyFilters(), startOp: '', startDate: '' }), false)
})
