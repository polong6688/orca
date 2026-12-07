import { formatResetDuration } from '../../../../../shared/agent-usage/rate-limits/rate-limit-reset-format'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export function formatTimeAgo(ts: number, t: Translate = translate): string {
  const diff = Date.now() - ts
  if (diff < 60_000) {
    return t('auto.components.status.bar.tooltip.justNow', 'just now')
  }
  const mins = Math.floor(diff / 60_000)
  if (mins < 60) {
    return t('auto.components.status.bar.tooltip.minutesAgo', '{{minutes}}m ago', {
      minutes: mins
    })
  }
  const hours = Math.floor(mins / 60)
  return t('auto.components.status.bar.tooltip.hoursAgo', '{{hours}}h ago', { hours })
}

export function formatResetCreditExpiry(
  expiresAt: number | null | undefined,
  count: number,
  t: Translate = translate
): string | null {
  if (!expiresAt) {
    return null
  }
  const duration = formatResetDuration(expiresAt - Date.now())
  if (duration === 'now') {
    return count > 1
      ? t('auto.components.status.bar.tooltip.7ec6e030a0', 'Next expires now')
      : t('auto.components.status.bar.tooltip.d1e442a9e5', 'Expires now')
  }
  return count > 1
    ? t('auto.components.status.bar.tooltip.6cf9eaed10', 'Next expires in {{value0}}', {
        value0: duration
      })
    : t('auto.components.status.bar.tooltip.20ad66aed1', 'Expires in {{value0}}', {
        value0: duration
      })
}
