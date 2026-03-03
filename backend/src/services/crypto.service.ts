/**
 * 152-ФЗ: ПДн хранятся только в зашифрованном виде.
 * SECURITY: PII encrypted at rest (assumed breach model). Key only from ENV.
 * Единый сервис шифрования для всех чувствительных полей в БД.
 */
import crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;
const CURRENT_VERSION = 1;

export interface EncryptedPayload {
  v: number;
  iv: string;
  data: string;
  tag: string;
}

let keyCache: Buffer | null = null;

function getKey(): Buffer {
  if (keyCache) return keyCache;
  const raw = process.env.PII_ENCRYPTION_KEY;
  if (!raw || typeof raw !== 'string' || !raw.trim()) {
    throw new Error(
      'PII_ENCRYPTION_KEY is required. Set a base64-encoded 32-byte key in ENV. App will not start without it.'
    );
  }
  const key = Buffer.from(raw.trim(), 'base64');
  if (key.length !== KEY_LENGTH) {
    throw new Error(`PII_ENCRYPTION_KEY must decode to exactly ${KEY_LENGTH} bytes (got ${key.length}).`);
  }
  keyCache = key;
  return key;
}

/**
 * Проверка наличия ключа и соли при старте приложения. Вызвать из config или index.
 * Без них приложение не стартует.
 */
export function requirePiiEncryptionKey(): void {
  getKey();
  getHashSalt();
}

/**
 * Шифрует строку. Формат хранения: { v, iv, data, tag } (JSON).
 * IV случайный на каждое шифрование.
 */
export function encrypt(plaintext: string | null | undefined): string | null {
  if (plaintext === null || plaintext === undefined) return null;
  const str = String(plaintext);
  if (str === '') return null;

  const iv = crypto.randomBytes(IV_LENGTH);
  const key = getKey();
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const enc = Buffer.concat([cipher.update(str, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const payload: EncryptedPayload = {
    v: CURRENT_VERSION,
    iv: iv.toString('base64'),
    data: enc.toString('base64'),
    tag: tag.toString('base64'),
  };
  return JSON.stringify(payload);
}

/**
 * Расшифровывает строку. Поддерживает legacy plaintext (если не JSON с полем v).
 * НЕ ЛОГИРОВАТЬ результат — 152-ФЗ.
 */
export function decrypt(ciphertext: string | null | undefined): string | null {
  if (ciphertext === null || ciphertext === undefined) return null;
  const s = String(ciphertext).trim();
  if (s === '') return null;

  try {
    const parsed = JSON.parse(s) as EncryptedPayload;
    if (typeof parsed?.v !== 'number' || typeof parsed?.iv !== 'string' || typeof parsed?.data !== 'string' || typeof parsed?.tag !== 'string') {
      return s;
    }
    const key = getKey();
    const iv = Buffer.from(parsed.iv, 'base64');
    const data = Buffer.from(parsed.data, 'base64');
    const tag = Buffer.from(parsed.tag, 'base64');
    if (iv.length !== IV_LENGTH || tag.length !== AUTH_TAG_LENGTH) {
      return s;
    }
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(tag);
    return decipher.update(data, undefined, 'utf8') + decipher.final('utf8');
  } catch {
    return s;
  }
}

/**
 * Проверяет, что строка похожа на наш зашифрованный payload (для миграций/обратной совместимости).
 */
export function isEncryptedPayload(value: string | null | undefined): boolean {
  if (value == null || typeof value !== 'string') return false;
  try {
    const p = JSON.parse(value) as unknown;
    return typeof p === 'object' && p !== null && 'v' in p && 'iv' in p && 'data' in p && 'tag' in p;
  } catch {
    return false;
  }
}

let hashSaltCache: string | null = null;

function getHashSalt(): string {
  if (hashSaltCache) return hashSaltCache;
  const s = process.env.PII_HASH_SALT;
  if (!s || typeof s !== 'string' || !s.trim()) {
    throw new Error(
      'PII_HASH_SALT is required for search-by-phone/email. Set a secret string in ENV. App will not start without it.'
    );
  }
  hashSaltCache = s.trim();
  return hashSaltCache;
}

/**
 * Хеш для поиска по телефону/email (sha256 с солью). Один и тот же canonical value → один hash.
 * НЕ обратим. Используется только для поиска в БД.
 */
export function piiSearchHash(kind: 'phone' | 'email', value: string | null | undefined): string | null {
  if (value == null || typeof value !== 'string') return null;
  const canonical = kind === 'phone' ? value.replace(/\D/g, '').slice(-10) : value.trim().toLowerCase();
  if (!canonical) return null;
  const toHash = getHashSalt() + canonical;
  return crypto.createHash('sha256').update(toHash, 'utf8').digest('hex');
}
