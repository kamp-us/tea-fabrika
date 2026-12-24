/** The shared black-box suite against the tx prototype. See `driver.ts` for the choices. */
import { conformance } from "../../../conformance/suite.ts";
import { make } from "./driver.ts";

conformance(make("tx"));
