// src/host/index.js
import { isAbsolute, resolve as resolve2 } from "node:path";

// src/host/errors.js
var KanbanError = class extends Error {
  constructor(code, message, details = void 0, status = void 0) {
    super(message);
    this.name = "KanbanError";
    this.code = code;
    this.details = details;
    this.status = status ?? STATUS_BY_CODE[code] ?? 400;
  }
};
var STATUS_BY_CODE = {
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  CARD_ARCHIVED: 409,
  REVISION_CONFLICT: 409,
  CYCLE: 409,
  ACTIVE_CHILDREN: 409,
  DEPENDENCY_CONFLICT: 409,
  BOARD_CORRUPT: 422,
  WORKDIR_UNAVAILABLE: 400,
  UNKNOWN_METHOD: 404,
  FORBIDDEN: 403,
  PAYLOAD_TOO_LARGE: 413,
  INTERNAL: 500
};
function fail(code, message, details = void 0) {
  throw new KanbanError(code, message, details);
}
function isKanbanError(error) {
  return error instanceof KanbanError || error !== null && typeof error === "object" && typeof error.code === "string" && error.name === "KanbanError";
}

// src/shared/constants.js
var SCHEMA_VERSION = 1;
var DEFAULT_COLUMNS = Object.freeze([
  Object.freeze({ id: "todo", title: "Todo" }),
  Object.freeze({ id: "doing", title: "\u6B63\u5728\u505A" }),
  Object.freeze({ id: "review", title: "\u5F85\u9A8C\u6536" }),
  Object.freeze({ id: "done", title: "\u5B8C\u6210" }),
  Object.freeze({ id: "backlog", title: "Backlog" })
]);
var COLUMN_IDS = Object.freeze(DEFAULT_COLUMNS.map((column) => column.id));
var DEFAULT_STATUS = "todo";
var DEFAULT_PRIORITY = 50;
var RANK_STEP = 1024;
var MAX_TITLE_CHARS = 200;
var MAX_DESCRIPTION_BYTES = 64 * 1024;
var MAX_TAGS_PER_CARD = 20;
var MAX_TAG_CHARS = 24;
var MAX_COLUMNS = 20;
var MAX_COLUMN_TITLE_CHARS = 30;
var COLUMN_COLOR_PALETTE = Object.freeze([
  "#f7768e",
  "#9ece6a",
  "#e0af68",
  "#7aa2f7",
  "#bb9af7",
  "#7dcfff",
  "#a9b1d6"
]);
var DEFAULT_COLUMN_COLOR_OPTIONS = Object.freeze([
  Object.freeze({ value: "default:todo", css: "var(--kb-todo)", label: "\u9ED8\u8BA4 Todo\uFF08\u84DD\uFF09" }),
  Object.freeze({ value: "default:doing", css: "var(--kb-doing)", label: "\u9ED8\u8BA4 \u6B63\u5728\u505A\uFF08\u7425\u73C0\uFF09" }),
  Object.freeze({ value: "default:review", css: "var(--kb-review)", label: "\u9ED8\u8BA4 \u5F85\u9A8C\u6536\uFF08\u7D2B\uFF09" }),
  Object.freeze({ value: "default:done", css: "var(--kb-done)", label: "\u9ED8\u8BA4 \u5B8C\u6210\uFF08\u7EFF\uFF09" }),
  Object.freeze({ value: "default:backlog", css: "var(--kb-backlog)", label: "\u9ED8\u8BA4 Backlog\uFF08\u7070\u84DD\uFF09" })
]);
var DEFAULT_COLUMN_COLOR_VALUES = Object.freeze(DEFAULT_COLUMN_COLOR_OPTIONS.map((option) => option.value));
var ALLOWED_COLUMN_COLORS = Object.freeze([...COLUMN_COLOR_PALETTE, ...DEFAULT_COLUMN_COLOR_VALUES]);
var ID_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
var ID_PATTERN = /^K-[2-9A-HJ-NP-Z]{6}$/;
var CREATE_FIELDS = Object.freeze([
  "title",
  "description",
  "status",
  "priority",
  "parentId",
  "startDate",
  "endDate",
  "dependsOn",
  "tags"
]);
var UPDATE_FIELDS = Object.freeze([
  "title",
  "description",
  "priority",
  "parentId",
  "startDate",
  "endDate",
  "dependsOn",
  "tags"
]);
var PRIORITY_MIN = 0;
var PRIORITY_MAX = 100;

