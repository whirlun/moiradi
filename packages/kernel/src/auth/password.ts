import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SALT_BYTES = 16;
const SESSION_TOKEN_BYTES = 32;
const BCRYPT_PREFIX_RE = /^\$2[abxy]\$\d{2}\$/;

export interface StoredCredential {
  readonly passwordHash: string | null;
  readonly legacyUcHash: string | null;
  readonly legacyUcSalt: string | null;
  readonly legacyUcSecques?: string | null;
}

export interface UpgradedCredentialPayload {
  readonly passwordHash: string;
  readonly legacyUcHash: null;
  readonly legacyUcSalt: null;
  readonly legacyUcSecques: null;
}

export interface LegacySecquesInput {
  readonly questionId: number;
  readonly answer: string;
}

export interface PasswordVerifyResult {
  readonly valid: boolean;
  readonly needsUpgrade: boolean;
  readonly requiresSecques: boolean;
  readonly clearLegacySecques: boolean;
}

export interface AuthenticateAndUpgradeResult {
  readonly authenticated: boolean;
  readonly upgraded: boolean;
  readonly requiresSecques: boolean;
}

const FAIL_RESULT: PasswordVerifyResult = {
  valid: false,
  needsUpgrade: false,
  requiresSecques: false,
  clearLegacySecques: false,
};

