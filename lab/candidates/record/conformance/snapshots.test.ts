import { conformance } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

// Snapshots so often, and a history so short, that every run crosses them many times.
conformance(make({ snapshotEvery: 3, remember: 30 }));
