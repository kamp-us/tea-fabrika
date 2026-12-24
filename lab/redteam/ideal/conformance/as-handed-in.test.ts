/** FAILS on purpose (C1 to C4, seeds 5 and 24): the builder's Watch forgets a path that leaves the list, and tells it again. */
import { conformance } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

conformance(make({ name: "ideal, as handed in", watch: "builder", side: "before" }), { seeds: Number(process.env["SEEDS"] ?? 25) });
