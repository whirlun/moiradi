import bcrypt from 'bcryptjs';
import { describe, expect, it, vi } from 'vitest';
import {
  type StoredCredential,
  authenticateAndUpgradeCredential,
  computeLegacySecques,
  computeLegacyUcenterHash,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from './password.js';

describe('PasswordService & Legacy Upgrade Flow', () => {
  it('hashes and verifies modern scrypt passwords', async () => {
    const hash = await hashPassword('s3cur3-moiradi-pass');
    expect(hash.startsWith('$scrypt$')).toBe(true);

    const ok = await verifyPassword('s3cur3-moiradi-pass', {
      passwordHash: hash,
      legacyUcHash: null,
      legacyUcSalt: null,
    });
    expect(ok).toEqual({
      valid: true,
      needsUpgrade: false,
      requiresSecques: false,
      clearLegacySecques: false,
    });

    const wrong = await verifyPassword('wrong-pass', {
      passwordHash: hash,
      legacyUcHash: null,
      legacyUcSalt: null,
    });
    expect(wrong.valid).toBe(false);
  });

  it('rejects malformed or corrupted scrypt hashes and SSO-only accounts safely', async () => {
    const malformedCases: readonly StoredCredential[] = [
      { passwordHash: '$scrypt$broken', legacyUcHash: null, legacyUcSalt: null },
      { passwordHash: '$scrypt$n=abc,r=8,p=1$00$00', legacyUcHash: null, legacyUcSalt: null },
      { passwordHash: '$scrypt$n=16384,r=8,p=1$00$short', legacyUcHash: null, legacyUcSalt: null },
      { passwordHash: null, legacyUcHash: null, legacyUcSalt: null }, // SSO-only user
      { passwordHash: null, legacyUcHash: 'deadbeef', legacyUcSalt: null }, // MD5 missing salt
    ];

    for (const cred of malformedCases) {
      const res = await verifyPassword('any-password', cred);
      expect(res).toEqual({
        valid: false,
        needsUpgrade: false,
        requiresSecques: false,
        clearLegacySecques: false,
      });
    }
  });

  it('verifies legacy UCenter md5+salt credentials without security question and flags needsUpgrade=true', async () => {
    const salt = 'ab12cd';
    const ucHash = computeLegacyUcenterHash('legacy-user-pass', salt);

    const ok = await verifyPassword('legacy-user-pass', {
      passwordHash: null,
      legacyUcHash: ucHash,
      legacyUcSalt: salt,
      legacyUcSecques: null,
    });
    expect(ok).toEqual({
      valid: true,
      needsUpgrade: true,
      requiresSecques: false,
      clearLegacySecques: false,
    });
  });

  it('verifies Discuz! X3.5 PHP PASSWORD_BCRYPT ($2y$) credentials even with empty salt', async () => {
    const bcrypt2a = await bcrypt.hash('x35-bcrypt-pass', 10);
    // PHP password_hash(..., PASSWORD_BCRYPT) emits the $2y$ prefix
    const phpBcrypt2y = `$2y$${bcrypt2a.slice(4)}`;

    const ok = await verifyPassword('x35-bcrypt-pass', {
      passwordHash: null,
      legacyUcHash: phpBcrypt2y,
      legacyUcSalt: null,
      legacyUcSecques: null,
    });
    expect(ok).toEqual({
      valid: true,
      needsUpgrade: true,
      requiresSecques: false,
      clearLegacySecques: false,
    });

    const wrong = await verifyPassword('wrong-bcrypt-pass', {
      passwordHash: null,
      legacyUcHash: phpBcrypt2y,
      legacyUcSalt: null,
      legacyUcSecques: null,
    });
    expect(wrong.valid).toBe(false);
  });

  it('validates legacy Discuz security question and never leaks requiresSecques on wrong password', async () => {
    const salt = 'xy98zw';
    const ucHash = computeLegacyUcenterHash('legacy-pass', salt);
    const secques = computeLegacySecques(3, 'my-first-pet');
    expect(secques).toHaveLength(8);
    expect(computeLegacySecques(0, 'ignored')).toBe('');

    const cred: StoredCredential = {
      passwordHash: null,
      legacyUcHash: ucHash,
      legacyUcSalt: salt,
      legacyUcSecques: secques,
    };

    // Wrong password must NOT leak requiresSecques=true (prevents enumeration)
    const wrongPassword = await verifyPassword('wrong-pass', cred);
    expect(wrongPassword).toEqual({
      valid: false,
      needsUpgrade: false,
      requiresSecques: false,
      clearLegacySecques: false,
    });

    // Correct password without security question prompts for it
    const missing = await verifyPassword('legacy-pass', cred);
    expect(missing).toEqual({
      valid: false,
      needsUpgrade: false,
      requiresSecques: true,
      clearLegacySecques: false,
    });

    // Wrong answer fails with requiresSecques=true
    const wrongAnswer = await verifyPassword('legacy-pass', cred, {
      questionId: 3,
      answer: 'wrong-pet',
    });
    expect(wrongAnswer.valid).toBe(false);
    expect(wrongAnswer.requiresSecques).toBe(true);

    // Correct password + question/answer succeeds and flags clearLegacySecques=true
    const ok = await verifyPassword('legacy-pass', cred, {
      questionId: 3,
      answer: 'my-first-pet',
    });
    expect(ok).toEqual({
      valid: true,
      needsUpgrade: true,
      requiresSecques: false,
      clearLegacySecques: true,
    });
  });

  it('handles Unicode/CJK passwords and security question answers during full 2-login upgrade lifecycle', async () => {
    const password = '密码测试🚀2026';
    const answer = '我的第一只猫';
    const bcrypt2a = await bcrypt.hash(password, 10);
    const phpBcrypt2y = `$2y$${bcrypt2a.slice(4)}`;
    const secques = computeLegacySecques(5, answer);

    let stored: StoredCredential = {
      passwordHash: null,
      legacyUcHash: phpBcrypt2y,
      legacyUcSalt: '',
      legacyUcSecques: secques,
    };

    const persist = vi.fn(async (passwordHash: string) => {
      stored = {
        passwordHash,
        legacyUcHash: null,
        legacyUcSalt: null,
        legacyUcSecques: null,
      };
    });

    // Attempt 1a: missing security question -> rejected without persisting
    const attempt1a = await authenticateAndUpgradeCredential(password, stored, persist);
    expect(attempt1a).toEqual({ authenticated: false, upgraded: false, requiresSecques: true });
    expect(persist).not.toHaveBeenCalled();

    // Attempt 1b: valid password + CJK security question -> upgrades to scrypt & strips all legacy fields
    const attempt1b = await authenticateAndUpgradeCredential(password, stored, persist, {
      questionId: 5,
      answer,
    });
    expect(attempt1b).toEqual({ authenticated: true, upgraded: true, requiresSecques: false });
    expect(persist).toHaveBeenCalledTimes(1);
    expect(stored.passwordHash?.startsWith('$scrypt$')).toBe(true);
    expect(stored.legacyUcHash).toBeNull();
    expect(stored.legacyUcSalt).toBeNull();
    expect(stored.legacyUcSecques).toBeNull();

    // Attempt 2: second login needs ONLY password (no security question prompted, no re-upgrade)
    const attempt2 = await authenticateAndUpgradeCredential(password, stored, persist);
    expect(attempt2).toEqual({ authenticated: true, upgraded: false, requiresSecques: false });
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('propagates persistence errors if upgrade write fails', async () => {
    const salt = 'f00bar';
    const cred: StoredCredential = {
      passwordHash: null,
      legacyUcHash: computeLegacyUcenterHash('pw123', salt),
      legacyUcSalt: salt,
    };

    await expect(
      authenticateAndUpgradeCredential('pw123', cred, async () => {
        throw new Error('DB write failed');
      }),
    ).rejects.toThrow('DB write failed');
  });

  it('generates unique session tokens with deterministic SHA-256 hashes', () => {
    const a = generateSessionToken();
    const b = generateSessionToken();
    expect(a.rawToken).not.toBe(b.rawToken);
    expect(a.tokenHash).toBe(hashSessionToken(a.rawToken));
    expect(a.tokenHash).toHaveLength(64);
  });
});
