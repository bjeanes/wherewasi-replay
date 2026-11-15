import { describe, expect, it } from 'vitest';
import {
	boundsAround,
	framingBox,
	groupPositionAt,
	ownPositionAt,
	together,
	whereEveryoneWas,
	segments,
	sightings,
	withoutSpikes
} from './track.ts';
import type { Fix } from './trip.ts';

const hour = 60 * 60 * 1000;
const fix = (
	hours: number,
	longitude: number,
	latitude: number,
	personId: number | null = 1
): Fix => ({
	time: hours * hour,
	longitude,
	latitude,
	personId
});

describe('groupPositionAt', () => {
	it('interpolates between fixes close in time', () => {
		expect(groupPositionAt([fix(0, 0, 50), fix(2, 2, 52)], 1 * hour)).toEqual([1, 51]);
	});

	it('snaps to the nearer fix across a long gap', () => {
		const fixes = [fix(0, 153, -27), fix(12, 126, 37)];
		expect(groupPositionAt(fixes, 2 * hour)).toEqual([153, -27]);
		expect(groupPositionAt(fixes, 10 * hour)).toEqual([126, 37]);
	});

	it('holds at the ends', () => {
		expect(groupPositionAt([fix(1, 0, 50), fix(2, 1, 51)], 0)).toEqual([0, 50]);
	});
});

describe('ownPositionAt', () => {
	it('follows only their own fixes', () => {
		const own = [fix(0, -1.0, 51.6, 2), fix(2, -1.2, 51.8, 2)];
		expect(ownPositionAt(own, 1 * hour)).toEqual([-1.1, 51.7]);
	});

	it("doesn't place someone whose fixes are hours away", () => {
		expect(ownPositionAt([fix(0, -1.55, 53.8, 2)], 7 * hour)).toBeUndefined();
		expect(ownPositionAt([], 0)).toBeUndefined();
	});
});

describe('sightings', () => {
	it('places people by the photos they are in', () => {
		const riNearOxford = fix(0, -1.26, 51.75, 2);
		const sightingsByPerson = sightings(
			[riNearOxford],
			[
				// Tess with Remy, and no GPS: placed where Remy was.
				{ takenAt: 1 * hour, place: null, pictured: [2, 3] },
				// Sasha alone, with GPS.
				{ takenAt: 2 * hour, place: { longitude: -1.25, latitude: 51.76 }, pictured: [4] },
				// Nobody placed, so nothing learnt.
				{ takenAt: 3 * hour, place: null, pictured: [3, 4] }
			]
		);
		expect(sightingsByPerson.get(3)).toEqual([fix(1, -1.26, 51.75, 3)]);
		expect(sightingsByPerson.get(4)).toEqual([fix(2, -1.25, 51.76, 4)]);
		expect(sightingsByPerson.get(2)).toEqual([riNearOxford]);
	});
});

describe('whereEveryoneWas', () => {
	const london: [number, number] = [-0.11, 51.53];
	const nearOxford: [number, number] = [-1.01, 51.51];

	it('puts someone nothing places with everyone else', () => {
		const sighted = new Map([[1, [fix(0, ...london, 1)]]]);
		expect(whereEveryoneWas(sighted, [1, 3], 1 * hour, undefined)).toEqual({
			groups: [{ keys: [1, 3], position: london }],
			somewhere: []
		});
	});

	it('leaves them somewhere when the others are apart', () => {
		const sighted = new Map([
			[1, [fix(0, ...london, 1)]],
			[2, [fix(0, ...nearOxford, 2)]]
		]);
		expect(whereEveryoneWas(sighted, [1, 2, 3], 1 * hour, undefined).somewhere).toEqual([3]);
	});

	it('follows whoever was tracked most closely, not a guess between sightings', () => {
		// Bo's phone goes round a loop while Remy is only seen at either end of it.
		const sighted = new Map([
			[1, [fix(0, -3.0, 54.43, 1), fix(1, -3.02, 54.44, 1), fix(2, -3.0, 54.45, 1)]],
			[2, [fix(0, -3.0, 54.43, 2), fix(2, -3.0, 54.45, 2)]]
		]);
		expect(whereEveryoneWas(sighted, [1, 2], 1 * hour, undefined).groups).toEqual([
			{ keys: [1, 2], position: [-3.02, 54.44] }
		]);
	});

	it("falls back to the party's track when nobody is placed", () => {
		expect(whereEveryoneWas(new Map(), [1, 3], 0, london)).toEqual({
			groups: [{ keys: [1, 3], position: london }],
			somewhere: []
		});
	});
});

describe('together', () => {
	it('shares a pin between people close together, and not with someone far off', () => {
		expect(
			together([
				{ key: 'bo', position: [-0.11, 51.52], gap: 60_000 },
				{ key: 'remy', position: [-1.26, 51.75], gap: 0 },
				{ key: 'tess', position: [-0.13, 51.5], gap: 3_600_000 }
			])
		).toEqual([
			{ keys: ['bo', 'tess'], position: [-0.11, 51.52] },
			{ keys: ['remy'], position: [-1.26, 51.75] }
		]);
	});

	it('puts a shared pin with whoever has fixes closest either side', () => {
		expect(
			together([
				{ key: 'guessed', position: [-0.13, 51.5], gap: 3_600_000 },
				{ key: 'tracked', position: [-0.11, 51.52], gap: 30_000 }
			])
		).toEqual([{ keys: ['guessed', 'tracked'], position: [-0.11, 51.52] }]);
	});

	it("doesn't let a chain of people stretch one pin", () => {
		// Each about 20 km apart along a line, so the ends are 40 km apart.
		const groups = together([
			{ key: 'a', position: [0, 51.5] },
			{ key: 'b', position: [0.29, 51.5] },
			{ key: 'c', position: [0.58, 51.5] }
		]);
		expect(groups.map(({ keys }) => keys)).toEqual([['a', 'b'], ['c']]);
	});
});

