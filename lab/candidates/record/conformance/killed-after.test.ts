import { conformance } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

conformance(make({ side: "after" }));
