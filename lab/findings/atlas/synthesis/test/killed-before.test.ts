/** The lab's black-box suite over the candidate and a real SQLite file. A kill falls just before a storage call. */
import { conformance } from "../../../../conformance/suite.ts";
import { make } from "./adapter.ts";

conformance(make({ name: "candidate, killed before the call", side: "before" }), { seeds: Number(process.env["SEEDS"] ?? 25) });
