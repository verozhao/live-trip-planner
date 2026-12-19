import { describe, expect, it } from 'vitest'
import { MOST_STIRS, isLocked, lock, newCode, unlock } from './lock'

// Far fewer stirs than the real thing, so the tests are quick. The real number is checked once below.
const QUICK = 100000

describe('locking the built-in key', () => {
  it('gives the secret back with the right password only', async () => {
    const locked = await lock('my-traffic-key-123', 'correct horse battery', 'text', QUICK)
    expect(await unlock(locked, 'correct horse battery')).toBe('my-traffic-key-123')
    expect(await unlock(locked, 'correct horse batterx')).toBeNull()
    expect(await unlock(locked, '')).toBeNull()
  })

  it('does not show the secret in what is published', async () => {
    const locked = await lock('my-traffic-key-123', 'a password', 'text', QUICK)
    expect(isLocked(locked)).toBe(true)
    expect(JSON.stringify(locked)).not.toContain('my-traffic-key')
    // The same secret and password never lock to the same thing twice.
    const again = await lock('my-traffic-key-123', 'a password', 'text', QUICK)
    expect(again.data).not.toBe(locked.data)
  })

  it('notices when the locked key was changed', async () => {
    const locked = await lock('my-traffic-key-123', 'a password', 'text', QUICK)
    const flipped = locked.data.slice(0, -4) + (locked.data.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA')
    expect(await unlock({ ...locked, data: flipped }, 'a password')).toBeNull()
  })

  it('makes passwords that are easy to type and forgiving to enter', async () => {
    const code = newCode()
    expect(code).toMatch(/^[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}-[a-hjkmnp-z2-9]{5}$/)
    expect(newCode()).not.toBe(code)
    const locked = await lock('key', code, 'code', QUICK)
    expect(await unlock(locked, code.toUpperCase().replace(/-/g, ' '))).toBe('key')
    expect(await unlock(locked, ` ${code.replace(/-/g, '')} `)).toBe('key')
    // A made-up password has to be typed exactly.
    const own = await lock('key', 'Blue Door 42', 'text', QUICK)
    expect(await unlock(own, 'blue door 42')).toBeNull()
  })

  it('stirs the password 600,000 times unless told otherwise', async () => {
    const locked = await lock('key', 'a password', 'text')
    expect(locked.iterations).toBe(600000)
    expect(await unlock(locked, 'a password')).toBe('key')
  })

  it('takes a short password of digits, and allows the many stirs it gets', async () => {
    const locked = await lock('key', '4821', 'text', QUICK)
    expect(await unlock(locked, '4821')).toBe('key')
    expect(await unlock(locked, '4822')).toBeNull()
    // Digits typed full width, as keyboards for Chinese and Japanese can, are the same digits.
    expect(await unlock(locked, '\uff14\uff18\uff12\uff11')).toBe('key')
    // The setup command asks for the most stirs for a short password. More than that is not a locked key.
    expect(isLocked({ ...locked, iterations: MOST_STIRS })).toBe(true)
    expect(isLocked({ ...locked, iterations: MOST_STIRS + 1 })).toBe(false)
  })

  it('refuses things that are not a locked key', () => {
    expect(isLocked(null)).toBe(false)
    expect(isLocked({ v: 1, form: 'code', iterations: 10, salt: 'a', iv: 'b', data: 'c' })).toBe(false)
    expect(isLocked({ v: 2, form: 'code', iterations: 600000, salt: 'a', iv: 'b', data: 'c' })).toBe(false)
    expect(isLocked('<!doctype html>')).toBe(false)
  })
})
