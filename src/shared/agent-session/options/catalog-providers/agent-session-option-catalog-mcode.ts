import type { AgentSessionOptionCatalog, CatalogOption } from './agent-session-option-catalog-types'

export const MCODE_MODEL_LABELS: Readonly<Record<string, string>> = {
  'MiniMax-M4': 'MiniMax M4',
  'MiniMax-M3.1-Flash': 'MiniMax M3.1 Flash',
  'MiniMax-M3': 'MiniMax M3',
  'MiniMax-M2.7-highspeed': 'MiniMax M2.7 Highspeed',
  'MiniMax-M2.7': 'MiniMax M2.7'
}

export function mcodeShippedModelLabel(modelId: string): string | undefined {
  return Object.hasOwn(MCODE_MODEL_LABELS, modelId) ? MCODE_MODEL_LABELS[modelId] : undefined
}

export type McodeModelRef = { providerId: string; modelId: string; variant?: string }

/** mcode 0.8.3+ ACP selection id: `provider/model[#variant]` (`none-thinking` for empty variant). */
export function mcodeModelId({ providerId, modelId, variant }: McodeModelRef): string {
  if (variant === undefined) {
    return `${providerId}/${modelId}`
  }
  return `${providerId}/${modelId}#${variant === '' ? 'none-thinking' : variant}`
}

/** Legacy mcode <= 0.8.2 ACP selection id: percent-encoded parts with `v:<variant>` or `u`. */
export function mcodeLegacyModelId({ providerId, modelId, variant }: McodeModelRef): string {
  return variant === undefined
    ? `m:${encodeURIComponent(providerId)}:${encodeURIComponent(modelId)}:u`
    : `m:${encodeURIComponent(providerId)}:${encodeURIComponent(modelId)}:v:${encodeURIComponent(variant)}`
}

/** Parses both modern `provider/model[#variant]` and legacy `m:` ACP model ids; null otherwise. */
export function parseMcodeModelId(id: string): McodeModelRef | null {
  if (id.startsWith('m:')) {
    const [provider, model, kind, variant, ...rest] = id.slice(2).split(':')
    if (!provider || !model || rest.length > 0) {
      return null
    }
    try {
      const ref = { providerId: decodeURIComponent(provider), modelId: decodeURIComponent(model) }
      if (kind === 'u' && variant === undefined) {
        return ref
      }
      if (kind !== 'v' || variant === undefined) {
        return null
      }
      const decoded = decodeURIComponent(variant)
      return { ...ref, variant: decoded === 'none-thinking' ? '' : decoded }
    } catch {
      return null
    }
  }
  const slash = id.indexOf('/')
  if (slash <= 0 || slash >= id.length - 1) {
    return null
  }
  const providerId = id.slice(0, slash)
  const rest = id.slice(slash + 1)
  const hash = rest.lastIndexOf('#')
  if (hash === -1) {
    return { providerId, modelId: rest }
  }
  if (hash <= 0 || hash >= rest.length - 1) {
    return null
  }
  const rawVariant = rest.slice(hash + 1)
  return {
    providerId,
    modelId: rest.slice(0, hash),
    variant: rawVariant === 'none-thinking' ? '' : rawVariant
  }
}

/** Rewrites a variant-bearing mcode model id between thinking on and off, preserving id scheme. */
export function mcodeThinkingVariantId(id: string, enabled: boolean): string | null {
  const ref = parseMcodeModelId(id)
  if (!ref || ref.variant === undefined) {
    return null
  }
  const next: McodeModelRef = { ...ref, variant: enabled ? 'thinking' : '' }
  return id.startsWith('m:') ? mcodeLegacyModelId(next) : mcodeModelId(next)
}

export function isMcodeThinkingOffId(id: string): boolean {
  return parseMcodeModelId(id)?.variant === ''
}

/** Maps an ACP selection id to its `-m provider/model[#variant]` spelling; other ids pass through. */
export function mcodeCliModelFromId(id: string): string {
  const ref = parseMcodeModelId(id)
  return ref ? mcodeModelId(ref) : id
}

/** Labels that more than one provider's row of a model shares, so each can name its provider. */
export function mcodeSharedModelLabels(labels: readonly string[]): ReadonlySet<string> {
  const counts = new Map<string, number>()
  for (const label of labels) {
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([label]) => label))
}

export const MCODE_EFFORT_CHOICES = [
  { value: 'default', label: 'Default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
  { value: 'max', label: 'Max' }
]

// The `mcode` TUI reads effort from its config, so this choice reaches chats only.
export const MCODE_EFFORT: CatalogOption = {
  id: 'effort',
  label: 'Reasoning effort',
  category: 'thought_level',
  kind: {
    type: 'select',
    choices: MCODE_EFFORT_CHOICES,
    defaultValue: 'default'
  },
  apply: {
    midSession: { kind: 'command', build: (value) => `/effort ${String(value)}` }
  }
}

export const MCODE_ON_OFF_EFFORT_CHOICES = [
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' }
]

export const MCODE_ON_OFF_EFFORT: CatalogOption = {
  id: 'effort',
  label: 'Reasoning effort',
  category: 'thought_level',
  kind: {
    type: 'select',
    choices: MCODE_ON_OFF_EFFORT_CHOICES,
    defaultValue: 'on'
  },
  apply: MCODE_EFFORT.apply
}

export const MCODE_SESSION_OPTION_CATALOG: AgentSessionOptionCatalog = {
  structuredSessionSeed: true,
  supportsWorkerLaunchPreferences: true,
  hostListingNamesConfiguredModel: true,
  models: [
    {
      id: 'minimax/MiniMax-M4',
      label: MCODE_MODEL_LABELS['MiniMax-M4'],
      contextWindowTokens: 400_000,
      options: [MCODE_EFFORT]
    },
    {
      id: 'minimax/MiniMax-M3.1-Flash',
      label: MCODE_MODEL_LABELS['MiniMax-M3.1-Flash'],
      contextWindowTokens: 512_000,
      isDefault: true,
      options: [MCODE_EFFORT]
    },
    {
      id: 'minimax/MiniMax-M3#thinking',
      label: MCODE_MODEL_LABELS['MiniMax-M3'],
      contextWindowTokens: 512_000,
      options: [MCODE_ON_OFF_EFFORT]
    }
  ],
  modelApply: {
    cli: [
      {
        kind: 'value',
        names: ['-m', '--model'],
        lift: 'separate-and-long-equals'
      }
    ],
    launchArgs: (value) => ['-m', mcodeCliModelFromId(String(value))],
    midSession: { kind: 'agent-picker', command: '/model' }
  },
  unknownModelOptions: []
}
