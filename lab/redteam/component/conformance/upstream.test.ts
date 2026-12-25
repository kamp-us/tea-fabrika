import { conformance } from "../../../conformance/suite.ts"
import { Outside } from "../../../candidates/component/kalfa/index.ts"
import { make } from "./driver.ts"

conformance(make("component by statement, upstream", Outside.upstream))
