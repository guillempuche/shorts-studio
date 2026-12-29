// The name someone most likely meant, for "did you mean" in errors: a setting, a variable, a flag.

/**
 * The candidate `name` most likely meant, ignoring case: one that `name` is the start of
 * (`daily` → `dailyUsd`, the shortest if several), else the nearest by edit distance, within a
 * third of `name`'s length. Undefined when none is that close: guessing further would mislead,
 * so the caller lists the candidates instead.
 */
export const closest = (name: string, candidates: ReadonlyArray<string>): string | undefined =>
	allClosest(name, candidates)[0];

/**
 * Every candidate as close to `name` as the closest one, each once, in the order given: `tip-3`
 * is as close to `tip-1` as to `tip-2`, so naming one alone would hide the other.
 */
export const allClosest = (
	name: string,
	candidates: ReadonlyArray<string>,
): ReadonlyArray<string> => {
	const wanted = name.toLowerCase();
	if (wanted === "") return [];

	const unique = [...new Set(candidates)];
	const completions = unique.filter((candidate) => candidate.toLowerCase().startsWith(wanted));
	if (completions.length > 0) return lowest(completions, (candidate) => candidate.length);

	const distanceTo = (candidate: string) => editDistance(wanted, candidate.toLowerCase());
	const maxDistance = Math.floor(name.length / 3);
	return lowest(unique, distanceTo).filter((candidate) => distanceTo(candidate) <= maxDistance);
};

/** The candidates with the lowest score. */
const lowest = (
	candidates: ReadonlyArray<string>,
	scoreOf: (candidate: string) => number,
): ReadonlyArray<string> => {
	const scores = candidates.map(scoreOf);
	const best = Math.min(...scores);
	return candidates.filter((_, i) => scores[i] === best);
};

/** How many characters to add, remove or change to turn `a` into `b` (Levenshtein). */
const editDistance = (a: string, b: string): number => {
	// One row of the table at a time: the distances from a's first i characters to each prefix of b.
	let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const current = [i];
		for (let j = 1; j <= b.length; j++) {
			const change = a[i - 1] === b[j - 1] ? 0 : 1;
			current[j] = Math.min(
				(previous[j] ?? 0) + 1,
				(current[j - 1] ?? 0) + 1,
				(previous[j - 1] ?? 0) + change,
			);
		}
		previous = current;
	}
	return previous[b.length] ?? 0;
};
