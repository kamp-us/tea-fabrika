/** The shared black-box suite, on a SQLite file. */
import { conformance } from "../../../conformance/suite.ts"
import { Outside } from "../kalfa/index.ts"
import { make } from "./driver.ts"

conformance(make("component-landed", { afterLanding: true, outside: Outside.upstream }), { seeds: 12 })
