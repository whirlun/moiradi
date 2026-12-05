import type { OAuthExternalProfile } from '@moiradi/plugin-sdk';
import { MoiradiError } from '@moiradi/shared';

export type OAuthProviderId = 'github' | 'google';

export interface OAuthProfileFetcher {
  fetchProfile(providerId: OAuthProviderId, accessToken: string): Promise<OAuthExternalProfile>;
}

/**
 * Fetches normalized profiles from GitHub and Google APIs, strictly computing
 * `emailVerified` so Ring-0 never auto-links an unverified email address.
 */
export function createDefaultOAuthProfileFetcher(): OAuthProfileFetcher {
  return {
    async fetchProfile(providerId, accessToken): Promise<OAuthExternalProfile> {
      if (providerId === 'github') {
        const headers = {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Moiradi-OAuth/0.1',
        };
        const userRes = await fetch('https://api.github.com/user', { headers });
        if (!userRes.ok) {
          throw new MoiradiError(
            'OAUTH_PROFILE_FETCH_FAILED',
            `Failed to load GitHub profile (${userRes.status}).`,
            502,
          );
        }
        const raw = (await userRes.json()) as Record<string, unknown>;
        const { id: rawId, login: rawLogin, name: rawName, avatar_url: rawAvatar } = raw;
        const id = rawId !== undefined ? String(rawId) : '';
        if (!id) {
          throw new MoiradiError('OAUTH_INVALID_PROFILE', 'GitHub profile missing user ID.', 502);
        }
        const login = typeof rawLogin === 'string' ? rawLogin : '';
        const displayName =
          typeof rawName === 'string' && rawName.trim() ? rawName.trim() : login || `GitHub ${id}`;
        const avatarUrl = typeof rawAvatar === 'string' ? rawAvatar : null;

        // Fetch /user/emails to find a strictly verified primary email
        let email: string | null = null;
        let emailVerified = false;
        try {
          const emailsRes = await fetch('https://api.github.com/user/emails', { headers });
          if (emailsRes.ok) {
            const list = (await emailsRes.json()) as Array<{
              email?: unknown;
              primary?: unknown;
              verified?: unknown;
            }>;
            const primaryVerified = list.find(
              (e) => e.primary === true && e.verified === true && typeof e.email === 'string',
            );
            const anyVerified = list.find(
              (e) => e.verified === true && typeof e.email === 'string',
            );
            const chosen = primaryVerified ?? anyVerified;
            if (chosen && typeof chosen.email === 'string') {
              email = chosen.email;
              emailVerified = true;
            }
          }
        } catch {
          // Proceed without verified email if scope or endpoint unavailable
        }

        return {
          providerAccountId: id,
          email,
          emailVerified,
          username: login || `gh_${id}`,
          displayName,
          avatarUrl,
        };
      }

      // Google OIDC userinfo
      const res = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        throw new MoiradiError(
          'OAUTH_PROFILE_FETCH_FAILED',
          `Failed to load Google profile (${res.status}).`,
          502,
        );
      }
      const raw = (await res.json()) as Record<string, unknown>;
      const {
        sub: rawSub,
        email: rawEmail,
        email_verified: rawVerified,
        name: rawName,
        picture: rawPicture,
      } = raw;
      const sub = typeof rawSub === 'string' ? rawSub : '';
      if (!sub) {
        throw new MoiradiError('OAUTH_INVALID_PROFILE', 'Google profile missing subject ID.', 502);
      }
      const email = typeof rawEmail === 'string' && rawEmail.trim() ? rawEmail.trim() : null;
      const emailVerified = email !== null && rawVerified === true;
      const usernameBase = email
        ? (email.split('@')[0] ?? `google_${sub.slice(0, 8)}`)
        : `google_${sub.slice(0, 8)}`;
      const displayName =
        typeof rawName === 'string' && rawName.trim() ? rawName.trim() : usernameBase;
      const avatarUrl = typeof rawPicture === 'string' ? rawPicture : null;

      return {
        providerAccountId: sub,
        email,
        emailVerified,
        username: usernameBase,
        displayName,
        avatarUrl,
      };
    },
  };
}
