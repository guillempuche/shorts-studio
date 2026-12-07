import { brandsContract } from "./brands.contract.ts";
import { fakeBrands } from "./brands.ts";

brandsContract("the in-memory brands", {
	make: async (profiles) => ({
		brands: fakeBrands(
			Object.fromEntries(Object.entries(profiles).map(([name, brand]) => [name, { brand }])),
		),
		dataDir: "/data",
	}),
});