describe('segments', () => {
	it('only joins fixes close in time', () => {
		const runs = segments([
			fix(0, 0, 0),
			fix(1, 0.1, 0.1),
			fix(10, 0.5, 0.5),
			fix(20, 0.9, 0.9),
			fix(21, 1, 1)
		]);
		expect(runs).toEqual([
			[
				[0, 0],
				[0.1, 0.1]
			],
			[
				[0.9, 0.9],
				[1, 1]
			]
		]);
	});
});

describe('boundsAround', () => {
	it('boxes the fixes within a window of the moment', () => {
		const fixes = [fix(0, 0, 50), fix(3, 2, 52), fix(20, 30, 10)];
		expect(boundsAround(fixes, 1 * hour, 6 * hour)).toEqual([
			[0, 50],
			[2, 52]
		]);
	});
});

describe('framingBox', () => {
	it('pulls the frame part of the way out towards the rest of the day', () => {
		const fixes = [fix(0, 0, 0), fix(1, 0.2, 0.2), fix(5, 1, 1)];
		const [min, max] = framingBox(fixes, 1 * hour)!;
		expect(min).toEqual([0, 0]);
		expect(max[0]).toBeCloseTo(0.1 + 0.9 / 3);
		expect(max[1]).toBeCloseTo(0.1 + 0.9 / 3);
	});

	it('stays put on a day spent in one place', () => {
		const fixes = [fix(0, 0, 0), fix(1, 0.1, 0.1), fix(10, 0.05, 0.05)];
		expect(framingBox(fixes, 1 * hour)).toEqual([
			[0, 0],
			[0.1, 0.1]
		]);
	});
});

describe('withoutSpikes', () => {
	it('drops a fix that jumps away and back, but keeps a real move', () => {
		const london = fix(0, -0.12, 51.5);
		const jitter = fix(0.1, -1.6, 53.8);
		const stillLondon = fix(0.2, -0.13, 51.5);
		const leeds = fix(3, -1.55, 53.8);
		expect(withoutSpikes([london, jitter, stillLondon, leeds])).toEqual([
			london,
			stillLondon,
			leeds
		]);
	});

	it('drops a stale fix reported more than once', () => {
		const doncaster = fix(0, -1.2, 53.58);
		const newark = [fix(0.02, -0.79, 53.07), fix(0.05, -0.79, 53.07)];
		const wakefield = fix(0.13, -1.47, 53.66);
		expect(withoutSpikes([doncaster, ...newark, wakefield])).toEqual([doncaster, wakefield]);
	});

	it('keeps a real fix just before a spike', () => {
		const doncaster = [fix(0, -1.2, 53.58), fix(0.1, -1.2, 53.58)];
		const london = fix(0.15, -0.13, 51.51);
		const stillDoncaster = fix(0.2, -1.2, 53.58);
		expect(withoutSpikes([...doncaster, london, stillDoncaster])).toEqual([
			...doncaster,
			stillDoncaster
		]);
	});

	it('checks photos against everyone, but a person only against themselves', () => {
		const manchester = fix(0, -2.23, 53.48);
		const photoInLondon = fix(0.25, -0.13, 51.51, null);
		const riInLondon = fix(0.3, -0.13, 51.51, 2);
		const lakes = fix(2.8, -2.96, 54.43);
		expect(withoutSpikes([manchester, photoInLondon, lakes])).toEqual([manchester, lakes]);
		expect(withoutSpikes([manchester, riInLondon, lakes])).toEqual([manchester, riInLondon, lakes]);
	});
});

describe('implausible joins', () => {
	it('are not drawn as lines', () => {
		expect(segments([fix(0, -0.12, 51.5), fix(0.1, -1.6, 53.8)])).toEqual([]);
	});

	it('are snapped across rather than interpolated', () => {
		const fixes = [fix(0, -0.12, 51.5), fix(1, 2.35, 48.85)];
		expect(groupPositionAt(fixes, 0.4 * hour)).toEqual([-0.12, 51.5]);
	});

	it('end the leg that framing considers', () => {
		const brisbane = fix(0, 153.02, -27.47);
		const incheon = [fix(11, 126.45, 37.45), fix(12, 126.64, 37.39)];
		expect(framingBox([brisbane, ...incheon], 12 * hour)).toEqual([
			[126.45, 37.39],
			[126.64, 37.45]
		]);
	});
});

describe('lines', () => {
	it('join fixes at walking pace but not a train ride', () => {
		const walk = [fix(0, -0.12, 51.5), fix(0.5, -0.11, 51.505)];
		const train = [fix(0, -0.12, 51.5), fix(1, -0.2, 52.4)];
		expect(segments(walk)).toHaveLength(1);
		expect(segments(train)).toEqual([]);
	});
});

describe('withoutSpikes by person', () => {
	it('keeps someone who went elsewhere, among the group fixes', () => {
		const group = [fix(0, -0.12, 51.5, 1), fix(0.2, -0.13, 51.5, 1), fix(0.4, -0.12, 51.5, 1)];
		const elsewhere = fix(0.1, -1.55, 53.8, 2);
		expect(withoutSpikes([group[0], elsewhere, group[1], group[2]])).toContain(elsewhere);
	});
});

describe('detours', () => {
	it('leave a jittery fix as a dot', () => {
		const eiffel = fix(0, 2.2945, 48.8584);
		const jitter = fix(0.1, 2.35, 48.89);
		const stillEiffel = fix(0.2, 2.295, 48.858);
		expect(segments([eiffel, jitter, stillEiffel])).toEqual([]);
	});
});
