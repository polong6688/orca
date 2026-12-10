import { acpChatModel, acpVariantModelEfforts, type AcpOptionWrite } from './acp-model-menu'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type { SessionConfigOption, SessionModelState } from '../generated/acp-protocol.generated'

type SelectOption = Extract<SessionConfigOption, { type: 'select' }>
type SelectorProof = Readonly<Record<string, string | undefined>> | null

export type AcpAdoptionState = {
  dialect: AcpDialect
  models: SessionModelState | null
  configOptions: SessionConfigOption[]
  resolvesConfig: boolean
  setConfigOptions(options: SessionConfigOption[]): void
  writing: number
  unsettledCount: number
  unobserved: Set<string>
  invalidate(key: string): void
  idSelect(id: string | undefined): SelectOption | null
  select(category: string): SelectOption | null
  effortOption(): SelectOption | null
  currentValues(): Readonly<Record<string, string | undefined>>
  concreteModelId(): string | undefined
  appliedInput: Map<string, string>
  picked: Set<string>
  selectorProof(): SelectorProof
  setSelectorProof(proof: SelectorProof): void
  notePick(key: string): void
  adoptOwnWrite(key: string, value: string): void
}

export function acpAdoptSatisfiedWrite(
  state: AcpAdoptionState,
  key: string,
  value: string,
  write: AcpOptionWrite
): boolean {
  const needsModelWrite =
    key === 'model' && state.dialect.requiresModelWrite && state.appliedInput.get(key) !== value
  if (
    key === 'interactionMode' ||
    needsModelWrite ||
    write.method !== 'config' ||
    state.writing > 0 ||
    state.unsettledCount > 0 ||
    state.unobserved.has(key)
  ) {
    return false
  }
  const opt = state.idSelect(write.configId)
  if (
    !opt ||
    opt.currentValue !== write.value ||
    state.dialect.invalidOptionValue?.(key, opt.currentValue)
  ) {
    return false
  }
  // Switching from a split `model#variant` back to plain `model` must still write to reset variant.
  const previous = key === 'model' ? state.appliedInput.get('model') : undefined
  if (
    previous &&
    previous !== value &&
    state.dialect.chatModelSplitsVariant &&
    acpChatModel(state.dialect, previous, opt) !== previous
  ) {
    return false
  }
  if (key === 'model') {
    for (const id of ['effort', 'fastMode', 'thinking']) {
      state.appliedInput.delete(id)
    }
  }
  state.notePick(key)
  state.adoptOwnWrite(key, value)
  return true
}

export function acpMatchesNativeRestoredOption(
  state: AcpAdoptionState,
  key: 'model' | 'effort',
  value: string
): boolean {
  if (
    !value ||
    state.resolvesConfig ||
    state.picked.has(key) ||
    state.unobserved.has(key) ||
    (key === 'model' && state.dialect.requiresModelWrite)
  ) {
    return false
  }
  const native = (key === 'model' && state.dialect.chatModelIds?.get(value)) || value
  const current = state.currentValues()
  if (key !== 'model') {
    return current.effort === native
  }
  const concrete = state.unobserved.has('effort') ? current.model : state.concreteModelId()
  return concrete !== undefined && (current.model === native || concrete === native)
}

export function acpAdoptConfigOptions(
  state: AcpAdoptionState,
  configOptions: SessionConfigOption[] | null | undefined
): void {
  if (!configOptions) {
    return
  }
  const applied = state.dialect.requiresModelWrite ? state.appliedInput.get('model') : undefined
  state.setConfigOptions(configOptions)
  if (
    applied &&
    state.currentValues().model !== (state.dialect.chatModelIds?.get(applied) ?? applied)
  ) {
    state.invalidate('model')
  }
  const settled = state.writing === 0 && state.unsettledCount === 0
  const observe = (key: string, option: SelectOption | null): void => {
    if (option && state.dialect.invalidOptionValue?.(key, option.currentValue)) {
      state.invalidate(key)
    } else if (settled && option) {
      state.unobserved.delete(key)
    }
  }
  observe('model', state.select('model'))
  const effortOpt = state.effortOption()
  observe('effort', effortOpt)
  if (settled && !effortOpt && acpVariantModelEfforts(state.dialect, configOptions, state.models)) {
    state.unobserved.delete('effort')
  }
  observe('fastMode', state.idSelect(state.dialect.fastConfigId))
  observe('thinking', state.idSelect(state.dialect.thinkingConfigId))
  const proof = state.selectorProof()
  if (!proof || state.writing > 0) {
    return
  }
  // A role or :level selector carries thinking too; missing values are no concrete change.
  const now = state.currentValues()
  const drifted = (key: string): boolean =>
    now[key] !== undefined && proof[key] !== undefined && now[key] !== proof[key]
  if (drifted('model') || drifted('effort')) {
    state.setSelectorProof(null)
    state.appliedInput.delete('model')
    state.appliedInput.delete('effort')
  }
}
