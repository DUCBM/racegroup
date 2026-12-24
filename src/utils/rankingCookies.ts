/**
 * Lưu trữ trạng thái checkbox từng VĐV và ghi chú trọng tài theo nhóm bằng cookie trình duyệt
 * (chia chunk <= 3000 byte/cookie để không bao giờ vượt giới hạn 4KB của 1 cookie).
 */

const CHECK_COOKIE_PREFIX = 'rk_chk_';
const NOTE_COOKIE_PREFIX = 'rk_note_';
const META_SUFFIX = 'meta';
const MAX_CHUNK_SIZE = 2800; // An toàn dưới giới hạn 4096 byte sau khi encodeURIComponent
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 năm

const FALLBACK_CHECKS_KEY = 'admin_ranking_checks_cookie_fallback_v1';
const FALLBACK_NOTES_KEY = 'admin_ranking_notes_cookie_fallback_v1';

function buildCookieAttrs(): string {
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  // Trong iframe HTTPS (preview), SameSite=None; Secure giúp cookie hoạt động ổn định.
  // Trên HTTP/localhost dùng SameSite=Lax.
  return isHttps
    ? `Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=None; Secure`
    : `Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

function getRawCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const target = `${name}=`;
  const parts = document.cookie ? document.cookie.split(';') : [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(target)) {
      return trimmed.slice(target.length);
    }
  }
  return null;
}

function setRawCookie(name: string, encodedValue: string): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=${encodedValue}; ${buildCookieAttrs()}`;
}

function deleteRawCookie(name: string): void {
  if (typeof document === 'undefined') return;
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const attrs = isHttps
    ? 'Path=/; Max-Age=0; SameSite=None; Secure'
    : 'Path=/; Max-Age=0; SameSite=Lax';
  document.cookie = `${name}=; ${attrs}`;
}

function canUseCookies(): boolean {
  if (typeof document === 'undefined') return false;
  const testKey = 'rk_probe_test';
  try {
    setRawCookie(testKey, '1');
    const ok = getRawCookie(testKey) === '1';
    deleteRawCookie(testKey);
    return ok;
  } catch {
    return false;
  }
}

function writeChunkedCookie(prefix: string, jsonString: string): boolean {
  const encoded = encodeURIComponent(jsonString);
  const metaName = `${prefix}${META_SUFFIX}`;
  const prevCountRaw = getRawCookie(metaName);
  const prevCount = prevCountRaw ? Number.parseInt(prevCountRaw, 10) || 0 : 0;

  if (!jsonString || jsonString === '{}' || jsonString === '[]') {
    for (let i = 0; i < prevCount; i++) {
      deleteRawCookie(`${prefix}${i}`);
    }
    deleteRawCookie(metaName);
    return true;
  }

  const chunks: string[] = [];
  for (let i = 0; i < encoded.length; i += MAX_CHUNK_SIZE) {
    chunks.push(encoded.slice(i, i + MAX_CHUNK_SIZE));
  }

  chunks.forEach((chunk, idx) => {
    setRawCookie(`${prefix}${idx}`, chunk);
  });
  setRawCookie(metaName, String(chunks.length));

  // Dọn các chunk cũ nếu số chunk giảm đi
  for (let i = chunks.length; i < prevCount; i++) {
    deleteRawCookie(`${prefix}${i}`);
  }

  // Kiểm tra lại chunk đầu tiên để chắc chắn trình duyệt không chặn cookie
  const verifyMeta = getRawCookie(metaName);
  return verifyMeta === String(chunks.length);
}

function readChunkedCookie(prefix: string): string | null {
  const metaRaw = getRawCookie(`${prefix}${META_SUFFIX}`);
  if (!metaRaw) return null;
  const count = Number.parseInt(metaRaw, 10);
  if (!Number.isFinite(count) || count <= 0) return null;

  let encoded = '';
  for (let i = 0; i < count; i++) {
    const part = getRawCookie(`${prefix}${i}`);
    if (part === null) return null;
    encoded += part;
  }

  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

/**
 * Đọc tập hợp member_id đã được check từ cookie của máy hiện tại.
 */
export function loadCheckedMembersFromCookie(): Set<string> {
  if (typeof document !== 'undefined') {
    const raw = readChunkedCookie(CHECK_COOKIE_PREFIX);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return new Set(parsed.map((id) => String(id)));
        }
      } catch {
        // Ignore malformed cookie
      }
    }
  }

  // Dự phòng khi trình duyệt/iframe chặn cookie hoàn toàn
  try {
    const fallback = localStorage.getItem(FALLBACK_CHECKS_KEY);
    if (fallback) {
      const parsed = JSON.parse(fallback);
      if (Array.isArray(parsed)) {
        return new Set(parsed.map((id) => String(id)));
      }
    }
  } catch {
    // Ignore storage error
  }

  return new Set();
}

/**
 * Lưu tập hợp member_id đã được check vào cookie của máy hiện tại.
 */
export function saveCheckedMembersToCookie(checkedIds: Set<string>): void {
  const arr = Array.from(checkedIds);
  const serialized = JSON.stringify(arr);

  if (canUseCookies() && writeChunkedCookie(CHECK_COOKIE_PREFIX, serialized)) {
    try {
      localStorage.removeItem(FALLBACK_CHECKS_KEY);
    } catch {
      // Ignore
    }
    return;
  }

  try {
    if (arr.length === 0) localStorage.removeItem(FALLBACK_CHECKS_KEY);
    else localStorage.setItem(FALLBACK_CHECKS_KEY, serialized);
  } catch {
    // Ignore
  }
}

/**
 * Đọc ghi chú trọng tài theo từng team_id từ cookie của máy hiện tại.
 */
export function loadTeamNotesFromCookie(): Record<string, string> {
  if (typeof document !== 'undefined') {
    const raw = readChunkedCookie(NOTE_COOKIE_PREFIX);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const clean: Record<string, string> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (typeof v === 'string' && v.trim()) {
              clean[k] = v;
            }
          }
          return clean;
        }
      } catch {
        // Ignore malformed cookie
      }
    }
  }

  try {
    const fallback = localStorage.getItem(FALLBACK_NOTES_KEY);
    if (fallback) {
      const parsed = JSON.parse(fallback);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, string>;
      }
    }
  } catch {
    // Ignore
  }

  return {};
}

/**
 * Lưu ghi chú trọng tài theo từng team_id vào cookie của máy hiện tại.
 */
export function saveTeamNotesToCookie(notes: Record<string, string>): void {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(notes)) {
    if (typeof v === 'string' && v.length > 0) {
      clean[k] = v;
    }
  }
  const serialized = JSON.stringify(clean);

  if (canUseCookies() && writeChunkedCookie(NOTE_COOKIE_PREFIX, serialized)) {
    try {
      localStorage.removeItem(FALLBACK_NOTES_KEY);
    } catch {
      // Ignore
    }
    return;
  }

  try {
    if (Object.keys(clean).length === 0) localStorage.removeItem(FALLBACK_NOTES_KEY);
    else localStorage.setItem(FALLBACK_NOTES_KEY, serialized);
  } catch {
    // Ignore
  }
}
