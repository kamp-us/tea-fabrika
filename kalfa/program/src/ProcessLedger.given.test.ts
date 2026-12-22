// What a process holds. With an installation that answers for its programs, each one holds what that answer names and the runtime's own
// parts. With no such answer a child holds the services of the call that started it.
import { expect, it } from "@effect/vitest";
import { child, EntryId, EntryName, Ledger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Arbitrary,
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Queue,
  Result,
  Schema,
  SchemaGetter,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";

import { check } from "./InboxLedger.test-support.ts";
import { Journal, Process, Program, Supervisor } from "./index.ts";
import { entriesOf, memoryLedger } from "./JournalLedger.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { on, place, ready } from "./ProcessLedger.recover.test-support.ts";

const depth = check(5);
const keys = ["a", "b", "c", "d"] as const;
type Key = (typeof keys)[number];
type Held = Readonly<Record<Key, boolean>>;
const tags = Object.fromEntries(
  keys.map((key) => [key, Context.Service<Key, string>("test/given/" + key)]),
) as Record<Key, Context.Service<Key, string>>;
/** The services of `held`, each saying who gave it. */
const from = (who: string, held: Held) =>
  keys.reduce(
    (context, key) => (held[key] ? Context.add(context, tags[key], who + ":" + key) : context),
    Context.empty() as Context.Context<never>,
  );
const said = (who: string, held: Held) =>
  keys.flatMap((key) => (held[key] ? [who + ":" + key] : []));
const held = Arbitrary.schema(Schema.Record(Schema.Literals(keys), Schema.Boolean));

/** An argument that only its program's own service can read or write. */
class Words extends Context.Service<Words, string>()("test/given/Words") {}
const Said = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transformEffect((text: string) =>
      Effect.map(Words, (word) => text.replace(word + " ", "")),
    ),
    encode: SchemaGetter.transformEffect((text: string) =>
      Effect.map(Words, (word) => word + " " + text),
    ),
  }),
);

interface Look {
  readonly who: string;
  readonly at: "init" | "step" | "output";
  readonly keys: readonly string[];
  readonly values: readonly unknown[];
  readonly wait: number;
  readonly word?: unknown;
}
const Work = Schema.Literals(["look", "fall", "child", "sleep", "die"]).annotate({ actions: [] });
const nameOf = Process.Name.make;

