import type { RuntimePtyWorktreeRecord } from '../../terminal/records/runtime-terminal-state-records'
import { OrcaRuntimeWithListManagedWorktrees } from '../managed-workspace-operations'
import type { TuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent'
import { isTuiAgent } from '../../../../shared/agent-launch/catalog/tui-agent-config'
import { isBareShellProcessName } from '../../../../shared/agent-status/process/shell-process-detection'
import { detectAgentStatusFromTitle } from '../../../../shared/agent-status/title/agent-title-status'
import { isTerminalForegroundObservation } from '../../../../shared/terminal/pty/lifecycle/terminal-foreground-observation'
import type { ForegroundShellProbe } from '../../orchestration/mailbox/routing/mailbox-delivery-target'
import {
  describeLaunchedAgentHost,
  readAdoptedRootAgentForeground,
  readExactAgentForeground,
  readLaunchedAgentForeground,
  type ExactAgentName,
  type LaunchedAgentForeground,
  type LaunchedAgentHost
} from '../../terminal/wait/launched-agent-foreground'
import { reattachedRestTitleAgent } from '../../terminal/wait/reattached-rest-title'

export abstract class OrcaRuntimeWithForegroundInspection extends OrcaRuntimeWithListManagedWorktrees {
  launchedAgentTerminalIdentity(ptyId: string): unknown {
    return this.ptysById.get(ptyId)
  }

  /** Read at the physical owner; discard a result that outlived this runtime binding. */
  async readLaunchedAgentForeground(
    ptyId: string,
    agent: TuiAgent,
    exact?: ExactAgentName
  ): Promise<LaunchedAgentForeground> {
    const pty = this.ptysById.get(ptyId)
    const incarnation = pty?.incarnationId
    const host = this.launchedAgentHost(ptyId)
    const result = await readLaunchedAgentForeground(
      this.ptyController,
      host,
      ptyId,
      agent,
      incarnation ?? undefined,
      exact
    )
    return this.ptysById.get(ptyId) === pty && pty?.incarnationId === incarnation
      ? result
      : 'unknown'
  }

  /** Mail waits while a shell is in front: the pane's agent status outlives the agent's exit.
   *  A local daemon without per-terminal foreground observation uses per-terminal foreground reads
   *  rather than listing every session per read. */
  protected mailForegroundShellProbe(ptyId: string): ForegroundShellProbe | null {
    if (!this.ptyController) {
      return null
    }
    const host = this.launchedAgentHost(ptyId)
    // Windows proves only a local non-WSL shell alone; wsl.exe and SSH reads never see the agent.
    if (host.windows && !host.shellAloneProvable) {
      return null
    }
    const incarnationId = this.ptysById.get(ptyId)?.incarnationId ?? null
    return {
      incarnationId,
      read: () => this.probeMailForegroundShell(ptyId, host, incarnationId)
    }
  }

  protected onDaemonForegroundChanged(ptyId: string): void {
    const pty = this.ptysById.get(ptyId)
    if (!pty?.connected || !this.ptyController) {
      return
    }
    const hasStaleableAgentState =
      pty.lastExplicitAgentStatus != null ||
      pty.lastAgentStatus !== null ||
      pty.foregroundAgent !== null ||
      (pty.lastOscTitle !== null && detectAgentStatusFromTitle(pty.lastOscTitle) !== null)
    if (!hasStaleableAgentState) {
      return
    }
    const host = this.launchedAgentHost(ptyId)
    if (host.windows && !host.shellAloneProvable) {
      return
    }
    void this.probeMailForegroundShell(ptyId, host, pty.incarnationId ?? null).catch(
      () => undefined
    )
  }

  private async probeMailForegroundShell(
    ptyId: string,
    host: LaunchedAgentHost,
    expectedIncarnationId: string | null
  ): Promise<boolean> {
    const pty = this.ptysById.get(ptyId)
    const controller = this.ptyController
    if (!pty?.connected || !controller) {
      return false
    }
    const titleAtBefore = pty.lastOscTitleAt
    const explicitStatusBefore = pty.lastExplicitAgentStatus ?? null
    let shellInFront = false
    if (host.windows) {
      try {
        shellInFront = (await controller.confirmShellForeground?.(ptyId)) === true
      } catch {
        return false
      }
    } else {
      const agent = this.getPaneTerminalAgent(ptyId)
      const observesForeground = controller.supportsForegroundObservation?.(ptyId) === true
      if (isTuiAgent(agent) && (host.remote || observesForeground)) {
        shellInFront = (await this.readLaunchedAgentForeground(ptyId, agent)) === 'shell'
      } else if (observesForeground) {
        const observed = await this.readObservedShellForeground(
          controller,
          ptyId,
          expectedIncarnationId
        )
        shellInFront =
          observed !== null
            ? observed
            : await this.readPerTerminalForegroundShell(controller, ptyId)
      } else {
        shellInFront = await this.readPerTerminalForegroundShell(controller, ptyId)
      }
    }
    if (this.ptysById.get(ptyId) !== pty || (pty.incarnationId ?? null) !== expectedIncarnationId) {
      return false
    }
    if (
      shellInFront &&
      pty.lastOscTitleAt === titleAtBefore &&
      (pty.lastExplicitAgentStatus ?? null) === explicitStatusBefore
    ) {
      this.clearStaleAgentStateOnReturnToShell(ptyId)
    }
    return shellInFront
  }

  private async readObservedShellForeground(
    controller: NonNullable<OrcaRuntimeWithForegroundInspection['ptyController']>,
    ptyId: string,
    expectedIncarnationId: string | null
  ): Promise<boolean | null> {
    try {
      const result = await controller.inspectProcess?.(ptyId, {
        foregroundOnly: true,
        ...(expectedIncarnationId ? { expectedIncarnationId } : {})
      })
      if (!result || result.foregroundObservation === undefined) {
        return null
      }
      const observation = result.foregroundObservation
      if (
        !isTerminalForegroundObservation(observation) ||
        observation.ptyId !== ptyId ||
        (expectedIncarnationId && observation.ptyIncarnationId !== expectedIncarnationId) ||
        observation.verdict !== 'observed'
      ) {
        return false
      }
      return (
        observation.foregroundKind === 'shell' || isBareShellProcessName(observation.processName)
      )
    } catch {
      return false
    }
  }

  private async readPerTerminalForegroundShell(
    controller: NonNullable<OrcaRuntimeWithForegroundInspection['ptyController']>,
    ptyId: string
  ): Promise<boolean> {
    const read = await this.ptyForegroundAgent.read(ptyId)
    if (!read || read.controller !== controller || !read.available || !read.process) {
      return false
    }
    if (!isBareShellProcessName(read.process)) {
      return false
    }
    if (!controller.confirmForegroundProcess) {
      return true
    }
    try {
      const confirmed = await controller.confirmForegroundProcess(ptyId)
      return isBareShellProcessName(confirmed)
    } catch {
      return false
    }
  }

  /** Whether a command mark's agent is itself still in front: any other program is the shell's turn. */
  readCommandMarkForeground(ptyId: string, agent: TuiAgent): Promise<LaunchedAgentForeground> {
    return readExactAgentForeground(this, this.ptyController, ptyId, agent)
  }

  /** The rest title's own agent is in front of a pane unchanged since the read began: its idle counts
   *  for the process now running. */
  protected async confirmReattachedRestTitle(ptyId: string, agent: TuiAgent): Promise<boolean> {
    // Why first: a host that can't find an agent in front (Windows, WSL) can never confirm one.
    if (!this.launchedAgentHostProvesAgent(ptyId)) {
      return false
    }
    const pty = this.ptysById.get(ptyId)
    const incarnationId = pty?.incarnationId
    const outputClockAt = this.readOutputClockAt(ptyId)
    const generation = this.getPtyLifecycleGeneration(ptyId)
    const foreground = await this.readRestTitleForeground(pty, ptyId, agent)
    if (
      foreground !== 'agent' ||
      !pty ||
      this.ptysById.get(ptyId) !== pty ||
      // Why: an in-place rebind keeps the record, generation and clock but runs another process.
      pty.incarnationId !== incarnationId ||
      this.getPtyLifecycleGeneration(ptyId) !== generation ||
      this.readOutputClockAt(ptyId) !== outputClockAt ||
      reattachedRestTitleAgent(pty) !== agent
    ) {
      return false
    }
    this.applyReattachedAgentStatus(ptyId, 'idle')
    return true
  }

  private readRestTitleForeground(
    pty: RuntimePtyWorktreeRecord | undefined,
    ptyId: string,
    agent: TuiAgent
  ): Promise<LaunchedAgentForeground> {
    if (!pty || pty.connectionId || this.ptyController?.supportsForegroundObservation?.(ptyId)) {
      return readExactAgentForeground(this, this.ptyController, ptyId, agent)
    }
    // Why the root on an old local owner: its launched-agent read lists every session per pane.
    // Attach can come before discovery stores it; the rest-title gate reads again once it does.
    const root = pty.adoptedRootProcess
    if (!root || root.incarnationId !== pty.incarnationId) {
      return Promise.resolve('unknown')
    }
    return readAdoptedRootAgentForeground(this.ptyController, root.pid, ptyId, agent)
  }

  /** Whether the pane's execution host can find a launched agent in front: a Windows one cannot. */
  launchedAgentHostProvesAgent(ptyId: string): boolean {
    return !this.launchedAgentHost(ptyId).windows
  }

  launchedAgentHostProvesShellAlone(ptyId: string): boolean {
    return this.launchedAgentHost(ptyId).shellAloneProvable
  }

  private launchedAgentHost(ptyId: string): LaunchedAgentHost {
    const pty = this.ptysById.get(ptyId)
    return describeLaunchedAgentHost(pty, () => this.pathFlavorForPty(pty))
  }
}
