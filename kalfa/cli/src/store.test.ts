// K9, K26 to K29 and K31: the span store of the `kalfa` command. A direct dependency whose manifest has a `kalfa.spans` field
// names the entry that gives the Layer the whole run is traced by. Every law runs `main` on a repo held in memory behind
// `Packages`, with a store that records what it was given, so it runs on every pull request. The one real process is K30
// (bin.integration.test.ts). Each law applies every class to each seed it draws and fails when a class it lists was not
// reached. What a run does with a store is judged against the same repo run with `kalfa.spans` taken off every package.
import { posix } from "node:path";

import { expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Option, Ref, Tracer } from "effect";

import { guard } from "./internal/store.ts";
import { buildWorld } from "./run.cases.test-support.ts";
import {
  buildRepo,
  Call,
  exporting,
  holdsRaw,
  modelFailure,
  modelWarning,
  packageName,
  reachedAll,
  repoFolder,
  runOn,
  SEED,
  seed,
  Step,
  at,
} from "./run.test-support.ts";
import {
  BASE_IDS,
  bases,
  BROKEN_IDS,
  brokenStores,
  holding,
  makeStore,
  type Method,
  names,
  opening,
  REFUSING_IDS,
  refusingStores,
  runStopped,
  spansEntry,
  storeIn,
  storeTracer,
  StoreSpan,
  type Throws,
  throwsOn,
  traced,
  tree,
  type Kind,
  withoutStores,
} from "./store.test-support.ts";

const check = { arbitrary: { seed: SEED, runs: 100 } };

/** The ways a run ends that a broken store is crossed with: a reported error, a failure, a bad invocation and help. */
const GOING_ON: ReadonlyArray<string> = [
  "finish/mixed",
  "fail/message",
  "parse/unknown-flag",
  "help/root",
];

const KINDS: ReadonlyArray<Kind> = ["own", "shared"];

// K9. Plant: build the store's Layer inside `cli.command`, and `cli.find` and `cli.load` reach the tracer the test runs
// under; close the store before the run starts, and spans are made after the closing step; never close the store, and its
// closing step does not run; run on the test's tracer in place of the store's, and every span reaches the test's tracer;
// read only `kalfa.cli` of a package that has both fields, and a store in a subcommand's package is not built; refuse a
// repo with no store, and the run of class (a) ends 2.
it.effect.prop(
  "K9 property: with one store every span of the run is made by its tracer and has ended when its closing step runs once before main answers, and what the run prints and answers is what it is with no store",
  { seed },
  ({ seed: drawn }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();
      const all = yield* bases(drawn);

      reached.add("bases");
      expect(
        reachedAll(new Set(all.map((one) => one.id)), BASE_IDS),
        "a base the law must cross was not made",
      ).toEqual([]);

      for (const base of all) {
        // (a) No store named: the run as it was before the store, spans to the tracer the test runs under.
        const none = yield* runOn(withoutStores(base.repo), base.args);

        reached.add(`a/${base.id}`);
        expect(none.code, `a/${base.id}: the exit code`).toBe(base.expected.code);
        expect(none.out, `a/${base.id}: standard output`).toEqual(base.expected.out);
        expect(none.err, `a/${base.id}: standard error`).toEqual(base.expected.err);
        expect(names(none.spans), `a/${base.id}: cli.run reaches the test's tracer`).toContain(
          "cli.run",
        );

        for (const kind of KINDS) {
          const label = `${kind === "own" ? "b" : "n"}/${base.id}`;
          const store = makeStore();
          const repo = storeIn(kind, drawn, base.repo, spansEntry(store.layer));
          const run = yield* runOn(repo, base.args);
          const baseline = yield* runOn(withoutStores(repo), base.args);

          reached.add(label);

          // The store was built, and it was given every span; the tracer the test runs under was given none.
          expect(store.journal.built(), `${label}: the store's Layer was built`).toBe(1);
          expect(names(run.spans), `${label}: spans that reached the test's tracer`).toEqual([]);
          expect(names(store.journal.spans()), `${label}: the spans the store was given`).toEqual(
            names(baseline.spans),
          );
          expect(names(store.journal.spans())).toEqual(
            expect.arrayContaining(["cli.run", "cli.find", "cli.exit"]),
          );

          // Its closing step ran once, by the time `main` answered, and found every span ended and no more to come.
          const closes = store.journal.closes();

          expect(closes.length, `${label}: the store's closing step ran once`).toBe(1);

          const [closed = []] = closes;

          expect(
            closed.filter((span) => !span.ended).map((span) => span.name),
            `${label}: spans still open at the closing step`,
          ).toEqual([]);
          expect(closed.length, `${label}: spans made after the closing step`).toBe(
            store.journal.spans().length,
          );

          expect(run.code, `${label}: the exit code`).toBe(baseline.code);
          expect(run.out, `${label}: standard output`).toEqual(baseline.out);
          expect(run.err, `${label}: standard error`).toEqual(baseline.err);
        }
      }

      expect(
        reachedAll(reached, [
          "bases",
          ...BASE_IDS.flatMap((id) => [`a/${id}`, `b/${id}`, `n/${id}`]),
        ]),
      ).toEqual([]);
    }),
  check,
);