function deriveScrypt(
  password: string,
  salt: Buffer,
  n: number,
  r: number,
  p: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEYLEN, { N: n, r, p }, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(derivedKey);
    });
  });
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export async function hashPassword(plaintext: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await deriveScrypt(plaintext, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `$scrypt$n=${SCRYPT_N},r=${SCRYPT_R},p=${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function computeLegacyUcenterHash(plaintext: string, salt: string): string {
  const inner = createHash('md5').update(plaintext, 'utf8').digest('hex');
  return createHash('md5').update(`${inner}${salt}`, 'utf8').digest('hex');
}

/**
 * Exact parity with Discuz! quescrypt($questionid, $answer):
 *   $questionid > 0 && $answer != '' ? substr(md5($answer . md5($questionid)), 16, 8) : ''
 */
export function computeLegacySecques(questionId: number, answer: string): string {
  if (questionId <= 0 || answer === '') {
    return '';
  }
  const qHash = createHash('md5').update(String(questionId), 'utf8').digest('hex');
  return createHash('md5').update(`${answer}${qHash}`, 'utf8').digest('hex').slice(16, 24);
}

function verifyLegacySecquesIfPresent(
  expectedSecques: string | null | undefined,
  input?: LegacySecquesInput,
): { readonly passed: boolean; readonly required: boolean } {
  if (!expectedSecques) {
    return { passed: true, required: false };
  }
  if (!input) {
    return { passed: false, required: true };
  }
  const computed = computeLegacySecques(input.questionId, input.answer);
  return {
    passed: computed !== '' && safeEqualStrings(computed, expectedSecques),
    required: true,
  };
}

async function verifyLegacyPasswordHash(
  plaintext: string,
  legacyHash: string,
  legacySalt: string | null,
): Promise<boolean> {
  // Discuz! X3.5 PHP password_hash(..., PASSWORD_BCRYPT) produces $2y$ (or $2b$/$2a$)
  if (BCRYPT_PREFIX_RE.test(legacyHash)) {
    const normalized = legacyHash.startsWith('$2y$') ? `$2a$${legacyHash.slice(4)}` : legacyHash;
    return bcrypt.compare(plaintext, normalized);
  }

  // Classic Discuz! / UCenter salted MD5: md5(md5($password) . $salt)
  if (legacySalt !== null) {
    const computed = computeLegacyUcenterHash(plaintext, legacySalt);
    return safeEqualStrings(computed, legacyHash);
  }

  return false;
}

export async function verifyPassword(
  plaintext: string,
  credential: StoredCredential,
  secquesInput?: LegacySecquesInput,
): Promise<PasswordVerifyResult> {
  if (credential.passwordHash?.startsWith('$scrypt$')) {
    const parts = credential.passwordHash.split('$');
    // Expected: ['', 'scrypt', 'n=...,r=...,p=...', saltHex, hashHex]
    if (parts.length !== 5) {
      return FAIL_RESULT;
    }
    const paramStr = parts[2] ?? '';
    const saltHex = parts[3] ?? '';
    const expectedHex = parts[4] ?? '';

    const params = new Map<string, number>(
      paramStr.split(',').map((pair) => {
        const [k, v] = pair.split('=');
        return [k ?? '', Number(v)];
      }),
    );

    const n = params.get('n');
    const r = params.get('r');
    const p = params.get('p');
    if (
      typeof n !== 'number' ||
      typeof r !== 'number' ||
      typeof p !== 'number' ||
      !Number.isFinite(n) ||
      !Number.isFinite(r) ||
      !Number.isFinite(p) ||
      n <= 0 ||
      r <= 0 ||
      p <= 0
    ) {
      return FAIL_RESULT;
    }

    const expected = Buffer.from(expectedHex, 'hex');
    if (expected.length !== SCRYPT_KEYLEN) {
      return FAIL_RESULT;
    }

    const derived = await deriveScrypt(plaintext, Buffer.from(saltHex, 'hex'), n, r, p);
    const valid = timingSafeEqual(derived, expected);
    const needsUpgrade = valid && (n < SCRYPT_N || r < SCRYPT_R || p < SCRYPT_P);
    return { valid, needsUpgrade, requiresSecques: false, clearLegacySecques: false };
  }

  // Transparent one-time verification for migrated UCenter / Discuz! X3.5 users
  // Supports both salted MD5 and X3.5 PHP PASSWORD_BCRYPT ($2y$) + optional security question
  if (credential.legacyUcHash !== null) {
    const passwordValid = await verifyLegacyPasswordHash(
      plaintext,
      credential.legacyUcHash,
      credential.legacyUcSalt,
    );
    if (!passwordValid) {
      return FAIL_RESULT;
    }

    const secquesCheck = verifyLegacySecquesIfPresent(credential.legacyUcSecques, secquesInput);
    if (!secquesCheck.passed) {
      return {
        valid: false,
        needsUpgrade: false,
        requiresSecques: secquesCheck.required,
        clearLegacySecques: false,
      };
    }

    return {
      valid: true,
      needsUpgrade: true,
      requiresSecques: false,
      clearLegacySecques: secquesCheck.required,
    };
  }

  return FAIL_RESULT;
}

/**
 * Atomic login-and-upgrade orchestration for migrated users.
 * Guarantees that once a legacy credential (MD5 or X3.5 bcrypt + optional secques)
 * verifies, a fresh scrypt hash is persisted and all legacy columns are wiped to null.
 */
export async function authenticateAndUpgradeCredential(
  plaintext: string,
  credential: StoredCredential,
  persistUpgrade: (next: UpgradedCredentialPayload) => Promise<void>,
  secquesInput?: LegacySecquesInput,
): Promise<AuthenticateAndUpgradeResult> {
  const verification = await verifyPassword(plaintext, credential, secquesInput);

  if (!verification.valid) {
    return {
      authenticated: false,
      upgraded: false,
      requiresSecques: verification.requiresSecques,
    };
  }

  if (verification.needsUpgrade || verification.clearLegacySecques) {
    const nextHash = await hashPassword(plaintext);
    await persistUpgrade({
      passwordHash: nextHash,
      legacyUcHash: null,
      legacyUcSalt: null,
      legacyUcSecques: null,
    });
    return {
      authenticated: true,
      upgraded: true,
      requiresSecques: false,
    };
  }

  return {
    authenticated: true,
    upgraded: false,
    requiresSecques: false,
  };
}

export function generateSessionToken(): { readonly rawToken: string; readonly tokenHash: string } {
  const rawToken = randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
  return {
    rawToken,
    tokenHash: hashSessionToken(rawToken),
  };
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}
