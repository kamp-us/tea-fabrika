import { createRequire } from "node:module";

import { layer } from "@effect/vitest";

import type { built as Pack, catchesUp as Law } from "./StartListener.test-support.ts";

// A built pack loads `@kalfa/program` as Node does. The host must share that one copy, so it is loaded by Node too, not by Vite.
const { built, catchesUp }: { built: typeof Pack; catchesUp: typeof Law } = createRequire(
  import.meta.url,
)("./StartListener.test-support.ts");

// S-L. Plants: take `os/handoffs` and `os/refusals` out of what the project's runner may write, and a timer fires but asks for no read;
// take the project's stamp out of the guard's `timer`, and the listener never starts; let `starts` answer no, and no timer fires.
layer(built, { excludeTestServices: true })("from a start file", (it) => {
  it.effect(
    "scenario: the real listener, started from a start file, catches up again and again, also after a reopen",
    () => catchesUp,
  );
});