// src/host/model.js
function newEmptyBoard() {
  return {
    schemaVersion: SCHEMA_VERSION,
    boardId: "default",
    revision: 0,
    columns: DEFAULT_COLUMNS.map((column) => ({ id: column.id, title: column.title })),
    archivedColumns: [],
    cards: []
  };
}
function nowIso(clock) {
  return (clock?.() ?? /* @__PURE__ */ new Date()).toISOString();
}
function todayLocal(clock) {
  const date = clock?.() ?? /* @__PURE__ */ new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
function generateCardId(existingIds, randomInt2 = defaultRandomInt) {
  for (let attempt = 0; attempt < 1e3; attempt++) {
    let suffix = "";
    for (let i = 0; i < 6; i++) suffix += ID_ALPHABET[randomInt2(ID_ALPHABET.length)];
    const id = `K-${suffix}`;
    if (!existingIds.has(id)) return id;
  }
  throw new KanbanError("INTERNAL", "Unable to allocate a unique card id");
}
function generateScopedId(prefix, existingIds, randomInt2 = defaultRandomInt) {
  for (let attempt = 0; attempt < 1e3; attempt++) {
    let suffix = "";
    for (let i = 0; i < 6; i++) suffix += ID_ALPHABET[randomInt2(ID_ALPHABET.length)];
    const id = `${prefix}${suffix}`;
    if (!existingIds.has(id)) return id;
  }
  throw new KanbanError("INTERNAL", `Unable to allocate a unique ${prefix} id`);
}
function defaultRandomInt(max) {
  return Math.floor(Math.random() * max);
}
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}
function assertAllowedKeys(object, allowed, label) {
  if (!isPlainObject(object)) fail("INVALID_INPUT", `${label} must be an object`);
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) fail("INVALID_INPUT", `Unknown or read-only field "${key}" in ${label}`);
  }
}
function requireTitle(value) {
  if (typeof value !== "string") fail("INVALID_INPUT", "title must be a string");
  const title = value.trim();
  if (title.length === 0) fail("INVALID_INPUT", "title must not be blank");
  if ([...title].length > MAX_TITLE_CHARS) fail("INVALID_INPUT", `title must be at most ${MAX_TITLE_CHARS} characters`);
  return title;
}
function requireDescription(value) {
  if (typeof value !== "string") fail("INVALID_INPUT", "description must be a string");
  if (Buffer.byteLength(value, "utf8") > MAX_DESCRIPTION_BYTES) {
    fail("INVALID_INPUT", `description must be at most ${MAX_DESCRIPTION_BYTES} UTF-8 bytes`);
  }
  return value;
}
function normalizeTag(value) {
  if (typeof value !== "string") fail("INVALID_INPUT", "each tag must be a string");
  const tag = value.trim().replace(/^#+/, "").replace(/\s+/g, " ");
  if (tag.length === 0) fail("INVALID_INPUT", "tag must not be blank");
  if ([...tag].length > MAX_TAG_CHARS) fail("INVALID_INPUT", `each tag must be at most ${MAX_TAG_CHARS} characters`);
  if (/[\u0000-\u001f\u007f,]/.test(tag)) fail("INVALID_INPUT", "tag contains invalid characters");
  return tag;
}
function requireTags(value) {
  if (!Array.isArray(value)) fail("INVALID_INPUT", "tags must be an array of strings");
  if (value.length > MAX_TAGS_PER_CARD) fail("INVALID_INPUT", `tags must contain at most ${MAX_TAGS_PER_CARD} entries`);
  const result = [];
  const seen = /* @__PURE__ */ new Set();
  for (const raw of value) {
    const tag = normalizeTag(raw);
    const key = tag.toLowerCase();
    if (seen.has(key)) fail("INVALID_INPUT", `tags contains duplicate tag ${tag}`);
    seen.add(key);
    result.push(tag);
  }
  return result;
}
function requirePriority(value) {
  if (typeof value !== "number" || !Number.isInteger(value)) fail("INVALID_INPUT", "priority must be an integer from 0 to 100");
  if (value < PRIORITY_MIN || value > PRIORITY_MAX) fail("INVALID_INPUT", "priority must be an integer from 0 to 100");
  return value;
}
function requireColumnTitle(value) {
  if (typeof value !== "string") fail("INVALID_INPUT", "column title must be a string");
  const title = value.trim();
  if (title.length === 0) fail("INVALID_INPUT", "column title must not be blank");
  if ([...title].length > MAX_COLUMN_TITLE_CHARS) fail("INVALID_INPUT", `column title must be at most ${MAX_COLUMN_TITLE_CHARS} characters`);
  if (/[\u0000-\u001f\u007f]/.test(title)) fail("INVALID_INPUT", "column title contains invalid characters");
  return title;
}
function isValidColumnId(id) {
  return typeof id === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(id);
}
function normalizeColumnColor(value) {
  if (value === null || value === void 0) return null;
  if (typeof value !== "string" || !ALLOWED_COLUMN_COLORS.includes(value)) {
    fail("INVALID_INPUT", `column color must be one of: ${ALLOWED_COLUMN_COLORS.join(", ")}`);
  }
  return value;
}
function isValidDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function normalizeNullableDate(value, label) {
  if (value === null || value === void 0) return null;
  if (!isValidDate(value)) fail("INVALID_INPUT", `${label} must be null or a valid YYYY-MM-DD date`);
  return value;
}
function assertDateOrder(startDate, endDate) {
  if (startDate !== null && endDate !== null && endDate < startDate) {
    fail("INVALID_INPUT", "endDate must be on or after startDate");
  }
}
function requireColumnId(board, status) {
  if (typeof status !== "string" || !board.columns.some((column) => column.id === status)) {
    fail("INVALID_INPUT", `status must be one of: ${board.columns.map((column) => column.id).join(", ")}`);
  }
  return status;
}
function getCard(board, id) {
  return board.cards.find((card) => card.id === id);
}
function requireCard(board, id) {
  if (typeof id !== "string" || id.length === 0) fail("INVALID_INPUT", "id must be a non-empty string");
  const card = getCard(board, id);
  if (card === void 0) fail("NOT_FOUND", `Card ${id} was not found`);
  return card;
}
function activeCards(board) {
  return board.cards.filter((card) => card.archivedAt === null);
}
function activeChildren(board, parentId) {
  return board.cards.filter((card) => card.parentId === parentId && card.archivedAt === null);
}
function activeDescendants(board, parentId) {
  const result = [];
  const visit = (id) => {
    for (const child of activeChildren(board, id)) {
      result.push(child);
      visit(child.id);
    }
  };
  visit(parentId);
  return result;
}
function sortActiveInColumn(board, columnId) {
  return activeCards(board).filter((card) => card.status === columnId).sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
}
function recomputeChildIds(board) {
  const childrenByParent = new Map(board.cards.map((card) => [card.id, []]));
  for (const card of board.cards) {
    if (card.parentId !== null) childrenByParent.get(card.parentId)?.push(card.id);
  }
  for (const card of board.cards) card.childIds = childrenByParent.get(card.id) ?? [];
}
function assertParentAvailable(board, cardId, parentId) {
  if (parentId === null) return;
  if (parentId === cardId) fail("CYCLE", "A card cannot be its own parent");
  const parent = getCard(board, parentId);
  if (parent === void 0) fail("NOT_FOUND", `Parent card ${parentId} was not found`);
  if (parent.archivedAt !== null) fail("DEPENDENCY_CONFLICT", `Parent card ${parentId} is archived`);
  const seen = /* @__PURE__ */ new Set([cardId]);
  let cursor = parent;
  while (cursor !== void 0) {
    if (seen.has(cursor.id)) fail("CYCLE", `Setting parent to ${parentId} would create a hierarchy cycle`);
    seen.add(cursor.id);
    cursor = cursor.parentId === null ? void 0 : getCard(board, cursor.parentId);
  }
}
function assertDependenciesAvailable(board, cardId, dependsOn) {
  if (!Array.isArray(dependsOn)) fail("INVALID_INPUT", "dependsOn must be an array of card ids");
  const unique = [];
  const seen = /* @__PURE__ */ new Set();
  for (const depId of dependsOn) {
    if (typeof depId !== "string" || depId.length === 0) fail("INVALID_INPUT", "dependsOn must contain card ids");
    if (seen.has(depId)) fail("INVALID_INPUT", `dependsOn contains duplicate card id ${depId}`);
    seen.add(depId);
    if (depId === cardId) fail("CYCLE", "A card cannot depend on itself");
    const target = getCard(board, depId);
    if (target === void 0) fail("NOT_FOUND", `Dependency card ${depId} was not found`);
    if (target.archivedAt !== null) fail("DEPENDENCY_CONFLICT", `Dependency card ${depId} is archived`);
    unique.push(depId);
  }
  return unique;
}
function assertNoDependencyCycle(board, startId) {
  const visiting = /* @__PURE__ */ new Set();
  const done = /* @__PURE__ */ new Set();
  const visit = (id) => {
    if (visiting.has(id)) fail("CYCLE", "Dependencies would form a cycle");
    if (done.has(id)) return;
    visiting.add(id);
    const card = getCard(board, id);
    for (const dep of card?.dependsOn ?? []) visit(dep);
    visiting.delete(id);
    done.add(id);
  };
  visit(startId);
}
function assertNoParentCycles(board) {
  const done = /* @__PURE__ */ new Set();
  const check = (id, trail) => {
    if (trail.has(id)) fail("BOARD_CORRUPT", `Parent hierarchy contains a cycle at ${id}`);
    if (done.has(id)) return;
    trail.add(id);
    const card = getCard(board, id);
    if (card?.parentId !== null && card?.parentId !== void 0) {
      if (getCard(board, card.parentId) === void 0) fail("BOARD_CORRUPT", `Card ${id} references missing parent ${card.parentId}`);
      check(card.parentId, trail);
    }
    trail.delete(id);
    done.add(id);
  };
  for (const card of board.cards) check(card.id, /* @__PURE__ */ new Set());
}
function assertNoDependencyCycles(board) {
  const visiting = /* @__PURE__ */ new Set();
  const done = /* @__PURE__ */ new Set();
  const visit = (id) => {
    if (visiting.has(id)) fail("BOARD_CORRUPT", `Dependency graph contains a cycle involving ${id}`);
    if (done.has(id)) return;
    visiting.add(id);
    const card = getCard(board, id);
    for (const dep of card?.dependsOn ?? []) visit(dep);
    visiting.delete(id);
    done.add(id);
  };
  for (const card of board.cards) visit(card.id);
}
function assignRanksInOrder(board, columnId, orderedIds) {
  const byId = new Map(board.cards.map((card) => [card.id, card]));
  orderedIds.forEach((id, index) => {
    const card = byId.get(id);
    if (card !== void 0) card.rank = (index + 1) * RANK_STEP;
  });
}
function reindexActiveColumn(board, columnId) {
  assignRanksInOrder(board, columnId, sortActiveInColumn(board, columnId).map((card) => card.id));
}
function childProgress(board, cardId) {
  const children = activeChildren(board, cardId);
  return {
    total: children.length,
    done: children.filter((child) => child.status === "done").length
  };
}
function unmetDependencies(board, card) {
  return (card.dependsOn ?? []).map((depId) => getCard(board, depId)).filter((dep) => dep !== void 0 && dep.status !== "done").map((dep) => ({ id: dep.id, title: dep.title, status: dep.status }));
}
function dependencyWarnings(board, card) {
  return unmetDependencies(board, card).map((dep) => ({
    type: "unmet_dependency",
    cardId: card.id,
    dependencyId: dep.id,
    dependencyTitle: dep.title,
    dependencyStatus: dep.status
  }));
}
function isOverdue(card, today) {
  return card.archivedAt === null && card.status !== "done" && card.endDate !== null && card.endDate < today;
}
function validateStoredBoard(board) {
  const corrupt = (message) => {
    throw new KanbanError("BOARD_CORRUPT", message);
  };
  if (!isPlainObject(board)) corrupt("Board file must contain a JSON object");
  if (board.schemaVersion !== SCHEMA_VERSION) corrupt(`Unsupported schemaVersion ${String(board.schemaVersion)}; expected ${SCHEMA_VERSION}`);
  if (typeof board.boardId !== "string" || board.boardId.length === 0) corrupt("boardId must be a non-empty string");
  if (!Number.isInteger(board.revision) || board.revision < 0) corrupt("revision must be a non-negative integer");
  if (!Array.isArray(board.columns) || board.columns.length === 0 || board.columns.length > MAX_COLUMNS) corrupt(`columns must contain between 1 and ${MAX_COLUMNS} columns`);
  const activeColumnIds = /* @__PURE__ */ new Set();
  board.columns.forEach((column, index) => {
    if (!isPlainObject(column)) corrupt(`columns[${index}] must be an object`);
    if (!isValidColumnId(column.id)) corrupt(`columns[${index}].id is invalid`);
    if (activeColumnIds.has(column.id)) corrupt(`Duplicate column id ${column.id}`);
    activeColumnIds.add(column.id);
    if (typeof column.title !== "string" || column.title.trim() === "" || [...column.title].length > MAX_COLUMN_TITLE_CHARS || column.title !== column.title.trim() || /[\u0000-\u001f\u007f]/.test(column.title)) corrupt(`columns[${index}].title is invalid`);
    if (column.color !== void 0 && (typeof column.color !== "string" || !ALLOWED_COLUMN_COLORS.includes(column.color))) corrupt(`columns[${index}].color is invalid`);
  });
  const archivedColumns = board.archivedColumns ?? [];
  if (!Array.isArray(archivedColumns)) corrupt("archivedColumns must be an array");
  if (!Array.isArray(board.cards)) corrupt("cards must be an array");
  const archivedColumnIds = /* @__PURE__ */ new Set();
  const archivedRecordIds = /* @__PURE__ */ new Set();
  const archivedColumnCardIds = /* @__PURE__ */ new Set();
  const existingCardIds = new Set(board.cards.map((card) => card?.id));
  for (const record of archivedColumns) {
    if (!isPlainObject(record)) corrupt("Each archived column must be an object");
    if (typeof record.id !== "string" || record.id.length === 0 || archivedRecordIds.has(record.id)) corrupt("Invalid or duplicate archived column record id");
    archivedRecordIds.add(record.id);
    if (!isPlainObject(record.column) || !isValidColumnId(record.column.id) || activeColumnIds.has(record.column.id) || archivedColumnIds.has(record.column.id)) corrupt("Invalid or duplicate archived column id");
    if (typeof record.column.title !== "string" || record.column.title.trim() === "" || [...record.column.title].length > MAX_COLUMN_TITLE_CHARS) corrupt("Invalid archived column title");
    if (record.column.color !== void 0 && (typeof record.column.color !== "string" || !ALLOWED_COLUMN_COLORS.includes(record.column.color))) corrupt("Invalid archived column color");
    if (typeof record.archivedAt !== "string" || Number.isNaN(Date.parse(record.archivedAt))) corrupt("Invalid archived column archivedAt");
    if (!Number.isInteger(record.index) || record.index < 0) corrupt("Invalid archived column index");
    if (!Array.isArray(record.cardIds) || record.cardIds.some((id) => typeof id !== "string" || !existingCardIds.has(id))) corrupt("Invalid archived column cardIds");
    archivedColumnIds.add(record.column.id);
    for (const id of record.cardIds) {
      if (archivedColumnCardIds.has(id)) corrupt(`Card ${id} belongs to more than one archived column`);
      archivedColumnCardIds.add(id);
    }
  }
  const ids = /* @__PURE__ */ new Set();
  for (const card of board.cards) {
    if (!isPlainObject(card)) corrupt("Each card must be an object");
    if (typeof card.id !== "string" || !ID_PATTERN.test(card.id)) corrupt(`Invalid card id ${String(card.id)}`);
    if (ids.has(card.id)) corrupt(`Duplicate card id ${card.id}`);
    ids.add(card.id);
  }
  const expectedChildIds = new Map(board.cards.map((card) => [card.id, []]));
  for (const card of board.cards) {
    if (card.parentId !== null) {
      if (typeof card.parentId !== "string" || !ids.has(card.parentId)) corrupt(`Card ${card.id} references missing parent ${String(card.parentId)}`);
      expectedChildIds.get(card.parentId).push(card.id);
    }
  }
  for (const card of board.cards) {
    const where = `Card ${card.id}`;
    if (typeof card.title !== "string" || card.title.trim() === "" || [...card.title].length > MAX_TITLE_CHARS || card.title !== card.title.trim()) corrupt(`${where} has an invalid title`);
    if (typeof card.description !== "string" || Buffer.byteLength(card.description, "utf8") > MAX_DESCRIPTION_BYTES) corrupt(`${where} has an invalid description`);
    if (typeof card.status !== "string" || !activeColumnIds.has(card.status) && !archivedColumnIds.has(card.status)) corrupt(`${where} has invalid status ${String(card.status)}`);
    if (card.archivedAt === null && !activeColumnIds.has(card.status)) corrupt(`${where} is active but its column ${card.status} is archived`);
    if (typeof card.rank !== "number" || !Number.isFinite(card.rank)) corrupt(`${where} has an invalid rank`);
    if (!Number.isInteger(card.priority) || card.priority < PRIORITY_MIN || card.priority > PRIORITY_MAX) corrupt(`${where} has an invalid priority`);
    if (card.parentId !== null && (typeof card.parentId !== "string" || !ids.has(card.parentId))) corrupt(`${where} has an invalid parentId`);
    if (!Array.isArray(card.childIds) || card.childIds.some((id) => typeof id !== "string")) corrupt(`${where} has invalid childIds`);
    const expected = expectedChildIds.get(card.id);
    if (card.childIds.length !== expected.length || card.childIds.some((id, index) => id !== expected[index])) corrupt(`${where} has childIds inconsistent with parentId`);
    if (!Array.isArray(card.dependsOn) || card.dependsOn.some((id) => typeof id !== "string" || !ids.has(id))) corrupt(`${where} has invalid dependsOn`);
    if (new Set(card.dependsOn).size !== card.dependsOn.length) corrupt(`${where} has duplicate dependsOn entries`);
    if (card.dependsOn.includes(card.id)) corrupt(`${where} depends on itself`);
    if (card.startDate !== null && !isValidDate(card.startDate)) corrupt(`${where} has invalid startDate`);
    if (card.endDate !== null && !isValidDate(card.endDate)) corrupt(`${where} has invalid endDate`);
    if (card.startDate !== null && card.endDate !== null && card.endDate < card.startDate) corrupt(`${where} ends before it starts`);
    if (card.tags !== void 0) {
      if (!Array.isArray(card.tags) || card.tags.length > MAX_TAGS_PER_CARD) corrupt(`${where} has invalid tags`);
      const seenTags = /* @__PURE__ */ new Set();
      for (const tag of card.tags) {
        if (typeof tag !== "string" || tag.length === 0 || tag !== tag.trim() || [...tag].length > MAX_TAG_CHARS || /[\u0000-\u001f\u007f,]/.test(tag)) {
          corrupt(`${where} has an invalid tag`);
        }
        const key = tag.toLowerCase();
        if (seenTags.has(key)) corrupt(`${where} has duplicate tags`);
        seenTags.add(key);
      }
    }
    for (const field of ["createdAt", "updatedAt"]) {
      if (typeof card[field] !== "string" || Number.isNaN(Date.parse(card[field]))) corrupt(`${where} has invalid ${field}`);
    }
    for (const field of ["archivedAt", "completedAt"]) {
      if (card[field] !== null && (typeof card[field] !== "string" || Number.isNaN(Date.parse(card[field])))) corrupt(`${where} has invalid ${field}`);
    }
  }
  assertNoParentCycles(board);
  assertNoDependencyCycles(board);
  for (const card of board.cards) {
    if (card.archivedAt === null) {
      if (card.parentId !== null && getCard(board, card.parentId)?.archivedAt !== null) corrupt(`Active card ${card.id} has an archived parent`);
      for (const depId of card.dependsOn) {
        if (getCard(board, depId)?.archivedAt !== null) corrupt(`Active card ${card.id} depends on archived card ${depId}`);
      }
    }
  }
  for (const record of archivedColumns) {
    for (const id of record.cardIds) {
      const card = getCard(board, id);
      if (card.archivedAt === null || card.status !== record.column.id) corrupt(`Card ${id} is inconsistent with its archived column`);
    }
  }
  return board;
}

// src/host/rpc.js
var API_PREFIX = "/project-kanban/api/";
var MAX_RPC_BODY_BYTES = 1024 * 1024;
function writeJson(res, status, body) {
  if (res.headersSent) {
    res.destroy?.();
    return;
  }
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(JSON.stringify(body));
}
function writeError(res, error) {
  if (isKanbanError(error)) {
    const body = { code: error.code, message: error.message };
    if (error.details !== void 0) body.details = error.details;
    writeJson(res, error.status ?? 400, { ok: false, error: body });
    return;
  }
  writeJson(res, 500, {
    ok: false,
    error: { code: "INTERNAL", message: error instanceof Error ? error.message : "Internal error" }
  });
}
async function readJsonBody(req, limit = MAX_RPC_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    total += buffer.length;
    if (total > limit) fail("PAYLOAD_TOO_LARGE", "Request body is too large");
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    fail("INVALID_INPUT", "Request body is not valid JSON");
  }
}
function buildKanbanApi(service) {
  const sessionOf = (payload) => {
    if (!isPlainObject(payload)) fail("INVALID_INPUT", "Request payload must be an object");
    if (typeof payload.sessionId !== "string" || payload.sessionId.trim() === "") {
      fail("INVALID_INPUT", "sessionId is required");
    }
    return payload.sessionId;
  };
  return {
    async getBoard(payload) {
      return service.getBoard(sessionOf(payload));
    },
    async createCard(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, ...args } = payload;
      return service.createCard(sessionId, args);
    },
    async updateCard(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, id, changes, expectedRevision } = payload;
      return service.updateCard(sessionId, { id, changes, expectedRevision });
    },
    async moveCard(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, id, status, position, completeChildren, expectedRevision } = payload;
      return service.moveCard(sessionId, { id, status, position, completeChildren, expectedRevision });
    },
    async archiveCard(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, id, archived, expectedRevision } = payload;
      return service.archiveCard(sessionId, { id, archived, expectedRevision });
    },
    async setParent(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, cardIds, parentId, expectedRevision } = payload;
      return service.setParent(sessionId, { cardIds, parentId, expectedRevision });
    },
    async duplicateCards(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, cardIds, expectedRevision } = payload;
      return service.duplicateCards(sessionId, { cardIds, expectedRevision });
    },
    async archiveCards(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, cardIds, expectedRevision } = payload;
      return service.archiveCards(sessionId, { cardIds, expectedRevision });
    },
    async insertColumn(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, nearColumnId, side, title, expectedRevision } = payload;
      return service.insertColumn(sessionId, { nearColumnId, side, title, expectedRevision });
    },
    async renameColumn(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, id, title, color, expectedRevision } = payload;
      return service.renameColumn(sessionId, { id, title, color, expectedRevision });
    },
    async setColumnColor(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, id, color, expectedRevision } = payload;
      return service.renameColumn(sessionId, { id, color, expectedRevision });
    },
    async archiveColumn(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, columnId, expectedRevision } = payload;
      return service.archiveColumn(sessionId, { columnId, expectedRevision });
    },
    async restoreColumn(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, archiveId, expectedRevision } = payload;
      return service.restoreColumn(sessionId, { archiveId, expectedRevision });
    },
    async purgeCard(payload) {
      const sessionId = sessionOf(payload);
      const { sessionId: _ignored, id, expectedRevision } = payload;
      return service.purgeCard(sessionId, { id, expectedRevision });
    }
  };
}
function registerKanbanRoutes(ctx, service, fence) {
  const api = buildKanbanApi(service);
  ctx.effect(() => ctx.webServer.register({
    auth: "anonymous",
    kind: "prefix",
    path: "/project-kanban/api",
    handler: async (req, res) => {
      try {
        if (!fence(req)) {
          writeJson(res, 403, { ok: false, error: { code: "FORBIDDEN", message: "Forbidden" } });
          return;
        }
        if (req.method !== "POST") {
          writeJson(res, 405, { ok: false, error: { code: "METHOD_NOT_ALLOWED", message: "Use POST" } });
          return;
        }
        const pathname = new URL(req.url ?? "/", "http://dsh.internal").pathname;
        const method = pathname.startsWith(API_PREFIX) ? pathname.slice(API_PREFIX.length) : "";
        if (method === "" || method.includes("/")) {
          writeJson(res, 404, { ok: false, error: { code: "UNKNOWN_METHOD", message: "Unknown Kanban API method" } });
          return;
        }
        const handler = Object.hasOwn(api, method) ? api[method] : void 0;
        if (typeof handler !== "function") {
          writeJson(res, 404, { ok: false, error: { code: "UNKNOWN_METHOD", message: `Unknown Kanban API method "${method}"` } });
          return;
        }
        const payload = await readJsonBody(req);
        const value = await handler(payload);
        writeJson(res, 200, { ok: true, value });
      } catch (error) {
        writeError(res, error);
      }
    }
  }), "project-kanban: /project-kanban/api routes");
}

