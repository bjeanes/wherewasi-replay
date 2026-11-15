# Goals

## Now: relive the 2010 Eurotrip

The point is for Remy, Tess and me (and the friends who joined us along
the way) to go back through the trip together: what we saw, where we were
and what we said at the time. That means:

- every photo and note in order, each placed where it happened;
- the map telling the story of the journey as we scroll through it;
- being able to find a moment by when, where or who;
- working on our phones as well as a laptop;
- running on the homelab, so the others can reach it.

Accuracy matters more than polish. Since a pin in the wrong city undermines
everything else, the location model has had the most care. When the photos
themselves are wrong, the fix belongs in Immich, so that the library is
right for everything else that reads it too.

## Next: fix the photos

Once my Google Takeout import and Immich's jobs finish, the curation work
comes next:

- resolve duplicates, but only for groups wholly inside the trip's window;
- fix the LX3's clock in Immich, then drop the app's clock offsets;
- upload the 221 photos that only survive from the old app;
- write confident inferred locations back to the photos without GPS;
- build an album of the trip in Immich.

Each change is snapshotted before it's applied and can be reverted.

## After that: other trips

I'd like this to work for other holidays I've taken, not just this one. We
built in a lot of assumptions from the Eurotrip that won't hold elsewhere.

### What's specific to this trip today

- **The old app's data.** Track points and notes come only from the
  wherewasi dump. Other trips will have other sources: Google's location
  history, GPX files, or the photos' own GPS. Importing should go through a
  common shape (fixes, notes and people) with one importer per source.
- **One trip per database and deployment.** Several trips would need either
  a trip on each table or a database per trip, and a way to pick one.
- **Who travelled.** The people and their colours come from this trip.
  Another trip has different people, some of whom may only appear in
  photos.
- **Tuning.** Thresholds such as how far apart people can be before they
  get separate pins (30 km), what counts as a flight, and how long a pause
  is worth scrolling through were tuned on this trip's data.

### The road trip

One trip was an 8 to 9 day road trip, with a camera mounted on the car
taking a geotagged photo every few seconds. That changes things a lot:

- **Volume.** At one photo every 3 seconds for 10 hours a day, that's
  around 12,000 photos a day, or about 100,000 for the trip, against 5,600
  for the whole Eurotrip. The page currently sends every photo to the
  browser at once. The gallery would also be a wall of near-identical road.
  It would need paging or sampling on the server, and a different way to
  show the car camera.
- **A different kind of photo.** The car camera's photos are closer to a
  track than to snapshots. They'd make an excellent location source, far
  denser than anything the Eurotrip had. However, they probably belong in
  their own view, such as a time-lapse playing alongside the map, rather
  than mixed in with the photos we took by hand. Telling them apart could
  go by camera model, or by which Immich album or folder they're in.
- **Location stops being the hard part.** With a fix every few seconds,
  most of the inference built for the Eurotrip (sightings, splitting the
  group, guessing between sparse fixes) matters much less. The interesting
  questions become what to show: stops, scenery, speed, and the photos
  taken by hand at each stop.
- **The timeline at the scale of hours.** On a road trip, a day is mostly
  driving. The zoomed-in timeline may need to go down to minutes.

### What applies to any trip

- The moment as the one thing every view follows.
- Placing each person separately, and only showing a pin where we have
  reason to believe it.
- GeoNames for naming places, which already works anywhere.
- Correcting the source photos in Immich rather than working around them.
- Small, explained commits, and a backlog that keeps requests from jumping
  the queue.
