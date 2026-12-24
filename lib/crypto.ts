import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
export const newToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
export const privateKey = (value: string, secret: string) => createHmac('sha256', secret).update(value).digest('hex');
export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt:${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}
export function verifyPassword(password: string, encoded: string) {
  const [algorithm, salt, hash] = encoded.split(':');
  if (algorithm !== 'scrypt' || !salt || !/^[a-f0-9]{128}$/.test(hash ?? '')) return false;
  const expected = Buffer.from(hash, 'hex');
  return timingSafeEqual(expected, scryptSync(password, salt, 64));
}
export function imageType(buffer: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buffer[0]===0xff && buffer[1]===0xd8 && buffer[2]===0xff) return 'image/jpeg';
  if (Buffer.from(buffer.subarray(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  if (Buffer.from(buffer.subarray(0,4)).toString()==='RIFF' && Buffer.from(buffer.subarray(8,12)).toString()==='WEBP') return 'image/webp';
  return null;
}
