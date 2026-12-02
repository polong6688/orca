import { acpEffortOption, acpWithCurrentMode } from './acp-select-choices'
import {
  acpConcreteModelId,
  acpCurrentModelAndEffort,
  acpEffortAvailability,
  buildAcpOptionsMenu,
  resolveAcpOptionWrite,
  type AcpOptionWrite
} from './acp-model-menu'
export type { AcpOptionWrite }
import { acpInitializeForkSupport } from '../capabilities/acp-fork-support'
import type { AgentSessionSlashCommand } from '../../../shared/agent-session/agent-session-wire'
import {
  acpAdoptConfigOptions,
  acpAdoptSatisfiedWrite,
  acpMatchesNativeRestoredOption,
  type AcpAdoptionState
} from './acp-option-adoption'
import { buildAcpVariantOptions, type AcpVariantOptions } from './acp-model-variant-menu'
import {
  acpAdoptedCommands,
  acpAdoptLaunchModel,
  acpAdoptOwnWrite,
  acpHoldUntilSettled,
  acpInvalidateInput,
  acpWhenControlsSettle
} from './acp-option-lifecycle'
import {
  acpAdoptedModel,
  acpConfiguredDefault,
  acpNeedsInteractionMode,
  acpReportedOptionValues,
  acpReportedPermissionMode
} from './acp-session-option-reports'

import type { AgentSessionOptionsResult } from '../../../shared/agent-session/options/protocol/agent-session-options-result'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import {
  withLiveCatalogListing,
  type AgentModelCatalogConfiguredChoice,
  type AgentModelCatalogLiveListing
} from '../../native-chat/agent-model-catalog/agent-model-catalog-entry'

import type {
  AvailableCommand,
  InitializeResponse,
  SessionConfigOption,
  SessionModelState
} from '../generated/acp-protocol.generated'

type SelectOption = Extract<SessionConfigOption, { type: 'select' }>

function isSelect(option: SessionConfigOption): option is SelectOption {
  return option.type === 'select'
}

export class AcpStructuredOptions {
  constructor(readonly dialect: AcpDialect = {}) {}

  private forkSupport: AgentSessionOptionsResult['forkSupport'] = 'unknown'
  /** As the agent last reported them; replace through `adoptConfigOptions`. */
  configOptions: SessionConfigOption[] = []
  private models: SessionModelState | null = null
  private commands: AgentSessionSlashCommand[] | undefined
  private reportedCommands: readonly AvailableCommand[] | undefined
  private isBuiltin: ReturnType<NonNullable<AcpDialect['builtinCommands']>> = () => false
  // Only new sessions resolve configured defaults; loaded sessions retain their saved choices.
  private resolvesConfig = false
  /** Replacement opened after a backend change: unlisted saved choices keep the new backend's default. */
  replacedBackend = false
  readonly picked = new Set<string>()
  readonly appliedInput = new Map<string, string>()
  readonly applied = new Map<string, string>()
  // A control without refreshed options leaves the prior current values unproven.
  private readonly unobservedCurrent = new Set<string>()
  writeRevision = 0
  /** Orca's own writes in flight; config changes outside them are the agent's own. */
  writing = 0
  /** While Orca's hidden model command runs, its reply belongs to it, never to the chat. */
  commandReply: string | null = null
  // What a launch-line or model-command selection resolved to. The agent never echoes the raw
  // selector, so a concrete change away from this retires it; ordinary control proof never does.
  private selectorProof: Readonly<Record<string, string | undefined>> | null = null

  // Native controls a withdrawn send stopped waiting for; their call deadline bounds each one.
  private readonly unsettled = new Set<Promise<unknown>>()

  /** Later controls and prompts wait for it, and its key is re-sent once it settles. */
  holdUntilSettled(native: Promise<unknown>, key: string): void {
    acpHoldUntilSettled(this.unsettled, native, key, (settledKey) =>
      this.invalidateInput(settledKey)
    )
  }

  /** Resolves once no withdrawn control can still land at the agent. */
  async whenControlsSettle(): Promise<void> {
    await acpWhenControlsSettle(this.unsettled)
  }

  invalidateInput(key: string): void {
    acpInvalidateInput(
      this.dialect.effortChangesModel,
      key,
      this.appliedInput,
      this.unobservedCurrent
    )
  }

