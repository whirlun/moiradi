import { createHmac, timingSafeEqual } from 'node:crypto';

export interface DownloadTokenPayload {
  readonly aid: number;
  readonly uid: number | null;
  readonly exp: number;
}

function signPayload(encodedPayload: string, secret: string): string {
  return createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

export function createSignedDownloadToken(payload: DownloadTokenPayload, secret: string): string {
  if (!secret || secret.length < 16) {
    throw new Error('Download token signing secret must be at least 16 characters');
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifySignedDownloadToken(
  token: string,
  secret: string,
  nowUnixSec: number = Math.floor(Date.now() / 1000),
): DownloadTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const encoded = parts[0];
  const providedSig = parts[1];
  if (!encoded || !providedSig) {
    return null;
  }

  const expectedSig = signPayload(encoded, secret);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as unknown;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as { aid?: unknown }).aid !== 'number' ||
      typeof (parsed as { exp?: unknown }).exp !== 'number'
    ) {
      return null;
    }
    const aid = (parsed as { aid: number }).aid;
    const exp = (parsed as { exp: number }).exp;
    const rawUid = (parsed as { uid?: unknown }).uid;
    const uid =
      rawUid === null || rawUid === undefined ? null : typeof rawUid === 'number' ? rawUid : null;

    if (!Number.isInteger(aid) || aid <= 0 || exp < nowUnixSec) {
      return null;
    }
    return { aid, uid, exp };
  } catch {
    return null;
  }
}
