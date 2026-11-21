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

| Variable            | Purpose                                                  |
| ------------------- | -------------------------------------------------------- |
| `DATABASE_PATH`     | SQLite database file, created and migrated on first use. |
| `TRIP_CONFIG`       | The trip's JSON config. See `trip.example.json`.         |
| `LEGACY_DUMP`       | The Heroku `pg_dump` of the original app's database.     |
| `IMMICH_URL`        | The Immich server, e.g. `https://photos.example.ts.net`. |
| `IMMICH_API_KEY`    | An Immich API key. See below for the permissions.        |
| `MEDIA_CACHE_DIR`   | Where to cache thumbnails from Immich. Optional.         |
| `CURATION_DIR`      | Where the curation scripts keep snapshots and journals.  |
| `LEGACY_PHOTOS_DIR` | The old app's uploaded photos, with `uploads/` inside.   |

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

## Curating Immich

Before the app can rely on Immich, some photos' metadata needs fixing in
Immich itself, such as times from a camera whose clock was on the wrong
timezone. Every fix goes through the same steps, so that each one can be
reviewed beforehand and undone afterwards.

```sh
npm run immich:snapshot               # save every asset in the trip's window
npm run immich:apply -- plan.json     # dry run: report what would change
npm run immich:apply -- plan.json --write
npm run immich:revert -- journal.jsonl --write
```

A plan lists each asset's current values and the values to set. When you
apply it, `immich:apply` checks each asset first and skips any whose values have
changed since the plan was made. Each applied change is appended to a journal
in `CURATION_DIR`, which `immich:revert` can play back in reverse.

Immich's update API types its fields as non-nullable. As such, `immich:revert`
sets aside a change from an empty value (such as no timezone) and lists it. To
undo one of those, look up the original value in the snapshot.

Snapshots need an API key with `asset.read`. Applying and reverting also need
`asset.update`.

### Duplicates

Immich groups photos it thinks are duplicates, and suggests which one to keep.
It usually picks the largest file. For the trip, that's mostly right, since the
other copies are smaller re-saves and exports. However, sometimes a later
re-save is larger than the camera's original. So, the plan prefers the
original, which is the file whose modify date is still the day it was taken.

```sh
npm run immich:plan-duplicates                         # writes a plan, lists what it set aside
npm run immich:plan-duplicates -- 2010-03-01 2010-07-01  # only photos taken in that range
npm run immich:resolve-duplicates -- plan.json         # dry run
npm run immich:resolve-duplicates -- plan.json --write
npm run immich:restore-duplicates -- journal.jsonl --write
```

The plan covers the whole library, or only the groups whose every photo was
taken in the range you give. Given one date, it covers the photos taken from
then on. It sets aside any group it can't decide safely,
with a link to each photo, for you to resolve in Immich by hand. For example:

- a RAW and a JPEG that the camera saved together;
- similar shots, such as burst frames, which Immich groups because they look
  alike. The plan only treats a group as copies of one shot if its files are
  identical, or if every photo has the same camera's file name and their
  times are whole timezones apart, up to 26 hours;
- a copy with more pixels than the one it would keep;
- a copy with a different location, since Immich only copies a location
  across when every copy agrees;
- a copy tagged with someone the kept photo isn't, since Immich doesn't move
  faces across;
- a group where Immich's suggestion is unclear, or isn't the largest file
  when none of them is the original.

When Immich resolves a group, it trashes the other copies, or deletes them if
the trash is turned off. It also copies their albums, favourites, ratings,
descriptions and tags onto the kept photo. Restoring from the journal brings
the copies back out of the trash, as long as the trash hasn't been emptied
since. However, the kept photo keeps what was copied onto it.

Planning needs an API key with `asset.read` and `duplicate.read`. Resolving
also needs `duplicate.delete` and `asset.delete`, and restoring needs
`asset.delete`.

### Duplicates with dates far apart

The duplicates plan sets aside a group whose dates are further apart than a
timezone can explain. Most of these groups are still copies of one photo. If
a copy doesn't have the camera's date, Immich falls back to the file's date,
which can be years later, when the copy was exported or uploaded. Since a
copy can't be older than the photo, the earliest date is usually right.

```sh
npm run immich:plan-date-gaps                         # writes two plans, lists what it set aside
npm run immich:apply -- date-gaps-…-dates.json --write
npm run immich:resolve-duplicates -- date-gaps-…-duplicates.json --write
```

The first plan gives the photo being kept the date and zone of its earliest
copy. The second resolves the group. Please apply the first before the
second, since resolving the group trashes the copy whose date it needs.