// src/host/service.js
import { basename } from "node:path";
function randomInt(max) {
  return Math.floor(Math.random() * max);
}
function parsePosition(position) {
  if (position === void 0 || position === null) return { kind: "top" };
  if (typeof position !== "string") fail("INVALID_INPUT", 'position must be "top", "bottom", "before:<id>", or "after:<id>"');
  if (position === "top" || position === "bottom") return { kind: position };
  for (const prefix of ["before:", "after:"]) {
    if (position.startsWith(prefix)) {
      const target = position.slice(prefix.length);
      if (target.length === 0) fail("INVALID_INPUT", `position "${prefix}<id>" requires a target card id`);
      return { kind: prefix.slice(0, -1), target };
    }
  }
  fail("INVALID_INPUT", 'position must be "top", "bottom", "before:<id>", or "after:<id>"');
}
function validateExpectedRevisionShape(expectedRevision) {
  if (expectedRevision !== void 0 && expectedRevision !== null && (typeof expectedRevision !== "string" || expectedRevision.length === 0)) {
    fail("INVALID_INPUT", "expectedRevision must be a non-empty string when provided");
  }
}
function requireCardIds(value, label = "cardIds") {
  if (!Array.isArray(value) || value.length === 0) fail("INVALID_INPUT", `${label} must be a non-empty array of card ids`);
  if (value.length > 100) fail("INVALID_INPUT", `${label} accepts at most 100 cards`);
  const seen = /* @__PURE__ */ new Set();
  for (const id of value) {
    if (typeof id !== "string" || id.length === 0) fail("INVALID_INPUT", `${label} must contain card ids`);
    if (seen.has(id)) fail("INVALID_INPUT", `${label} contains duplicate card id ${id}`);
    seen.add(id);
  }
  return [...seen];
}
var KanbanService = class {
  constructor({ store, resolveWorkdir, clock, randomInt: random = randomInt }) {
    this.store = store;
    this.resolveWorkdir = resolveWorkdir;
    this.clock = clock ?? (() => /* @__PURE__ */ new Date());
    this.randomInt = random;
  }
  async #workdir(sessionId) {
    if (typeof sessionId !== "string" || sessionId.trim() === "") fail("INVALID_INPUT", "A valid session id is required");
    let workdir;
    try {
      workdir = await this.resolveWorkdir(sessionId);
    } catch (error) {
      if (error instanceof KanbanError) throw error;
      throw new KanbanError("WORKDIR_UNAVAILABLE", `Could not resolve the working directory for session ${sessionId}`);
    }
    if (typeof workdir !== "string" || workdir.trim() === "") {
      fail("WORKDIR_UNAVAILABLE", `Could not resolve the working directory for session ${sessionId}`);
    }
    return workdir;
  }
  #view(board, meta) {
    const view = {
      workdir: meta.location.workdir,
      workdirName: basename(meta.location.workdir) || meta.location.workdir,
      boardFile: meta.location.boardFile,
      revision: meta.token,
      columns: board.columns.map((column) => ({ ...column })),
      archivedColumns: structuredClone(board.archivedColumns ?? []),
      cards: structuredClone(board.cards),
      archivedCount: board.cards.filter((card) => card.archivedAt !== null).length,
      archivedColumnCount: (board.archivedColumns ?? []).length
    };
    if (meta.invalidFile) view.invalidFile = { ...meta.invalidFile };
    return view;
  }
  #assertExpected(expectedRevision, currentToken) {
    validateExpectedRevisionShape(expectedRevision);
    if (expectedRevision === void 0 || expectedRevision === null) return;
    if (expectedRevision !== currentToken) {
      fail("REVISION_CONFLICT", "The board changed since it was read. Refresh and retry.", {
        currentRevision: currentToken
      });
    }
  }
  #summary(board, card) {
    return {
      id: card.id,
      title: card.title,
      status: card.status,
      priority: card.priority,
      parentId: card.parentId,
      tags: [...card.tags ?? []],
      archivedAt: card.archivedAt
    };
  }
  #compactCard(board, card, today) {
    const progress = childProgress(board, card.id);
    return {
      id: card.id,
      title: card.title,
      status: card.status,
      priority: card.priority,
      parentId: card.parentId,
      childCount: progress.total,
      doneChildCount: progress.done,
      dependsOn: [...card.dependsOn],
      tags: [...card.tags ?? []],
      unmetDependencies: unmetDependencies(board, card),
      startDate: card.startDate,
      endDate: card.endDate,
      archivedAt: card.archivedAt,
      overdue: isOverdue(card, today)
    };
  }
  #fullCard(board, card, today) {
    const children = board.cards.filter((child) => child.parentId === card.id);
    const prerequisites = card.dependsOn.map((depId) => getCard(board, depId)).filter(Boolean);
    const blocks = board.cards.filter((other) => other.dependsOn.includes(card.id));
    const progress = childProgress(board, card.id);
    return {
      ...structuredClone(card),
      childProgress: progress,
      children: children.map((child) => this.#summary(board, child)),
      prerequisites: prerequisites.map((dep) => this.#summary(board, dep)),
      blocks: blocks.map((other) => this.#summary(board, other)),
      unmetDependencies: unmetDependencies(board, card),
      overdue: isOverdue(card, today)
    };
  }
  async getBoard(sessionId) {
    const workdir = await this.#workdir(sessionId);
    return this.store.read(workdir, (board, meta) => this.#view(board, meta));
  }
  async listCards(sessionId, args = {}) {
    assertAllowedKeys(args, ["status", "parentId", "query", "includeArchived"], "list arguments");
    const workdir = await this.#workdir(sessionId);
    const today = todayLocal(this.clock);
    return this.store.read(workdir, (board, meta) => {
      const includeArchived = args.includeArchived === true;
      if (args.includeArchived !== void 0 && typeof args.includeArchived !== "boolean") fail("INVALID_INPUT", "includeArchived must be a boolean");
      if (args.status !== void 0) requireColumnId(board, args.status);
      if (args.parentId !== void 0 && typeof args.parentId !== "string") fail("INVALID_INPUT", "parentId must be a card id string");
      if (args.query !== void 0 && typeof args.query !== "string") fail("INVALID_INPUT", "query must be a string");
      const query = args.query?.trim().toLowerCase() ?? "";
      const columnOrder = new Map(board.columns.map((column, index) => [column.id, index]));
      let cards = board.cards.filter((card) => includeArchived || card.archivedAt === null);
      if (args.status !== void 0) cards = cards.filter((card) => card.status === args.status);
      if (args.parentId !== void 0) cards = cards.filter((card) => card.parentId === args.parentId);
      if (query !== "") cards = cards.filter((card) => card.title.toLowerCase().includes(query) || card.id.toLowerCase().includes(query));
      cards = [...cards].sort((a, b) => (columnOrder.get(a.status) ?? 99) - (columnOrder.get(b.status) ?? 99) || a.rank - b.rank || a.id.localeCompare(b.id));
      const active = activeCards(board);
      const columns = board.columns.map((column) => ({
        id: column.id,
        title: column.title,
        count: active.filter((card) => card.status === column.id).length
      }));
      const result = {
        workdir: meta.location.workdir,
        workdirName: basename(meta.location.workdir) || meta.location.workdir,
        revision: meta.token,
        columns,
        total: cards.length,
        cards: cards.map((card) => this.#compactCard(board, card, today))
      };
      if (meta.invalidFile) result.invalidFile = { ...meta.invalidFile };
      return result;
    });
  }
  async getCard(sessionId, args) {
    assertAllowedKeys(args, ["id"], "card lookup");
    const workdir = await this.#workdir(sessionId);
    const today = todayLocal(this.clock);
    return this.store.read(workdir, (board, meta) => {
      const card = requireCard(board, args.id);
      const result = {
        workdir: meta.location.workdir,
        workdirName: basename(meta.location.workdir) || meta.location.workdir,
        revision: meta.token,
        card: this.#fullCard(board, card, today)
      };
      if (meta.invalidFile) result.invalidFile = { ...meta.invalidFile };
      return result;
    });
  }
  async createCard(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "createCard arguments must be an object");
    const { expectedRevision, ...input } = args;
    validateExpectedRevisionShape(expectedRevision);
    assertAllowedKeys(input, CREATE_FIELDS, "card input");
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(expectedRevision, meta.token);
      const title = requireTitle(input.title);
      const description = input.description === void 0 ? "" : requireDescription(input.description);
      const defaultStatus = draft.columns.some((column) => column.id === DEFAULT_STATUS) ? DEFAULT_STATUS : draft.columns[0].id;
      const status = input.status === void 0 ? defaultStatus : requireColumnId(draft, input.status);
      const priority = input.priority === void 0 ? DEFAULT_PRIORITY : requirePriority(input.priority);
      const startDate = normalizeNullableDate(input.startDate, "startDate");
      const endDate = normalizeNullableDate(input.endDate, "endDate");
      assertDateOrder(startDate, endDate);
      const parentId = input.parentId === void 0 ? null : input.parentId;
      if (parentId !== null && typeof parentId !== "string") fail("INVALID_INPUT", "parentId must be a card id or null");
      const id = generateCardId(new Set(draft.cards.map((card3) => card3.id)), this.randomInt);
      if (parentId !== null) assertParentAvailable(draft, id, parentId);
      const dependsOn = input.dependsOn === void 0 ? [] : assertDependenciesAvailable(draft, id, input.dependsOn);
      const tags = input.tags === void 0 ? [] : requireTags(input.tags);
      const card2 = {
        id,
        title,
        description,
        status,
        rank: 0,
        priority,
        parentId,
        childIds: [],
        dependsOn,
        tags,
        startDate,
        endDate,
        archivedAt: null,
        createdAt: now,
        updatedAt: now,
        completedAt: status === "done" ? now : null
      };
      draft.cards.push(card2);
      const ordered = [card2.id, ...sortActiveInColumn(draft, status).filter((other) => other.id !== card2.id).map((other) => other.id)];
      assignRanksInOrder(draft, status, ordered);
      return { cardId: card2.id, warnings: dependencyWarnings(draft, card2) };
    });
    const card = getCard(res.board, res.result.cardId);
    return {
      view: this.#view(res.board, res),
      card: structuredClone(card),
      warnings: res.result.warnings
    };
  }
  async updateCard(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "updateCard arguments must be an object");
    assertAllowedKeys(args, ["id", "changes", "expectedRevision"], "update request");
    validateExpectedRevisionShape(args.expectedRevision);
    if (typeof args.id !== "string" || args.id.length === 0) fail("INVALID_INPUT", "id must be a non-empty string");
    if (!isPlainObject(args.changes)) fail("INVALID_INPUT", "changes must be an object");
    assertAllowedKeys(args.changes, UPDATE_FIELDS, "changes");
    if (Object.keys(args.changes).length === 0) fail("INVALID_INPUT", "changes must contain at least one field");
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const card2 = requireCard(draft, args.id);
      if (card2.archivedAt !== null) fail("CARD_ARCHIVED", `Card ${card2.id} is archived; restore it before editing`);
      const changes = args.changes;
      let changed = false;
      if (hasOwn(changes, "title")) {
        const title = requireTitle(changes.title);
        if (title !== card2.title) {
          card2.title = title;
          changed = true;
        }
      }
      if (hasOwn(changes, "description")) {
        const description = requireDescription(changes.description);
        if (description !== card2.description) {
          card2.description = description;
          changed = true;
        }
      }
      if (hasOwn(changes, "priority")) {
        const priority = requirePriority(changes.priority);
        if (priority !== card2.priority) {
          card2.priority = priority;
          changed = true;
        }
      }
      if (hasOwn(changes, "startDate") || hasOwn(changes, "endDate")) {
        const startDate = hasOwn(changes, "startDate") ? normalizeNullableDate(changes.startDate, "startDate") : card2.startDate;
        const endDate = hasOwn(changes, "endDate") ? normalizeNullableDate(changes.endDate, "endDate") : card2.endDate;
        assertDateOrder(startDate, endDate);
        if (startDate !== card2.startDate || endDate !== card2.endDate) {
          card2.startDate = startDate;
          card2.endDate = endDate;
          changed = true;
        }
      }
      if (hasOwn(changes, "parentId")) {
        const parentId = changes.parentId;
        if (parentId !== null && typeof parentId !== "string") fail("INVALID_INPUT", "parentId must be a card id or null");
        if (parentId !== card2.parentId) {
          assertParentAvailable(draft, card2.id, parentId);
          card2.parentId = parentId;
          changed = true;
        }
      }
      if (hasOwn(changes, "dependsOn")) {
        const dependsOn = assertDependenciesAvailable(draft, card2.id, changes.dependsOn);
        const same = dependsOn.length === card2.dependsOn.length && dependsOn.every((id, index) => id === card2.dependsOn[index]);
        if (!same) {
          card2.dependsOn = dependsOn;
          assertNoDependencyCycle(draft, card2.id);
          changed = true;
        }
      }
      if (hasOwn(changes, "tags")) {
        const tags = requireTags(changes.tags);
        const currentTags = card2.tags ?? [];
        const same = tags.length === currentTags.length && tags.every((tag, index) => tag === currentTags[index]);
        if (!same) {
          card2.tags = tags;
          changed = true;
        }
      }
      if (changed) card2.updatedAt = now;
      return { cardId: card2.id, warnings: dependencyWarnings(draft, card2), changed };
    });
    const card = getCard(res.board, res.result.cardId);
    return {
      view: this.#view(res.board, res),
      card: structuredClone(card),
      warnings: res.result.warnings,
      changed: res.result.changed
    };
  }
  async moveCard(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "moveCard arguments must be an object");
    assertAllowedKeys(args, ["id", "status", "position", "completeChildren", "expectedRevision"], "move request");
    validateExpectedRevisionShape(args.expectedRevision);
    if (typeof args.id !== "string" || args.id.length === 0) fail("INVALID_INPUT", "id must be a non-empty string");
    const targetStatus = args.status;
    const position = parsePosition(args.position);
    if (args.completeChildren !== void 0 && typeof args.completeChildren !== "boolean") fail("INVALID_INPUT", "completeChildren must be a boolean");
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      requireColumnId(draft, targetStatus);
      const card2 = requireCard(draft, args.id);
      if (card2.archivedAt !== null) fail("CARD_ARCHIVED", `Card ${card2.id} is archived; restore it before moving`);
      const unfinished = activeDescendants(draft, card2.id).filter((child) => child.status !== "done");
      if (targetStatus === "done" && unfinished.length > 0 && args.completeChildren !== true) {
        fail("ACTIVE_CHILDREN", `Card ${card2.id} has unfinished subcards or descendants: ${unfinished.map((child) => `${child.id} (${child.status})`).join(", ")}`, {
          cardId: card2.id,
          children: unfinished.map((child) => ({ id: child.id, title: child.title, status: child.status }))
        });
      }
      const touchedColumns = /* @__PURE__ */ new Set();
      const completedChildIds = [];
      if (targetStatus === "done" && args.completeChildren === true) {
        const visit = (parentId) => {
          for (const child of activeChildren(draft, parentId)) {
            visit(child.id);
            if (child.status !== "done" || child.completedAt === null) {
              if (child.status !== "done") {
                touchedColumns.add(child.status);
                child.status = "done";
                completedChildIds.push(child.id);
              }
              if (child.completedAt === null) child.completedAt = now;
              child.updatedAt = now;
            }
          }
        };
        visit(card2.id);
      }
      const sourceStatus = card2.status;
      touchedColumns.add(sourceStatus);
      touchedColumns.add(targetStatus);
      card2.status = targetStatus;
      if (targetStatus === "done") {
        if (card2.completedAt === null) card2.completedAt = now;
      } else {
        card2.completedAt = null;
      }
      card2.updatedAt = now;
      for (const columnId of touchedColumns) {
        if (columnId !== targetStatus) reindexActiveColumn(draft, columnId);
      }
      const others = sortActiveInColumn(draft, targetStatus).filter((other) => other.id !== card2.id).map((other) => other.id);
      let index;
      if (position.kind === "top") index = 0;
      else if (position.kind === "bottom") index = others.length;
      else {
        if (position.target === card2.id) fail("INVALID_INPUT", "position target cannot be the moved card itself");
        const targetIndex = others.indexOf(position.target);
        if (targetIndex === -1) fail("INVALID_INPUT", `Position target ${position.target} must be an active card in column ${targetStatus}`);
        index = position.kind === "before" ? targetIndex : targetIndex + 1;
      }
      const ordered = [...others];
      ordered.splice(index, 0, card2.id);
      assignRanksInOrder(draft, targetStatus, ordered);
      return { cardId: card2.id, warnings: dependencyWarnings(draft, card2), completedChildIds };
    });
    const card = getCard(res.board, res.result.cardId);
    return {
      view: this.#view(res.board, res),
      card: structuredClone(card),
      warnings: res.result.warnings,
      completedChildIds: res.result.completedChildIds
    };
  }
  /**
   * Move one or more cards under the same parent in one atomic mutation.
   * Used by the context-menu "作为子卡加入到…" and "分配子卡" actions.
   */
  async setParent(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "setParent arguments must be an object");
    assertAllowedKeys(args, ["cardIds", "parentId", "expectedRevision"], "setParent request");
    validateExpectedRevisionShape(args.expectedRevision);
    const cardIds = requireCardIds(args.cardIds);
    if (args.parentId !== null && typeof args.parentId !== "string") fail("INVALID_INPUT", "parentId must be a card id or null");
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const cards = cardIds.map((id) => {
        const card = requireCard(draft, id);
        if (card.archivedAt !== null) fail("CARD_ARCHIVED", `Card ${card.id} is archived; restore it before changing its parent`);
        return card;
      });
      if (args.parentId !== null) {
        const parent = requireCard(draft, args.parentId);
        if (parent.archivedAt !== null) fail("DEPENDENCY_CONFLICT", `Parent card ${args.parentId} is archived`);
        if (cardIds.includes(args.parentId)) fail("CYCLE", "A card cannot be added under itself or under another selected card");
      }
      const updatedIds = [];
      const warnings = [];
      for (const card of cards) {
        if (card.parentId === args.parentId) continue;
        assertParentAvailable(draft, card.id, args.parentId);
        card.parentId = args.parentId;
        card.updatedAt = now;
        updatedIds.push(card.id);
        warnings.push(...dependencyWarnings(draft, card));
      }
      return { updatedIds, warnings };
    });
    return {
      view: this.#view(res.board, res),
      updatedIds: res.result.updatedIds,
      warnings: res.result.warnings
    };
  }
  /**
   * Duplicate one or more cards atomically. Copies land at the top of their
   * column; when a parent and its descendants are copied together, the copied
   * hierarchy is preserved. Dependencies stay pointed at the original cards.
   */
  async duplicateCards(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "duplicateCards arguments must be an object");
    assertAllowedKeys(args, ["cardIds", "expectedRevision"], "duplicate request");
    validateExpectedRevisionShape(args.expectedRevision);
    const cardIds = requireCardIds(args.cardIds);
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const originals = cardIds.map((id) => {
        const card = requireCard(draft, id);
        if (card.archivedAt !== null) fail("CARD_ARCHIVED", `Card ${card.id} is archived and cannot be copied`);
        return card;
      });
      const depthOf = (card) => {
        const seen = /* @__PURE__ */ new Set();
        let depth = 0;
        let cursor = card;
        while (cursor?.parentId !== null && cursor?.parentId !== void 0 && !seen.has(cursor.id)) {
          seen.add(cursor.id);
          cursor = getCard(draft, cursor.parentId);
          depth += 1;
        }
        return depth;
      };
      const ordered = [...originals].sort((a, b) => depthOf(a) - depthOf(b));
      const existingIds = new Set(draft.cards.map((card) => card.id));
      const idMap = /* @__PURE__ */ new Map();
      const created = [];
      for (const original of ordered) {
        const id = generateCardId(existingIds, this.randomInt);
        existingIds.add(id);
        idMap.set(original.id, id);
        const parentId = original.parentId !== null && idMap.has(original.parentId) ? idMap.get(original.parentId) : original.parentId;
        if (parentId !== null) assertParentAvailable(draft, id, parentId);
        const suffix = "\uFF08\u526F\u672C\uFF09";
        const baseTitle = [...original.title].slice(0, Math.max(1, 200 - [...suffix].length)).join("").trimEnd();
        const copy = {
          ...original,
          id,
          title: `${baseTitle}${suffix}`,
          parentId,
          childIds: [],
          dependsOn: [...original.dependsOn],
          tags: [...original.tags ?? []],
          completedAt: original.status === "done" ? now : null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
          rank: 0
        };
        draft.cards.push(copy);
        created.push(copy);
      }
      const touchedColumns = new Set(created.map((card) => card.status));
      for (const columnId of touchedColumns) {
        const fresh = created.filter((card) => card.status === columnId).map((card) => card.id);
        const rest = sortActiveInColumn(draft, columnId).filter((card) => !fresh.includes(card.id)).map((card) => card.id);
        assignRanksInOrder(draft, columnId, [...fresh, ...rest]);
      }
      return {
        createdIds: created.map((card) => card.id),
        warnings: created.flatMap((card) => dependencyWarnings(draft, card))
      };
    });
    const createdCards = res.result.createdIds.map((id) => structuredClone(getCard(res.board, id)));
    return {
      view: this.#view(res.board, res),
      createdIds: res.result.createdIds,
      cards: createdCards,
      warnings: res.result.warnings
    };
  }
  /**
   * Archive several cards atomically. References between cards in the same
   * selection do not block each other; active cards outside the selection do.
   */
  async archiveCards(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "archiveCards arguments must be an object");
    assertAllowedKeys(args, ["cardIds", "expectedRevision"], "batch archive request");
    validateExpectedRevisionShape(args.expectedRevision);
    const cardIds = requireCardIds(args.cardIds);
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const selected = cardIds.map((id) => {
        const card = requireCard(draft, id);
        if (card.archivedAt !== null) fail("CARD_ARCHIVED", `Card ${card.id} is already archived`);
        return card;
      });
      const selectedSet = new Set(cardIds);
      const active = activeCards(draft);
      const externalChildren = active.filter((card) => card.parentId !== null && selectedSet.has(card.parentId) && !selectedSet.has(card.id));
      if (externalChildren.length > 0) {
        fail("ACTIVE_CHILDREN", `Selected cards still have active subcards outside the selection: ${externalChildren.map((card) => card.id).join(", ")}`, {
          cardId: selected[0].id,
          children: externalChildren.map((card) => ({ id: card.id, title: card.title, status: card.status }))
        });
      }
      const externalReferences = active.filter((card) => !selectedSet.has(card.id) && (card.parentId !== null && selectedSet.has(card.parentId) || card.dependsOn.some((depId) => selectedSet.has(depId))));
      if (externalReferences.length > 0) {
        fail("DEPENDENCY_CONFLICT", `Selected cards are still referenced by: ${externalReferences.map((card) => card.id).join(", ")}`, {
          referencedBy: externalReferences.map((card) => card.id)
        });
      }
      for (const card of selected) {
        card.archivedAt = now;
        card.updatedAt = now;
      }
      for (const columnId of new Set(selected.map((card) => card.status))) reindexActiveColumn(draft, columnId);
      return { archivedIds: selected.map((card) => card.id) };
    });
    return { view: this.#view(res.board, res), archivedIds: res.result.archivedIds };
  }
  async archiveCard(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "archiveCard arguments must be an object");
    assertAllowedKeys(args, ["id", "archived", "expectedRevision"], "archive request");
    validateExpectedRevisionShape(args.expectedRevision);
    if (typeof args.id !== "string" || args.id.length === 0) fail("INVALID_INPUT", "id must be a non-empty string");
    if (typeof args.archived !== "boolean") fail("INVALID_INPUT", "archived must be a boolean");
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const card2 = requireCard(draft, args.id);
      if (args.archived) {
        if (card2.archivedAt !== null) fail("INVALID_INPUT", `Card ${card2.id} is already archived`);
        const children = activeChildren(draft, card2.id);
        if (children.length > 0) {
          fail("ACTIVE_CHILDREN", `Card ${card2.id} still has active subcards: ${children.map((child) => child.id).join(", ")}`, {
            cardId: card2.id,
            children: children.map((child) => ({ id: child.id, title: child.title, status: child.status }))
          });
        }
        const referencedBy = activeCards(draft).filter((other) => other.id !== card2.id && (other.parentId === card2.id || other.dependsOn.includes(card2.id))).map((other) => other.id);
        if (referencedBy.length > 0) {
          fail("DEPENDENCY_CONFLICT", `Card ${card2.id} is still referenced by: ${referencedBy.join(", ")}`, {
            cardId: card2.id,
            referencedBy
          });
        }
        card2.archivedAt = now;
        card2.updatedAt = now;
        reindexActiveColumn(draft, card2.status);
        return { cardId: card2.id, warnings: [] };
      }
      if (card2.archivedAt === null) fail("INVALID_INPUT", `Card ${card2.id} is already active`);
      if (!draft.columns.some((column) => column.id === card2.status)) {
        fail("INVALID_INPUT", `Card ${card2.id} belongs to an archived column; restore the whole column first`);
      }
      const blockers = [];
      if (card2.parentId !== null) {
        const parent = getCard(draft, card2.parentId);
        if (parent === void 0 || parent.archivedAt !== null) blockers.push(card2.parentId);
      }
      for (const depId of card2.dependsOn) {
        const dep = getCard(draft, depId);
        if (dep === void 0 || dep.archivedAt !== null) blockers.push(depId);
      }
      if (blockers.length > 0) {
        fail("DEPENDENCY_CONFLICT", `Cannot restore ${card2.id}: archived or missing related cards: ${blockers.join(", ")}`, {
          cardId: card2.id,
          blockers
        });
      }
      card2.archivedAt = null;
      card2.updatedAt = now;
      const activeInColumn = sortActiveInColumn(draft, card2.status).filter((other) => other.id !== card2.id);
      card2.rank = (activeInColumn[0]?.rank ?? RANK_STEP) - RANK_STEP;
      return { cardId: card2.id, warnings: dependencyWarnings(draft, card2) };
    });
    const card = getCard(res.board, res.result.cardId);
    return {
      view: this.#view(res.board, res),
      card: structuredClone(card),
      warnings: res.result.warnings
    };
  }
  async purgeCard(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "purgeCard arguments must be an object");
    assertAllowedKeys(args, ["id", "expectedRevision"], "purge request");
    validateExpectedRevisionShape(args.expectedRevision);
    if (typeof args.id !== "string" || args.id.length === 0) fail("INVALID_INPUT", "id must be a non-empty string");
    const workdir = await this.#workdir(sessionId);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const card = requireCard(draft, args.id);
      if (card.archivedAt === null) fail("INVALID_INPUT", `Card ${card.id} must be archived before it can be permanently deleted`);
      const referencedBy = draft.cards.filter((other) => other.id !== card.id && (other.parentId === card.id || other.dependsOn.includes(card.id))).map((other) => other.id);
      if (referencedBy.length > 0) {
        fail("DEPENDENCY_CONFLICT", `Card ${card.id} is still referenced by: ${referencedBy.join(", ")}`, {
          cardId: card.id,
          referencedBy
        });
      }
      draft.cards = draft.cards.filter((other) => other.id !== card.id);
      for (const record of draft.archivedColumns ?? []) {
        record.cardIds = record.cardIds.filter((id) => id !== card.id);
      }
      return { removedId: card.id };
    });
    return { view: this.#view(res.board, res), removedId: res.result.removedId };
  }
  /** Insert a new custom column immediately left or right of an existing column. */
  async insertColumn(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "insertColumn arguments must be an object");
    assertAllowedKeys(args, ["nearColumnId", "side", "title", "expectedRevision"], "insert column request");
    validateExpectedRevisionShape(args.expectedRevision);
    if (typeof args.nearColumnId !== "string" || args.nearColumnId.length === 0) fail("INVALID_INPUT", "nearColumnId must be a column id");
    if (args.side !== "left" && args.side !== "right") fail("INVALID_INPUT", 'side must be "left" or "right"');
    if (args.title !== void 0 && typeof args.title !== "string") fail("INVALID_INPUT", "title must be a string");
    const workdir = await this.#workdir(sessionId);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const nearIndex = draft.columns.findIndex((column2) => column2.id === args.nearColumnId);
      if (nearIndex < 0) fail("NOT_FOUND", `Column ${args.nearColumnId} was not found`);
      if (draft.columns.length >= MAX_COLUMNS) fail("INVALID_INPUT", `A board can have at most ${MAX_COLUMNS} columns`);
      let title;
      if (args.title === void 0) {
        const existingTitles = new Set(draft.columns.map((column2) => column2.title.toLowerCase()));
        let counter = 1;
        do {
          title = counter === 1 ? "\u65B0\u5217" : `\u65B0\u5217 ${counter}`;
          counter += 1;
        } while (existingTitles.has(title.toLowerCase()));
      } else {
        title = requireColumnTitle(args.title);
      }
      const existingIds = /* @__PURE__ */ new Set([
        ...draft.columns.map((column2) => column2.id),
        ...(draft.archivedColumns ?? []).map((record) => record.column.id)
      ]);
      const usedColors = new Set([
        ...draft.columns.map((item) => item.color),
        ...(draft.archivedColumns ?? []).map((record) => record.column.color)
      ].filter(Boolean));
      const color = COLUMN_COLOR_PALETTE.find((candidate) => !usedColors.has(candidate)) ?? COLUMN_COLOR_PALETTE[draft.columns.length % COLUMN_COLOR_PALETTE.length];
      const column = { id: generateScopedId("col-", existingIds, this.randomInt), title, color };
      const index = args.side === "left" ? nearIndex : nearIndex + 1;
      draft.columns.splice(index, 0, column);
      return { column: { ...column }, index };
    });
    return { view: this.#view(res.board, res), column: res.result.column, index: res.result.index };
  }
  /** Rename an active column; IDs and cards are untouched. */
  async renameColumn(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "renameColumn arguments must be an object");
    assertAllowedKeys(args, ["id", "title", "color", "expectedRevision"], "rename column request");
    validateExpectedRevisionShape(args.expectedRevision);
    if (typeof args.id !== "string" || args.id.length === 0) fail("INVALID_INPUT", "id must be a column id");
    const hasTitle = hasOwn(args, "title") && args.title !== void 0;
    const hasColor = hasOwn(args, "color") && args.color !== void 0;
    if (!hasTitle && !hasColor) fail("INVALID_INPUT", "title or color is required");
    if (hasTitle && typeof args.title !== "string") fail("INVALID_INPUT", "column title must be a string");
    const workdir = await this.#workdir(sessionId);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      requireColumnId(draft, args.id);
      const column = draft.columns.find((item) => item.id === args.id);
      if (hasTitle) column.title = requireColumnTitle(args.title);
      if (hasColor) {
        const color = normalizeColumnColor(args.color);
        if (color === null) delete column.color;
        else column.color = color;
      }
      return { column: { ...column } };
    });
    return { view: this.#view(res.board, res), column: res.result.column };
  }
  /**
   * Archive a whole column together with every active card in it. The column
   * record keeps their order and IDs so it can later be restored as a unit.
   * Active cards outside the column must not depend on or parent its cards.
   */
  async archiveColumn(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "archiveColumn arguments must be an object");
    assertAllowedKeys(args, ["columnId", "expectedRevision"], "archive column request");
    validateExpectedRevisionShape(args.expectedRevision);
    if (typeof args.columnId !== "string" || args.columnId.length === 0) fail("INVALID_INPUT", "columnId must be a column id");
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const columnIndex = draft.columns.findIndex((column2) => column2.id === args.columnId);
      if (columnIndex < 0) fail("NOT_FOUND", `Column ${args.columnId} was not found`);
      if (draft.columns.length <= 1) fail("INVALID_INPUT", "The last remaining column cannot be archived");
      const column = draft.columns[columnIndex];
      const active = activeCards(draft);
      const selected = active.filter((card) => card.status === column.id);
      const selectedSet = new Set(selected.map((card) => card.id));
      const externalChildren = active.filter((card) => card.parentId !== null && selectedSet.has(card.parentId) && !selectedSet.has(card.id));
      if (externalChildren.length > 0) {
        fail("ACTIVE_CHILDREN", `Column ${column.title} still has active subcards in other columns: ${externalChildren.map((card) => card.id).join(", ")}`, {
          cardId: column.id,
          children: externalChildren.map((card) => ({ id: card.id, title: card.title, status: card.status }))
        });
      }
      const externalReferences = active.filter((card) => !selectedSet.has(card.id) && (card.parentId !== null && selectedSet.has(card.parentId) || card.dependsOn.some((depId) => selectedSet.has(depId))));
      if (externalReferences.length > 0) {
        fail("DEPENDENCY_CONFLICT", `Column ${column.title} is still referenced by cards in other columns: ${externalReferences.map((card) => card.id).join(", ")}`, {
          referencedBy: externalReferences.map((card) => card.id)
        });
      }
      for (const card of selected) {
        card.archivedAt = now;
        card.updatedAt = now;
      }
      draft.columns.splice(columnIndex, 1);
      const archiveId = generateScopedId("ac-", new Set((draft.archivedColumns ?? []).map((record2) => record2.id)), this.randomInt);
      const record = {
        id: archiveId,
        column: { ...column },
        index: columnIndex,
        archivedAt: now,
        cardIds: selected.map((card) => card.id)
      };
      draft.archivedColumns = [...draft.archivedColumns ?? [], record];
      return { archiveId, column: { ...column }, archivedCardIds: [...record.cardIds] };
    });
    return {
      view: this.#view(res.board, res),
      archiveId: res.result.archiveId,
      column: res.result.column,
      archivedCardIds: res.result.archivedCardIds
    };
  }
  /** Restore an archived column, its position and all cards archived with it. */
  async restoreColumn(sessionId, args) {
    if (!isPlainObject(args)) fail("INVALID_INPUT", "restoreColumn arguments must be an object");
    assertAllowedKeys(args, ["archiveId", "expectedRevision"], "restore column request");
    validateExpectedRevisionShape(args.expectedRevision);
    if (typeof args.archiveId !== "string" || args.archiveId.length === 0) fail("INVALID_INPUT", "archiveId must be a string");
    const workdir = await this.#workdir(sessionId);
    const now = nowIso(this.clock);
    const res = await this.store.mutate(workdir, (draft, meta) => {
      this.#assertExpected(args.expectedRevision, meta.token);
      const records = draft.archivedColumns ?? [];
      const recordIndex = records.findIndex((record2) => record2.id === args.archiveId);
      if (recordIndex < 0) fail("NOT_FOUND", `Archived column ${args.archiveId} was not found`);
      const record = records[recordIndex];
      if (draft.columns.length >= MAX_COLUMNS) fail("INVALID_INPUT", `A board can have at most ${MAX_COLUMNS} columns`);
      if (draft.columns.some((column) => column.id === record.column.id)) fail("INVALID_INPUT", `Column id ${record.column.id} already exists`);
      const restoredCards = record.cardIds.map((id) => getCard(draft, id)).filter(Boolean);
      const restoreSet = new Set(restoredCards.map((card) => card.id));
      const blockers = [];
      for (const card of restoredCards) {
        if (card.parentId !== null && !restoreSet.has(card.parentId)) {
          const parent = getCard(draft, card.parentId);
          if (parent === void 0 || parent.archivedAt !== null) blockers.push(card.parentId);
        }
        for (const depId of card.dependsOn) {
          if (restoreSet.has(depId)) continue;
          const dependency = getCard(draft, depId);
          if (dependency === void 0 || dependency.archivedAt !== null) blockers.push(depId);
        }
      }
      if (blockers.length > 0) {
        const uniqueBlockers = [...new Set(blockers)];
        fail("DEPENDENCY_CONFLICT", `Cannot restore column ${record.column.title}: archived or missing related cards: ${uniqueBlockers.join(", ")}`, { blockers: uniqueBlockers });
      }
      const insertIndex = Math.max(0, Math.min(record.index, draft.columns.length));
      draft.columns.splice(insertIndex, 0, { ...record.column });
      draft.archivedColumns = records.filter((_, index) => index !== recordIndex);
      const ordered = [...restoredCards].sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
      for (const card of ordered) {
        card.archivedAt = null;
        card.updatedAt = now;
      }
      assignRanksInOrder(draft, record.column.id, ordered.map((card) => card.id));
      return { column: { ...record.column }, restoredCardIds: ordered.map((card) => card.id) };
    });
    return {
      view: this.#view(res.board, res),
      column: res.result.column,
      restoredCardIds: res.result.restoredCardIds
    };
  }
};

