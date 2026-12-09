// Which Claude account a chat is pinned to, whatever the host selects: the account it was started
// on with `--account`, else its bot's own account.
import type { AgentSessionExecutionLocation } from '../../../../shared/agent-session/lifecycle/agent-session-record'

export type ClaudeAccountPinLookups = {
  /** A bot's own account, by the bot's home workspace. */
  bot: (workspaceId: string) => string | null
  /** The account a chat was started on (`--account`), by its session id. */
  launch?: (sessionId: string) => string | null
}

let installed: ClaudeAccountPinLookups | undefined

/** Installed by the host that knows its bots and launches; absent, no chat is pinned. */
export function installClaudeAccountPins(lookups: ClaudeAccountPinLookups | undefined): void {
  installed = lookups
}

/** The account a launch of chat `sessionId` in `location` must run on; null follows the host
 *  selection. An explicit per-launch account beats the bot's. WSL chats keep their distro's
 *  selection: a pin names a host account folder. */
export function claudeAccountPinFor(
  location: Pick<AgentSessionExecutionLocation, 'workspaceId' | 'wslDistro'> | null | undefined,
  sessionId?: string | null
): string | null {
  if (!location || location.wslDistro) {
    return null
  }
  return (
    (sessionId ? installed?.launch?.(sessionId) : null) ??
    installed?.bot(location.workspaceId) ??
    null
  )
}
