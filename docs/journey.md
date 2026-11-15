# How we got here

In 2010, Remy Example, Tess Example and I spent eleven weeks travelling around
Europe, from 20 March to 5 June. Along the way I ran a small Rails app,
_wherewasi_, on Heroku. It logged where we were, through check-ins from our
phones, and what we posted to Twitter. Most of the photos we took are now in
my Immich library.

This app rebuilds that trip so we can relive it: scroll through the photos
and notes in order, and see where we were on a map at each moment. These
notes cover what it's built from, the decisions we made along the way, and
what's still rough. `goals.md` covers where it's headed.

## What it's built from

- **The original app's database.** I restored this from a Heroku `pg_dump`
  and imported it with `npm run import:legacy`. It holds track points
  (check-ins from our phones, some with an accuracy) and notes (mostly
  tweets, with a tweet ID, plus some posts made in the app). The old tables
  are kept as `legacy_*`, and the core tables (`track_points`, `notes`,
  `people`) don't depend on them. The dump's `users` table holds emails and
  password hashes. We don't import or read it.
- **Immich,** reached over the tailnet. `npm run sync:photos` copies each
  photo's time, location, size, thumbhash and who is in it into SQLite. The
  server also syncs on start and then hourly, so that faces tagged in Immich
  later show up without running anything. Thumbnails, previews, faces and
  videos are proxied through the app, so that the browser never needs
  Immich's API key.
- **GeoNames.** Its list of towns of 1,000 or more people is downloaded on
  first start and cached. It names each day's places.
- **A trip config,** kept outside the repo, which gives the trip its name and
  window, maps the old app's users to names as Immich knows them, and lists
  points to leave out (such as testing the app before we left).

## Where we were

Most of the work went into answering "where was each of us at this moment?"
That's harder than it sounds. Only about 120 of the 5,600 photos have GPS,
the phones checked in irregularly, and we didn't always travel together.

- **Fixes** are the precise locations we have: track points with good
  accuracy, plus geotagged photos. They're pooled into one track for the
  group, after dropping two kinds of noise: stale fixes and spikes. A
  stale fix is a phone reporting the same old position again. A spike is
  a short detour far off the track at an implausible speed.
- **Each of us is placed separately,** from our own fixes, and from the
  photos we're pictured in (a "sighting"). On 1 April, for example, I was in
  London while Remy, Tess and Sasha were on the way to Oxford. We can't
  tell who took a photo from the camera, since we shared cameras and two of
  us had the same phone.
- **People close together share a pin,** placed with whoever's fixes most
  closely surround the moment. At first the pin sat at the average of
  everyone's position. However, if someone is only seen in a couple of
  photos, their position in between is a straight line from one to the
  next. On a walk around a loop, that line cuts across the middle, and the
  average dragged the pin off the path.
- **If we can't place someone,** the app assumes they're with the group,
  as long as there's only one group. Otherwise it lists them as
  "somewhere".
- **Time zones** come from where the group was, and each day is a local date
  that only moves forward, so that crossing into an earlier zone after
  midnight doesn't split a day in two.

## What the app does

- A gallery grouped by day, with the current photo or note large above it.
  Each day's header gives its places, distance, flights and counts. You can
  scroll through pauses spent travelling, which moves the map along the
  track.
- A map that frames whoever the current item is about, with face pins that
  glide along the track, and the notes around the moment as speech bubbles.
  Clicking anywhere goes to photos taken near there.
- A timeline of the whole trip, with the countries and day numbers beneath
  it. Hovering it opens a zoomed-in view of the 11 days around the pointer,
  with each day's city and its photos by the hour.
- A face filter, for photos of any or all of the people picked.
- Arrow keys step through the items, permalinks follow the current item,
  tweets link back to Twitter, and photos link to Immich.
- A first go at a phone layout, which needs trying on a phone.

## Fixing the photos themselves

Some problems are in the photos, not the app: duplicates from importing the
same photos more than once, a Panasonic LX3 whose clock was wrong, and
photos without locations. The app works around a few of these for now (a
clock offset per camera, and taking a duplicate's location from its copy).
The proper fix is to correct Immich itself. For that, there's tooling on a
separate line of work that snapshots what it will change, applies it, and
can revert it (`npm run immich:snapshot`, `immich:apply`, `immich:revert`).
It's waiting for my Google Takeout import and Immich's job queue to finish.

## How it's built

- SvelteKit with Svelte 5 runes, TypeScript and `node:sqlite`. MapLibre with
  OpenFreeMap's tiles.
- A Nix flake gives the dev shell, the package and, on Linux, a container
  image. Deploying it to the homelab is still to do.
- Commits are small and each one explains why, since the history is where
  most of the reasoning lives. `BACKLOG.md`, next to the repo, tracks what's
  next.
- I built much of this with Claude, often while I was away from the
  keyboard. A second agent reviewed each change cold before it was
  committed.

## Known gaps

- The last two days are placed in Prague, since we don't have any fixes
  from Incheon or Brisbane on the way home.
- The camera can move back and forth when scrolling through notes from
  people who were apart.
- A video in the current item keeps playing when the full-screen view opens.
- Most photos only have a location because the app infers one at display
  time. Writing confident inferences back to Immich is part of the curation
  work.
