# live-trip-planner

A web map that plans a trip with several stops and shows how long each part takes right now by transit, on foot, by Uber or Lyft, and by car with a place to park.

Updated 2026-12-16: first version. Add places by name, street address, Google Maps link or a pasted list. The stops are joined by dim lines. Click a line and it lights up, follows the real streets, and opens every way to go on one clock.

How to run it

```bash
npm install
npm run dev      # opens on http://localhost:5173
npm test         # checks the logic against saved real answers
npm run build    # writes the finished site to dist/
```

What is live and what is not

- Transit: live where the local agency shares it, otherwise the timetable. The page says which one it is.
- Driving: live traffic needs a free TomTom key (no bank card, 20,000 routes a month). Paste it under Settings, it stays in your browser. Without a key the times are for empty roads.
- Uber and Lyft: they do not share live waits with other apps. The page opens either app with both ends filled in, and you set the wait you see there.
- Parking: places, type and whether you pay come from OpenStreetMap. Free spaces and prices are not known, so there is a link to SpotHero.

Publishing: every change on `main` is put online by GitHub Pages through `.github/workflows/publish.yml`.

Data: [Transitous](https://transitous.org/sources/) (transit and walking, for open source and non-commercial use), [FOSSGIS OSRM](https://routing.openstreetmap.de/about.html), [OpenStreetMap](https://www.openstreetmap.org/copyright), [OpenFreeMap](https://openfreemap.org), Valhalla, Photon, Nominatim, Postpass and TomTom.

Updated 2026-12-18: route planning and a built-in traffic key. With three or more stops the page works out the quickest order and offers it, with the time it saves. Each way to go is now one plain line of words. The site can carry its own TomTom key, locked with a password.

```bash
npm run lock-key   # asks for your TomTom key and gives you a password, then writes public/traffic-key.json
```

- The locked key is safe to publish. Only someone with the password can use it, once per device.
- With the key, car and taxi times and the order of the stops are counted with the traffic of the moment.

Updated 2026-12-18: the setup command also changes the password. Run `npm run lock-key` again to give the key that is there a new password, or to put in a different key. A short password is taken too, four letters or digits at least, but it only keeps out people who are passing by. The locked key is public and nothing counts wrong tries, so a computer can try every short password. To slow that down a short password is stirred much longer, and unlocking with it takes a few seconds.
