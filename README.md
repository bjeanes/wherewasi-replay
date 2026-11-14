# Where Was I

A way for a few friends to re-live a trip, built from what an old app of mine
recorded along the way and the photos we took.

## Development

The flake's dev shell has everything needed. With direnv it loads on `cd`;
otherwise, run `nix develop`.

```sh
npm install
npm test
npm run dev
```

## Configuration

Settings come from the environment, or from a `.env` file in the repo root.

| Variable          | Purpose                                                  |
| ----------------- | -------------------------------------------------------- |
| `DATABASE_PATH`   | SQLite database file, created and migrated on first use. |
| `TRIP_CONFIG`     | The trip's JSON config. See `trip.example.json`.         |
| `LEGACY_DUMP`     | The Heroku `pg_dump` of the original app's database.     |
| `IMMICH_URL`      | The Immich server, e.g. `https://photos.example.ts.net`. |
| `IMMICH_API_KEY`  | An Immich API key. See below for the permissions.        |
| `MEDIA_CACHE_DIR` | Where to cache thumbnails from Immich. Optional.         |

The trip config gives the trip a name and the window it covers. For the old
app's data, it maps each user ID to that person's full name, as Immich knows
them, and lists any points to leave out, such as posts made while testing the
app. Since the config is specific to one trip, keep it outside the repo.

## Importing

```sh
npm run import:legacy
```

The import reads the old app's `points` table from `LEGACY_DUMP`, using the
trip config at `TRIP_CONFIG`. Each point becomes a track point, linked to the
person whose account recorded it. Each message or tweet also becomes a note,
located at that point. Since some tweets were geotagged with a stale location,
every tweet's track point gets a coarse accuracy.

The `legacy_*` tables hold what ties these rows to the old app, such as the
kind of point, the tweet ID and whether it had a photo. You can drop them once
they're no longer useful. You can also run the import again. It updates the
rows it wrote before in place, and leaves alone any you've deleted in the app.
The import never reads the dump's `users` table, which holds email addresses
and password hashes.

## Syncing photos

```sh
npm run sync:photos
```

The sync copies the metadata of the trip's photos from Immich, along with who
is pictured in each. Anyone named in Immich who appears in the trip's photos
gets a person here. The photos themselves stay in Immich. You can run the sync as often as you like, for
instance after adding photos or naming faces in Immich. It doesn't change
anything in Immich.

The app serves thumbnails and previews itself, so that visitors never need
access to Immich, and it only serves photos from the trip. If `MEDIA_CACHE_DIR`
is set, the app keeps a copy of each one there. It leaves expiring them to
whatever manages that directory.

The sync and the app need an API key with `asset.read`, `asset.view` and
`person.read`.
