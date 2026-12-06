import { capcutAppContract } from "./capcut-app.contract.ts";
import { fakeCapcutApp } from "./capcut-app.ts";

capcutAppContract("The in-memory CapCut", {
	make: (version) =>
		fakeCapcutApp({
			...(version === undefined ? {} : { version }),
			projectsDir: "/CapCut/Projects",
		}),
});
