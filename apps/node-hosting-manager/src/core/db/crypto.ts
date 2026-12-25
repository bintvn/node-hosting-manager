import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const MASTER_KEY_BYTES = 32;
const IV_BYTES = 12;
const KEY_VERSION = 'v1';
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;

const hasErrnoCode = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === code;

const deriveScryptKey = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(
      password,
      salt,
      SCRYPT_KEYLEN,
      { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P },
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(derivedKey);
      },
    );
  });

export const loadOrCreateMasterKey = async (keyFilePath: string): Promise<Buffer> => {
  try {
    const existing = await readFile(keyFilePath);
    if (existing.length === MASTER_KEY_BYTES) {
      return existing;
    }
    const decoded = Buffer.from(existing.toString('utf-8').trim(), 'base64');
    if (decoded.length === MASTER_KEY_BYTES) {
      return decoded;
    }
    throw new Error(`Invalid master key length in "${keyFilePath}".`);
  } catch (error) {
    if (!hasErrnoCode(error, 'ENOENT')) {
      throw error;
    }
  }

  const key = randomBytes(MASTER_KEY_BYTES);
  await mkdir(dirname(keyFilePath), { recursive: true, mode: 0o700 });
  await writeFile(keyFilePath, key.toString('base64'), { encoding: 'utf-8', mode: 0o600 });

  if (process.platform !== 'win32') await chmod(keyFilePath, 0o600);

  return key;
};

export const encryptSecret = (plaintext: string, masterKey: Buffer): string => {
  if (masterKey.length !== MASTER_KEY_BYTES)
    throw new Error(`Master key must be ${MASTER_KEY_BYTES} bytes.`);

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf-8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${KEY_VERSION}:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
};

export const decryptSecret = (payload: string, masterKey: Buffer): string => {
  if (masterKey.length !== MASTER_KEY_BYTES)
    throw new Error(`Master key must be ${MASTER_KEY_BYTES} bytes.`);

  const parts = payload.split(':');

  if (parts.length !== 4) throw new Error('Invalid encrypted secret format.');

  const [version, ivB64, tagB64, cipherB64] = parts;

  if (version !== KEY_VERSION || !ivB64 || !tagB64 || cipherB64 === undefined)
    throw new Error('Unsupported or malformed encrypted secret payload.');

  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(cipherB64, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', masterKey, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);

  return decrypted.toString('utf-8');
};

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = await deriveScryptKey(password, salt);

  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
};

export const verifyPassword = async (password: string, storedHash: string): Promise<boolean> => {
  const parts = storedHash.split('$');

  if (parts.length !== 6) return false;

  const [algo, nStr, rStr, pStr, saltHex, hashHex] = parts;

  if (algo !== 'scrypt' || !nStr || !rStr || !pStr || !saltHex || !hashHex) return false;

  const n = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);

  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;

  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');

  if (salt.length === 0 || expected.length === 0) return false;

  const derived = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, expected.length, { N: n, r, p }, (error, derivedKey) => {
      if (error) {
        reject(error);
        return;
      }

      resolve(derivedKey);
    });
  });

  if (derived.length !== expected.length) return false;

  return timingSafeEqual(derived, expected);
};
