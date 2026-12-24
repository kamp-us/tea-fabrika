/** The lab's black-box suite over the candidate and a real SQLite file. A kill falls just after a storage call. */
import { conformance } from "../../../../conformance/suite.ts";
import { make } from "./adapter.ts";

conformance(make({ name: "candidate, killed after the call", side: "after" }), { seeds: Number(process.env["SEEDS"] ?? 25) });
