import { afterAll } from "vitest";
import { conformance } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

let fell = 0;
conformance(make({ side: "after", snapshotEvery: 2, fired: () => void fell++ }));
afterAll(() => console.log(`after: ${fell} kills fell inside a storage call`));
