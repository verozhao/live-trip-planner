import type { LngLat } from '../lib/types'

/**
 * Where the map starts before anyone has typed anything. Guessed from the time zone of the device, so there is
 * no need to ask for a location or to look anything up.
 */
const BY_ZONE: Record<string, LngLat> = {
  'America/New_York': [-73.9838, 40.7466],
  'America/Detroit': [-83.0466, 42.3316],
  'America/Toronto': [-79.3832, 43.6487],
  'America/Chicago': [-87.6278, 41.8822],
  'America/Denver': [-104.9903, 39.7439],
  'America/Phoenix': [-112.0738, 33.4483],
  'America/Los_Angeles': [-122.4064, 37.7873],
  'America/Vancouver': [-123.1171, 49.2837],
  'America/Mexico_City': [-99.1532, 19.4286],
  'America/Sao_Paulo': [-46.6559, -23.5631],
  'Europe/London': [-0.1181, 51.5102],
  'Europe/Paris': [2.3412, 48.8592],
  'Europe/Berlin': [13.3989, 52.5213],
  'Europe/Madrid': [-3.7035, 40.4179],
  'Europe/Rome': [12.4823, 41.8957],
  'Europe/Amsterdam': [4.8945, 52.3731],
  'Asia/Shanghai': [121.4903, 31.2397],
  'Asia/Hong_Kong': [114.1652, 22.2819],
  'Asia/Taipei': [121.5171, 25.0461],
  'Asia/Tokyo': [139.7638, 35.6796],
  'Asia/Seoul': [126.9816, 37.5675],
  'Asia/Singapore': [103.8519, 1.2868],
  'Asia/Kolkata': [72.8351, 18.9402],
  'Australia/Sydney': [151.2082, -33.8652],
}

export function startingCity(zone = Intl.DateTimeFormat().resolvedOptions().timeZone): LngLat {
  return BY_ZONE[zone] ?? BY_ZONE['America/New_York']
}
