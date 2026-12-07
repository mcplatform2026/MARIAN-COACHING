export const MAX_FIRESTORE_DOC_BYTES = 950 * 1024; // Safe ceiling under Firestore's 1 MiB (1,048,576 byte) limit

const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

const utf8Bytes = (str: string): number => {
  if (!str) return 0;
  if (textEncoder) return textEncoder.encode(str).length;
  return unescape(encodeURIComponent(str)).length;
};

/**
 * Estimates Firestore document size in bytes (including field names & UTF-8 string bytes).
 * Safely handles Firestore sentinel values (e.g. serverTimestamp()) without failing.
 */
export function estimateFirestoreDocBytes(value: unknown, seen = new WeakSet<object>()): number {
  if (value === null || value === undefined) return 1;
  if (typeof value === 'boolean') return 1;
  if (typeof value === 'number') return 8;
  if (typeof value === 'string') return utf8Bytes(value) + 1;

  if (typeof value === 'object') {
    if (seen.has(value as object)) return 32;
    seen.add(value as object);

    if (value instanceof Date) return 8;

    if (Array.isArray(value)) {
      let total = 16;
      for (const item of value) {
        total += estimateFirestoreDocBytes(item, seen);
      }
      return total;
    }

    // Firestore FieldValue / Timestamp sentinels
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return 32;
    }

    let total = 32;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      total += utf8Bytes(k) + 1 + estimateFirestoreDocBytes(v, seen);
    }
    return total;
  }

  return 16;
}

export function assertFirestoreDocSize(
  data: unknown,
  label: string,
  maxBytes: number = MAX_FIRESTORE_DOC_BYTES
): number {
  const bytes = estimateFirestoreDocBytes(data);
  if (bytes > maxBytes) {
    const kb = Math.round(bytes / 1024);
    const maxKb = Math.round(maxBytes / 1024);
    throw new Error(
      `${label} is too large (${kb}KB) to save to the database (max ${maxKb}KB safe limit under 1MB). Please reduce image sizes or content length and try again.`
    );
  }
  return bytes;
}

export function safeLocalStorageSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    console.warn(`localStorage quota/write warning for "${key}":`, err);
    return false;
  }
}

export function syncInvoicesCacheSafe(list: any[]): void {
  try {
    const stripped = list.map((inv: any) => {
      const { _compactCache, ...rest } = inv;
      return rest;
    });
    Storage.prototype.setItem.call(localStorage, 'pastInvoices', JSON.stringify(stripped));
  } catch {
    try {
      const compact = list.map((inv: any) => {
        const { _compactCache, ...rest } = inv;
        return {
          ...rest,
          logoImage: null,
          signatureImage: null,
          _compactCache: true,
        };
      });
      Storage.prototype.setItem.call(localStorage, 'pastInvoices', JSON.stringify(compact));
    } catch (e) {
      console.warn('Could not update localStorage invoice cache:', e);
    }
  }
}

const sessionInvoicesCache = new Map<string, any[]>();

export function getSessionInvoicesCache(uid: string | null | undefined): any[] | null {
  if (!uid) return null;
  const cached = sessionInvoicesCache.get(uid);
  return cached ? [...cached] : null;
}

export function setSessionInvoicesCache(uid: string | null | undefined, list: any[]): void {
  if (!uid || !Array.isArray(list)) return;
  sessionInvoicesCache.set(uid, [...list]);
}