// src/host/store.js
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename as basename2, dirname, join, resolve } from "node:path";
function resolveKanbanRoot(env = process.env, home = homedir()) {
  const dshHome = env.DSH_HOME !== void 0 && env.DSH_HOME !== "" ? resolve(env.DSH_HOME) : resolve(home, ".dsh");
  return join(dshHome, "projects_kanban");
}
async function canonicalWorkdirPath(workdir) {
  const absolute = resolve(workdir);
  try {
    return await realpath(absolute);
  } catch {
    return absolute;
  }
}
function hashIdentity(workdir) {
  const normalized = process.platform === "win32" ? resolve(workdir).toLowerCase() : resolve(workdir);
  return createHash("sha256").update(normalized).digest("hex");
}
function workdirFolderName(workdir) {
  const base = basename2(resolve(workdir));
  const slug = base.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 32) || "workspace";
  return `${slug}-${hashIdentity(workdir).slice(0, 10)}`;
}
function tokenForBoard(board) {
  const digest = createHash("sha256").update(JSON.stringify(board)).digest("hex").slice(0, 16);
  return `${board.revision}-${digest}`;
}
async function atomicWrite(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomBytes(5).toString("hex")}.tmp`;
  try {
    await writeFile(temp, text, "utf8");
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => {
    });
    throw error;
  }
}
var BoardStore = class {
  constructor({ rootDir, clock } = {}) {
    this.rootDir = resolve(rootDir ?? resolveKanbanRoot());
    this.clock = clock ?? (() => /* @__PURE__ */ new Date());
    this.states = /* @__PURE__ */ new Map();
    this.tails = /* @__PURE__ */ new Map();
  }
  locationFor(canonicalWorkdir) {
    const workdirId = workdirFolderName(canonicalWorkdir);
    const boardDir = join(this.rootDir, workdirId);
    return { workdir: canonicalWorkdir, workdirId, boardDir, boardFile: join(boardDir, "board.json") };
  }
  async getLocation(workdir) {
    return this.locationFor(await canonicalWorkdirPath(workdir));
  }
  async #runExclusive(location, task) {
    const previous = this.tails.get(location.workdirId) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolveGate) => {
      release = resolveGate;
    });
    const tail = previous.then(() => gate, () => gate);
    this.tails.set(location.workdirId, tail);
    await previous.catch(() => {
    });
    try {
      return await task();
    } finally {
      release();
      if (this.tails.get(location.workdirId) === tail) this.tails.delete(location.workdirId);
    }
  }
  #stateFor(workdirId) {
    let state = this.states.get(workdirId);
    if (state === void 0) {
      state = { board: null, token: null, invalidFile: null, persisted: false };
      this.states.set(workdirId, state);
    }
    return state;
  }
  async #refresh(location, state) {
    let raw;
    try {
      raw = await readFile(location.boardFile, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") {
        if (state.persisted) {
          state.invalidFile = {
            message: "Board file is missing; restore it or restart DSH to create a fresh board.",
            path: location.boardFile
          };
        } else if (state.board === null) {
          state.board = newEmptyBoard();
          state.token = tokenForBoard(state.board);
          state.invalidFile = null;
        }
        return;
      }
      state.invalidFile = {
        message: `Board file cannot be read: ${error instanceof Error ? error.message : String(error)}`,
        path: location.boardFile
      };
      return;
    }
    try {
      const parsed = JSON.parse(raw);
      validateStoredBoard(parsed);
      for (const card of parsed.cards) {
        if (card.tags === void 0) card.tags = [];
      }
      if (parsed.archivedColumns === void 0) parsed.archivedColumns = [];
      state.board = parsed;
      state.token = tokenForBoard(parsed);
      state.persisted = true;
      state.invalidFile = null;
    } catch (error) {
      const reason = error instanceof KanbanError ? error.message : error instanceof SyntaxError ? `Invalid JSON: ${error.message}` : error instanceof Error ? error.message : String(error);
      state.invalidFile = { message: reason, path: location.boardFile };
    }
  }
  async read(workdir, reader) {
    const location = this.locationFor(await canonicalWorkdirPath(workdir));
    return this.#runExclusive(location, async () => {
      const state = this.#stateFor(location.workdirId);
      await this.#refresh(location, state);
      if (state.board === null) {
        throw new KanbanError(
          "BOARD_CORRUPT",
          state.invalidFile?.message ?? "Board file is invalid",
          { path: location.boardFile, reason: state.invalidFile?.message }
        );
      }
      return reader(state.board, {
        token: state.token,
        invalidFile: state.invalidFile,
        location,
        state
      });
    });
  }
  async mutate(workdir, mutator) {
    const location = this.locationFor(await canonicalWorkdirPath(workdir));
    return this.#runExclusive(location, async () => {
      const state = this.#stateFor(location.workdirId);
      await this.#refresh(location, state);
      if (state.invalidFile !== null) {
        throw new KanbanError(
          "BOARD_CORRUPT",
          `Board file is invalid and was not overwritten: ${state.invalidFile.message}`,
          { path: location.boardFile, reason: state.invalidFile.message }
        );
      }
      if (state.board === null) {
        throw new KanbanError("BOARD_CORRUPT", "Board file is invalid", { path: location.boardFile });
      }
      const draft = structuredClone(state.board);
      const result = await mutator(draft, { token: state.token, location });
      recomputeChildIds(draft);
      draft.revision = state.board.revision + 1;
      try {
        validateStoredBoard(draft);
      } catch (error) {
        throw new KanbanError(
          "INTERNAL",
          `Mutation produced an invalid board: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      const text = `${JSON.stringify(draft, null, 2)}
`;
      await atomicWrite(location.boardFile, text);
      state.board = draft;
      state.token = tokenForBoard(draft);
      state.persisted = true;
      state.invalidFile = null;
      return {
        board: draft,
        token: state.token,
        invalidFile: null,
        location,
        result
      };
    });
  }
};

