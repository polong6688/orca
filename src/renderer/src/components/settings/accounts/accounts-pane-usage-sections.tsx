import type { RateLimitState } from '../../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { FeatureInteractionId } from '../../../../../shared/feature-education/interactions/feature-interaction-catalog'
import { matchesSettingsSearch } from '../search/settings-search'
import { getAccountsCopilotSearchEntries } from './accounts-copilot-search'
import { getAccountsDeepSeekBalanceRowSearchEntry } from './accounts-deepseek-search'
import {
  getAccountsCursorSearchEntries,
  getAccountsDeepSeekSearchEntries,
  getAccountsMiniMaxSearchEntries,
  getAccountsMuseSearchEntries,
  getAccountsZcodePlanSearchEntries
} from './accounts-search'
import { CopilotAccountsSection } from './providers/CopilotAccountsSection'
import { CursorAccountsSection } from './providers/CursorAccountsSection'
import { MuseAccountsSection } from './providers/MuseAccountsSection'
import { DeepSeekAccountsSection } from './usage/DeepSeekAccountsSection'
import { MiniMaxAccountsSection } from './usage/MiniMaxAccountsSection'
import { ZcodePlanAccountsSection } from './usage/ZcodePlanAccountsSection'
import type { UsageCredentialHost } from './usage/usage-credential-host'
import type { UsageHostSettingsModel } from './usage/use-usage-host-settings'

export function renderAccountsUsageSections(options: {
  searchQuery: string
  accountOwnerKey: string
  readsOwnerGrokCursor: boolean
  usageCredentialHost: UsageCredentialHost
  /** Whether the remote label is the environment's real name, not the prose fallback. */
  usageCredentialHostNamed: boolean
  usageHostSettings: UsageHostSettingsModel
  settings: GlobalSettings
  updateSettingsOrThrow: (updates: Partial<GlobalSettings>) => Promise<void> | void
  ownerUsage: { environmentId: string; rateLimits?: RateLimitState | null } | null
  onRemoteMuseRefreshed?: () => void
  miniMaxRateLimits: RateLimitState['minimax']
  deepSeekRateLimits: RateLimitState['deepseek']
  recordFeatureInteraction: (feature: FeatureInteractionId) => void
}): (React.JSX.Element | null)[] {
  const {
    searchQuery,
    accountOwnerKey,
    readsOwnerGrokCursor,
    usageCredentialHost,
    usageCredentialHostNamed,
    usageHostSettings,
    settings,
    updateSettingsOrThrow,
    ownerUsage,
    onRemoteMuseRefreshed,
    miniMaxRateLimits,
    deepSeekRateLimits,
    recordFeatureInteraction
  } = options
  const scopeEnvironmentId =
    usageCredentialHost.owner.kind === 'environment'
      ? usageCredentialHost.owner.environmentId
      : null
  const isRemoteAccountScope = scopeEnvironmentId !== null
  const scopedMuseRateLimits = isRemoteAccountScope
    ? scopeEnvironmentId && ownerUsage?.environmentId === scopeEnvironmentId
      ? (ownerUsage.rateLimits?.muse ?? null)
      : null
    : undefined

  return [
    matchesSettingsSearch(searchQuery, getAccountsMiniMaxSearchEntries()) ? (
      <MiniMaxAccountsSection
        key={`minimax:${accountOwnerKey}`}
        host={usageCredentialHost}
        usageSettings={usageHostSettings}
        miniMaxRateLimits={isRemoteAccountScope ? null : miniMaxRateLimits}
        recordFeatureInteraction={recordFeatureInteraction}
      />
    ) : null,
    readsOwnerGrokCursor && matchesSettingsSearch(searchQuery, getAccountsCursorSearchEntries()) ? (
      <CursorAccountsSection key="cursor" />
    ) : null,
    readsOwnerGrokCursor &&
    matchesSettingsSearch(searchQuery, getAccountsCopilotSearchEntries()) ? (
      <CopilotAccountsSection key="copilot" />
    ) : null,
    matchesSettingsSearch(searchQuery, getAccountsZcodePlanSearchEntries()) ? (
      <ZcodePlanAccountsSection
        key={`zcode:${accountOwnerKey}`}
        host={usageCredentialHost}
        usageSettings={usageHostSettings}
      />
    ) : null,
    matchesSettingsSearch(searchQuery, getAccountsMuseSearchEntries()) ? (
      <MuseAccountsSection
        key={`muse:${accountOwnerKey}`}
        settings={settings}
        updateSettingsOrThrow={updateSettingsOrThrow}
        scopeEnvironmentId={scopeEnvironmentId}
        museRateLimits={scopedMuseRateLimits}
        onRemoteRefreshed={onRemoteMuseRefreshed}
      />
    ) : null,
    matchesSettingsSearch(searchQuery, [
      ...getAccountsDeepSeekSearchEntries(),
      getAccountsDeepSeekBalanceRowSearchEntry()
    ]) ? (
      <DeepSeekAccountsSection
        key={`deepseek:${accountOwnerKey}`}
        host={usageCredentialHost}
        hostNamed={usageCredentialHostNamed}
        deepseekRateLimits={deepSeekRateLimits}
      />
    ) : null
  ]
}
