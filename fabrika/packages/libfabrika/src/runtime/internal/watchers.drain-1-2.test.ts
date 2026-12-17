// fabrika/, W3's drain, parts 1 and 2. The law is in watchers.test-support.ts; this file runs two of its four parts.
import { describe } from "@effect/vitest";

import { drain } from "./watchers.test-support.ts";

describe("saved view membership, fabrika/", () => {
  drain(0);
  drain(1);
});
