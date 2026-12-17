// fabrika/, W3's drain, parts 3 and 4. The law is in watchers.test-support.ts; this file runs two of its four parts.
import { describe } from "@effect/vitest";

import { drain } from "./watchers.test-support.ts";

describe("saved view membership, fabrika/", () => {
  drain(2);
  drain(3);
});
