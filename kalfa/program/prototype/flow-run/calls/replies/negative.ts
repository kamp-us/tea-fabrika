import assert from "node:assert/strict";

import { Schema } from "effect";

import { Build } from "./Build.ts";
import * as Program from "./program.ts";

// TypeScript rejects all six. The declaration reader must also refuse the unknown reply at runtime.
export function rejectedExamples() {
  assert.throws(
    () =>
      Program.make("invalid", {
        args: {},
        inputs: {
          // @ts-expect-error: the declaration names an event it does not define
          fix: Schema.Struct({ notes: Schema.String }).pipe(Program.replies("typo")),
        },
        events: Build.events,
        outputs: {},
      }),
    /unknown reply typo/,
  );
  Build.of({
    started: () => {},
    // @ts-expect-error: a declared reply must contain its fields
    fix: () => ({ _tag: "pushed" }),
  });
  Build.of({
    started: () => {},
    // @ts-expect-error: the reply is not a declared event
    fix: () => ({ _tag: "missing", why: "missing" }),
  });
  Build.of({
    started: () => {},
    // @ts-expect-error: plain notes are not a branded Git commit
    fix: ({ notes }) => ({ _tag: "pushed", head: notes }),
  });
  Build.of({
    started: () => {},
    // @ts-expect-error: a completed fix must return exactly one declared reply
    fix: () => {},
  });
  const WithProgress = Program.make("with_progress", {
    args: Build.args,
    inputs: Build.inputs,
    events: { ...Build.events, progress: Schema.Struct({ count: Schema.Int }) },
    outputs: {},
  });
  WithProgress.of({
    started: () => ({ _tag: "progress", count: 1 }),
    // @ts-expect-error: this ordinary event is not one of the replies to fix
    fix: () => ({ _tag: "progress", count: 2 }),
  });
}
