import type { TerminalAgent } from '../../../../shared/agent-status/identity/terminal-agent'
import { detectAgentStatusFromTitle } from '../../../../shared/agent-status/title/agent-title-status'
import { hermesNativeTitleStatus } from '../../../../shared/agent-status/title/providers/hermes-terminal-title'
import { jcodePaneTitleStatus } from '../../../../shared/agent-status/title/providers/jcode-terminal-title'
import type {
  RuntimeLeafRecord,
  RuntimePtyTitleTrackerEntry,
  RuntimePtyWorktreeRecord
} from '../records/runtime-terminal-state-records'

/** Clear stale agent-ready title, status, and first-party state once a PTY returns to a bare shell. */
export function clearStalePtyAgentState(args: {
  pty: RuntimePtyWorktreeRecord
  entry: RuntimePtyTitleTrackerEntry | undefined
  leaves: readonly RuntimeLeafRecord[]
  paneAgent: TerminalAgent | null
}): { cleared: boolean; statusOrDisplayChanged: boolean } {
  const { pty, entry, leaves, paneAgent } = args
  const titleIsAgent = (title: string | null | undefined): boolean =>
    Boolean(
      title &&
      (detectAgentStatusFromTitle(title) !== null ||
        hermesNativeTitleStatus(title, paneAgent) !== null ||
        jcodePaneTitleStatus(title, paneAgent) !== null)
    )
  const hadExplicitStatus = pty.lastExplicitAgentStatus != null
  const hadAgentStatus = pty.lastAgentStatus !== null
  const hadProgramActivity = entry?.programActivity != null
  const hadForegroundAgent = pty.foregroundAgent !== null
  const clearOscTitle = titleIsAgent(pty.lastOscTitle)
  const clearDisplayClear = titleIsAgent(pty.titleDisplayClear?.title)
  const hadLeafAgentState = leaves.some(
    (leaf) =>
      leaf.lastAgentStatus !== null ||
      titleIsAgent(leaf.lastOscTitle) ||
      titleIsAgent(leaf.paneTitle)
  )
  if (
    !hadExplicitStatus &&
    !hadAgentStatus &&
    !hadProgramActivity &&
    !hadForegroundAgent &&
    !clearOscTitle &&
    !clearDisplayClear &&
    !hadLeafAgentState
  ) {
    return { cleared: false, statusOrDisplayChanged: false }
  }

  if (entry) {
    entry.programActivity = null
    entry.tracker.forgetAgentStatus()
    if (entry.lastTitle && titleIsAgent(entry.lastTitle.raw)) {
      entry.lastTitle = null
      entry.lastMobileTitleGateKey = null
    }
  }

  pty.lastExplicitAgentStatus = null
  pty.lastAgentStatus = null
  pty.lastAgentStatusStartedAtEpochMs = null
  pty.lastAgentStatusWorkingStartedAtEpochMs = null
  pty.lastAgentStatusEndedTurn = false
  pty.lastAgentStatusRichInvalidatedAtEpochMs = Date.now()
  pty.permissionWaitHookedAfterEpochMs = undefined
  pty.foregroundAgent = null
  if (clearOscTitle) {
    pty.lastOscTitle = null
    pty.lastOscTitleAt = null
    pty.lastOscTitleEpochMs = null
  }
  if (clearDisplayClear) {
    pty.titleDisplayClear = null
  }

  for (const leaf of leaves) {
    leaf.lastAgentStatus = null
    if (titleIsAgent(leaf.lastOscTitle)) {
      leaf.lastOscTitle = null
      leaf.lastOscTitleAt = null
    }
    if (titleIsAgent(leaf.paneTitle)) {
      leaf.paneTitle = null
      leaf.paneTitleUpdatedAt = null
    }
  }

  return { cleared: true, statusOrDisplayChanged: hadAgentStatus || clearDisplayClear }
}
