/**
 * Deterministic hash for canonical 10-digit phone. Used for fast DB lookup.
 * Same input (9279943515, 79279943515, 89279943515 normalized) → same hash.
 */
export function phoneHash(canonical10: string): number {
  if (!canonical10 || typeof canonical10 !== 'string') return 0;
  let h = 5381;
  for (let i = 0; i < canonical10.length; i++) {
    h = ((h << 5) + h) + canonical10.charCodeAt(i);
  }
  return h >>> 0;
}

/**
 * Нормализация телефона для хранения в БД и API Posiflora:
 * Убирает ведущую 7 или 8 для российских номеров (11 цифр → 10 цифр).
 * Примеры: 79279943515 → 9279943515, 89279943515 → 9279943515
 */
export function normalizePhone(phone: string | null | undefined): string {
  const s = (phone || '').trim();
  if (!s) return '';
  const digits = s.replace(/\D/g, '');
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    return digits.slice(1);
  }
  return digits;
}