// K26. Plant: take the first of two stores, and the exit code is not 2; name only two of three, and the line differs;
// treat a store with no `default` condition as a warning, and the exit code is not 2; take any string as the field, and
// a `..` subpath is loaded; name the `cli` field in the message, and the line differs.
it.effect.prop(
  "K26 property: a store that stops the start ends with exit code 2 and one line `kalfa: <message>` naming every package, sorted, with no output, no handler run and no store loaded",
  { seed },
  ({ seed: drawn }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();

      for (const found of yield* refusingStores(drawn)) {
        reached.add(found.id);

        const before = yield* Ref.get(found.ran);
        const run = yield* runOn(found.repo, found.args);
        const label = `${found.id}: ${found.message}`;

        expect(run.code, label).toBe(2);
        expect(run.err, `${label}: standard error`).toEqual([modelFailure(found.message)]);
        expect(run.out, `${label}: standard output`).toEqual([]);
        expect((yield* Ref.get(found.ran)) - before, `${label}: no handler ran`).toBe(0);
        expect(holdsRaw(run.err[0] ?? ""), label).toBe(false);
        expect(
          run.err[0]?.includes(repoFolder(drawn)),
          `${label}: the line names the repo's folder`,
        ).toBe(false);

        const loaded = run.calls.filter(Call.$is("Load")).map((call) => call.specifier);

        expect(
          loaded.filter((specifier) => found.untouched.includes(specifier)),
          `${label}: a store was loaded`,
        ).toEqual([]);
      }

      expect(reachedAll(reached, REFUSING_IDS)).toEqual([]);
    }),
  check,
);

// K27. Plant: refuse the start when the import throws, and the exit code is 2; read `layer` without `Object.hasOwn`, and
// the prototype's Layer dies at build and no warning prints; skip `Layer.isLayer`, and the build dies and the run ends
// 2; let the build's failure into the run, and the exit code is 2; warn when the build fails, and standard error differs;
// catch only the build's typed failure, and a death while it builds ends the run 2; let the closing step's death into the
// exit, and the exit code is 2; print the warning's message raw, and a line break splits it; run under the store's
// tracer as it is, and a store whose span(), end() or attribute() throws kills `main` or changes the exit code; guard
// only span(), and the m/* rows die; guard span() and end() but not attribute(), and the r/* rows die.
it.effect.prop(
  "K27 property: a store that is broken changes neither what the run prints nor its exit code, except that one that does not load prints one warning line first",
  { seed },
  ({ seed: drawn }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();
      const all = (yield* bases(drawn)).filter((one) => GOING_ON.includes(one.id));

      expect(
        reachedAll(new Set(all.map((one) => one.id)), GOING_ON),
        "a base the law must cross was not made",
      ).toEqual([]);

      // Each class meets one of the ways a run ends, and the seed moves which: a class crossed with all of them is four times the runs for no new class.
      const turn = drawn.nums[0] ?? 0;

      for (const [row, base] of all.entries()) {
        for (const [index, found] of brokenStores(drawn, base).entries()) {
          if ((index + turn) % all.length !== row) {
            continue;
          }

          reached.add(found.id);

          const label = `${found.id}/${base.id}`;
          const baseline = yield* runOn(found.baseline, base.args);
          const run = yield* runOn(found.repo, base.args);
          const warning = found.warning === undefined ? [] : [modelWarning(found.warning)];

          expect(run.err, `${label}: standard error`).toEqual([...warning, ...baseline.err]);
          expect(run.out, `${label}: standard output`).toEqual(baseline.out);
          expect(run.code, `${label}: the exit code`).toBe(baseline.code);

          for (const line of warning) {
            expect(holdsRaw(line), `${label}: the warning holds a raw character`).toBe(false);
          }

          if (found.journal !== undefined) {
            expect(found.journal.built(), `${label}: the store's Layer began to build`).toBe(
              found.built,
            );
            expect(found.journal.closes().length, `${label}: the store's closing step ran`).toBe(
              found.closed,
            );
          }
        }
      }

      expect(reachedAll(reached, BROKEN_IDS)).toEqual([]);
    }),
  check,
);

