import { afterAll } from "vitest";
import { conformance } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

let fell = 0;
conformance(make({ side: "torn", snapshotEvery: 1, remember: 60, fired: () => void fell++ }));
afterAll(() => console.log(`torn: ${fell} kills fell inside a storage call`));
