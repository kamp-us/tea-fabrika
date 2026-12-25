/** The lab's shared suite on the construction form: Notes, Watch and Brief, C1 to C7. */
import { conformance } from "../../../conformance/suite.ts"
import { driver } from "./adapter.ts"

conformance(driver(), { seeds: Number(process.env["SEEDS"] ?? 25) })
