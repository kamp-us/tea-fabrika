/** The black-box suite, run against today's product. A storage call here is one committed write. */
import { conformance } from "../../../conformance/suite.ts";
import { driver } from "./adapter.ts";

conformance(driver());
