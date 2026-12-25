import { afterAll } from "vitest";
import { conformance } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

let fell = 0;
conformance(make({ side: "before", fired: () => void fell++ }));
afterAll(() => console.log(`before: ${fell} kills fell inside a storage call`));