  /** The session state a new, load or resume response reported. */
  adoptSession(
    response: {
      configOptions?: SessionConfigOption[] | null
      models?: SessionModelState | null
    },
    origin: 'new' | 'loaded' = 'loaded'
  ): void {
    this.configOptions = response.configOptions ?? []
    this.models = response.models ?? null
    this.resolvesConfig = origin === 'new'
    this.appliedInput.clear()
    this.unobservedCurrent.clear()
    this.selectorProof = null
  }

  /** The session runs a model the launch line applied, so sends need not write it again. */
  adoptLaunchModel(model: string): void {
    acpAdoptLaunchModel(this.appliedInput, this.picked, model)
    this.selectorProof = this.currentValues()
  }

  /** `resolvedModel` marks selector proof: the model the agent's own command reported. */
  adoptOwnWrite(key: string, value: string, resolvedModel?: string): void {
    this.selectorProof = acpAdoptOwnWrite(
      {
        appliedInput: this.appliedInput,
        current: this.currentValues(),
        selectorProof: this.selectorProof
      },
      key,
      value,
      resolvedModel
    )
  }

  matchesNativeRestoredOption(key: 'model' | 'effort', value: string): boolean {
    return acpMatchesNativeRestoredOption(this.adoptionState(), key, value)
  }

  private adoptionState(): AcpAdoptionState {
    return {
      dialect: this.dialect,
      models: this.models,
      configOptions: this.configOptions,
      resolvesConfig: this.resolvesConfig,
      setConfigOptions: (options) => {
        this.configOptions = options
      },
      writing: this.writing,
      unsettledCount: this.unsettled.size,
      unobserved: this.unobservedCurrent,
      invalidate: (key) => this.invalidateInput(key),
      idSelect: (id) => this.idSelect(id),
      select: (category) => this.select(category),
      effortOption: () => this.effortOption(),
      currentValues: () => this.currentValues(),
      concreteModelId: () => this.concreteModelId(),
      appliedInput: this.appliedInput,
      picked: this.picked,
      selectorProof: () => this.selectorProof,
      setSelectorProof: (proof) => {
        this.selectorProof = proof
      },
      notePick: (key) => this.notePick(key),
      adoptOwnWrite: (key, value) => this.adoptOwnWrite(key, value)
    }
  }

  adoptSatisfiedWrite(key: string, value: string, write: AcpOptionWrite): boolean {
    return acpAdoptSatisfiedWrite(this.adoptionState(), key, value, write)
  }

  adoptCurrentMode(modeId: string): void {
    this.configOptions = acpWithCurrentMode(this.configOptions, modeId) ?? this.configOptions
  }

  notePick(key: string): void {
    this.picked.add(key)
  }

  adoptConfigOptions(configOptions: SessionConfigOption[] | null | undefined): void {
    acpAdoptConfigOptions(this.adoptionState(), configOptions)
  }

  adoptModel(modelId: string): void {
    this.models = acpAdoptedModel(this.models, modelId)
  }

  /** Each process proves its own built-ins; session rows alone cannot. */
  adoptInitialize(initialized: InitializeResponse): void {
    this.forkSupport = acpInitializeForkSupport(initialized)
    this.isBuiltin = this.dialect.builtinCommands?.(initialized) ?? (() => false)
    if (this.reportedCommands) {
      this.adoptCommands(this.reportedCommands)
    }
  }

  adoptCommands(commands: readonly AvailableCommand[]): void {
    const adopted = acpAdoptedCommands(this.dialect, this.isBuiltin, commands)
    this.reportedCommands = adopted.reportedCommands
    this.commands = adopted.commands
  }

  readCommands(): AgentSessionSlashCommand[] | undefined {
    return this.commands
  }

  offersEffort(value: string): boolean {
    const variant = this.variantOptions()
    if (variant) {
      return variant.offersEffort(value)
    }
    return acpEffortAvailability(this.dialect, this.configOptions, this.models, value).offers
  }

  refusesEffort = (value: string): boolean => {
    const variant = this.variantOptions()
    if (variant) {
      return this.effortOption() !== null && !variant.offersEffort(value)
    }
    return acpEffortAvailability(this.dialect, this.configOptions, this.models, value).refuses
  }