const world = (words: boolean) => {
  const looks: Look[] = [];
  const looked = (who: string, at: Look["at"], word?: unknown) =>
    Effect.contextWith((context: Context.Context<never>) =>
      Effect.map(Program.AskWait, (wait) => {
        const { mapUnsafe } = context;
        looks.push({
          who,
          at,
          keys: [...mapUnsafe.keys()].sort(),
          values: keys.flatMap((key) => mapUnsafe.get(tags[key].key) ?? []),
          wait: Duration.toMillis(wait),
          word,
        });
      }),
    );
  let fallen = false;
  let ill = true;
  let kid: ProcessLedger.ChildSpec<Program.Any> | undefined;
  const load = (who: string, name: string) => {
    const declaration = Program.make(name, {
      args: { said: (words ? Said : Schema.String) as Schema.Codec<string, string> },
      inputs: { work: Work },
      outputs: { n: Schema.Int },
      events: {},
      startup: { actions: [] },
      needs: [],
    });
    const implementation = Program.implement(declaration, {
      init: ({ args }) => looked(who, "init", args.said),
      inputs: {
        work: (act, { args }) =>
          Effect.gen(function* () {
            yield* looked(who, "step", args.said);
            if (act === "fall" && !fallen) {
              fallen = true;
              return yield* Effect.die("fell");
            }
            if (act === "die" && ill) return yield* Effect.die("ill");
            if (act === "sleep") {
              yield* Effect.sleep("1 hour");
              yield* looked(who, "step", yield* Clock.currentTimeMillis);
            }
            // A declaration has no word for the runtime's own parts, which every process holds.
            if (act === "child") yield* Process.startChild(kid!);
          }) as Effect.Effect<void>,
      },
      outputs: () => Effect.as(looked(who, "output"), { n: 1 }),
    });
    return Program.supervise(Result.getOrThrow(Program.bind({ declaration, implementation })), {
      restart: ProcessLedger.restartAfter([0, 0]),
    }) as unknown as Program.Any;
  };
  const programs = { one: load("one", "main"), two: load("two", "main"), kid: load("kid", "kid") };
  kid = {
    name: nameOf("kid"),
    program: programs.kid,
    version: "1",
    args: { said: "kid" },
  } as never;
  const quiet = Effect.repeat(
    Effect.andThen(
      TestClock.adjust(0),
      Effect.promise(() => new Promise((done) => setImmediate(done))),
    ),
    { times: 12 },
  );
  const open = (
    ledger: Effect.Success<ReturnType<typeof memoryLedger>>,
    contextOf?: (program: object) => Context.Context<never>,
    opened?: (given: (program: object) => Context.Context<never>) => void,
    more?: Pick<Parameters<typeof ProcessLedger.recover>[0], "guard" | "holdOnExhaustion">,
  ) =>
    ProcessLedger.recover({
      ...more,
      place,
      programs: Object.values(programs),
      versions: new Map([
        [programs.one, "1"],
        [programs.two, "2"],
        [programs.kid, "1"],
      ]),
      installation: {
        ...(contextOf ? { contextOf } : {}),
        ...(opened ? { opened } : {}),
        waiting: new Set(),
        resolve: (start) =>
          start.program === "kid"
            ? programs.kid
            : start.version === "2"
              ? programs.two
              : programs.one,
        accepts: () => true,
        build: (program) => (program === programs.two ? "2" : "1"),
      },
    });
  const start = (service: Effect.Success<ReturnType<typeof open>>) =>
    service.startChild(
      {
        name: nameOf("main"),
        program: programs.one,
        role: "root",
        version: "1",
        args: { said: "main" },
      } as never,
      { id: "start" },
    );
  const send = (
    service: Effect.Success<ReturnType<typeof open>>,
    to: string,
    act: string,
    id: string,
  ) => Effect.andThen(service.send(nameOf(to), { _tag: "work", data: act }, { id }), quiet);
  /** From here on nothing dies of `die`. */
  const heal = () => {
    ill = false;
  };
  return { looks, programs, open, start, send, quiet, heal };
};

/** Every way a process of this place comes to run: started by the app, by a step, after a fall, under another version, after a reopen. */
const everyWay = Effect.fnUntraced(function* (
  w: ReturnType<typeof world>,
  opener: Context.Context<never>,
  caller: Context.Context<never>,
  contextOf?: (program: object) => Context.Context<never>,
) {
  const ledger = yield* memoryLedger();
  const stage: number[] = [];
  yield* on(
    ledger,
    Effect.gen(function* () {
      const scope = yield* Scope.fork(yield* Effect.scope);
      const service = yield* w
        .open(ledger, contextOf)
        .pipe(Effect.provideContext(opener), Scope.provide(scope));
      const call = <A, E, R>(use: Effect.Effect<A, E, R>) =>
        use.pipe(Effect.provideContext(caller), Effect.provideService(Process, service));
      const { id } = ready(yield* call(w.start(service)));
      yield* call(w.send(service, "main", "child", "child"));
      yield* call(w.send(service, "main", "fall", "fall"));
      stage.push(w.looks.length);
      const moved = yield* call(
        service.change({
          name: nameOf("main"),
          id,
          from: "1",
          to: "2",
          program: w.programs.two,
          decide: (check) =>
            Effect.map(check.fits([], 0), (fits) => (fits ? "selected" : "refused")),
        }),
      );
      expect(moved).toBe(true);
      yield* call(w.send(service, "main", "look", "after"));
      stage.push(w.looks.length);
      yield* Scope.close(scope, Exit.void);
    }),
  );
  return { ledger, stage };
});

