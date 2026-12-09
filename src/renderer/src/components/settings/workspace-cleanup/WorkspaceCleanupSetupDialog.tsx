import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  GENERAL_WORKSPACE_CLEANUP_RULE_KEYS,
  hasEnabledGeneralWorkspaceCleanupRule,
  normalizeWorkspaceCleanupRules,
  type WorkspaceCleanupRules
} from '../../../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type { WorkspaceCleanupPreviewRow } from '../../../../../shared/workspace-cleanup/workspace-cleanup-run'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { applyWorkspaceCleanupRules } from './workspace-cleanup-apply-result'
import { useWorkspaceCleanupChangeFlow } from './use-workspace-cleanup-change-flow'
import { useWorkspaceCleanupRulesPreview } from './use-workspace-cleanup-host-activity'
import { useWorkspaceCleanupRulePreviews } from './use-workspace-cleanup-rule-previews'
import { newRemovals } from './workspace-cleanup-preview-matches'
import { WorkspaceCleanupProtectionSection } from './workspace-cleanup-protection-section'
import { WorkspaceCleanupRuleChangeDialog } from './workspace-cleanup-rule-change-dialog'
import {
  setWorkspaceCleanupRuleEnabled,
  type WorkspaceCleanupRuleKey
} from './workspace-cleanup-rule-keys'
import { WorkspaceCleanupRuleRows } from './workspace-cleanup-rule-rows'

const localOwner = { kind: 'local' } as const
const PREVIEW_DEBOUNCE_MS = 300

type Draft = {
  enabled: Partial<Record<WorkspaceCleanupRuleKey, boolean>>
  inactive?: WorkspaceCleanupRules['inactive']
  keepWhen?: WorkspaceCleanupRules['keepWhen']
}

function applyDraft(current: WorkspaceCleanupRules, draft: Draft): WorkspaceCleanupRules {
  let next = current
  for (const key of GENERAL_WORKSPACE_CLEANUP_RULE_KEYS) {
    const enabled = draft.enabled[key]
    if (enabled !== undefined && enabled !== next[key].enabled) {
      next = setWorkspaceCleanupRuleEnabled(next, key, enabled)
    }
  }
  return {
    ...next,
    inactive:
      next.inactive.enabled && draft.inactive
        ? { ...draft.inactive, enabled: true }
        : next.inactive,
    keepWhen: draft.keepWhen ?? next.keepWhen
  }
}

function disablesIgnoredFileProtection(
  current: WorkspaceCleanupRules,
  next: WorkspaceCleanupRules
): boolean {
  return current.keepWhen === 'any-local-files' && next.keepWhen === 'uncommitted'
}

function mayDeleteMore(current: WorkspaceCleanupRules, next: WorkspaceCleanupRules): boolean {
  return (
    GENERAL_WORKSPACE_CLEANUP_RULE_KEYS.some((key) => !current[key].enabled && next[key].enabled) ||
    (next.inactive.enabled &&
      (next.inactive.afterDays < current.inactive.afterDays ||
        next.inactive.action !== current.inactive.action)) ||
    disablesIgnoredFileProtection(current, next)
  )
}

