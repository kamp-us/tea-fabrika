// A step's call asks for an answer no older than an age. It goes only to a process that says it checks that often (ticket 3831, laws M3 and M4).
// The check before a job's first step is in Ages.test.ts. Each expected call, time and line comes from the law's own numbers, never from the code.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Context, Effect } from "effect";

import { served } from "./Bindings.test-support.ts";
import { boundCalls } from "./Capabilities.ts";
import { version } from "./Pack.test-support.ts";
import {
  bed,
  keeper,
  mute,
  resaved,
  scriptsOf,
  seconds,
  type Server,
  servers,
  tooSlow,
  tried,
} from "./ProviderAges.test-support.ts";
import { cross, every, limit, saved, times, until, ways } from "./ProviderCalls.test-support.ts";
import { draws } from "./Tree.test-support.ts";

interface Case {
  /** What the step asks for, in seconds. */
  readonly age?: number;
  /** Its process says nothing of an interval, was started without it, or one of the two cannot be read. */
  readonly silent?: true;
  readonly unsaved?: true;
  readonly garbled?: "shortest" | "every";
  /** The host does not know the step's program any more, so it cannot say of what type its argument is. */
  readonly unknown?: true;
  /** What the log says when the call has to wait. */
  readonly line?: string;
}
const S = 60;
const unread =
  "Step p needs watch_reviews from @changes, but the age it was started with cannot be read.";
const ages = {
  longer: { age: S + 30 },
  equal: { age: S },
  "none given": { silent: true },
  shorter: { age: S - 30, line: tooSlow(S - 30, S) },
  "silent process": { age: S, silent: true, line: tooSlow(S) },
  "interval not started with": { age: S, unsaved: true, line: tooSlow(S) },
  "unreadable interval": { age: S, garbled: "shortest", line: tooSlow(S) },
  "unreadable age": { age: S + 30, garbled: "every", line: unread },
  "step not known": { age: S + 30, unknown: true, line: unread },
  "step not known, none given": { silent: true, unknown: true },
} satisfies Readonly<Record<string, Case>>;
type Kind = keyof typeof ages;
const answering = [
  // The first check refuses a job whose own process is too slow, so a call never finds that process slow.
  ...cross<Kind, Server>(["longer", "equal", "none given"], servers),
  ...cross<Kind, Server>(["shorter"], ["replaced", "sibling", "caller's"]),
  ...cross<Kind, Server>(
    [
      "silent process",
      "interval not started with",
      "unreadable interval",
      "unreadable age",
      "step not known",
      "step not known, none given",
    ],
    ["replaced", "sibling"],
  ),
];

// M3. Plants: leave out the check, and every age that is too short is sent; pass only a longer age, and `equal` waits; let a process that says
// nothing pass, or an age that cannot be read; answer no interval for a step of a script, and a sibling never serves.
it.effect.prop(
  "M3 property: for each age against what its process says, by whichever process its script chose and by all the ways to ask, a call goes to its process at once when the age is as long as the interval or none was given, and else nothing is sent, the step's work runs once, one deadline is saved and one line says why",
  draws,
  (draw) =>
    tried(
      answering.map(([kind, server], i) => {
        const { unknown }: Case = ages[kind];
        // The step of a script asks in its init before a test can take its program away.
        const able = unknown ? ways.filter((way) => way !== "init") : ways;
        return { kind, server, way: able[(i + Math.floor(i / 5) + draw.word) % able.length]! };
      }),
      ({ kind, server, way }, told) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ kind, server, way });
          const { age, silent, unsaved, garbled, unknown, line }: Case = ages[kind];
          const own = server === "sibling" || server === "caller's";
          // The step of a script asks a process that is there from the start. Any other finds it when it asks.
          let changed = own;
          const s = yield* bed(draw, told, way, {
            server,
            scripts: scriptsOf(
              server,
              "push" + (age === undefined ? "" : ` --every ${age}sec`),
              (silent ? "mute" : "keeper") + (unsaved ? "" : ` --shortest ${S}sec`),
            ),
            change: resaved(() => (garbled && changed ? { [garbled]: "soon" } : {})),
            ...(server === "saved" && {
              service: silent ? mute : keeper,
              given: { shortest: seconds(S) },
            }),
          });
          let to = s.provider.id;
          s.before(() =>
            Effect.gen(function* () {
              if (server === "replaced") {
                yield* s.leave;
                const args = unsaved ? {} : { shortest: seconds(S) };
                to = (yield* s.come(silent ? mute : keeper, args)).id;
              }
              changed = true;
              if (unknown) s.f.unknown.add(version(1));
            }),
          );
          if (!own || way !== "init") yield* s.ask();
          yield* until(every + 1000);
          expect({ ...(yield* s.seen), work: s.work() }, why).toEqual({
            calls: line ? [] : [to],
            limits: line ? [limit] : [],
            reasons: [],
            told: line ? [line] : [],
            starts: 1,
            work: 1,
          });
          expect(
            (yield* saved(s.f)).map((row) => row.type),
            why,
          ).toEqual([line ? "waiting" : "sent"]);
          if (!own || kind !== "shorter") return;
          // Nobody can take the name of a step, so its wait always ends the job.
          yield* until(limit);
          expect(yield* s.seen, why).toMatchObject({ calls: [], reasons: ["BindingExpired"] });
        }),
    ),
  times,
);

