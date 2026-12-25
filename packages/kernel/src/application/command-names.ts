// How an operation's name and parameters read on the command line: `post_show` is `post show`,
// and the parameter `inStage` is the flag `--in-stage`.

/** `inStage` → `in-stage`. */
export const flagName = (key: string): string =>
	key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `post_create` → `["post", "create"]`. */
export const commandPath = (name: string): readonly [string, string] => {
	const [noun, verb] = name.split("_");
	if (noun === undefined || verb === undefined) throw new Error(`Bad operation name: ${name}`);
	return [noun, verb];
};
