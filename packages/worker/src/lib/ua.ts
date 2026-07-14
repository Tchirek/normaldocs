/**
 * Coarse OS label derived server-side from the request's User-Agent when the
 * commenter opts in (`discloseOs`). Whitelist output only — never the raw UA.
 */
export function osFromUserAgent(ua: string): string | null {
  if (!ua) return null;
  if (/Windows NT/i.test(ua)) return 'Windows';
  if (/iPhone/i.test(ua)) return 'iOS';
  if (/iPad/i.test(ua)) return 'iPadOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macOS';
  if (/CrOS/i.test(ua)) return 'ChromeOS';
  if (/Linux/i.test(ua)) return 'Linux';
  return null;
}