export default function WorkspaceCleanupSetupDialog(): React.JSX.Element {
  const t = useTranslate()
  const savedRules = useAppStore((state) => state.settings?.workspaceCleanupPolicy)
  const current = useMemo(() => normalizeWorkspaceCleanupRules(savedRules), [savedRules])
  const [draft, setDraft] = useState<Draft>({ enabled: {} })
  const next = useMemo(() => applyDraft(current, draft), [current, draft])
  const dirty = JSON.stringify(current) !== JSON.stringify(next)
  const checkingRequired = mayDeleteMore(current, next)
  const previewRules = useWorkspaceCleanupRulesPreview(localOwner)
  const previewQueue = useRef(Promise.resolve())
  const [preview, setPreview] = useState<{
    rules: WorkspaceCleanupRules
    rows: WorkspaceCleanupPreviewRow[] | null
  } | null>(null)
  const flow = useWorkspaceCleanupChangeFlow<WorkspaceCleanupRules, WorkspaceCleanupRules>({
    owner: localOwner,
    readBaseline: async () =>
      normalizeWorkspaceCleanupRules(useAppStore.getState().settings?.workspaceCleanupPolicy),
    shouldPreview: mayDeleteMore,
    previewPair: (baseline, rules) => Promise.all([previewRules(rules), previewRules(baseline)]),
    save: async (rules, { baseline, confirmed }) => {
      const rule = GENERAL_WORKSPACE_CLEANUP_RULE_KEYS.find(
        (key) => rules[key].enabled && JSON.stringify(rules[key]) !== JSON.stringify(baseline[key])
      )
      void applyWorkspaceCleanupRules({
        rules,
        expectedRules: baseline,
        worktreeIds: confirmed.map((row) => row.worktreeId),
        target: rule ?? 'keepIgnoredFiles',
        showEmpty: hasEnabledGeneralWorkspaceCleanupRule(rules) && mayDeleteMore(baseline, rules)
      })
      useAppStore.getState().closeModal()
      return true
    }
  })
  const rulePreviews = useWorkspaceCleanupRulePreviews({
    scopeKey: 'local',
    rules: next,
    busy: flow.busy,
    runPreview: previewRules
  })

  useEffect(() => {
    if (!checkingRequired) {
      return
    }
    let live = true
    const timer = window.setTimeout(() => {
      // Only the latest staged draft can start when the previous preview finishes.
      previewQueue.current = previewQueue.current.then(async () => {
        if (!live) {
          return
        }
        try {
          const [proposed, baseline] = await Promise.all([
            previewRules(next),
            previewRules(current)
          ])
          if (live) {
            setPreview({ rules: next, rows: newRemovals(proposed, baseline) })
          }
        } catch {
          if (live) {
            setPreview({ rules: next, rows: null })
          }
        }
      })
    }, PREVIEW_DEBOUNCE_MS)
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [checkingRequired, current, next, previewRules])

  const apply = (): void =>
    void flow.applyChange({
      buildNext: (latest) => applyDraft(latest, draft),
      request: (latest, proposed) =>
        mayDeleteMore(latest, proposed)
          ? {
              kind: 'apply',
              ruleTitle: '',
              disablesIgnoredFileProtection: disablesIgnoredFileProtection(latest, proposed)
            }
          : null
    })

  const rows = preview?.rules === next ? preview.rows : undefined
  const bytes = rows?.reduce((sum, row) => sum + (row.sizeBytes ?? 0), 0) ?? 0
  const checking = checkingRequired && rows === undefined

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => !open && !flow.busy && useAppStore.getState().closeModal()}
      >
        <DialogContent
          aria-describedby={undefined}
          size="flush"
          surface="opaque-panel"
          className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden"
          busy={flow.busy}
          showCloseButton={!flow.busy}
        >
          <DialogHeader className="mx-5 mt-5 mb-3 shrink-0 text-left">
            <DialogTitle>
              {t('components.settings.workspaceCleanup.automatic.title', 'Automatic cleanup')}
            </DialogTitle>
          </DialogHeader>
          <div className="min-h-0 space-y-4 overflow-y-auto px-5 pb-4 scrollbar-sleek">
            <SettingsGroup>
              <WorkspaceCleanupRuleRows
                rules={next}
                botRule="hidden"
                previewRule={rulePreviews}
                flushAdvanced
                forceVisible
                revealAdvancedForSearch={false}
                disabled={flow.busy}
                onToggle={(key) =>
                  setDraft((previous) => ({
                    ...previous,
                    enabled: { ...previous.enabled, [key]: !next[key].enabled }
                  }))
                }
                onChange={(change) =>
                  setDraft((previous) => ({ ...previous, inactive: change(next).inactive }))
                }
              />
            </SettingsGroup>
            <WorkspaceCleanupProtectionSection
              keepIgnoredFiles={next.keepWhen === 'any-local-files'}
              forceVisible
              disabled={flow.busy}
              onToggleKeepIgnoredFiles={() =>
                setDraft((previous) => ({
                  ...previous,
                  keepWhen: next.keepWhen === 'any-local-files' ? 'uncommitted' : 'any-local-files'
                }))
              }
            />
          </div>
          <DialogFooter variant="bar" className="shrink-0 items-center">
            {dirty ? (
              <p role="status" className="mr-auto text-xs tabular-nums text-muted-foreground">
                {checking
                  ? t(
                      'components.settings.workspaceCleanup.rules.checking',
                      'Checking which workspaces match…'
                    )
                  : rows === null
                    ? t(
                        'components.settings.workspaceCleanup.rules.checkFailed',
                        "Couldn't check which workspaces match."
                      )
                    : t(
                        'components.settings.workspaceCleanup.enable.summary',
                        '{{count}} will be deleted',
                        {
                          count: rows?.length ?? 0
                        }
                      )}
                {bytes > 0 ? ` · ${formatBytes(bytes)}` : null}
              </p>
            ) : null}
            <DialogClose asChild>
              <Button variant="secondary" disabled={flow.busy}>
                {t('workspaceCleanup.setup.done', 'Done')}
              </Button>
            </DialogClose>
            <Button onClick={apply} disabled={!dirty || checking || flow.busy}>
              {t('components.settings.workspaceCleanup.change.apply', 'Apply')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <WorkspaceCleanupRuleChangeDialog {...flow.dialogProps} />
    </>
  )
}