  write = (key: string, value: string): AcpOptionWrite | null => {
    const variant = this.variantOptions()
    if (variant) {
      const resolved = variant.write(key, value)
      if (resolved.handled) {
        return resolved.write
      }
    }
    return resolveAcpOptionWrite(this.dialect, this.configOptions, this.models, key, value)
  }

  /** Unrunnable Plan is refused, unrunnable Build skipped; only Orca's confirmed write proves the mode. */
  needsInteractionMode(value: string): boolean {
    return acpNeedsInteractionMode(
      this.write('interactionMode', value),
      this.appliedInput.get('interactionMode'),
      this.select('mode')?.currentValue,
      value
    )
  }

  /** Standard and Max rows a session lists as model variants, with each row's effort levels. */
  private variantOptions(): AcpVariantOptions | null {
    const modelVariant = this.dialect.modelVariant
    return modelVariant && this.models
      ? buildAcpVariantOptions({
          modelVariant,
          models: this.models,
          modelOption: this.select('model'),
          effortOption: this.effortOption()
        })
      : null
  }

  /** Native choices never establish an unobserved model's capability or configured default. */
  read(): Pick<
    AgentSessionOptionsResult,
    'models' | 'current' | 'forkSupport' | 'fastModeSupport'
  > {
    const variant = this.variantOptions()
    if (variant) {
      return variant.read(this.forkSupport)
    }
    return buildAcpOptionsMenu(this.dialect, this.configOptions, this.models, this.forkSupport)
  }

  /** Unpicked new-session default: null if unlisted, undefined if the session cannot establish it. */
  configuredDefault(): AgentModelCatalogConfiguredChoice | null | undefined {
    return acpConfiguredDefault(this.read(), this.resolvesConfig, this.picked)
  }

  startListing(): AgentModelCatalogLiveListing {
    return withLiveCatalogListing(this.read(), this.configuredDefault()).catalogListing
  }

  reported(): Readonly<Record<string, string>> {
    return acpReportedOptionValues(this.read().current)
  }

  observedCurrent(values?: Readonly<Partial<Record<string, string>>>) {
    return { ...this.read().current, reportedPermissionMode: this.reportedPermissionMode(values) }
  }

  reportedPermissionMode(
    values: Readonly<Partial<Record<string, string>>> | undefined
  ): string | null {
    return acpReportedPermissionMode(
      this.applied,
      this.select(this.permissionCategory())?.currentValue,
      values
    )
  }

  // Match the mode category rather than assuming an agent's config ID.
  modeConfigId = (): string => this.select('mode')?.id ?? 'mode'

  private permissionCategory = (): string => this.dialect.permissionConfig?.category ?? 'mode'

  permissionConfigId = (): string =>
    this.select(this.permissionCategory())?.id ?? this.dialect.permissionConfig?.defaultId ?? 'mode'

  hasPermissionConfigOption = (): boolean =>
    this.select(this.permissionCategory()) !== null ||
    this.idSelect(this.dialect.permissionConfig?.defaultId) !== null

  concreteModelId = (): string | undefined => {
    const variant = this.variantOptions()
    if (variant) {
      return variant.concreteModelId(this.models)
    }
    const { model, effort } = this.currentValues()
    return acpConcreteModelId(model, effort, this.models, this.dialect, this.configOptions)
  }

  currentModel = (): string | undefined => this.currentValues().model

  // Only the running values, so config notifications don't project the whole catalog again.
  private currentValues(): Readonly<Record<string, string | undefined>> {
    const variant = this.variantOptions()
    if (variant) {
      return variant.current()
    }
    return acpCurrentModelAndEffort(this.dialect, this.configOptions, this.models)
  }

  private effortOption = (): SelectOption | null => acpEffortOption(this.configOptions)

  private idSelect(id: string | undefined): SelectOption | null {
    const option = id ? this.configOptions.find((entry) => entry.id === id) : undefined
    return option && isSelect(option) ? option : null
  }

  private select(category: string): SelectOption | null {
    const option = this.configOptions.find(
      (entry) => entry.category === category || (category === 'model' && entry.id === 'model')
    )
    return option && isSelect(option) ? option : null
  }
}
