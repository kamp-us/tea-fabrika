// PROTOTYPE, throwaway, never merged. Fake `build`, `ci`, `review` and `deliver`: the declarations `land.fab` is checked
// against, and handlers that emit whatever the scripted run says next. Each fake stands in for a program another
// ticket designs. What each one emits is the list in the flow answer: `build` emits `pushed { head }` or `stuck`, `ci`
// emits `passed { head }`, `failed { why }` or `canceled { account }`, `review` emits `approved { head }` or `changes { head, notes }`,
// `deliver` emits `landed { head }`, `failed { why }`, `replaced { head }` or `withdrawn { account }`, as
// https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681 settles.
import { Context, Effect, Layer, Schedule, Schema } from "effect";
import { Program, State, Tool } from "../../src/index.ts";
import { declare, dieAt, F, program, type Runnable, say, type Values } from "./declare.ts";

// ── the scripted run ────────────────────────────────────────────────────────

/** What each fake does next, by its name in the flow. An empty list means the good outcome. */
export class Plan extends Context.Service<Plan, { readonly next: (who: string) => Effect.Effect<string> }>()(
  "prototype/flow-run/Plan",
) {}

export const planLayer = (plan: Readonly<Record<string, ReadonlyArray<string>>>) => {
  const left = new Map(Object.entries(plan).map(([who, outcomes]) => [who, [...outcomes]]));
  return Layer.succeed(Plan, Plan.of({ next: (who) => Effect.sync(() => left.get(who)?.shift() ?? "good") }));
};

/** Asking the plan is outside work, so it is a tool: a step run again gets the answer its first run got. */
const Next = Tool.make("fake.next", {
  parameters: Schema.String,
  success: Schema.String,
  execute: (who) => Effect.flatMap(Effect.service(Plan), (plan) => plan.next(who)),
});

const got = (as: string, input: string, fields: Values) => {
  const parts = Object.entries(fields).map(([k, v]) => `${k}: ${v}`);
  return say(`${as.padEnd(9)}got ${input}${parts.length === 0 ? "" : ` { ${parts.join(", ")} }`}`);
};

/** One plan entry can hold several outcomes joined by `+`: the fake emits each, in order, in the one step. */
const each = (outcome: string) => outcome.split("+");

// ── build ───────────────────────────────────────────────────────────────────

export const Build = declare("build", {
  args: { ticket: F.ticket },
  inputs: { fix: { notes: F.text } },
  events: { pushed: { head: F.commit }, stuck: {} },
});

const Pushes = State.make("build.pushes", { schema: Schema.Finite, defaultValue: () => 0 });

const work = Effect.fn(function* (as: string, emit: (event: any, fields: any) => Effect.Effect<void, never, any>) {
  for (const outcome of each(yield* Next(as))) {
    if (outcome === "stuck") {
      yield* emit("stuck", {});
    } else {
      const pushes = (yield* Pushes) + 1;
      yield* Pushes.set(pushes);
      yield* emit("pushed", { head: `a${pushes}` });
    }
  }
});

export const build = program(Build, {
  started: (_, { as, emit }) => work(as, emit),
  // Two places a scripted run can make this step die: before it pushes, and after it pushed.
  fix: (fields, { as, emit }) =>
    got(as, "fix", fields).pipe(
      Effect.andThen(dieAt(`${as}:fix`, "before it pushes", `${as}'s process dies here, in the middle of the fix (before it pushes)`)),
      Effect.andThen(work(as, emit)),
      Effect.andThen(dieAt(`${as}:fix`, "after it pushed", `${as}'s process dies here, in the middle of the fix (after it pushed)`)),
    ),
});

// ── ci ──────────────────────────────────────────────────────────────────────

export const Ci = declare("ci", {
  args: {},
  inputs: { check: { head: F.commit } },
  // `why` is one text, the same shape as deliver's `failed { why }`: `land.fab` puts it into `fix.notes`, and one input
  // field cannot take two kinds. `account` is the host account that canceled the build.
  events: { passed: { head: F.commit }, failed: { why: F.text }, canceled: { account: F.text } },
});

export const ci = program(Ci, {
  check: Effect.fn(function* (fields, { as, emit }) {
    yield* got(as, "check", fields);
    for (const outcome of each(yield* Next(as))) {
      if (outcome === "failed") yield* emit("failed", { why: "check: post.spec.ts:41 expected 2, got 3" });
      else if (outcome === "canceled") yield* emit("canceled", { account: "noor-gh" });
      else yield* emit("passed", { head: fields.head });
    }
  }),
});

// ── review ──────────────────────────────────────────────────────────────────

export const Review = declare("review", {
  args: { by: F.agent },
  inputs: { check: { head: F.commit } },
  events: { approved: { head: F.commit }, changes: { head: F.commit, notes: F.text } },
});

export const review = program(Review, {
  check: Effect.fn(function* (fields, { as, emit }) {
    yield* got(as, "check", fields);
    for (const outcome of each(yield* Next(as))) {
      if (outcome === "changes") yield* emit("changes", { head: fields.head, notes: "rename the flag" });
      else yield* emit("approved", { head: fields.head });
    }
  }),
});

// ── deliver ──────────────────────────────────────────────────────────────────

export const Deliver = declare("deliver", {
  args: {},
  inputs: { ready: { head: F.commit } },
  events: { landed: { head: F.commit }, failed: { why: F.text }, replaced: { head: F.commit }, withdrawn: { account: F.text } },
});

export const deliver = program(Deliver, {
  ready: Effect.fn(function* (fields, { as, emit }) {
    yield* got(as, "ready", fields);
    for (const outcome of each(yield* Next(as))) {
      if (outcome === "failed") yield* emit("failed", { why: `main moved under ${fields.head}` });
      else if (outcome === "replaced") yield* emit("replaced", { head: `${fields.head}x` });
      else if (outcome === "withdrawn") yield* emit("withdrawn", { account: "ada-gh" });
      else yield* emit("landed", { head: fields.head });
    }
  }),
});

// ── a step that crashes is started again ────────────────────────────────────

/**
 * A step under a restart policy: a life that dies on a defect starts again on the same journal, so it goes on from its
 * last finished step. PICK: two restarts, then the step is gone for good. The flow cannot do this restart itself: a
 * name it starts again gets a new journal and begins with nothing, so each step is started supervised.
 */
export const restarted = (one: Runnable): Runnable => Program.supervise(one as any, { restart: Schedule.recurs(2) }) as unknown as Runnable;

// ── what the compiler proves ────────────────────────────────────────────────

// An event the declaration does not list cannot be emitted.
// @ts-expect-error ci declares no event named `yellow`
export const unlisted = program(Ci, { check: (_, { emit }) => emit("yellow", {}) });

// An event's fields are checked.
// @ts-expect-error `failed` needs `why`
export const short = program(Ci, { check: (_, { emit }) => emit("failed", {}) });

// An input the declaration does not list gets no handler.
// @ts-expect-error deliver declares no input named `rebase`
export const extra = program(Deliver, { rebase: () => Effect.void });
