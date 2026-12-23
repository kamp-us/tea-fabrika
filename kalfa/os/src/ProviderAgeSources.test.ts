// Where the age of a step's call comes from, and whose call may start a wait for it (ticket 3831, law M3).
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import { accepting, answer } from "./Defaults.test-support.ts";
import { AGE, bed, config, plain, seconds, tooSlow, tried } from "./ProviderAges.test-support.ts";
import { cross, every, limit, saved, times, until, ways } from "./ProviderCalls.test-support.ts";
import { draws } from "./Tree.test-support.ts";

/** Where the leaf's age comes from. `other` is an age the job was started with that the leaf does not ask for. */
const sources = {
  "written in the line": (age: number, other: number) => ({
    files: {
      top: `from . use push\nargs --every\ninputs go p.go\npush --every ${age}sec as p\npush --every $every as q`,
    },
    args: { every: seconds(other) },
  }),
  "the launch's argument": (age: number) => ({
    files: { top: "from . use push\nargs --age\ninputs go p.go\npush --every $age as p" },
    args: { age: seconds(age) },
  }),
  "the project's default": () => ({
    files: {
      top: "use @config\nfrom . use push\nargs --age = @config.maxAge\ninputs go p.go\npush --every $age as p",
    },
    args: undefined,
  }),
  "fixed in the contract": () => ({
    files: { top: "from . use push\ninputs go p.go\npush as p" },
    args: undefined,
  }),
  "handed to a called script": (age: number, other: number) => ({
    files: {
      top: `from . use inner\nargs --every\ninputs go i.go\ninner --every ${age}sec as i\ninner --every $every as j`,
      inner: "from . use push\nargs --every\ninputs go p.go\npush --every $every as p",
    },
    args: { every: seconds(other) },
  }),
} as const;

// M3, where the age comes from. Plant: read the age from what the launch was given and not from what the step was started with.
it.effect.prop(
  "M3 property: wherever a step's age comes from, a call that finds a slower process waits, and one that finds a process as fast as its age goes, whatever other age its job was started with",
  draws,
  (draw) =>
    tried(
      cross(Object.keys(sources) as Array<keyof typeof sources>, [true, false]).map(
        ([source, goes], i) => ({
          source,
          goes,
          // A second leaf that is never asked would ask in its own init.
          way: ways.filter((way) => way !== "init")[(i + draw.word) % 4]!,
        }),
      ),
      ({ source, goes, way }, told) =>
        Effect.gen(function* () {
          const why = JSON.stringify({ source, goes, way });
          const age = 30;
          // One that would answer the wrong way, had the call read it.
          const { files, args } = sources[source](age, goes ? 2 : 3600);
          const s = yield* bed(draw, told, way, {
            hosted: true,
            scripts: { root: "top", files, actors: { config: 0 } },
            inside: source === "handed to a called script",
            job: {
              args,
              lend: Effect.fnUntraced(function* (f) {
                const activate = yield* accepting(f);
                yield* activate("one", [answer(age)]);
                const to = yield* f.start("config", config);
                return [{ _tag: "process", role: "config", to }];
              }),
            },
            asks: {
              ...(source === "fixed in the contract" && {
                age: { _tag: "fixed", value: seconds(age) },
              }),
            },
          });
          s.before(() => s.swap(goes ? age : age + 1));
          yield* s.ask();
          yield* until(every + 1000);
          expect(yield* s.seen, why).toMatchObject({
            calls: goes ? [expect.any(String)] : [],
            limits: goes ? [] : [limit],
            reasons: [],
            told: goes ? [] : [tooSlow(age, age + 1)],
          });
        }),
    ),
  times,
);

// M3, access. Plant: check the age before the access, and one sender starts the wait of everyone's job and is told the interval.
it.effect.prop(
  "M3 property: a sender who may not use the room of a process that is too slow loses that one input, with no row, no deadline and no line, and an init waits without the line; it comes only once a sender may use the room",
  draws,
  (draw) =>
    tried(ways, (way, told) =>
      Effect.gen(function* () {
        const s = yield* bed(draw, told, way, { scripts: plain, far: true });
        s.before(() => Effect.andThen(s.lose, s.swap(60)));
        yield* s.ask();
        yield* until(every + 1000);
        const init = way === "init";
        expect(yield* s.seen, way).toMatchObject({
          calls: [],
          limits: init ? [limit] : [],
          reasons: [],
          told: [],
        });
        expect(yield* saved(s.f), way).toHaveLength(init ? 1 : 0);
        const from = init ? limit : every + 1000 + limit;
        if (init) yield* s.regain;
        else yield* s.ask(2, "owner");
        yield* until(every * 2 + 2000);
        expect(yield* s.seen, way).toMatchObject({
          calls: [],
          limits: [from],
          reasons: [],
          told: [tooSlow(AGE, 60)],
        });
      }),
    ),
  times,
);