// src/host/tools.js
var REVISION_PROPERTY = {
  type: "string",
  description: "Optional revision token returned by a previous Kanban call. Pass it to avoid overwriting concurrent edits; on conflict, re-read and retry."
};
var OUTPUT_SCHEMA = {
  type: "object",
  additionalProperties: true
};
function jsonOutput() {
  return {
    schema: OUTPUT_SCHEMA,
    render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }]
  };
}
function sessionIdOf(exec) {
  const id = exec?.agent?.session?.id;
  if (typeof id !== "string" || id.length === 0) {
    const error = new Error("Kanban tools require an active agent Session");
    error.code = "WORKDIR_UNAVAILABLE";
    throw error;
  }
  return id;
}
function createKanbanTools(service) {
  return [
    {
      name: "kanban_list_cards",
      description: "List cards on the current Session working directory's project Kanban board as compact summaries (description bodies omitted). Use kanban_get_card for a full card. Columns are defined by the board: the default five are Todo, \u6B63\u5728\u505A, \u5F85\u9A8C\u6536, \u5B8C\u6210, Backlog with ids todo, doing, review, done, backlog, and users may add, rename or archive columns. The response lists the current column ids and counts. Priorities are integers 0-100, where 0 is highest. Archived cards are hidden unless includeArchived is true.",
      parameters: {
        type: "object",
        additionalProperties: false,
        properties: {
          status: { type: "string", description: "Only return cards in this column id (from the board columns)." },
          parentId: { type: "string", description: "Only return direct children of this card id." },
          query: { type: "string", description: "Case-insensitive title or id substring filter." },
          includeArchived: { type: "boolean", description: "Include archived cards. Defaults to false." }
        }
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.listCards(sessionIdOf(exec), args ?? {});
      }
    },
    {
      name: "kanban_get_card",
      description: "Read one Kanban card in full, including its Markdown description, direct children, prerequisites, cards that depend on it, and unmet dependencies.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id"],
        properties: {
          id: { type: "string", description: "Card id such as K-7F3A2C." }
        }
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.getCard(sessionIdOf(exec), args ?? {});
      }
    },
    {
      name: "kanban_create_card",
      description: "Create a Kanban card on the current Session working directory's board. Returns the server-generated card id, warnings, and the new revision. Dates are optional YYYY-MM-DD calendar dates. Priority is an integer 0-100 (0 highest, default 50). Tags are optional short strings (at most 20, each at most 24 characters; leading # is stripped). New cards default to the todo column and are placed at the top.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["title"],
        properties: {
          title: { type: "string", description: "Card title, 1-200 characters." },
          description: { type: "string", description: "Optional Markdown description." },
          status: { type: "string", description: "Initial column id from the board columns; defaults to todo when present, otherwise the first column." },
          priority: { type: "integer", minimum: 0, maximum: 100, description: "Integer 0-100; 0 is highest priority. Defaults to 50." },
          parentId: { type: "string", description: "Optional parent card id on the same board." },
          startDate: { type: ["string", "null"], description: "Optional YYYY-MM-DD start date." },
          endDate: { type: ["string", "null"], description: "Optional YYYY-MM-DD end date; must not be before startDate." },
          dependsOn: { type: "array", items: { type: "string" }, description: "Optional prerequisite card ids that should finish first." },
          tags: { type: "array", items: { type: "string" }, description: 'Optional tags, e.g. ["bug", "UI"]; at most 20 unique tags, each up to 24 characters.' },
          expectedRevision: REVISION_PROPERTY
        }
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.createCard(sessionIdOf(exec), args ?? {});
      }
    },
    {
      name: "kanban_update_card",
      description: "Update a card's editable fields (title, Markdown description, priority, startDate, endDate, parentId, dependsOn, tags). This tool does not move cards between columns and cannot edit ids, childIds, timestamps, or archived cards. Use null to clear an optional date or parentId; pass the complete desired dependsOn or tags array. Returns warnings and the new revision.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id", "changes"],
        properties: {
          id: { type: "string", description: "Card id such as K-7F3A2C." },
          changes: {
            type: "object",
            additionalProperties: false,
            description: "Editable fields to update; provide at least one.",
            properties: {
              title: { type: "string", description: "New title, 1-200 characters." },
              description: { type: "string", description: "New Markdown description; use an empty string to clear it." },
              priority: { type: "integer", minimum: 0, maximum: 100, description: "Integer 0-100; 0 is highest." },
              parentId: { type: ["string", "null"], description: "Parent card id, or null to make the card top-level." },
              startDate: { type: ["string", "null"], description: "YYYY-MM-DD, or null to clear." },
              endDate: { type: ["string", "null"], description: "YYYY-MM-DD, or null to clear." },
              dependsOn: { type: "array", items: { type: "string" }, description: "Complete replacement list of prerequisite card ids." },
              tags: { type: "array", items: { type: "string" }, description: "Complete replacement list of tags; use [] to clear. Leading # is stripped; duplicates (case-insensitive) are rejected." }
            }
          },
          expectedRevision: REVISION_PROPERTY
        }
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.updateCard(sessionIdOf(exec), args ?? {});
      }
    },
    {
      name: "kanban_move_card",
      description: 'Move a card to another column or reorder it. position defaults to "top" and also accepts "bottom", "before:<cardId>", or "after:<cardId>" (the target id must be an active card in the destination column). Moving a parent into done is rejected while active subcards are unfinished, unless completeChildren is true. Unfinished prerequisites produce warnings, not a block. Returns warnings and the new revision.',
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id", "status"],
        properties: {
          id: { type: "string", description: "Card id to move." },
          status: { type: "string", description: "Destination column id from the board columns." },
          position: { type: "string", description: 'Optional placement: "top" (default), "bottom", "before:<cardId>", or "after:<cardId>".' },
          completeChildren: { type: "boolean", description: "When moving into done, explicitly complete all unfinished active descendants first. Defaults to false." },
          expectedRevision: REVISION_PROPERTY
        }
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.moveCard(sessionIdOf(exec), args ?? {});
      }
    },
    {
      name: "kanban_archive_card",
      description: "Archive (reversible soft delete) an active card by setting archived to true, or restore an archived card with archived false. Archiving is refused while active subcards or active referencing cards exist. Restoring is refused while its parent or any prerequisite is archived. Permanent deletion is not available to agents. Returns the card, warnings, and the new revision.",
      parameters: {
        type: "object",
        additionalProperties: false,
        required: ["id", "archived"],
        properties: {
          id: { type: "string", description: "Card id." },
          archived: { type: "boolean", description: "true to archive, false to restore." },
          expectedRevision: REVISION_PROPERTY
        }
      },
      output: jsonOutput(),
      async execute(args, exec) {
        return service.archiveCard(sessionIdOf(exec), args ?? {});
      }
    }
  ];
}

