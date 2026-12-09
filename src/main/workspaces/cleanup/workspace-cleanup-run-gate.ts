import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import { normalizeWorkspaceCleanupRules } from '../../../shared/workspace-cleanup/workspace-cleanup-policy'
import {
  WORKSPACE_CLEANUP_APPLY_TIMEOUT_MS,
  type WorkspaceCleanupApplyResult,
  type WorkspaceCleanupRun,
  type WorkspaceCleanupRunTrigger
} from '../../../shared/workspace-cleanup/workspace-cleanup-run'
import { profileStateWriterFailureOutcome } from '../../persistence/profile-state/writer/profile-state-writer-errors'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import { resolveWorkspaceCleanupPreviewInput } from './workspace-cleanup-enabled-rules'
import { reusesEvidence } from './workspace-cleanup-run-schedule'

export type WorkspaceCleanupRuleApplyInput = {
  rules: unknown
  expectedRules: unknown
  worktreeIds: readonly string[]
  deadline: number
}

export class WorkspaceCleanupRunGate {
  current: Promise<WorkspaceCleanupRun> | null = null
  pending: Promise<WorkspaceCleanupApplyResult> | null = null
  reportedRunning = false
  private currentTrigger: WorkspaceCleanupRunTrigger | null = null

  constructor(
    private readonly store: RuntimeStore,
    private readonly signal: AbortSignal
  ) {}

  /** Manual runs wait for scheduled passes, or join a manual run already in flight. */
  async runNow(
    trigger: 'run-now' | 'cli',
    execute: () => Promise<WorkspaceCleanupRun>
  ): Promise<WorkspaceCleanupRun> {
    while (
      this.pending ||
      (this.current && this.currentTrigger && reusesEvidence(this.currentTrigger))
    ) {
      await (this.pending ?? this.current)?.catch(() => undefined)
    }
    return this.current ?? this.track(execute(), trigger)
  }

  track(
    run: Promise<WorkspaceCleanupRun>,
    trigger: WorkspaceCleanupRunTrigger
  ): Promise<WorkspaceCleanupRun> {
    this.current = run
    this.currentTrigger = trigger
    this.reportedRunning = false
    const clearCurrent = (): void => {
      if (this.current === run) {
        this.current = null
        this.reportedRunning = false
      }
    }
    void run.then(clearCurrent, clearCurrent)
    return run
  }

  async apply(
    { rules, expectedRules, worktreeIds, deadline }: WorkspaceCleanupRuleApplyInput,
    runSelected: (ids: ReadonlySet<string>) => Promise<WorkspaceCleanupRun>
  ): Promise<WorkspaceCleanupApplyResult> {
    const expiresAt = Math.min(deadline, Date.now() + WORKSPACE_CLEANUP_APPLY_TIMEOUT_MS)
    let pending = this.pending ?? this.current
    while (pending && Date.now() < expiresAt) {
      await withTimeout<unknown>(pending, expiresAt - Date.now(), null)
      pending = this.pending ?? this.current
    }
    if (this.signal.aborted || Date.now() >= expiresAt) {
      return { status: 'not-saved' }
    }
    // Hold the runner across the durable write and the scoped pass it enables.
    const apply = this.persistAndRunRules(
      { rules, expectedRules, worktreeIds, deadline: expiresAt },
      runSelected
    )
    this.pending = apply
    try {
      return await apply
    } finally {
      this.pending = null
    }
  }

  private async persistAndRunRules(
    { rules, expectedRules, worktreeIds, deadline }: WorkspaceCleanupRuleApplyInput,
    runSelected: (ids: ReadonlySet<string>) => Promise<WorkspaceCleanupRun>
  ): Promise<WorkspaceCleanupApplyResult> {
    if (!this.store.updateSettingsAndFlush) {
      return { status: 'not-saved' }
    }
    const expected = JSON.stringify(normalizeWorkspaceCleanupRules(expectedRules))
    const { rules: next } = resolveWorkspaceCleanupPreviewInput(this.store, rules)
    let admitted = false
    try {
      await this.store.updateSettingsAndFlush(
        { workspaceCleanupPolicy: next },
        {
          notifyListeners: true,
          shouldUpdate: (current) => {
            admitted =
              !this.signal.aborted &&
              Date.now() < deadline &&
              JSON.stringify(normalizeWorkspaceCleanupRules(current.workspaceCleanupPolicy)) ===
                expected
            return admitted
          }
        }
      )
    } catch (error) {
      if (
        profileStateWriterFailureOutcome(error) === 'indeterminate' ||
        (admitted &&
          JSON.stringify(
            normalizeWorkspaceCleanupRules(this.store.getSettings().workspaceCleanupPolicy)
          ) !== expected)
      ) {
        throw error
      }
      return { status: 'not-saved' }
    }
    if (!admitted || worktreeIds.length === 0) {
      return admitted
        ? { status: 'done', deleted: 0, freedBytes: 0, kept: 0 }
        : { status: 'not-saved' }
    }
    const selected = new Set(worktreeIds)
    const run = await this.track(runSelected(selected), 'settings')
    const deleted = run.counts.removed + run.counts.archived
    return {
      status: 'done',
      deleted,
      freedBytes: run.freedBytes,
      kept: selected.size - deleted,
      error: run.error ?? (run.counts.failed > 0 ? 'Workspace removal failed.' : undefined)
    }
  }
}
