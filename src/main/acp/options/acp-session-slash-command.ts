import type { AgentSessionSlashCommand } from '../../../shared/agent-session/agent-session-wire'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type { AvailableCommand, InitializeResponse } from '../generated/acp-protocol.generated'

/** One reported session row as the chat's command or skill. */
export function acpSessionSlashCommand(
  command: AvailableCommand,
  dialect: Pick<AcpDialect, 'skillDescription'>,
  builtin: boolean
): AgentSessionSlashCommand {
  const skillDescription = dialect.skillDescription?.(command) ?? null
  const description = skillDescription ?? command.description
  return {
    name: command.name,
    kind: skillDescription === null ? 'command' : 'skill',
    ...(description ? { description } : {}),
    ...(command.input?.hint ? { argumentHint: command.input.hint } : {}),
    ...(builtin ? { builtin: true as const } : {})
  }
}

/** The commands a session offers, as its process proved them. */
export class AcpSessionSlashCommands {
  private rows: AgentSessionSlashCommand[] | undefined
  private reported: readonly AvailableCommand[] | undefined
  private isBuiltin: ReturnType<NonNullable<AcpDialect['builtinCommands']>> = () => false

  /** Each process proves its own built-ins; session rows alone cannot. */
  adoptInitialize(initialized: InitializeResponse, dialect: AcpDialect): void {
    this.isBuiltin = dialect.builtinCommands?.(initialized) ?? (() => false)
    if (this.reported) {
      this.adopt(this.reported, dialect)
    }
  }

  adopt(commands: readonly AvailableCommand[], dialect: AcpDialect): void {
    const withheld = dialect.withheldCommands ?? []
    this.reported = commands
    this.rows = commands
      .filter((command) => !withheld.includes(command.name))
      .map((row) => acpSessionSlashCommand(row, dialect, this.isBuiltin(row, commands)))
  }

  read(): AgentSessionSlashCommand[] | undefined {
    return this.rows
  }
}