// K28. Plant: provide the whole built context in place of the tracer alone, and the handler's line goes to the store's
// console and its path resolves from the store's.
it.effect.prop(
  "K28 property: only the tracer of a store reaches a handler, so a Console and a Path it gives beside it change neither a line the handler prints nor where its path starts",
  { seed },
  ({ seed: drawn }) =>
    Effect.gen(function* () {
      const text = at(drawn.words, 6);
      const segments = [at(drawn.words, 2), at(drawn.words, 3)];
      const world = yield* buildWorld(drawn, [
        Step.Log({ text }),
        Step.Resolve({ segments }),
        Step.Probe(),
      ]);
      const store = makeStore({ beside: true });
      const repo = storeIn("own", drawn, world.repo, spansEntry(store.layer));
      const args = [at(world.specs, 0).root, "act"];
      const run = yield* runOn(repo, args);
      const baseline = yield* runOn(withoutStores(repo), args);

      expect(store.journal.built(), "the store's Layer was built").toBe(1);
      expect(run.out, "standard output").toEqual([
        text,
        posix.resolve(repoFolder(drawn), ...segments),
        at(world.specs, 0).probe,
      ]);
      expect(store.journal.console(), "what the store's console was given").toEqual([]);
      expect(names(store.journal.spans()), "the spans the store was given").toEqual(
        names(baseline.spans),
      );
      expect(run.err, "standard error").toEqual(baseline.err);
      expect(run.code, "the exit code").toBe(baseline.code);
    }),
  check,
);

// K29. Plant: keep the interruption's line inside `cli.run` only, and a stop while the store builds prints none; add the
// outer line and keep the inner one, and a stop while a handler waits prints two; close the store without making its
// closing step interruptible, and a stop while the store closes never ends.
it.effect.prop(
  "K29 property: a run stopped from outside while its store builds, while a handler waits or while its store closes ends standard error with exactly one `kalfa was stopped.` line",
  { seed },
  ({ seed: drawn }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();
      const stopped = modelFailure("kalfa was stopped.");
      const world = yield* buildWorld(drawn, [Step.Log({ text: "before" })]);
      const root = at(world.specs, 0).root;

      // The store's Layer never finishes building.
      {
        const started = yield* Deferred.make<void>();
        const store = makeStore({
          build: "never",
          onBuild: Effect.asVoid(Deferred.succeed(started, undefined)),
        });

        const run = yield* runStopped(
          storeIn("own", drawn, world.repo, spansEntry(store.layer)),
          [root, "act"],
          started,
        );

        reached.add("building");
        expect(run.reached, "building: the run reached the store's Layer").toBe(true);
        expect(run.ended, "building: the run ended once it was stopped").toBe(true);
        expect(run.err, "building: standard error").toEqual([stopped]);
      }

      // The store is built and a handler waits for ever.
      {
        const started = yield* Deferred.make<void>();
        const store = makeStore();

        const waiting = buildRepo(repoFolder(drawn), [
          {
            name: packageName(drawn, 0),
            lists: ["dependencies"],
            installed: true,
            kalfa: { cli: "./cli" },
            entry: exporting(holding(root, started)),
          },
        ]);

        const run = yield* runStopped(
          storeIn("own", drawn, waiting, spansEntry(store.layer)),
          [root, "act"],
          started,
        );

        reached.add("handling");
        expect(run.reached, "handling: the run reached the handler").toBe(true);
        expect(store.journal.built(), "handling: the store's Layer was built").toBe(1);
        expect(run.ended, "handling: the run ended once it was stopped").toBe(true);
        expect(run.err, "handling: standard error").toEqual([stopped]);
      }

      // The run has ended and the store's closing step waits for ever.
      {
        const started = yield* Deferred.make<void>();
        const store = makeStore({
          close: "hangs",
          onClose: Effect.asVoid(Deferred.succeed(started, undefined)),
        });

        const run = yield* runStopped(
          storeIn("own", drawn, world.repo, spansEntry(store.layer)),
          [root, "act"],
          started,
        );

        reached.add("closing");
        expect(run.reached, "closing: the run reached the store's closing step").toBe(true);
        expect(run.ended, "closing: the run ended once it was stopped").toBe(true);
        expect(run.err, "closing: standard error").toEqual([stopped]);
      }

      expect(reachedAll(reached, ["building", "handling", "closing"])).toEqual([]);
    }),
  check,
);

