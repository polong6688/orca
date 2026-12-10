// QA-only (never committed to the PR): real sweep on Windows against a subst drive, a WSL-mapped letter and a \\wsl$ path.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { RuntimeStore } from '../../../runtime/construction/runtime-store-contract'
import { seedWslMappedDriveAnswers } from '../../../wsl/filesystem/wsl-mapped-drive-last-known'
import { sweepDeletedWorkspaceChatHistory } from './deleted-workspace-chat-history'

const touched: string[] = []
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof fsPromises>()
  const wrap =
    <F extends (...args: never[]) => unknown>(name: string, fn: F) =>
    (...args: Parameters<F>) => {
      touched.push(`${name} ${String(args[0])}`)
      return fn(...args)
    }
  return {
    ...real,
    lstat: wrap('lstat', real.lstat),
    stat: wrap('stat', real.stat),
    open: wrap('open', real.open),
    readdir: wrap('readdir', real.readdir),
    realpath: wrap('realpath', real.realpath),
    readlink: wrap('readlink', real.readlink),
    rm: wrap('rm', real.rm),
    unlink: wrap('unlink', real.unlink)
  }
})

const RUN = resolve(process.env.QA_RUN_DIR ?? '')
const SUBST = (process.env.QA_SUBST_LETTER ?? '').toUpperCase()
const WSL_LETTER = (process.env.QA_WSL_LETTER ?? '').toUpperCase()
const WRITTEN = new Date('2026-01-01T12:00:00.000Z')
let SUBST_TARGET = ''
const NOW = Date.parse('2026-01-02T12:00:00.000Z')

function assertInRun(path: string): void {
  if (!resolve(path).toLowerCase().startsWith(`${RUN.toLowerCase()}\\`)) {
    throw new Error(`refusing path outside run folder: ${path}`)
  }
}

function transcript(path: string, cwd: string): string {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ type: 'user', cwd, message: 'hi' })}\n`)
  utimesSync(path, WRITTEN, WRITTEN)
  return path
}

function storeAt(base: string): RuntimeStore {
  mkdirSync(join(base, 'repos', 'app'), { recursive: true })
  mkdirSync(join(base, 'workspaces', 'app', 'live'), { recursive: true })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: QA fixture
  return {
    getSettings: () => ({ workspaceDir: join(base, 'workspaces'), nestWorkspaces: true }),
    getRepos: () => [{ id: 'app', path: join(base, 'repos', 'app'), displayName: 'app' }],
    getAllWorktreeMeta: () => ({}),
    getFolderWorkspaces: () => []
  } as unknown as RuntimeStore
}

async function sweep(store: RuntimeStore, sessions: { cwd: string; filePath: string }[]) {
  const deleted: string[] = []
  const result = await sweepDeletedWorkspaceChatHistory({
    store,
    now: NOW,
    isEnabled: () => true,
    listSessions: async () =>
      sessions.map(
        (s) =>
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: QA fixture
          ({
            executionHostId: 'local',
            agent: 'claude',
            sessionId: s.filePath,
            modifiedAt: WRITTEN.toISOString(),
            ...s
          }) as AiVaultSession
      ),
    deleteSessions: async (targets, shouldDelete, stillGone) => {
      for (const target of targets) {
        if ((await shouldDelete(target)) && (await stillGone())) {
          assertInRun(
            target.filePath.replace(/^[A-Za-z]:\\/, (d) =>
              d[0].toUpperCase() === SUBST ? `${SUBST_TARGET}\\` : d
            )
          )
          rmSync(target.filePath)
          deleted.push(target.filePath)
        }
      }
      return { deleted: deleted.length, failed: 0, freedBytes: 0 }
    }
  })
  return { deleted, telemetry: result.telemetry }
}

afterAll(() => {
  if (SUBST && existsSync(`${SUBST}:\\`)) {
    execFileSync('subst', [`${SUBST}:`, '/D'])
  }
})

it.runIf(process.platform === 'win32')(
  'keeps WSL-backed chats and sweeps a mapped local drive',
  async () => {
    expect(RUN.length).toBeGreaterThan(3)
    expect(process.env.USERPROFILE?.toLowerCase().startsWith(`${RUN.toLowerCase()}\\`)).toBe(true)
    expect(
      process.env.ORCA_USER_DATA_PATH?.toLowerCase().startsWith(`${RUN.toLowerCase()}\\`)
    ).toBe(true)
    expect(existsSync(`${SUBST}:\\`)).toBe(false)
    expect(existsSync(`${WSL_LETTER}:\\`)).toBe(false)
    const root = mkdtempSync(join(RUN, 'case-'))
    assertInRun(root)
    const substTarget = join(root, 'subst-target')
    mkdirSync(substTarget)
    SUBST_TARGET = substTarget
    execFileSync('subst', [`${SUBST}:`, substTarget])

    // 1. Mapped non-WSL drive: workspace, gone worktree and transcript all on the subst letter.
    const q = `${SUBST}:\\`
    const qStore = storeAt(q)
    const qGone = join(q, 'workspaces', 'app', 'gone')
    const qChat = transcript(join(substTarget, 'claude', 'q.jsonl'), qGone)
    const qChatOnDrive = join(q, 'claude', 'q.jsonl')
    const first = await sweep(qStore, [{ cwd: qGone, filePath: qChatOnDrive }])
    console.log('subst sweep', JSON.stringify(first))
    expect(first.deleted).toEqual([qChatOnDrive])
    expect(existsSync(qChat)).toBe(false)

    // 2. WSL cases, workspace on C:: cwd on a letter last known in WSL, a \\wsl$ cwd, and a
    // transcript whose last cwd moved to the WSL letter.
    seedWslMappedDriveAnswers([
      {
        letter: WSL_LETTER,
        share: '\\\\wsl.localhost\\orca-qa-idle\\home',
        at: Date.now(),
        lookup: 'read'
      }
    ])
    const c = join(root, 'c')
    const cStore = storeAt(c)
    const cGone = join(c, 'workspaces', 'app', 'gone')
    const wslLetterCwd = `${WSL_LETTER}:\\workspaces\\app\\gone`
    const wslShareCwd = '\\\\wsl$\\orca-qa-idle\\home\\workspaces\\app\\gone'
    const onLetter = transcript(join(c, 'claude', 'letter.jsonl'), wslLetterCwd)
    const onShare = transcript(join(c, 'claude', 'share.jsonl'), wslShareCwd)
    const moved = join(c, 'claude', 'moved.jsonl')
    mkdirSync(dirname(moved), { recursive: true })
    writeFileSync(
      moved,
      `${JSON.stringify({ type: 'user', cwd: cGone })}\n${JSON.stringify({ type: 'user', cwd: wslLetterCwd })}\n`
    )
    utimesSync(moved, WRITTEN, WRITTEN)
    const control = transcript(join(c, 'claude', 'control.jsonl'), cGone)
    touched.length = 0
    const second = await sweep(cStore, [
      { cwd: wslLetterCwd, filePath: onLetter },
      { cwd: wslShareCwd, filePath: onShare },
      { cwd: cGone, filePath: moved },
      { cwd: cGone, filePath: control }
    ])
    console.log('wsl sweep', JSON.stringify(second))
    expect(second.deleted).toEqual([control])
    expect([onLetter, onShare, moved].filter(existsSync)).toEqual([onLetter, onShare, moved])
    const wslTouches = touched.filter(
      (t) => t.includes(`${WSL_LETTER}:`) || /wsl\$|wsl\.localhost/i.test(t)
    )
    console.log('wsl touches', JSON.stringify(wslTouches))
    expect(wslTouches).toEqual([])
  },
  120_000
)
