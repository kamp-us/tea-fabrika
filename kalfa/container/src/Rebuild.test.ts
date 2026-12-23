// F3 on the scripted tool: which refusal says that the image has to be built again.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import {
  FILTER,
  inTime,
  refusal,
  type Reply,
  spec,
  STEPS,
  type Step,
  world,
} from "./Tool.test-support.ts";

/** An open in which one step answers this way, and root's look for the filter that way. */
const opened = Effect.fnUntraced(function* (step: Step, reply: Reply, look: Reply) {
  const w = world();
  const containers = yield* w.make();
  const one = spec();
  yield* containers.make(one);
  w.calls.length = 0;
  w.breakAt((now) => (now === step ? reply : now === "filter" ? look : undefined));
  const why = yield* inTime(refusal(containers.open(one)));
  return { why, looks: w.calls.filter((call) => call.step === "filter") };
});
const missing: Reply = { code: 0, out: "missing\n" };
const failed: Reply = { code: 1, err: "setpriv: cannot open " + FILTER };

it.effect("F3 an image without the filter file says that it has to be built again", () =>
  Effect.gen(function* () {
    // Whatever the failed program said, and in whatever words.
    for (const reply of [failed, { code: 1 }, { code: 127, err: "x" }] as const) {
      const { why, looks } = yield* opened("home", reply, missing);
      expect(why).toMatchObject({ reason: "failed", rebuild: true });
      expect(looks).toHaveLength(1);
      const [{ args }] = looks as [(typeof looks)[number]];
      expect(args).toContain(FILTER);
      expect(args.slice(0, 5)).toEqual(["exec", "--interactive", "--user", "0", args[4]]);
      expect(args).not.toContain("/usr/bin/setpriv");
    }
  }),
);

it.effect.each<{ readonly what: string; readonly look: Reply }>([
  { what: "is there", look: { code: 0, out: "" } },
  { what: "could not be looked for", look: { code: 1, by: "tool" } },
  { what: "could not be looked for, and the tool says why", look: { code: 1, out: "missing\n" } },
  { what: "is not told of plainly", look: { code: 0, out: "a missing\n" } },
  { what: "is looked for without end", look: "hang" },
  { what: "is looked for by a tool that cannot start", look: "cannot start" },
])("F3 a program that failed keeps its reason and gets no mark when the file $what", ({ look }) =>
  Effect.gen(function* () {
    const { why } = yield* opened("home", failed, look);
    expect(why.reason).toBe("failed");
    expect(why).not.toHaveProperty("rebuild");
    // The refusal is about the program, not about the look.
    expect(why.detail).toContain("setpriv");
  }),
);

it.effect.each(STEPS.filter((step) => step !== "home" && step !== "start"))(
  "F3 a tool that fails at %s gets no mark, whatever the image holds",
  (step) =>
    Effect.gen(function* () {
      const { why, looks } = yield* opened(step, { code: 1, by: "tool" }, missing);
      expect(why).not.toHaveProperty("rebuild");
      expect(looks).toEqual([]);
    }),
);

it.effect("F3 a program that never ended gets no mark, and no look keeps the caller waiting", () =>
  Effect.gen(function* () {
    const { why, looks } = yield* opened("home", "hang", missing);
    expect(why.reason).toBe("failed");
    expect(why).not.toHaveProperty("rebuild");
    expect(looks).toEqual([]);
  }),
);
