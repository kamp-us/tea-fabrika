import { conformance } from "../../../conformance/suite.ts"
import { driver } from "./adapter.ts"

conformance(driver())