// Plants: add to the answer; take one way of starting out; one rule for both kinds of host.
it.effect.prop(
  "C5 property: a process holds what its installation answers for its own program and the runtime's parts, whoever started it and however",
  { one: held, two: held, kid: held, opener: held, caller: held },
  ({ one, two, kid, opener, caller }) =>
    Effect.gen(function* () {
      const settings = (wait: number) => Context.make(Program.AskWait, Duration.millis(wait));
      const answers = (w: ReturnType<typeof world>) => (program: object) =>
        program === w.programs.one
          ? from("one", one)
          : program === w.programs.two
            ? from("two", two)
            : from("kid", kid);
      const drawn = { one, two, kid };
      const w = world(false);
      const { stage } = yield* everyWay(
        w,
        Context.merge(from("opener", opener), settings(7)),
        Context.merge(from("caller", caller), settings(9)),
        answers(w),
      );
      // The same work where nobody holds anything of their own shows the runtime's parts.
      const none = { a: false, b: false, c: false, d: false };
      const bare = world(false);
      yield* everyWay(bare, settings(7), Context.empty(), () => Context.empty());
      const parts = (at: Look["at"]) => bare.looks.find((look) => look.at === at)!.keys;
      for (const key of [
        Journal.key,
        Supervisor.key,
        Process.key,
        Clock.Clock.key,
        Program.AskWait.key,
      ])
        expect(parts("step")).toContain(key);
      expect(from("one", none).mapUnsafe.size).toBe(0);
      for (const { who, at, keys: found, values, wait } of w.looks) {
        const own = drawn[who as keyof typeof drawn];
        expect(values, who + " " + at).toEqual(said(who, own));
        expect(found, who + " " + at).toEqual(
          [...parts(at), ...keys.filter((key) => own[key]).map((key) => tags[key].key)].sort(),
        );
        // A setting is as it was when the registry opened.
        expect(wait).toBe(7);
      }
      expect(new Set(w.looks.slice(0, stage[0]).map(({ who }) => who))).toEqual(
        new Set(["one", "kid"]),
      );
      expect(new Set(w.looks.slice(stage[0], stage[1]).map(({ who }) => who))).toEqual(
        new Set(["two"]),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "C5 property: with no answer for its programs a child holds the services of the call that started it",
  { opener: held, caller: held },
  ({ opener, caller }) =>
    Effect.gen(function* () {
      const w = world(false);
      yield* everyWay(w, from("opener", opener), from("caller", caller));
      expect(new Set(w.looks.map(({ who }) => who))).toEqual(new Set(["one", "two", "kid"]));
      for (const { who, values } of w.looks)
        expect([who, values]).toEqual([who, said("caller", caller)]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: take this way of starting out.
it.effect.prop(
  "C5 property: a life that an approval gives a held job holds the same, also when it begins at a reopen",
  { one: held, opener: held, reopens: Arbitrary.schema(Schema.Boolean) },
  ({ one, opener, reopens }) =>
    Effect.gen(function* () {
      const w = world(false);
      const ledger = yield* memoryLedger();
      const revives = yield* Queue.unbounded<Effect.Effect<boolean, unknown>>();
      yield* on(
        ledger,
        Effect.gen(function* () {
          const outer = yield* Effect.scope;
          const open = Effect.gen(function* () {
            const scope = yield* Scope.fork(outer);
            const service = yield* w
              .open(ledger, () => from("one", one), undefined, {
                holdOnExhaustion: ProcessLedger.isShared,
                guard: {
                  forJob: (owner, parked) => ({
                    owner,
                    parked,
                    begin: () => Effect.succeed(true),
                    unsaved: () => Effect.succeed("failed"),
                    timer: () => Effect.succeed({}),
                    input: () => Effect.succeed(true),
                    retry: () => Effect.succeed(true),
                    handoff: () => Effect.succeed(true),
                  }),
                  claim: (_job, stream, key, entry, expectedRevision) =>
                    ledger.append(stream, key, entry, { expectedRevision }),
                  exhausted: (_start, revive) => Effect.asVoid(Queue.offer(revives, revive)),
                },
              })
              .pipe(Effect.provideContext(from("opener", opener)), Scope.provide(scope));
            return { service, close: Scope.close(scope, Exit.void) };
          });
          const host = yield* open;
          const { id } = ready(yield* w.start(host.service));
          yield* w.send(host.service, "main", "die", "die");
          const revive = yield* Queue.take(revives);
          const facts = yield* entriesOf(ledger, ProcessLedger.streamOf(nameOf("main")));
          const { pid } = facts.findLast(({ type }) => type === "started")!.body as { pid: string };
          yield* ledger.append(
            ProcessLedger.streamOf(nameOf("main")),
            child(EntryName.make("owed"), EntryId.make(pid)),
            {
              type: "owed",
              body: { _tag: "owed", pid, approval: { id, request: "row", next: "next" } },
            },
          );
          w.looks.length = 0;
          w.heal();
          if (reopens) {
            yield* host.close;
            yield* open;
          } else expect(yield* revive).toBe(true);
          yield* w.quiet;
          expect(w.looks.some(({ at }) => at === "step")).toBe(true);
          for (const { who, values } of w.looks)
            expect([who, values]).toEqual(["one", said("one", one)]);
        }),
      );
    }).pipe(Effect.scoped),
  depth,
);

// Plants: leave out what the program is given; run every read with it, given or not.
it.effect.prop(
  "C6 property: outputs run with what their program is given, whoever reads them, and with the reader's services when the read names nothing",
  { one: held, reader: held },
  ({ one, reader }) =>
    Effect.gen(function* () {
      const w = world(false);
      let given: ((program: object) => Context.Context<never>) | undefined;
      const contextOf = () => from("one", one);
      const ledger = yield* Ledger.pipe(Effect.provide(MemoryLedger.layer()));
      yield* on(
        ledger,
        Effect.gen(function* () {
          const service = yield* w.open(ledger, contextOf, (of) => {
            given = of;
          });
          const { id } = ready(yield* w.start(service));
          yield* w.quiet;
          for (const services of [given!(w.programs.one), undefined]) {
            w.looks.length = 0;
            const { read } = yield* ledger.transaction((tx) => ({
              read: ProcessLedger.observation(tx, {
                name: nameOf("main"),
                id,
                program: w.programs.one,
                version: "1",
                ...(services ? { given: services } : {}),
              }),
            }));
            yield* read.pipe(Effect.provideContext(from("reader", reader)));
            expect(w.looks.map(({ at, values }) => [at, values])).toEqual([
              ["output", services ? said("one", one) : said("reader", reader)],
            ]);
          }
        }),
      );
      // A host with no answer has nothing to tell.
      const quiet = yield* memoryLedger();
      let told = false;
      yield* on(
        quiet,
        w.open(quiet, undefined, () => {
          told = true;
        }),
      );
      expect(told).toBe(false);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: decode with the services of the fiber that opens; encode with the caller's.
it.effect(
  "C5 scenario: arguments are written and read with the program's own services, at its start, after a fall and a reopen, and time goes on",
  () =>
    Effect.gen(function* () {
      const w = world(true);
      const contextOf = (program: object) =>
        Context.make(Words, program === w.programs.kid ? "kid" : "main") as Context.Context<never>;
      const wrong = Context.make(Words, "nobody") as Context.Context<never>;
      const { ledger } = yield* everyWay(w, wrong, wrong, contextOf);
      const before = w.looks.length;
      yield* on(
        ledger,
        Effect.gen(function* () {
          const service = yield* w.open(ledger, contextOf).pipe(Effect.provideContext(wrong));
          yield* w.send(service, "main", "look", "again");
          yield* w.send(service, "kid", "sleep", "sleep");
          expect(
            w.looks
              .slice(before)
              .filter(({ at }) => at === "step")
              .map(({ who }) => who),
          ).toEqual(["one", "kid"]);
          yield* TestClock.adjust("1 hour");
          yield* w.quiet;
        }),
      );
      for (const { who, at, word } of w.looks)
        if (at !== "output" && typeof word === "string")
          expect([who, word]).toEqual([who, who === "kid" ? "kid" : "main"]);
      expect(w.looks.filter(({ word }) => word === Duration.toMillis("1 hour"))).toHaveLength(1);
      const [claim] = yield* entriesOf(ledger, ProcessLedger.streamOf(nameOf("main")));
      expect(claim?.body).toMatchObject({ args: { said: "main main" } });
    }).pipe(Effect.scoped),
);
