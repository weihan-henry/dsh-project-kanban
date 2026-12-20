import assert from 'node:assert/strict'
import test from 'node:test'
import { errorText } from '../src/client/errors.js'

const cards = [
  { id: 'K-AAAAAA', title: '父卡' },
  { id: 'K-BBBBBB', title: '子卡' },
]

test('errorText explains structured completion, archive and restore blockers with card titles', () => {
  assert.equal(
    errorText({ code: 'ACTIVE_CHILDREN', message: 'Card K-AAAAAA has unfinished subcards or descendants: K-BBBBBB (todo)', details: { children: [{ id: 'K-BBBBBB', title: '子卡', status: 'todo' }] } }, cards),
    '还有 1 张未完成的卡片：子卡（K-BBBBBB）',
  )
  assert.equal(
    errorText({ code: 'ACTIVE_CHILDREN', message: 'Card K-AAAAAA still has active subcards: K-BBBBBB', details: { children: [{ id: 'K-BBBBBB', title: '子卡', status: 'done' }] } }, cards),
    '请先归档或移走这些子卡：子卡（K-BBBBBB）',
  )
  assert.equal(
    errorText({ code: 'DEPENDENCY_CONFLICT', message: 'Card K-AAAAAA is still referenced by: K-BBBBBB', details: { referencedBy: ['K-BBBBBB', 'K-MISSING'] } }, cards),
    '仍被这些卡片引用，无法完成操作：子卡（K-BBBBBB）、K-MISSING',
  )
  assert.equal(
    errorText({ code: 'DEPENDENCY_CONFLICT', message: 'Cannot restore K-BBBBBB', details: { blockers: ['K-AAAAAA'] } }, cards),
    '需要先恢复这些关联卡片：父卡（K-AAAAAA）',
  )
})

test('errorText keeps the localized prefix for revision conflicts and generic validation errors', () => {
  assert.equal(
    errorText({ code: 'REVISION_CONFLICT', message: 'The board changed since it was read. Refresh and retry.' }),
    '看板已被其他操作更新，已刷新，请重试：The board changed since it was read. Refresh and retry.',
  )
  assert.equal(errorText({ code: 'CYCLE', message: 'Dependencies would form a cycle' }), '上下级或依赖关系不能成环：Dependencies would form a cycle')
  assert.equal(errorText({ code: 'SOMETHING_ELSE', message: 'Custom failure' }), 'Custom failure')
  assert.equal(errorText(null), '操作失败，请重试')
})
