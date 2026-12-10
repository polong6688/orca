/**
 * The Stage 2 flip end to end: a cached remote policy read the way launch reads it, the live
 * download that narrows it, the real host readiness check, and the orchestrator between them.
 * Each case is a rule the flip relies on; the policy, not a release, turns it on and off.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { WslMoveBlockerKind } from '../../../../shared/wsl-move/wsl-move-driver-types'
import { wslMoveJournalKey } from '../../../../shared/wsl-move/wsl-move-cutover'
import type { WslHostAddResult } from '../../../../shared/remote-runtime/wsl-hosts/wsl-host-types'
import type { WslMoveOrchestratorRecord } from '../../../../shared/wsl-move/wsl-move-orchestrator-types'
import {
  parseWslHostsPolicy,
  wslHostsPolicyAutoMove
} from '../../../../shared/remote-runtime/wsl-hosts/wsl-hosts-policy'
import { configureWslHostsGateFromDisk } from '../../../wsl/host-lifecycle/wsl-host-gate-startup'
import { wslHostsPolicyCacheFileName } from '../../../wsl/host-lifecycle/wsl-hosts-policy-live-update'
import {
  noteWslMoveAutoMoveLive,
  resetWslMoveAutoMoveForTests,
  wslMoveAutoMovesBridgeProjectsForInstall
} from '../../../wsl/host-lifecycle/wsl-move-auto-move-policy'
import {
  prepareWslMoveHost,
  type WslMoveHostReadinessDeps
} from '../quiescence/wsl-move-host-readiness'
import { WslMoveOrchestrator } from '../wsl-move-orchestrator'
import { fakePorts, ready, stateOf, type Fake } from './wsl-move-orchestrator.test-support'
import { WSL_MOVE_ORCHESTRATOR_NOT_NOW_MS } from './wsl-move-orchestrator-transitions'

const INSTALL = 'install-a'
const APP_VERSION = '1.4.305'
const WAKES = ['connect', 'project-opened', 'startup'] as const

describe('the Stage 2 flip', () => {
  let userDataPath: string
  let running: string[]
  let hostReady: boolean
  let connect: Mock<WslMoveHostReadinessDeps['connect']>
  let add: Mock<WslMoveHostReadinessDeps['add']>
  let ports: Fake
  let orchestrator: WslMoveOrchestrator

  /** Launch with this policy cached, as the startup gate reads it. */
  const launchWithPolicy = async (fields: Record<string, unknown> | null): Promise<void> => {
    if (fields) {
      writeFileSync(
        join(userDataPath, wslHostsPolicyCacheFileName('stable')),
        JSON.stringify({ version: 1, revision: 1, wslHosts: 'allow', ...fields })
      )
    }
    await configureWslHostsGateFromDisk(userDataPath, APP_VERSION)
  }

  /** A policy download mid-run, as the live updater hands it on. */
  const download = (fields: Record<string, unknown>): void => {
    const parsed = parseWslHostsPolicy(
      JSON.stringify({ version: 1, revision: 2, wslHosts: 'allow', ...fields })
    )
    if (!parsed.ok) {
      throw new Error(parsed.error)
    }
    noteWslMoveAutoMoveLive(wslHostsPolicyAutoMove(parsed.policy))
  }

  const expectNoMove = (): void => {
    expect(ports.preview).not.toHaveBeenCalled()
    expect(ports.start).not.toHaveBeenCalled()
  }

  beforeEach(() => {
    userDataPath = mkdtempSync(join(tmpdir(), 'wsl-stage2-flip-'))
    vi.unstubAllEnvs()
    resetWslMoveAutoMoveForTests()
    running = ['Ubuntu']
    hostReady = false
    connect = vi.fn<WslMoveHostReadinessDeps['connect']>(async () => {
      hostReady = true
    })
    add = vi.fn<WslMoveHostReadinessDeps['add']>(async (): Promise<WslHostAddResult> => ({
      ok: true,
      environmentId: 'wsl-ubuntu'
    }))
    ports = fakePorts({
      appVersion: APP_VERSION,
      autoMovesBridgeProjects: () => wslMoveAutoMovesBridgeProjectsForInstall(INSTALL),
      isHostReady: vi.fn(() => hostReady),
      prepareHost: vi.fn((distro: string, stillWanted: () => boolean) =>
        prepareWslMoveHost(
          {
            readRunningDistros: async () => ({ status: 'confirmed', distros: running }),
            isHostReady: () => hostReady,
            removalPending: () => false,
            hasHost: () => true,
            connect,
            add
          },
          distro,
          stillWanted
        )
      )
    })
    orchestrator = new WslMoveOrchestrator(ports)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(async () => {
    await orchestrator.whenIdle()
    orchestrator.dispose()
    resetWslMoveAutoMoveForTests()
    vi.restoreAllMocks()
    rmSync(userDataPath, { recursive: true, force: true })
  })

  it.each(WAKES)(
    'moves a never-answered distro on a %s wake once the policy turns it on',
    async (wake) => {
      await launchWithPolicy({ autoMove: true })
      await orchestrator.trigger('Ubuntu', wake)
      // Connected without booting, and the move counts as Orca's own, not the user's.
      expect(connect).toHaveBeenCalledWith('Ubuntu', { noBoot: true })
      expect(vi.mocked(ports.start).mock.calls.map((call) => call[3])).toEqual(['auto'])
      expect(stateOf(orchestrator, 'Ubuntu')).toEqual({ kind: 'done', migrationId: 'm1' })
    }
  )

  it("never moves a distro the user said Don't ask again for", async () => {
    await launchWithPolicy({ autoMove: true })
    await orchestrator.userAction('Ubuntu', 'decline')
    ports.clock.now += WSL_MOVE_ORCHESTRATOR_NOT_NOW_MS * 10
    for (const wake of WAKES) {
      await orchestrator.trigger('Ubuntu', wake)
    }
    expectNoMove()
    expect(stateOf(orchestrator, 'Ubuntu')).toMatchObject({ kind: 'parked', reason: 'declined' })
  })

  /** A fresh orchestrator over one saved record, as after a restart. */
  const restartWith = (record: WslMoveOrchestratorRecord): void => {
    orchestrator.dispose()
    ports.load = () => ({
      kind: 'readable',
      records: new Map([[wslMoveJournalKey(record.distro), record]]),
      unknownKeys: new Set()
    })
    orchestrator = new WslMoveOrchestrator(ports)
  }
  const saved = (
    state: WslMoveOrchestratorRecord['state'],
    answer: WslMoveOrchestratorRecord['answer']
  ): WslMoveOrchestratorRecord => ({
    distro: 'Ubuntu',
    state,
    attempts: 0,
    appVersion: APP_VERSION,
    updatedAt: 0,
    answer
  })

  it.each([
    ["Don't ask again", { choice: 'not-asked' }],
    ['lapsed Not now', { choice: 'not-now', until: 1 }]
  ] as const)(
    'never moves a distro whose answer (%s) outlived its parked state',
    async (_name, answer) => {
      await launchWithPolicy({ autoMove: true })
      // A Restore leaves the record pending; only the kept answer says the user answered.
      restartWith(saved({ kind: 'pending' }, answer))
      for (const wake of WAKES) {
        await orchestrator.trigger('Ubuntu', wake)
      }
      expectNoMove()
    }
  )

  it('never moves a distro the user declined by a Remove or a release, with no prompt answer', async () => {
    await launchWithPolicy({ autoMove: true })
    // A new build is what frees other parked states.
    restartWith({ ...saved({ kind: 'parked', reason: 'declined' }, null), appVersion: '1.0.0' })
    for (const wake of WAKES) {
      await orchestrator.trigger('Ubuntu', wake)
    }
    expectNoMove()
  })

  it('asks again after a lapsed Not now, and never moves on its own', async () => {
    await launchWithPolicy({ autoMove: true })
    await orchestrator.userAction('Ubuntu', 'not-now')
    ports.clock.now += WSL_MOVE_ORCHESTRATOR_NOT_NOW_MS + 1
    for (const wake of WAKES) {
      await orchestrator.trigger('Ubuntu', wake)
    }
    await ports.advance(WSL_MOVE_ORCHESTRATOR_NOT_NOW_MS)
    expectNoMove()
    // A lapsed Not now park is what the prompt's eligibility reads as "ask again".
    const state = stateOf(orchestrator, 'Ubuntu')
    expect(state).toMatchObject({ kind: 'parked', reason: 'not-now' })
    expect(state?.kind === 'parked' && state.until! <= ports.clock.now).toBe(true)
  })

  it.each<WslMoveBlockerKind>([
    'agent-working',
    'process-running',
    'automation-running',
    'dispatch-running'
  ])('waits on %s instead of moving, through every timer re-check', async (kind) => {
    await launchWithPolicy({ autoMove: true })
    const busy = ready('Ubuntu', [{ kind, ids: ['x'], actions: ['wait'] }])
    vi.mocked(ports.preview).mockResolvedValue(busy)
    await orchestrator.trigger('Ubuntu', 'connect')
    expect(stateOf(orchestrator, 'Ubuntu')).toMatchObject({ kind: 'deferred' })
    for (let i = 0; i < 10; i++) {
      await ports.advance(24 * 60 * 60_000)
    }
    expect(ports.preview).toHaveBeenCalled()
    expect(ports.start).not.toHaveBeenCalled()
  })

  it('never boots or connects a stopped distro (E9), and moves only once the user starts it', async () => {
    await launchWithPolicy({ autoMove: true })
    running = []
    for (const wake of WAKES) {
      await orchestrator.trigger('Ubuntu', wake)
    }
    await ports.advance(24 * 60 * 60_000)
    expect(connect).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
    expectNoMove()
    // The user started the distro themselves: the next wake may connect and move.
    running = ['Ubuntu']
    await orchestrator.trigger('Ubuntu', 'connect')
    expect(connect).toHaveBeenCalledWith('Ubuntu', { noBoot: true })
    expect(ports.start).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['no cached policy', null],
    ['autoMove false', { autoMove: false }],
    ['autoMove absent', {}],
    ['a block', { wslHosts: 'block', autoMove: true }]
  ] as const)('moves nothing with %s at launch', async (_name, fields) => {
    await launchWithPolicy(fields)
    for (const wake of WAKES) {
      await orchestrator.trigger('Ubuntu', wake)
    }
    expect(ports.prepareHost).not.toHaveBeenCalled()
    expectNoMove()
  })

  it('stops new automatic moves when a download turns it off mid-run, and a later on does not restart them', async () => {
    await launchWithPolicy({ autoMove: true })
    download({ autoMove: false })
    await orchestrator.trigger('Ubuntu', 'connect')
    download({ autoMove: true })
    await orchestrator.trigger('Ubuntu', 'startup')
    expect(ports.prepareHost).not.toHaveBeenCalled()
    expectNoMove()
    // The user's own Move is never Stage 2: the kill switch leaves it alone.
    await orchestrator.userAction('Ubuntu', 'retry')
    await orchestrator.whenIdle()
    expect(ports.start).toHaveBeenCalledTimes(1)
  })
})
