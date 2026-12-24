// The shared suite, 25 seeds of 40 operations, with every SQL statement counted as a storage call.
import { vi } from "vitest"
import { conformance } from "../../conformance/suite.ts"
import { make, ported } from "./adapter.ts"

vi.setConfig({ testTimeout: 300_000 })
conformance(make("workflow", ported, { undo: true, watch: true, brief: true, killAtStorageCall: true }))
