import type { ProfilePageProps } from '@moiradi/theme-sdk';
import { Pagination } from '../components/Pagination.js';
import { TimeLabel } from '../components/TimeLabel.js';

export function ProfilePage({
  username,
  profile,
  threads,
  pagination,
  loading,
  error,
  isSelf,
  canInteract,
  isFollowing,
  isBlocked,
  onToggleFollow,
  onToggleBlock,
  onStartDm,
  onPageChange,
  onNavigate,
}: ProfilePageProps) {
  const handleLink = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(path);
  };

  if (loading && !profile) {
    return (
      <div className="card bg-base-100 border border-base-300 p-6 space-y-3">
        <div className="skeleton h-14 w-14 rounded-full" />
        <div className="skeleton h-5 w-40" />
        <div className="skeleton h-4 w-64" />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="card bg-base-100 border border-base-300 p-10 text-center space-y-3">
        <h1 className="text-lg font-semibold">Member not found</h1>
        <p className="text-sm text-base-content/65">{error ?? `@${username}`}</p>
        <div>
          <a href="/" onClick={handleLink('/')} className="btn btn-ghost btn-sm">
            Back to Boards
          </a>
        </div>
      </div>
    );
  }

  const primaryBadge = profile.roleSlugs.includes('admin')
    ? 'Admin'
    : profile.roleSlugs.includes('moderator') || profile.roleSlugs.includes('super_moderator')
      ? 'Moderator'
      : null;

  return (
    <div className="space-y-6">
      <section className="card bg-base-100 border border-base-300 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0">
            {profile.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.displayName}
                className="w-16 h-16 rounded-full object-cover border border-base-300 shrink-0"
              />
            ) : (
              <span
                aria-hidden="true"
                className="w-16 h-16 rounded-full bg-primary/15 text-primary inline-flex items-center justify-center text-xl font-bold shrink-0"
              >
                {profile.displayName.slice(0, 1).toUpperCase()}
              </span>
            )}

            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl font-bold tracking-tight">{profile.displayName}</h1>
                {primaryBadge && (
                  <span className="badge badge-primary badge-soft badge-xs font-medium">
                    {primaryBadge}
                  </span>
                )}
              </div>
              <div className="text-xs text-base-content/60">
                @{profile.username} · Joined <TimeLabel iso={profile.createdAt} />
              </div>
              {profile.bio && (
                <p className="text-sm text-base-content/80 pt-1 max-w-xl">{profile.bio}</p>
              )}
              <div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-base-content/65">
                <span>
                  <strong className="text-base-content">{profile.threadsCount}</strong> topics
                </span>
                <span>
                  <strong className="text-base-content">{profile.postsCount}</strong> posts
                </span>
                <span>
                  <strong className="text-base-content">{profile.followersCount}</strong> followers
                </span>
                <span>
                  <strong className="text-base-content">{profile.followingCount}</strong> following
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isSelf ? (
              <a
                href="/settings/appearance"
                onClick={handleLink('/settings/appearance')}
                className="btn btn-ghost btn-sm border border-base-300"
              >
                Settings
              </a>
            ) : canInteract ? (
              <>
                <button
                  type="button"
                  onClick={() => void onToggleFollow()}
                  className={`btn btn-sm ${
                    isFollowing ? 'btn-ghost border border-base-300' : 'btn-primary'
                  }`}
                >
                  {isFollowing ? 'Following' : 'Follow'}
                </button>
                <button
                  type="button"
                  onClick={() => void onStartDm(profile.id)}
                  className="btn btn-ghost btn-sm border border-base-300"
                >
                  Message
                </button>
                <button
                  type="button"
                  onClick={() => void onToggleBlock()}
                  className={`btn btn-ghost btn-sm ${isBlocked ? 'text-error' : ''}`}
                >
                  {isBlocked ? 'Unblock' : 'Block'}
                </button>
              </>
            ) : null}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold tracking-tight">Recent topics</h2>
        {threads.length === 0 ? (
          <div className="card bg-base-100 border border-base-300 p-8 text-center text-sm text-base-content/60">
            No topics posted yet.
          </div>
        ) : (
          <div className="card bg-base-100 border border-base-300 overflow-hidden">
            <div className="divide-y divide-base-200">
              {threads.map((thread) => (
                <a
                  key={thread.id}
                  href={`/t/${thread.id}`}
                  onClick={handleLink(`/t/${thread.id}`)}
                  className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-base-200/60 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-sm text-base-content truncate">
                      {thread.subject}
                    </div>
                    <TimeLabel
                      iso={thread.lastPostAt}
                      className="text-xs text-base-content/55 block mt-0.5"
                    />
                  </div>
                  <div className="text-xs text-base-content/60 shrink-0">
                    {thread.repliesCount} replies
                  </div>
                </a>
              ))}
            </div>
          </div>
        )}
        <Pagination pagination={pagination} onPageChange={onPageChange} />
      </section>
    </div>
  );
}
