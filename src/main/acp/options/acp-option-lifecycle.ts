import type { AcpDialect } from '../acp-dialects/acp-dialect'
import { acpSessionSlashCommand } from './acp-session-slash-command'
import type { AgentSessionSlashCommand } from '../../../shared/agent-session/agent-session-wire'
import type { AvailableCommand } from '../generated/acp-protocol.generated'

export function acpInvalidateInput(
  effortChangesModel: boolean | undefined,
  key: string,
  appliedInput: Map<string, string>,
  unobserved: Set<string>
): void {
  const keys = [
    key,
    ...(key === 'model' ? ['effort', 'fastMode', 'thinking'] : []),
    ...(key === 'effort' && effortChangesModel ? ['model'] : [])
  ]
  for (const k of keys) {
    appliedInput.delete(k)
    unobserved.add(k)
  }
}

export function acpHoldUntilSettled(
  unsettled: Set<Promise<unknown>>,
  native: Promise<unknown>,
  key: string,
  invalidate: (key: string) => void
): void {
  unsettled.add(native)
  const settled = (): void => {
    unsettled.delete(native)
    invalidate(key)
  }
  native.then(settled, settled)
}

export async function acpWhenControlsSettle(
  unsettled: ReadonlySet<Promise<unknown>>
): Promise<void> {
  while (unsettled.size > 0) {
    await Promise.allSettled(unsettled)
  }
}

export function acpAdoptLaunchModel(
  appliedInput: Map<string, string>,
  picked: Set<string>,
  model: string
): void {
  appliedInput.set('model', model)
  picked.add('model')
}

export function acpAdoptOwnWrite(
  state: {
    appliedInput: Map<string, string>
    current: Readonly<Record<string, string | undefined>>
    selectorProof: Readonly<Record<string, string | undefined>> | null
  },
  key: string,
  value: string,
  resolvedModel?: string
): Readonly<Record<string, string | undefined>> | null {
  state.appliedInput.set(key, value)
  if (resolvedModel !== undefined) {
    return { ...state.current, model: resolvedModel }
  }
  if (key === 'model') {
    return null
  }
  return state.selectorProof
    ? { ...state.selectorProof, effort: state.current.effort }
    : state.selectorProof
}

export function acpAdoptedCommands(
  dialect: Pick<AcpDialect, 'builtinCommands' | 'withheldCommands' | 'skillDescription'>,
  isBuiltin: (command: AvailableCommand, reported: readonly AvailableCommand[]) => boolean,
  commands: readonly AvailableCommand[]
): {
  reportedCommands: readonly AvailableCommand[]
  commands: AgentSessionSlashCommand[]
} {
  const withheld = dialect.withheldCommands ?? []
  return {
    reportedCommands: commands,
    commands: commands
      .filter((command) => !withheld.includes(command.name))
      .map((row) => acpSessionSlashCommand(row, dialect, isBuiltin(row, commands)))
  }
}