const METHODS: ReadonlyArray<Method> = [
  "span",
  "end",
  "attribute",
  "event",
  "addLinks",
  "spanId",
  "traceId",
];

/** The calls whose throw drops the whole span: the store could not make it, or could not say its ids. */
const MAKING: ReadonlyArray<Method> = ["span", "spanId", "traceId"];

// K31. Plant: take the try out of span(), and the program dies; hand the store Effect's parent as it is, and a store
// span's parent is not one it made; give a dropped span's children the dropped span as parent, and the parent is not one
// the store made; read the ids after the try, and the program dies; keep no status of our own and read the store's, and
// the span ended by hand under a store whose end() throws gets end twice; drop the store after its first throw, and the
// spans after it are missing; leave event() or addLinks() unguarded, and the program dies; pass a link's span on as it
// is, and the store's link points at a span it did not make; map an external parent to none, and the root's parent is
// missing; give Effect our own ids in place of the store's, and the ids Effect holds differ; keep Effect's sampling in
// place of the store's, and a span the store marked not sampled is sampled; pass attribute(), event() or addLinks() on
// after the end, and the store's span gets a call after its end.
it.effect.prop(
  "K31 property: under a store whose tracer or spans throw, a program ends with its own value, and the store gets every span it did not throw for, each under the nearest span it made, with every call it did not throw for, links only to spans it made or to outside, and one end with no call after it, while Effect holds the store's ids and sampling",
  { seed },
  ({ seed: drawn }) =>
    Effect.gen(function* () {
      const reached = new Set<string>();
      const shape = tree(drawn);
      const order = opening(shape);
      const value = at(drawn.words, 11);
      const external = Tracer.externalSpan({
        spanId: `s${at(drawn.words, 10)}`,
        traceId: `t${at(drawn.words, 9)}`,
      });
      const nameOf = (index: number) => at(shape.nodes, index).name;

      const targets: ReadonlyArray<readonly [string, Throws["on"]]> = [
        ["every", "every"],
        ["root", [nameOf(0)]],
        ["inner", [nameOf(shape.inner)]],
      ];

      const classes: ReadonlyArray<readonly [string, Throws | undefined]> = [
        ["none", undefined],
        ...METHODS.flatMap((method) =>
          targets.map(([target, on]): readonly [string, Throws] => [
            `${method}/${target}`,
            { method, on },
          ]),
        ),
      ];

      for (const rooted of ["none", "external"] as const) {
        const root = rooted === "external" ? Option.some(external) : Option.none();

        for (const [name, throws] of classes) {
          const id = `${name}/${rooted}`;
          // The store says its root is not sampled, so a child's sampling follows the store's own word.
          const store = storeTracer(throws, [nameOf(0)]);
          const run = traced(shape, external, root, value);
          const exit = yield* Effect.exit(Effect.withTracer(run.program, guard(store.tracer)));

          reached.add(id);
          expect(exit, `${id}: the program's exit`).toStrictEqual(Exit.succeed(value));

          const dropped = (index: number) =>
            MAKING.some((method) => throwsOn(throws, method, nameOf(index)));
          const kept = store
            .made()
            .filter((span) => !MAKING.some((method) => throwsOn(throws, method, span.name)));
          const ofStore = (index: number) => kept.find((span) => span.name === nameOf(index));

          // A span as the law names it: the outside span, one the store made and kept, or anything else.
          const label = (span: Tracer.AnySpan | undefined): string => {
            if (span === undefined) {
              return "none";
            }

            if (span === external) {
              return "external";
            }

            return span instanceof StoreSpan && kept.includes(span) ? span.name : "not the store's";
          };

          // Where a span's children and links go in the store's tree: the span the store made, or for one it threw for, its nearest parent the store made.
          const nearest = (index: number | undefined): string => {
            let next = index;

            while (next !== undefined && dropped(next)) {
              next = at(shape.nodes, next).parent;
            }

            return next === undefined ? label(Option.getOrUndefined(root)) : nameOf(next);
          };

          // A link goes to the store only when the store made its span: one to a span it threw for has nothing to point at.
          const linked = (targets: ReadonlyArray<number | "external">) =>
            targets.flatMap((target) => {
              if (target === "external") {
                return ["external"];
              }

              return dropped(target) ? [] : [nameOf(target)];
            });

          // Whether the span Effect holds is sampled: the store's word for a span it made, else what its parent says.
          const sampled = (index: number): boolean => {
            const parent = at(shape.nodes, index).parent;
            const inherited = parent === undefined ? true : sampled(parent);

            return !dropped(index) && index === 0 ? false : inherited;
          };

          // The trace a span Effect holds is in: the store's, for a span it made or one under it, or the outside one.
          const traceOf = (index: number | undefined): string | undefined => {
            if (index === undefined) {
              return Option.getOrUndefined(Option.map(root, (span) => span.traceId));
            }

            return dropped(index)
              ? traceOf(at(shape.nodes, index).parent)
              : ofStore(index)?.ownTraceId();
          };

          for (const node of shape.nodes) {
            const span = run.held().get(node.index);
            const own = ofStore(node.index);
            const trace = traceOf(node.index);

            expect(span?.sampled, `${id}: whether Effect's ${node.name} is sampled`).toBe(
              sampled(node.index),
            );

            if (own !== undefined) {
              expect(span?.spanId, `${id}: the span id Effect holds for ${node.name}`).toBe(
                own.ownSpanId(),
              );
              expect(own.sampled, `${id}: whether the store's ${node.name} is sampled`).toBe(
                sampled(node.index),
              );
            }

            if (trace !== undefined) {
              reached.add(own === undefined ? "trace-of-dropped" : "trace-of-made");
              expect(span?.traceId, `${id}: the trace id Effect holds for ${node.name}`).toBe(
                trace,
              );
            }
          }

          expect(
            kept.map((span) => span.name).toSorted(),
            `${id}: the spans the store kept`,
          ).toEqual(
            shape.nodes
              .filter((node) => !dropped(node.index))
              .map((node) => node.name)
              .toSorted(),
          );

          for (const [position, index] of order.entries()) {
            const span = ofStore(index);

            if (span === undefined) {
              continue;
            }

            const parent = at(shape.nodes, index).parent;
            const expected = nearest(parent);

            if (parent !== undefined && dropped(parent)) {
              reached.add(
                `parent-after-drop/${expected === "none" || expected === "external" ? expected : "made"}`,
              );
            }

            expect(
              label(Option.getOrUndefined(span.parent)),
              `${id}: the parent of ${span.name}`,
            ).toBe(expected);

            const earlier = order.slice(0, position);
            const previous = earlier.at(-1);
            const creation = linked([...(previous === undefined ? [] : [previous]), "external"]);
            const added = throwsOn(throws, "addLinks", span.name)
              ? []
              : linked([...earlier, "external"]);

            if (earlier.some(dropped)) {
              reached.add("link-to-dropped");
            }

            expect(
              span.links.map((link) => label(link.span)),
              `${id}: the links of ${span.name}`,
            ).toEqual([...creation, ...added]);

            expect(span.attributes, `${id}: the attributes of ${span.name}`).toEqual(
              throwsOn(throws, "attribute", span.name)
                ? new Map()
                : new Map([
                    [`a${index}`, index],
                    [`b${index}`, index],
                  ]),
            );

            expect(
              span.events.map(([event]) => event),
              `${id}: the events of ${span.name}`,
            ).toEqual(throwsOn(throws, "event", span.name) ? [] : [`e${index}`]);

            expect(span.ends, `${id}: the times ${span.name} got end`).toBe(1);
            expect(span.received.at(-1), `${id}: the last call ${span.name} got`).toBe("end");

            if (index === shape.hand && throwsOn(throws, "end", span.name)) {
              reached.add("hand-ended/end-throws");
            }
          }
        }
      }

      expect(
        reachedAll(reached, [
          ...classes.flatMap(([name]) => [`${name}/none`, `${name}/external`]),
          "parent-after-drop/made",
          "parent-after-drop/none",
          "parent-after-drop/external",
          "link-to-dropped",
          "hand-ended/end-throws",
          "trace-of-made",
          "trace-of-dropped",
        ]),
      ).toEqual([]);
    }),
  check,
);
