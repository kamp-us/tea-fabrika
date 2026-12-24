/** The same suite, killed just after a storage call: the bytes are stored and the answer is lost. Passes. */
import { conformance } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

conformance(make({ name: "ideal, killed after the call", watch: "keeps-all", side: "after" }), { seeds: Number(process.env["SEEDS"] ?? 25) });
