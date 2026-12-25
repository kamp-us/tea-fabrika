import { vi } from "vitest"
import { conformance } from "../../../conformance/suite.ts"
import { driver } from "./adapter.ts"

// C4 takes half a minute on a fast machine.
vi.setConfig({ testTimeout: 200_000 })

conformance(driver())
