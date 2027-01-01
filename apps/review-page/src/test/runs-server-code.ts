// A page file that runs the contract's code instead of taking its types, for build.test.ts: the
// build must refuse it.

import { type Receipt, STRICT } from "@shorts-studio/review-contract";
import { usd } from "../../../../packages/usecases/src/money.ts";

export const receipt = (recorded: Receipt["recorded"]) => ({ recorded, STRICT, cost: usd(1) });
