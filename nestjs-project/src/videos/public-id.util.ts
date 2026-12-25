import { randomBytes } from 'node:crypto';

const PUBLIC_ID_BYTES = 8;
const PUBLIC_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/** 64 random bits in 11 URL-safe characters. */
export function generatePublicId(): string {
  return randomBytes(PUBLIC_ID_BYTES).toString('base64url');
}

export function isPublicId(value: string): boolean {
  return PUBLIC_ID_PATTERN.test(value);
}
