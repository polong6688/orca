import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import {
  createBoundRun,
  createDatabase,
  createRuntime,
  insertDirectRunMessage,
  PANE_KEY,
  pointerCount,
  PTY_ID,
  temporaryDirectories,
  TERMINAL_HANDLE
} from './orchestration-mailbox-notification-test-harness'

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => tmpdir()), isPackaged: false },
  BrowserWindow: { fromId: vi.fn(() => null) },
  ipcMain: { on: vi.fn(), removeListener: vi.fn() },
  webContents: { fromId: vi.fn(() => null) }
}))

const STALE_AGY_READY_STREAM =
  '\x1b]7501;state=done:app=antigravity\x07\x1b]0;Antigravity Ready\x07Resume with -c (or command below):\r\nagy --conversation=abc\r\nuser@host worktree % '
const LIVE_AGY_READY_STREAM =
  '\x1b[H\x1b[2J\x1b]7501;state=done:app=antigravity\x07\x1b]0;Antigravity Ready\x07\x1b[21;1H────────────\r\n>\r\n────────────\r\n? for shortcuts\x1b[22;2H'

describe('bare-shell orchestration mail guard and stale agent status clearing', () => {
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    for (const directory of temporaryDirectories.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it.each([
    { label: 'bare -zsh with no launchAgent', foregroundProcess: '-zsh', launchAgent: null },
    {
      label: 'bare bash with antigravity launchAgent',
      foregroundProcess: 'bash',
      launchAgent: 'antigravity' as TuiAgent
    },
    {
      label: 'bare fish with antigravity launchAgent',
      foregroundProcess: 'fish',
      launchAgent: 'antigravity' as TuiAgent
    }
  ])(
    'refuses and parks orchestration mail when stale Antigravity Ready and firstPartyStatus remain over $label',
    async ({ foregroundProcess, launchAgent }) => {
      vi.useFakeTimers()
      const db = createDatabase('orca-bare-shell-mail-guard-')
      const { runtime, write } = await createRuntime(db, {
        launchAgent,
        foregroundProcess,
        size: { cols: 120, rows: 40 }
      })
      try {
        await runtime.listTerminals()
        runtime.onPtyData(PTY_ID, STALE_AGY_READY_STREAM, 1)
        await runtime.serializeMainTerminalBuffer(PTY_ID)
        expect(runtime.idleEvidenceSource.getFirstPartyAgentStatus(PTY_ID)).toMatchObject({
          state: 'done',
          programAtRest: true
        })
        expect(runtime.getTrackedPtyTitle(PTY_ID)).toBe('Antigravity Ready')

        const run = createBoundRun(db, 'Coordinator after SIGTERM')
        const message = insertDirectRunMessage(db, run.id, 'Worker exited without reporting')
        runtime.deliverPendingMessagesForHandle(TERMINAL_HANDLE)
        await vi.advanceTimersByTimeAsync(5_000)

        expect(pointerCount(write)).toBe(0)
        expect(db.getMessageById(message.id)?.delivered_at).toBeNull()
        expect(runtime.idleEvidenceSource.getFirstPartyAgentStatus(PTY_ID)).toBeNull()
        expect(runtime.getTrackedPtyTitle(PTY_ID)).toBeNull()
        await expect(runtime.getTerminalAgentStatus(TERMINAL_HANDLE)).resolves.toEqual({
          handle: TERMINAL_HANDLE,
          isRunningAgent: false,
          status: null
        })
      } finally {
        db.close()
      }
    }
  )

  it.each([
    { foregroundProcess: 'agy', launchAgent: 'antigravity' as TuiAgent },
    { foregroundProcess: 'node', launchAgent: null },
    { foregroundProcess: 'claude', launchAgent: 'claude' as TuiAgent }
  ])(
    'delivers orchestration mail normally when live $foregroundProcess agent is running and idle',
    async ({ foregroundProcess, launchAgent }) => {
      vi.useFakeTimers()
      const db = createDatabase('orca-live-agent-mail-delivery-')
      const { runtime, write } = await createRuntime(db, {
        launchAgent,
        foregroundProcess,
        size: { cols: 120, rows: 40 }
      })
      try {
        await runtime.listTerminals()
        runtime.onPtyData(PTY_ID, LIVE_AGY_READY_STREAM, 1)
        await runtime.serializeMainTerminalBuffer(PTY_ID)

        const run = createBoundRun(db, `Live ${foregroundProcess} coordinator`)
        const message = insertDirectRunMessage(db, run.id, 'Worker finished')
        runtime.deliverPendingMessagesForHandle(TERMINAL_HANDLE)
        await vi.advanceTimersByTimeAsync(5_000)

        expect(pointerCount(write)).toBe(1)
        expect(db.getMessageById(message.id)?.delivered_at).toEqual(expect.any(String))
      } finally {
        db.close()
      }
    }
  )

  it('clears stale Antigravity Ready and firstPartyStatus on proven agent exit without reset OSC frames', async () => {
    vi.useFakeTimers()
    const db = createDatabase('orca-proven-exit-stale-agy-')
    let currentForeground = 'agy'
    const { runtime, write } = await createRuntime(db, {
      launchAgent: 'antigravity',
      foregroundProcess: async () => currentForeground,
      size: { cols: 120, rows: 40 }
    })
    try {
      await runtime.listTerminals()
      runtime.onPtyData(PTY_ID, STALE_AGY_READY_STREAM, 1)
      await runtime.serializeMainTerminalBuffer(PTY_ID)
      expect(runtime.idleEvidenceSource.getFirstPartyAgentStatus(PTY_ID)?.state).toBe('done')
      expect(runtime.getTrackedPtyTitle(PTY_ID)).toBe('Antigravity Ready')

      currentForeground = 'zsh'
      runtime.observeWorkerAgentExit(PANE_KEY)

      expect(runtime.idleEvidenceSource.getFirstPartyAgentStatus(PTY_ID)).toBeNull()
      expect(runtime.getTrackedPtyTitle(PTY_ID)).toBeNull()
      await expect(runtime.getTerminalAgentStatus(TERMINAL_HANDLE)).resolves.toEqual({
        handle: TERMINAL_HANDLE,
        isRunningAgent: false,
        status: null
      })

      const run = createBoundRun(db, 'After proven SIGTERM exit')
      const message = insertDirectRunMessage(db, run.id, 'Escalation after exit')
      runtime.deliverPendingMessagesForHandle(TERMINAL_HANDLE)
      await vi.advanceTimersByTimeAsync(5_000)

      expect(pointerCount(write)).toBe(0)
      expect(db.getMessageById(message.id)?.delivered_at).toBeNull()
    } finally {
      db.close()
    }
  })

  it('clears stale Antigravity Ready and firstPartyStatus when daemon foreground-changed observes bare zsh', async () => {
    vi.useFakeTimers()
    const db = createDatabase('orca-fg-changed-stale-agy-')
    let currentForeground = 'agy'
    const { runtime, write } = await createRuntime(db, {
      launchAgent: 'antigravity',
      foregroundProcess: async () => currentForeground,
      size: { cols: 120, rows: 40 }
    })
    try {
      await runtime.listTerminals()
      runtime.onPtyData(PTY_ID, STALE_AGY_READY_STREAM, 1)
      await runtime.serializeMainTerminalBuffer(PTY_ID)
      expect(runtime.idleEvidenceSource.getFirstPartyAgentStatus(PTY_ID)?.state).toBe('done')
      expect(runtime.getTrackedPtyTitle(PTY_ID)).toBe('Antigravity Ready')

      currentForeground = 'zsh'
      runtime.emitDaemonPtyTransientFact(PTY_ID, { kind: 'foreground-changed' })
      await vi.advanceTimersByTimeAsync(0)

      expect(runtime.idleEvidenceSource.getFirstPartyAgentStatus(PTY_ID)).toBeNull()
      expect(runtime.getTrackedPtyTitle(PTY_ID)).toBeNull()
      await expect(runtime.getTerminalAgentStatus(TERMINAL_HANDLE)).resolves.toEqual({
        handle: TERMINAL_HANDLE,
        isRunningAgent: false,
        status: null
      })

      const run = createBoundRun(db, 'After foreground-changed return to shell')
      const message = insertDirectRunMessage(db, run.id, 'Escalation after return to shell')
      runtime.deliverPendingMessagesForHandle(TERMINAL_HANDLE)
      await vi.advanceTimersByTimeAsync(5_000)

      expect(pointerCount(write)).toBe(0)
      expect(db.getMessageById(message.id)?.delivered_at).toBeNull()
    } finally {
      db.close()
    }
  })
})
