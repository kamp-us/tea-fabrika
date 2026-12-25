import { vi } from "vitest"
import { conformance } from "../../../conformance/suite.ts"
import { Outside } from "../../../candidates/component/kalfa/index.ts"
import { make } from "./driver.ts"

// Run it with room: beside other test runs C4 can pass the 20 s limit.
vi.setConfig({ testTimeout: 90_000 })
conformance(make("component by statement, upstream", Outside.upstream))