The photo kept is chosen as for the duplicates plan. The plan also sets
aside a group for the same reasons, apart from the check for different
shots. In its place, it sets aside a group:

- whose earliest date looks like a camera's default, such as 1 January, or
  is before 1995;
- whose copies have different aspect ratios, or come from different
  cameras, since they're probably different photos.

As with a camera's clock, `immich:revert` can't undo a date given to a photo
that had no zone before.

### A partner's copies

Partner sharing in Google Photos can copy a partner's photos into your own
library. If the partner has their own copy in Immich, you see both. Since
Immich only looks for duplicates within one person's library, it doesn't
group them. The plan only sees the partner's photos if their partner
sharing shows them in your timeline.

```sh
npm run immich:plan-partner-copies                    # writes a plan, lists what it set aside
npm run immich:trash-copies -- plan.json              # dry run
npm run immich:trash-copies -- plan.json --write
npm run immich:restore-copies -- journal.jsonl --write
```

The plan covers each photo in the trip that is the same file as one a
partner has. Running it adds the partner's copy to each of your albums
that has yours, then trashes yours. If Immich won't add the partner's copy
to one of those albums, yours is kept. The partner's copy then stays in
the albums it was added to, alongside yours, until you restore from the
journal. The plan sets aside any copy of yours that has something the
partner's lacks, such as a named face, a favourite, a description, a
rating, a different time or location, an edit, a live photo or tags.

As with duplicates, Immich deletes your copies outright if the trash is
turned off. Restoring brings them back out of the trash, and takes the
partner's copies back out of the albums they were added to. If the trash
has been emptied since, restoring would leave those albums with neither
copy.

Planning needs an API key with `asset.read`, `album.read` and `user.read`.
Trashing also needs `albumAsset.create` and `asset.delete`, and restoring
needs `asset.delete` and `albumAsset.delete`.

### Copies Immich missed

Immich doesn't match every copy as a duplicate. The app matches more of
them, by the camera's file name and a time that differs by a whole
timezone (see `duplicateGroups`). This plan uses the app's matching, and
trashes the same way as for a partner's copies.

```sh
npm run immich:plan-missed-copies                     # writes a plan, lists what it set aside
npm run immich:trash-copies -- plan.json              # dry run
npm run immich:trash-copies -- plan.json --write
npm run immich:restore-copies -- journal.jsonl --write
```

It only trashes your own copies, which are the files modified more than a
day after they were taken. If Immich hasn't read a file's dates yet, the
plan leaves it alone. Each copy is replaced with the camera's original of
the same name, preferring one of the same file type, which may be yours or
a partner's. The plan sets aside the same things as for a partner's
copies, with two differences:

- It doesn't compare times, since a copy that lost its timezone is
  expected to be hours out. It only compares locations if the copy has
  one.
- It also sets aside a copy without exactly one original of its name and
  type, or where Immich doesn't know the size of both.

### A camera's clock

A camera that doesn't record a timezone writes its clock's time, which
Immich reads as UTC. If that clock was on another timezone, every photo is
off by the same number of hours.

```sh
npm run immich:plan-camera-clock -- DMC-LX3 10        # its clock was 10 hours ahead of UTC
npm run immich:apply -- plan.json --write
```

The plan corrects that camera's photos in your library, giving each the
time and timezone where it was taken. It finds where each photo was taken
from the trip's track in the database, so sync it first. It leaves alone
any photo that has a timezone. To correct a partner's photos, run it with
their API key.

Since the photos had no timezone before, `immich:revert` can't undo the
plan (see above). The plan keeps each photo's original time.

Planning needs an API key with `asset.read` and `user.read`. Applying also
needs `asset.update`.

### Times across the library

Outside the trip, a camera's clock could be on any zone: where you lived,
somewhere you'd been, or whatever a Canon was set to. Immich, and copies
that came back from Google, often guessed wrong. This plan works out each
photo's moment and zone from what its file says, such as its GPS time or a
Canon's zone setting, which Immich's API doesn't expose.

So, first read the files with exiftool. The paths it writes need to match
Immich's, so run it where the library is at the same path as it is for
Immich, such as in a container with the library mounted at `/data/library`:

```sh
exiftool -csv -r -n -ext jpg -ext jpeg -ext heic \
  -Model -DateTimeOriginal -OffsetTimeOriginal -GPSDateTime -GPSLatitude \
  -GPSLongitude -TimeZone -DaylightSavings /data/library > library-times.csv
```

Then write a config with where you lived, and anything you remember about a
camera's clock, by its model:

```json
{
	"since": "2005-07-01",
	"homes": [
		{ "from": "2005-07-01", "zone": "Europe/London" },
		{ "from": "2011-03-01", "zone": "America/Toronto" }
	],
	"clocks": [
		{ "model": "DMC-LX3", "from": "2010-03-20", "to": "2010-06-06", "offsetHours": 10 },
		{ "model": "FinePix E500", "from": "2005-07-01", "to": "2006-01-01", "zone": "Europe/Paris" }
	]
}
```

```sh
npm run immich:plan-library-times -- library-times.csv library-times.json
npm run immich:apply -- plan.json --write
```

For each photo, the planner takes the strongest clue about its camera's
clock:

1. the offset the camera wrote, its GPS time, or for a phone, where it was
   taken, since a phone sets its clock from the network;
2. the clock as you remember it, from the config;
3. the zone the camera was set to, if the model's photos with a GPS time
   show how to read it;
4. the same model's clock, where measurements on either side agree and are
   under 180 days apart, or where a single measurement is within 30 days;
5. otherwise, the time where you lived.

Since a phone's clock follows it around, the planner doesn't fill one in
from its neighbours. Nor does it for photos without a model, which could be
from any camera.

The zone comes from where the photo was taken, or else the nearest photo
within 12 hours that has a location. Without either, the planner keeps the
zone Immich has, or failing that, uses home.

The planner sets aside a photo on home time if it, or another photo taken
within 12 hours, was somewhere else. It also sets aside a photo between two
measurements that disagree, since the clock changed in between. Finally, it
sets aside a photo that would move by more than a day, since its camera's
date may be wrong. It leaves alone photos from before `since`, other
people's, and videos.

Some files don't have a date at all, such as a Pixel's bursts, or copies
from an app that stripped the date. Immich then takes the time from the
file itself, such as when it was copied. It may still have the right moment
or the right local time, but often with the wrong zone. When the file's name
holds the time the photo was taken, as a phone's often does, the planner
uses the name to tell which of the two to keep. It uses the name only as a
check, since a burst's name gives the time the burst started rather than
each frame's. The zone comes from the same places as above, except that it
falls back to home rather than Immich's zone, since that's the part most
likely to be wrong. The planner sets aside a photo whose name matches
neither.

Planning needs an API key with `asset.read` and `user.read`. Applying also
needs `asset.update`.

## Uploading the old app's photos

Some photos only survive in the old app, which kept them on S3. Since they
lost their EXIF on the way in, the only time and place we have for each is
what the phone sent with the post. That might be a while after the photo was
taken.

```sh
npm run stage:legacy-photos
set -a; . ./.env; set +a
immich-go upload from-folder --server "$IMMICH_URL" --api-key "$IMMICH_API_KEY" \
  --tag wherewasi/legacy --session-tag --pause-immich-jobs=false --dry-run \
  "$CURATION_DIR/legacy-photos"
```

The staging script copies each photo into `CURATION_DIR/legacy-photos` with
an XMP sidecar, which gives Immich its time, location and a description. The
description holds the post's text, who posted it and where it came from. The
sidecar leaves out any location the app doesn't trust, such as one that's too
coarse, stale or a spike. Once the dry run looks right, run it again without
`--dry-run`.

To undo the upload, delete the assets tagged `wherewasi/legacy` in Immich and
empty the trash. Otherwise, Immich rejects the same files as duplicates if you
upload them again. Then remove that tag and the `{immich-go}` session tag.

The upload needs an API key that can also upload assets and create and apply
tags.

## Running it

Each push to `main` publishes the container image to
`ghcr.io/<owner>/<repo>`, tagged `latest` and with the commit, for both
amd64 and arm64. GitHub may make the package private when it's first pushed.
If so, make it public in the package's settings, or give the host a token to
pull it with. `nix build .#image` builds the same image locally.

The server needs `DATABASE_PATH`, `IMMICH_URL` and `IMMICH_API_KEY`. Paths
should be absolute, and the database belongs on a volume. Two more are
optional:

- `TRIP_CONFIG` points at the trip file, mounted into the container. Without
  it, the server doesn't sync from Immich on its own.
- `MEDIA_CACHE_DIR` belongs on a volume too. It also keeps the list of place
  names from download.geonames.org. Without it, the server downloads the list
  again each time it starts.

The server listens on `PORT` (3000 by default). Behind a proxy, set `ORIGIN`
to the address people reach it at, such as `https://wherewasi.example.ts.net`,
so that SvelteKit knows its public URL.

The image doesn't include `pg_restore`. So, run the import where the dump is.
Then copy the database across. From then on, the server keeps it up to date
from Immich.
