/**
 * Locks a secret with a password, so that it can sit in a public place. Used for the built-in traffic key:
 * the site is public, and without this anyone could read the key out of it.
 *
 * Nothing is imported here, because the setup script on the owner's computer runs this same file.
 */
export interface Locked {
  v: 1
  /**
   * 'code' for one of the generated passwords. Those may be typed with or without dashes and capitals.
   * 'text' for a password the owner made up, which has to be typed exactly.
   */
  form: 'code' | 'text'
  /** How often the password is stirred. More makes guessing slower. */
  iterations: number
  salt: string
  iv: string
  data: string
}

/** Letters and digits that cannot be mixed up when read or typed: no i, l, o, 0 or 1. */
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'
const STIRS = 600000
/**
 * The most stirs a locked key may ask for. The setup command uses this many for a short password, because nothing
 * counts wrong tries: all that slows down someone trying every short password is the time one try takes.
 */
export const MOST_STIRS = 5000000

const toText = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const toBytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/** A new password like "k7fm2-qp9wt-dh4vn". There are about 2 with 22 zeros of them, far too many to try. */
export function newCode(): string {
  let code = ''
  while (code.length < 15) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      // Bytes from 248 up are skipped, so that every letter is equally likely.
      if (byte < 248 && code.length < 15) code += ALPHABET[byte % 31]
    }
  }
  return `${code.slice(0, 5)}-${code.slice(5, 10)}-${code.slice(10)}`
}

const tidy = (password: string, form: Locked['form']) =>
  form === 'code' ? password.toLowerCase().replace(/[^a-z0-9]/g, '') : password.normalize('NFKC')

async function keyFrom(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function lock(secret: string, password: string, form: Locked['form'], iterations: number = STIRS): Promise<Locked> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await keyFrom(tidy(password, form), salt, iterations)
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(secret))
  return { v: 1, form, iterations, salt: toText(salt), iv: toText(iv), data: toText(new Uint8Array(data)) }
}

/** The secret, or null when the password is wrong. A wrong password cannot produce a wrong secret. */
export async function unlock(locked: Locked, password: string): Promise<string | null> {
  try {
    const key = await keyFrom(tidy(password, locked.form), toBytes(locked.salt), locked.iterations)
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: toBytes(locked.iv) as BufferSource }, key, toBytes(locked.data) as BufferSource)
    return new TextDecoder().decode(data)
  } catch {
    return null
  }
}

export function isLocked(value: unknown): value is Locked {
  const l = value as Locked | null
  return (
    !!l &&
    typeof l === 'object' &&
    l.v === 1 &&
    (l.form === 'code' || l.form === 'text') &&
    Number.isInteger(l.iterations) &&
    l.iterations >= 100000 &&
    l.iterations <= MOST_STIRS &&
    [l.salt, l.iv, l.data].every((t) => typeof t === 'string' && t.length > 0 && t.length < 2000)
  )
}
