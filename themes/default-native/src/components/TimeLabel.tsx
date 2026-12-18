import type { Translator } from '@moiradi/theme-sdk';
import { useI18n } from '../i18n.js';

export interface TimeLabelProps {
  readonly iso: string;
  readonly className?: string;
}

export function formatRelativeTime(
  iso: string,
  nowMs = Date.now(),
  t?: Translator,
  locale?: string,
): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return iso;
  }
  const diffSec = Math.floor((nowMs - parsed) / 1000);
  // Treat small forward server/client clock skew (up to 2 min) as "just now"
  if (diffSec < 60 && diffSec >= -120) {
    return t ? t('time.justNow') : 'just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60 && diffMin > 0) {
    return t ? t('time.minutesAgo', { n: diffMin }) : `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24 && diffHours > 0) {
    return t ? t('time.hoursAgo', { n: diffHours }) : `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7 && diffDays > 0) {
    return t ? t('time.daysAgo', { n: diffDays }) : `${diffDays}d ago`;
  }
  return new Date(parsed).toLocaleDateString(locale, {
    month: 'short',
    day: 'numeric',
    year: new Date(parsed).getFullYear() === new Date(nowMs).getFullYear() ? undefined : 'numeric',
  });
}

export function TimeLabel({ iso, className }: TimeLabelProps) {
  const { t, locale } = useI18n();
  return (
    <time dateTime={iso} title={iso} className={className}>
      {formatRelativeTime(iso, Date.now(), t, locale)}
    </time>
  );
}
