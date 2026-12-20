import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { KanbanError } from './errors.js'
import { newEmptyBoard, recomputeChildIds, validateStoredBoard } from './model.js'

export function resolveKanbanRoot(env = process.env, home = homedir()) {
  const dshHome = env.DSH_HOME !== undefined && env.DSH_HOME !== ''
    ? resolve(env.DSH_HOME)
    : resolve(home, '.dsh')
  return join(dshHome, 'projects_kanban')
}

export async function canonicalWorkdirPath(workdir) {
  const absolute = resolve(workdir)
  try {
    return await realpath(absolute)
  } catch {
    return absolute
  }
}

function hashIdentity(workdir) {
  const normalized = process.platform === 'win32' ? resolve(workdir).toLowerCase() : resolve(workdir)
  return createHash('sha256').update(normalized).digest('hex')
}

export function workdirFolderName(workdir) {
  const base = basename(resolve(workdir))
  const slug = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 32) || 'workspace'
  return `${slug}-${hashIdentity(workdir).slice(0, 10)}`
}

export function tokenForBoard(board) {
  const digest = createHash('sha256').update(JSON.stringify(board)).digest('hex').slice(0, 16)
  return `${board.revision}-${digest}`
}

async function atomicWrite(file, text) {
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.${randomBytes(5).toString('hex')}.tmp`
  try {
    await writeFile(temp, text, 'utf8')
    await rename(temp, file)
  } catch (error) {
    await unlink(temp).catch(() => {})
    throw error
  }
}

/**
 * Filesystem owner for boards. All reads and writes for one work directory are
 * serialized, a stale cached snapshot is never written over an invalid file,
 * and at most one board file exists per canonical work directory.
 */
export class BoardStore {
  constructor({ rootDir, clock } = {}) {
    this.rootDir = resolve(rootDir ?? resolveKanbanRoot())
    this.clock = clock ?? (() => new Date())
    this.states = new Map()
    this.tails = new Map()
  }

  locationFor(canonicalWorkdir) {
    const workdirId = workdirFolderName(canonicalWorkdir)
    const boardDir = join(this.rootDir, workdirId)
    return { workdir: canonicalWorkdir, workdirId, boardDir, boardFile: join(boardDir, 'board.json') }
  }

  async getLocation(workdir) {
    return this.locationFor(await canonicalWorkdirPath(workdir))
  }

  async #runExclusive(location, task) {
    const previous = this.tails.get(location.workdirId) ?? Promise.resolve()
    let release
    const gate = new Promise(resolveGate => { release = resolveGate })
    const tail = previous.then(() => gate, () => gate)
    this.tails.set(location.workdirId, tail)
    await previous.catch(() => {})
    try {
      return await task()
    } finally {
      release()
      if (this.tails.get(location.workdirId) === tail) this.tails.delete(location.workdirId)
    }
  }

  #stateFor(workdirId) {
    let state = this.states.get(workdirId)
    if (state === undefined) {
      state = { board: null, token: null, invalidFile: null, persisted: false }
      this.states.set(workdirId, state)
    }
    return state
  }

  async #refresh(location, state) {
    let raw
    try {
      raw = await readFile(location.boardFile, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        if (state.persisted) {
          state.invalidFile = {
            message: 'Board file is missing; restore it or restart DSH to create a fresh board.',
            path: location.boardFile,
          }
        } else if (state.board === null) {
          state.board = newEmptyBoard()
          state.token = tokenForBoard(state.board)
          state.invalidFile = null
        }
        return
      }
      state.invalidFile = {
        message: `Board file cannot be read: ${error instanceof Error ? error.message : String(error)}`,
        path: location.boardFile,
      }
      return
    }

    try {
      const parsed = JSON.parse(raw)
      validateStoredBoard(parsed)
      // Schema v1 boards created before tags existed are upgraded in memory;
      // the next mutation persists the normalized `tags: []` fields.
      for (const card of parsed.cards) {
        if (card.tags === undefined) card.tags = []
      }
      if (parsed.archivedColumns === undefined) parsed.archivedColumns = []
      state.board = parsed
      state.token = tokenForBoard(parsed)
      state.persisted = true
      state.invalidFile = null
    } catch (error) {
      const reason = error instanceof KanbanError
        ? error.message
        : error instanceof SyntaxError
          ? `Invalid JSON: ${error.message}`
          : error instanceof Error ? error.message : String(error)
      state.invalidFile = { message: reason, path: location.boardFile }
    }
  }

  async read(workdir, reader) {
    const location = this.locationFor(await canonicalWorkdirPath(workdir))
    return this.#runExclusive(location, async () => {
      const state = this.#stateFor(location.workdirId)
      await this.#refresh(location, state)
      if (state.board === null) {
        throw new KanbanError(
          'BOARD_CORRUPT',
          state.invalidFile?.message ?? 'Board file is invalid',
          { path: location.boardFile, reason: state.invalidFile?.message },
        )
      }
      return reader(state.board, {
        token: state.token,
        invalidFile: state.invalidFile,
        location,
        state,
      })
    })
  }

  async mutate(workdir, mutator) {
    const location = this.locationFor(await canonicalWorkdirPath(workdir))
    return this.#runExclusive(location, async () => {
      const state = this.#stateFor(location.workdirId)
      await this.#refresh(location, state)
      if (state.invalidFile !== null) {
        throw new KanbanError(
          'BOARD_CORRUPT',
          `Board file is invalid and was not overwritten: ${state.invalidFile.message}`,
          { path: location.boardFile, reason: state.invalidFile.message },
        )
      }
      if (state.board === null) {
        throw new KanbanError('BOARD_CORRUPT', 'Board file is invalid', { path: location.boardFile })
      }
      const draft = structuredClone(state.board)
      const result = await mutator(draft, { token: state.token, location })
      recomputeChildIds(draft)
      draft.revision = state.board.revision + 1
      try {
        validateStoredBoard(draft)
      } catch (error) {
        throw new KanbanError(
          'INTERNAL',
          `Mutation produced an invalid board: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      const text = `${JSON.stringify(draft, null, 2)}\n`
      await atomicWrite(location.boardFile, text)
      state.board = draft
      state.token = tokenForBoard(draft)
      state.persisted = true
      state.invalidFile = null
      return {
        board: draft,
        token: state.token,
        invalidFile: null,
        location,
        result,
      }
    })
  }
}
