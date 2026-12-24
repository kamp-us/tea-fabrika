/** The lab's shared suite on the bridge: 25 seeds, 40 operations each. One storage call is one commit. */
import { conformance } from "../../../conformance/suite.ts"
import { driver } from "./adapter.ts"

conformance(driver(), { seeds: Number(process.env["SEEDS"] ?? 25) })
