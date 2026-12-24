/** The lab's black-box suite. Passes. Its Watch keeps every path it ever told, see `as-handed-in.test.ts` for why. */
import { conformance } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

conformance(make({ name: "ideal, Watch keeps every path", watch: "keeps-all", side: "before" }), { seeds: Number(process.env["SEEDS"] ?? 25) });
