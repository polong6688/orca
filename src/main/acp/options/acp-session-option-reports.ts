import type { AcpOptionWrite } from './acp-model-menu'
import type { AgentSessionOptionsResult } from '../../../shared/agent-session/options/protocol/agent-session-options-result'
import type { SessionModelState } from '../generated/acp-protocol.generated'
import {
  unpickedSessionConfiguredChoice,
  type AgentModelCatalogConfiguredChoice
} from '../../native-chat/agent-model-catalog/agent-model-catalog-entry'

export function acpReportedPermissionMode(
  applied: ReadonlyMap<string, string>,
  currentMode: string | undefined,
  values: Readonly<Partial<Record<string, string>>> | undefined
): string | null {
  if (!values) {
    return applied.get('permissionMode') ?? null
  }
  return currentMode
    ? (Object.entries(values).find(([, value]) => value === currentMode)?.[0] ?? null)
    : null
}

export function acpNeedsInteractionMode(
  write: AcpOptionWrite | null,
  appliedMode: string | undefined,
  currentMode: string | undefined,
  value: string
): boolean {
  return write?.method === 'config'
    ? appliedMode !== value || currentMode !== write.value
    : value === 'plan'
}

export function acpConfiguredDefault(
  read: Pick<AgentSessionOptionsResult, 'models' | 'current'>,
  resolvesConfig: boolean,
  picked: ReadonlySet<string>
): AgentModelCatalogConfiguredChoice | null | undefined {
  return unpickedSessionConfiguredChoice({
    resolvesConfig,
    picked,
    models: read.models,
    current: read.current
  })
}

export function acpReportedOptionValues(
  current: AgentSessionOptionsResult['current']
): Record<string, string> {
  return {
    ...(current.model ? { model: current.model } : {}),
    ...(current.effort ? { effort: current.effort } : {})
  }
}

export function acpAdoptedModel(
  models: SessionModelState | null,
  modelId: string
): SessionModelState | null {
  return models ? { ...models, currentModelId: modelId } : null
}
