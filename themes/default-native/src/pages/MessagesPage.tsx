import type { MessagesPageProps } from '@moiradi/theme-sdk';
import { useState } from 'react';
import { TimeLabel } from '../components/TimeLabel.js';
import { useI18n } from '../i18n.js';

export function MessagesPage({
  authenticated,
  currentUserId,
  conversations,
  activeConversationId,
  messages,
  loadingConversations,
  loadingMessages,
  sending,
  error,
  onSelectConversation,
  onStartDirect,
  onSendMessage,
  onNavigate,
}: MessagesPageProps) {
  const { t } = useI18n();
  const [targetUserInput, setTargetUserInput] = useState('');
  const [draft, setDraft] = useState('');

  if (!authenticated) {
    return (
      <div className="card bg-base-100 border border-base-300 p-8 text-center space-y-3">
        <p className="text-sm text-base-content/70">{t('messages.signInPrompt')}</p>
        <div>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onNavigate('/login')}
          >
            {t('common.signIn')}
          </button>
        </div>
      </div>
    );
  }

  const activeConversation = conversations.find((c) => c.id === activeConversationId) ?? null;

  const handleStartDirect = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const raw = targetUserInput.trim();
    if (!raw) return;
    const target = /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : raw;
    if (typeof target === 'number' && (!Number.isSafeInteger(target) || target <= 0)) return;
    void onStartDirect(target);
    setTargetUserInput('');
  };

  const handleSend = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!activeConversationId || !draft.trim()) return;
    const text = draft.trim();
    setDraft('');
    await onSendMessage(activeConversationId, text);
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold tracking-tight">{t('messages.title')}</h1>

      {error && (
        <div role="alert" className="alert alert-error alert-soft py-2.5 text-sm">
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
        <section className="card bg-base-100 border border-base-300 overflow-hidden">
          <form
            onSubmit={handleStartDirect}
            className="p-3 border-b border-base-200 flex items-center gap-2"
          >
            <input
              type="text"
              value={targetUserInput}
              onChange={(e) => setTargetUserInput(e.target.value)}
              placeholder={t('messages.memberIdPlaceholder')}
              aria-label={t('messages.startWithMemberAria')}
              className="input input-bordered input-xs flex-1 min-w-0"
            />
            <button
              type="submit"
              disabled={!targetUserInput.trim()}
              className="btn btn-primary btn-xs shrink-0"
            >
              {t('messages.new')}
            </button>
          </form>

          {loadingConversations && conversations.length === 0 ? (
            <div className="p-4 space-y-2.5">
              <div className="skeleton h-10 w-full" />
              <div className="skeleton h-10 w-full" />
            </div>
          ) : conversations.length === 0 ? (
            <div className="p-6 text-center text-xs text-base-content/55">
              {t('messages.empty')}
            </div>
          ) : (
            <div className="divide-y divide-base-200">
              {conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => onSelectConversation(conv.id)}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-2 transition-colors ${
                      isActive ? 'bg-primary/10' : 'hover:bg-base-200/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">
                        {conv.subject || `Conversation #${conv.id}`}
                      </div>
                      <TimeLabel
                        iso={conv.lastMessageAt}
                        className="text-xs text-base-content/55 block"
                      />
                    </div>
                    {conv.unreadCount > 0 && (
                      <span className="badge badge-primary badge-xs shrink-0">
                        {conv.unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="md:col-span-2 card bg-base-100 border border-base-300 flex flex-col min-h-96">
          {!activeConversationId ? (
            <div className="flex-1 flex items-center justify-center p-8 text-sm text-base-content/55">
              {t('messages.selectConversation')}
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-base-200 font-semibold text-sm">
                {activeConversation?.subject || `${t('messages.title')} #${activeConversationId}`}
              </div>

              <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[28rem]">
                {loadingMessages && messages.length === 0 ? (
                  <div className="space-y-2">
                    <div className="skeleton h-10 w-2/3" />
                    <div className="skeleton h-10 w-1/2 ml-auto" />
                  </div>
                ) : messages.length === 0 ? (
                  <p className="text-center text-xs text-base-content/55 py-6">
                    {t('messages.noMessages')}
                  </p>
                ) : (
                  messages.map((msg) => {
                    const isSelf = currentUserId !== null && msg.senderId === currentUserId;
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          className={`max-w-[80%] rounded-box px-3.5 py-2 text-sm break-words ${
                            isSelf
                              ? 'bg-primary text-primary-content'
                              : 'bg-base-200 text-base-content'
                          }`}
                        >
                          {msg.body}
                        </div>
                        <div className="text-[11px] text-base-content/50 mt-1 flex items-center gap-1.5">
                          <span>
                            {isSelf ? t('common.you') : `${t('common.member')} #${msg.senderId}`}
                          </span>
                          <span>·</span>
                          <TimeLabel iso={msg.createdAt} />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <form
                onSubmit={(e) => void handleSend(e)}
                className="p-3 border-t border-base-200 flex items-center gap-2"
              >
                <input
                  type="text"
                  value={draft}
                  disabled={sending}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder={t('messages.writePlaceholder')}
                  aria-label={t('messages.messageAria')}
                  className="input input-bordered input-sm flex-1"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  className="btn btn-primary btn-sm"
                >
                  {sending ? t('common.sending') : t('messages.send')}
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
