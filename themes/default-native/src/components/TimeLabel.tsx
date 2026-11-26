export interface TimeLabelProps {
  readonly iso: string;
  readonly className?: string;
}

export function formatRelativeTime(iso: string, nowMs = Date.now()): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) {
    return iso;
  }
  const diffSec = Math.floor((nowMs - parsed) / 1000);
  if (diffSec < 60 && diffSec >= 0) {
    return 'just now';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60 && diffMin > 0) {
    return `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24 && diffHours > 0) {
    return `${diffHours}h ago`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7 && diffDays > 0) {
    return `${diffDays}d ago`;
  }
  return new Date(parsed).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: new Date(parsed).getFullYear() === new Date(nowMs).getFullYear() ? undefined : 'numeric',
  });
}

export function TimeLabel({ iso, className }: TimeLabelProps) {
  return (
    <time dateTime={iso} title={iso} className={className}>
      {formatRelativeTime(iso)}
    </time>
  );
}
