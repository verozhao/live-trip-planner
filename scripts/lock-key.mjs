// Puts your TomTom key into the site, locked with a password.
//
//   npm run lock-key
//
// The key and the password are typed here, on your own computer, and nowhere else. What gets written to
// public/traffic-key.json is the locked key. That file is safe to publish: without the password it is noise.

import { writeFile } from 'node:fs/promises'
import { stdin, stdout, exit } from 'node:process'
import { lock, newCode, unlock } from '../src/lib/lock.ts'
import { routeUrl, totalUrl } from '../src/services/tomtom.ts'

const say = (text = '') => stdout.write(`${text}\n`)

/** Typed text that came in before it was asked for, as happens when answers are piped in. */
let waiting = ''

/** Asks one question. What is typed for a hidden question does not show on the screen. */
function ask(question, hidden = false) {
  return new Promise((done) => {
    stdout.write(question)
    stdin.setEncoding('utf8')
    let text = ''
    const finish = () => {
      stdin.off('data', read)
      stdin.off('end', finish)
      if (stdin.isTTY) stdin.setRawMode(false)
      stdin.pause()
      say()
      done(text.trim())
    }
    const read = (chunk) => {
      // Some terminals wrap pasted text in marks. They are not part of what was pasted.
      const chars = [...chunk.replace(/\x1b\[[0-9;]*~/g, '')]
      for (const [i, char] of chars.entries()) {
        if (char === '\u0003') {
          if (stdin.isTTY) stdin.setRawMode(false)
          say()
          exit(130)
        } else if (char === '\r' || char === '\n') {
          waiting = chars.slice(i + 1).join('').replace(/^\n/, '')
          return finish()
        } else if (char === '\u007f' || char === '\b') {
          if (text && !hidden) stdout.write('\b \b')
          text = text.slice(0, -1)
        } else if (char >= ' ') {
          text += char
          if (!hidden) stdout.write(char)
        }
      }
    }
    if (waiting) {
      const early = waiting
      waiting = ''
      read(early)
      if (text === '' && !waiting && early.includes('\n')) return
      if (early.includes('\n') || early.includes('\r')) return
    }
    if (stdin.isTTY) stdin.setRawMode(true)
    stdin.on('data', read)
    stdin.once('end', finish)
    stdin.resume()
  })
}

const minutes = (seconds) => `${Math.max(1, Math.round(seconds / 60))} min`

/** Sends the same requests as the site and says in plain words what came back. */
async function check(key) {
  const a = { lat: 40.4433, lon: -79.9436 }
  const b = { lat: 40.4406, lon: -79.9959 }
  const c = { lat: 40.4484, lon: -80.0024 }
  // The site's own address goes along, in case the key was limited to that website at TomTom.
  const from = process.env.SITE ?? ''
  const get = (url) => fetch(url, from ? { headers: { Referer: from, Origin: new URL(from).origin } } : undefined)

  const one = await get(routeUrl(a, b, key))
  if (one.status === 403 || one.status === 401) {
    return { ok: false, why: 'TomTom did not accept this key. Check that all of it was copied.' }
  }
  if (one.status === 429) return { ok: false, why: 'This key has used up its free requests for now. Try again later.' }
  if (!one.ok) return { ok: false, why: `TomTom answered with error ${one.status}: ${(await one.text()).slice(0, 300)}` }

  const notes = []
  const route = (await one.json()).routes?.[0]
  const s = route?.summary ?? {}
  if (!Number.isFinite(s.travelTimeInSeconds)) notes.push('no travel time in the answer')
  if (!Number.isFinite(s.noTrafficTravelTimeInSeconds)) notes.push('no time for an empty road in the answer')
  if (!Number.isFinite(s.historicTrafficTravelTimeInSeconds)) notes.push('no usual time in the answer')
  if (!(route?.legs?.[0]?.points?.length > 1)) notes.push('no line of the route in the answer')
  if (!Array.isArray(route?.guidance?.instructions)) notes.push('no turns in the answer')
  if (Number.isFinite(s.travelTimeInSeconds)) {
    say(`  A test drive across Pittsburgh: ${minutes(s.travelTimeInSeconds)} in the traffic right now` +
      (Number.isFinite(s.noTrafficTravelTimeInSeconds) ? `, ${minutes(s.noTrafficTravelTimeInSeconds)} on an empty road.` : '.'))
  }

  const many = await get(totalUrl([a, b, c], key))
  if (!many.ok) notes.push(`the request that compares orders got error ${many.status}: ${(await many.text()).slice(0, 200)}`)
  else {
    const total = (await many.json()).routes?.[0]?.summary?.travelTimeInSeconds
    if (Number.isFinite(total)) say(`  A test trip with three stops: ${minutes(total)}.`)
    else notes.push('no total time in the answer for a trip with several stops')
  }
  return { ok: true, notes }
}

say()
say('This puts your TomTom key into the site, locked with a password.')
say('A key is free and needs no bank card. How to get one: https://docs.tomtom.com/how-to-get-tomtom-api-key')
say()

const key = await ask('Paste your TomTom key here (it will not show), then press Enter: ', true)
if (key.length < 16 || /\s/.test(key)) {
  say('That does not look like a key. Nothing was changed.')
  exit(1)
}

say('Checking the key with TomTom.')
let result
try {
  result = await check(key)
} catch {
  say('Could not reach TomTom. Check your connection and run this again. Nothing was changed.')
  exit(1)
}
if (!result.ok) {
  say(result.why)
  say('Nothing was changed.')
  exit(1)
}
if (result.notes.length) {
  say('The key works, but TomTom answered differently than the site expects:')
  for (const note of result.notes) say(`  - ${note}`)
  say('Please tell Claude these lines. The key is locked anyway, so it is ready once the site is fixed.')
} else {
  say('The key works, and TomTom answers the way the site expects.')
}
say()

let password = ''
let form = 'code'
for (;;) {
  const own = await ask('Press Enter to get a strong password. Or type your own, 12 letters or more (it will not show): ', true)
  if (!own) {
    password = newCode()
    break
  }
  if (own.length < 12) {
    say('That is too short. A short password can be guessed, because the locked key is public.')
    continue
  }
  if ((await ask('Type it once more: ', true)) !== own) {
    say('The two were not the same.')
    continue
  }
  password = own
  form = 'text'
  break
}

const locked = await lock(key, password, form)
if ((await unlock(locked, password)) !== key) {
  say('Something went wrong while locking. Nothing was changed.')
  exit(1)
}
await writeFile(new URL('../public/traffic-key.json', import.meta.url), `${JSON.stringify(locked, null, 2)}\n`)

say()
say('Done. The locked key is in public/traffic-key.json.')
if (form === 'code') {
  say()
  say(`  Your password:   ${password}`)
  say()
  say('Write it down now. It is shown only this once and is not saved anywhere.')
}
say('On each of your devices, open the site, choose "Unlock live traffic" and type the password once.')
say('The last step is to publish the site again. Tell Claude that this is done.')
say()