/** What the leaf asks of the host's own service, which says nothing of how often it checks. */
const unchecked = {
  short: { age: 1 },
  long: { age: 3600 },
  "none given": {},
  fixed: { fixed: true },
  "cannot be read": { age: S, garbled: "every" },
  "step not known": { age: S, unknown: true },
} satisfies Readonly<Record<string, Case & { readonly fixed?: true }>>;

// M3, a role nobody chose a process for. Plant: hold the host's own service to the age too, and the call waits.
it.effect.prop(
  "M3 property: a call for a role nobody chose a process for goes to the host's own service and is not checked: for each age, given, fixed, unreadable or none, and each way to ask, it goes at once, with no row, no deadline and no line",
  draws,
  (draw) =>
    tried(
      cross(Object.keys(unchecked) as Array<keyof typeof unchecked>, ways),
      ([kind, way], told) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ kind, way });
          const { age, garbled, unknown, fixed }: Case & { readonly fixed?: true } =
            unchecked[kind];
          const own: number[] = [];
          const s = yield* bed(draw, told, way, {
            own,
            chosen: false,
            // A process of that name runs and is too slow. The script did not choose it.
            given: { shortest: seconds(7200) },
            scripts: scriptsOf("saved", "push" + (age === undefined ? "" : ` --every ${age}sec`)),
            change: resaved(() => (garbled ? { [garbled]: "soon" } : {})),
            asks: fixed ? { age: { _tag: "fixed", value: seconds(1) } } : {},
          });
          s.before(() =>
            Effect.sync(() => {
              if (unknown) s.f.unknown.add(version(1));
            }),
          );
          yield* s.ask();
          yield* until(1000);
          expect({ ...(yield* s.seen), own, rows: yield* saved(s.f), work: s.work() }, why).toEqual(
            {
              calls: [],
              limits: [],
              reasons: [],
              told: [],
              starts: 1,
              own: [1],
              rows: [],
              work: 1,
            },
          );
        }),
    ),
  times,
);

// M3, a member beside `call`. Plant: hand the host's service on as it is, and the member reaches its process without a look.
it("M3 scenario: a step finds only `call` on its service, not a member its host has beside it", () => {
  const contract = served[0]!;
  class Joint extends Context.Service<Joint, Program.Provider<typeof contract>>()("ages/joint") {}
  const own = { contract, call: () => Effect.succeed(1), joint: () => Effect.succeed(1) };
  const services = boundCalls({
    needs: [{ service: Joint, contract }],
    services: Context.make(Joint, own as Joint["Service"]),
  } as unknown as Parameters<typeof boundCalls>[0]);
  expect(Object.keys(Context.getUnsafe(services, Joint)).toSorted()).toEqual(["call", "contract"]);
});