// src/host/index.js
var name = "dsh-project-kanban";
var inject = ["webServer", "sessions", "connection", "tools"];
async function resolveSessionWorkdir(ctx, sessionId) {
  if (typeof sessionId !== "string" || sessionId.trim() === "") {
    throw new KanbanError("INVALID_INPUT", "A valid session id is required");
  }
  let cwd;
  const session = typeof ctx.sessions?.get === "function" ? ctx.sessions.get(sessionId) : void 0;
  if (session !== void 0) {
    try {
      cwd = ctx.get("workingDirectory")?.get(session);
    } catch {
      cwd = void 0;
    }
    if (typeof cwd !== "string" || cwd === "") cwd = session.header?.cwd;
  }
  if (typeof cwd !== "string" || cwd === "") {
    const persistence = ctx.get("sessionPersistence");
    if (typeof persistence?.stat === "function") {
      try {
        const snapshot = await persistence.stat(sessionId);
        if (typeof snapshot?.header?.cwd === "string" && snapshot.header.cwd !== "") cwd = snapshot.header.cwd;
      } catch {
      }
    }
  }
  if (typeof cwd !== "string" || cwd === "") {
    try {
      cwd = ctx.get("workingDirectory")?.defaultDirectory;
    } catch {
      cwd = void 0;
    }
  }
  if (typeof cwd !== "string" || cwd === "" || !isAbsolute(cwd)) {
    throw new KanbanError("WORKDIR_UNAVAILABLE", `Could not resolve a working directory for session ${sessionId}`);
  }
  return resolve2(cwd);
}
function admitted(verdict) {
  return !(verdict !== null && typeof verdict === "object" && "rejection" in verdict);
}
function apply(ctx) {
  let admit;
  ctx.inject(["connection.authentication"], (providerCtx) => {
    const connection = providerCtx.connection;
    const call = connection.admit;
    admit = (req) => admitted(call.call(connection, req));
  });
  const fence = (req) => {
    if (admit === void 0) {
      throw new KanbanError("FORBIDDEN", "Connection admission is not ready", void 0, 503);
    }
    return admit(req);
  };
  const store = new BoardStore({ rootDir: resolveKanbanRoot() });
  const service = new KanbanService({
    store,
    resolveWorkdir: (sessionId) => resolveSessionWorkdir(ctx, sessionId)
  });
  registerKanbanRoutes(ctx, service, fence);
  for (const tool of createKanbanTools(service)) {
    ctx.effect(() => ctx.tools.register(tool), `project-kanban: tool ${tool.name}`);
  }
  ctx.logger?.info?.("dsh-project-kanban: board root is %s", store.rootDir);
}
export {
  apply,
  inject,
  name,
  resolveSessionWorkdir
};
