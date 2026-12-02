import { timingSafeEqual } from 'node:crypto'

/** Verify one Desktop cookie; ambiguous duplicates are rejected. */
export function acceptsDesktopCookie(cookie: string | readonly string[] | null | undefined, secret: string): boolean {
  if (typeof cookie !== 'string') return false
  let value: string | undefined
  for (const part of cookie.split(';')) {
    const equals = part.indexOf('=')
    if (equals < 0 || part.slice(0, equals).trim() !== 'dsh-desktop-session') continue
    if (value !== undefined) return false
    value = part.slice(equals + 1).trim()
  }
  if (value === undefined || !/^[A-Za-z0-9_-]{43}$/u.test(value)) return false
  const actual = Buffer.from(value, 'ascii')
  const expected = Buffer.from(secret, 'ascii')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
