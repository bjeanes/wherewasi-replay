import { getAllPeople } from '@immich/sdk';
import { withRetries } from './client.ts';
import type { ImmichPerson } from './sync.ts';

export async function listPeople(): Promise<ImmichPerson[]> {
	const people: ImmichPerson[] = [];
	for (let page = 1; ; page++) {
		const response = await withRetries(() => getAllPeople({ withHidden: true, size: 500, page }));
		people.push(...response.people.map(({ id, name }) => ({ id, name: name ?? '' })));
		if (!response.hasNextPage) return people;
	}
}
