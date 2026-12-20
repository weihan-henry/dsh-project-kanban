export const SCHEMA_VERSION = 1

export const DEFAULT_COLUMNS = Object.freeze([
  Object.freeze({ id: 'todo', title: 'Todo' }),
  Object.freeze({ id: 'doing', title: '正在做' }),
  Object.freeze({ id: 'review', title: '待验收' }),
  Object.freeze({ id: 'done', title: '完成' }),
  Object.freeze({ id: 'backlog', title: 'Backlog' }),
])

export const COLUMN_IDS = Object.freeze(DEFAULT_COLUMNS.map(column => column.id))
export const DEFAULT_STATUS = 'todo'
export const DEFAULT_PRIORITY = 50
export const RANK_STEP = 1024
export const MAX_TITLE_CHARS = 200
export const MAX_DESCRIPTION_BYTES = 64 * 1024
export const MAX_TAGS_PER_CARD = 20
export const MAX_TAG_CHARS = 24
export const MAX_COLUMNS = 20
export const MAX_COLUMN_TITLE_CHARS = 30
export const COLUMN_COLOR_PALETTE = Object.freeze([
  '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6',
])
export const DEFAULT_COLUMN_COLOR_OPTIONS = Object.freeze([
  Object.freeze({ value: 'default:todo', css: 'var(--kb-todo)', label: '默认 Todo（蓝）' }),
  Object.freeze({ value: 'default:doing', css: 'var(--kb-doing)', label: '默认 正在做（琥珀）' }),
  Object.freeze({ value: 'default:review', css: 'var(--kb-review)', label: '默认 待验收（紫）' }),
  Object.freeze({ value: 'default:done', css: 'var(--kb-done)', label: '默认 完成（绿）' }),
  Object.freeze({ value: 'default:backlog', css: 'var(--kb-backlog)', label: '默认 Backlog（灰蓝）' }),
])
export const DEFAULT_COLUMN_COLOR_VALUES = Object.freeze(DEFAULT_COLUMN_COLOR_OPTIONS.map(option => option.value))
export const ALLOWED_COLUMN_COLORS = Object.freeze([...COLUMN_COLOR_PALETTE, ...DEFAULT_COLUMN_COLOR_VALUES])
export const ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
export const ID_PATTERN = /^K-[2-9A-HJ-NP-Z]{6}$/

export const CREATE_FIELDS = Object.freeze([
  'title', 'description', 'status', 'priority', 'parentId', 'startDate', 'endDate', 'dependsOn', 'tags',
])
export const UPDATE_FIELDS = Object.freeze([
  'title', 'description', 'priority', 'parentId', 'startDate', 'endDate', 'dependsOn', 'tags',
])

export const PRIORITY_MIN = 0
export const PRIORITY_MAX = 100
