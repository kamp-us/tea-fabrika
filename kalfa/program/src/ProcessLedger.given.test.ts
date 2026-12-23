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
  Fiber,
  Option,
  Queue,
  Result,
  Schema,
  SchemaGetter,
  SchemaTransformation,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { check } from "./InboxLedger.test-support.ts";
import { Journal, Process, Program, State, Supervisor } from "./index.ts";
import { readsDown } from "./internal/registry.ts";
import { EndOwner, Writer } from "./internal/self.ts";
import { entriesOf, memoryLedger } from "./JournalLedger.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { mail, on, place, ready } from "./ProcessLedger.recover.test-support.ts";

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

/** What a program's own argument code could reach each time it ran, and what the cleanup it left could reach. */
interface Read {
  readonly who: string;
  readonly at: "decode" | "encode" | "check" | "end" | "save";
  readonly values: readonly unknown[];
  readonly runtime: boolean;
}
/** Leaves a cleanup with the scope around it, if there is one. */
const leaves = (end: (context: Context.Context<never>) => void) =>
  Effect.gen(function* () {
    const scope = yield* Effect.serviceOption(Scope.Scope);
    if (Option.isNone(scope)) return;
    const note = Effect.contextWith((context: Context.Context<never>) =>
      Effect.sync(() => end(context)),
    );
    yield* Effect.addFinalizer(() => note).pipe(Effect.provideService(Scope.Scope, scope.value));
  });
/** An argument whose program notes what is around it as it writes, reads or checks one. */
const noting = (reads: Read[], who: string) => {
  const note = (at: Read["at"], context: Context.Context<never> | undefined) => {
    const all = context?.mapUnsafe ?? new Map<string, unknown>();
    const values = keys.flatMap((key) => all.get(tags[key].key) ?? []);
    reads.push({ who, at, values, runtime: all.has(Journal.key) });
  };
  const through = (at: Read["at"]) =>
    SchemaGetter.transformEffect((text: string) =>
      Effect.contextWith((context: Context.Context<never>) => {
        note(at, context);
        return Effect.as(
          leaves((around) => note("end", around)),
          text,
        );
      }),
    );
  return Schema.String.pipe(
    Schema.decodeTo(Schema.String, { decode: through("decode"), encode: through("encode") }),
    Schema.check(
      Schema.makeFilter(() => {
        note("check", Fiber.getCurrent()?.context);
        return true;
      }),
    ),
  );
};

/** One operation that a program may need, and a service that answers it. */
const contract = {
  role: "help",
  path: [],
  operation: "help",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Help extends Context.Service<Help, Program.Provider<typeof contract>>()("test/given/Help") {}
const helped = (has: boolean) =>
  (has
    ? Context.make(Help, { contract, call: Effect.succeed })
    : Context.empty()) as Context.Context<never>;

interface Look {
  readonly who: string;
  readonly at: "init" | "step" | "output";
  readonly keys: readonly string[];
  readonly values: readonly unknown[];
  readonly wait: number;
  readonly word?: unknown;
  readonly recipient: unknown;
  readonly build: unknown;
}
const Work = Schema.Literals(["look", "fall", "child", "sleep", "die", "tell", "say"]).annotate({
  actions: [],
});
const nameOf = Process.Name.make;
const Kept = State.make("kept", { schema: Schema.String, defaultValue: () => "" });

const world = (
  argument: (who: string) => Schema.Codec<string, string, unknown, unknown> = () => Schema.String,
  needs: Program.Declaration["needs"] = [],
  input: (who: string) => Schema.Codec<string, string, unknown, unknown> = () => Work,
  event: Schema.Codec<string, string> = Schema.String,
) => {
  const looks: Look[] = [];
  /** What each cleanup of a program could reach when it ran. */
  const ends: Pick<Look, "who" | "at" | "values">[] = [];
  const looked = (who: string, at: Look["at"], word?: unknown) =>
    Effect.contextWith((context: Context.Context<never>) =>
      Effect.gen(function* () {
        const wait = yield* Program.AskWait;
        const recipient = yield* ProcessLedger.Recipient;
        const build = yield* ProcessLedger.writerBuild;
        const { mapUnsafe } = context;
        looks.push({
          who,
          at,
          keys: [...mapUnsafe.keys()].sort(),
          values: keys.flatMap((key) => mapUnsafe.get(tags[key].key) ?? []),
          wait: Duration.toMillis(wait),
          word,
          recipient,
          build,
        });
        yield* leaves(({ mapUnsafe: left }) =>
          ends.push({ who, at, values: keys.flatMap((key) => left.get(tags[key].key) ?? []) }),
        );
      }),
    );
  let fallen = false;
  let ill = true;
  let acts = false;
  let kid: ProcessLedger.ChildSpec<Program.Any> | undefined;
  const load = (who: string, name: string) => {
    const declaration = Program.make(name, {
      args: { said: argument(who) as Schema.Codec<string, string> },
      inputs: { work: (input(who) as Schema.Codec<string, string>).annotate({ actions: [] }) },
      outputs: { n: Schema.Int },
      events: { said: event },
      startup: { actions: [] },
      // Its handlers are typed as if it needed nothing: each asks for what it looks for by itself.
      needs: needs as [],
    });
    const implementation = Program.implement(declaration, {
      init: ({ args }) => looked(who, "init", args.said),
      inputs: {
        work: (act, { args }) =>
          Effect.gen(function* () {
            yield* looked(who, "step", args.said);
            yield* Kept.set(act);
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
            if (act === "tell") yield* Process.send(nameOf("kid"), "told");
            if (act === "say") yield* Program.emit(declaration, "said", "hello");
          }) as Effect.Effect<void>,
      },
      outputs: () =>
        Effect.gen(function* () {
          yield* looked(who, "output");
          if (acts) {
            const journal = yield* Effect.serviceOption(Journal);
            if (Option.isSome(journal)) yield* Effect.exit(journal.value.open("stray"));
            const process = yield* Effect.serviceOption(Process);
            if (Option.isSome(process))
              yield* Effect.exit(process.value.startChild(kid!, { id: "stray" }));
          }
          return { n: 1 };
        }) as Effect.Effect<{ n: number }>,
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
    more?: Pick<
      Parameters<typeof ProcessLedger.recover>[0],
      "guard" | "holdOnExhaustion" | "sendFrom"
    >,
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
  /** From here on outputs open a journal and start a child, with what they find for it. */
  const act = () => {
    acts = true;
  };
  return { looks, ends, programs, open, start, send, quiet, heal, act };
};

/** A message that waits when a version changes. The next version has to be able to read it. */
const waiting = {
  revision: Number.MAX_SAFE_INTEGER,
  position: Number.MAX_SAFE_INTEGER,
  type: "message",
  body: { _tag: "work", data: "look" },
};
/** Every way a process of this place comes to run: started by the app, by a step, after a fall, under another version, after a reopen. */
const everyWay = Effect.fnUntraced(function* (
  w: ReturnType<typeof world>,
  opener: Context.Context<never>,
  caller: Context.Context<never>,
  contextOf?: (program: object) => Context.Context<never>,
  /** How the next version reads the state that the one before it saved. */
  saved: Schema.Codec<string, string, unknown, unknown> = Schema.String,
) {
  const memory = yield* memoryLedger();
  /** Each row that a journal saved, with the build that a host would stamp on it. */
  const rows: { readonly stream: string; readonly build: unknown }[] = [];
  const ledger: typeof memory = {
    ...memory,
    append: (stream, ...row) =>
      Effect.andThen(
        Effect.map(ProcessLedger.writerBuild, (build) => rows.push({ stream, build })),
        memory.append(stream, ...row),
      ),
  };
  const stage: number[] = [];
  const builds = { first: new Set<unknown>(), next: new Set<unknown>() };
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
            Effect.map(
              check.fits([waiting], 0, () => saved),
              (fits) => (fits ? "selected" : "refused"),
            ),
        }),
      );
      expect(moved).toBe(true);
      const before = rows.length;
      yield* call(w.send(service, "main", "look", "after"));
      stage.push(w.looks.length);
      for (const [index, { stream, build }] of rows.entries())
        if (stream.startsWith("journal/")) builds[index < before ? "first" : "next"].add(build);
      yield* Scope.close(scope, Exit.void).pipe(Effect.provideContext(opener));
    }),
  );
  return { ledger, stage, builds };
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
      const w = world();
      const { stage, builds } = yield* everyWay(
        w,
        Context.merge(from("opener", opener), settings(7)),
        Context.merge(from("caller", caller), settings(9)),
        answers(w),
      );
      // A host stamps each row with the build that wrote it.
      expect(builds).toEqual({ first: new Set(["1"]), next: new Set(["2"]) });
      // The same work where nobody holds anything of their own shows the runtime's parts.
      const none = { a: false, b: false, c: false, d: false };
      const bare = world();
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
      expect(new Set(w.ends.map(({ who, at }) => who + " " + at))).toEqual(
        new Set(w.looks.map((look) => look.who + " " + look.at)),
      );
      for (const { who, at, values } of w.ends)
        expect(values, who + " " + at + " cleanup").toEqual(
          said(who, drawn[who as keyof typeof drawn]),
        );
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
      const w = world();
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
      const w = world();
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
  "C6 property: outputs run and clean up with what their program is given, whoever reads them, and with the reader's services when the read names nothing",
  { one: held, reader: held, history: Arbitrary.schema(Schema.Boolean) },
  ({ one, reader, history }) =>
    Effect.gen(function* () {
      const w = world();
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
            w.ends.length = 0;
            const { read } = yield* ledger.transaction((tx) => ({
              read: ProcessLedger.observation(
                tx,
                {
                  name: nameOf("main"),
                  id,
                  program: w.programs.one,
                  version: "1",
                  ...(services ? { given: services } : {}),
                },
                undefined,
                history && "history",
              ),
            }));
            const { outputs } = Option.getOrThrow(
              yield* read.pipe(Effect.provideContext(from("reader", reader))),
            );
            // A read cleans up after itself, with what the program is given. The project stays open.
            if (services)
              expect(w.ends.map(({ at, values }) => [at, values])).toEqual(
                history ? [] : [["output", said("one", one)]],
              );
            // The history of its requests needs nothing that the program shows, so none of its code runs.
            expect(outputs).toEqual(history ? {} : { n: 1 });
            expect(w.looks.map(({ at, values }) => [at, values])).toEqual(
              history ? [] : [["output", services ? said("one", one) : said("reader", reader)]],
            );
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

// Plant: tell `opened` all that a process starts from.
it.effect.prop(
  "C6 property: outputs read from outside find no part of a running process, also when the installation answers with one, and save nothing",
  { one: held, reader: held },
  ({ one, reader }) =>
    Effect.gen(function* () {
      const w = world();
      let given: ((program: object) => Context.Context<never>) | undefined;
      let parts = Context.empty() as Context.Context<never>;
      const ledger = yield* Ledger.pipe(Effect.provide(MemoryLedger.layer()));
      yield* on(
        ledger,
        Effect.gen(function* () {
          const service = yield* w.open(
            ledger,
            () => Context.merge(from("one", one), parts),
            (of) => {
              given = of;
            },
          );
          const { id } = ready(yield* w.start(service));
          yield* w.quiet;
          const saved = Effect.gen(function* () {
            const names = yield* Stream.runCollect(ledger.streams(""));
            return yield* Effect.forEach(names, (name) =>
              Effect.map(entriesOf(ledger, name), (rows) => [name, rows.length]),
            );
          });
          const before = yield* saved;
          w.looks.length = 0;
          w.act();
          parts = Context.mergeAll(
            Context.make(Process, service),
            Context.make(Journal, yield* Journal),
            Context.make(Supervisor, yield* Supervisor),
            Context.make(Program.AskWait, Duration.millis(1)),
            Context.make(ProcessLedger.Recipient, id),
            Context.make(Writer, "1"),
            Context.make(EndOwner, () => Effect.void),
          ) as Context.Context<never>;
          const { read } = yield* ledger.transaction((tx) => ({
            read: ProcessLedger.observation(tx, {
              name: nameOf("main"),
              id,
              program: w.programs.one,
              version: "1",
              given: given!(w.programs.one),
            }),
          }));
          const { outputs } = Option.getOrThrow(
            yield* read.pipe(
              Effect.provideContext(from("reader", reader)),
              Effect.provideService(Process, service),
            ),
          );
          expect(outputs).toEqual({ n: 1 });
          const [look] = w.looks;
          expect(look).toMatchObject({ recipient: undefined, build: undefined });
          expect(look!.keys).toContain(Clock.Clock.key);
          for (const { key } of [
            Process,
            Journal,
            Supervisor,
            Program.AskWait,
            ProcessLedger.Recipient,
            Writer,
            EndOwner,
          ])
            expect(look!.keys).not.toContain(key);
          yield* w.quiet;
          expect(yield* saved).toEqual(before);
        }),
      );
    }).pipe(Effect.scoped),
  depth,
);

// Plants: decode with the services of the fiber that opens; encode with the caller's.
it.effect(
  "C5 scenario: arguments are written and read with the program's own services, at its start, after a fall and a reopen, and time goes on",
  () =>
    Effect.gen(function* () {
      const w = world(() => Said);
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

// Plants: write or read the arguments of a start with the caller's services, those of a saved job with the opener's, and those of another
// version with the life's.
it.effect.prop(
  "C7 property: a program's argument, input and state code runs and cleans up with what the program is given, and never with the services of who starts, checks, changes, opens or closes it",
  { one: held, two: held, kid: held, opener: held, caller: held },
  ({ one, two, kid, opener, caller }) =>
    Effect.gen(function* () {
      const reads: Read[] = [];
      const code = (who: string) => noting(reads, who);
      const w = world(code, [], code);
      const own: Readonly<Record<string, Held>> = { one, two, kid };
      const contextOf = (program: object) => {
        const who = Object.keys(own).find(
          (key) => w.programs[key as keyof typeof w.programs] === program,
        )!;
        return from(who, own[who]!);
      };
      const { ledger, stage } = yield* everyWay(
        w,
        from("opener", opener),
        from("caller", caller),
        contextOf,
        code("two"),
      );
      expect(stage).toHaveLength(2);
      const exact = (who: readonly string[], when: string) => {
        for (const name of who)
          for (const at of ["decode", "check"] as const)
            expect(
              reads.some((read) => read.who === name && read.at === at),
              [when, name, at].join(" "),
            ).toBe(true);
        for (const read of reads) {
          const mine = said(read.who, own[read.who]!);
          // A plain check runs beside no service at all, or inside the code that reads the argument.
          if (read.at === "check" && !read.runtime) expect(read.values, when).toEqual([]);
          else
            expect([read.who, read.at, read.values, read.runtime], when).toEqual([
              read.who,
              read.at,
              mine,
              true,
            ]);
        }
        reads.length = 0;
      };
      expect(reads.some(({ at }) => at === "encode")).toBe(true);
      exact(["one", "two", "kid"], "first");
      yield* on(
        ledger,
        Effect.gen(function* () {
          const scope = yield* Scope.fork(yield* Effect.scope);
          yield* w.open(ledger, contextOf).pipe(Scope.provide(scope));
          yield* Scope.close(scope, Exit.void);
        }).pipe(Effect.provideContext(from("opener", opener))),
      );
      exact(["one", "kid"], "reopened");
      const { one: program } = w.programs;
      expect(
        yield* ProcessLedger.prepared(program, "main", Program.binding(program).declaration!, {
          said: "main",
        }).pipe(Effect.provideContext(from("caller", caller))),
      ).toBe(true);
      expect(reads.map(({ at, values }) => [at, values])).toEqual([["check", []]]);
    }).pipe(Effect.scoped),
  depth,
);

/** A plain check that notes the services around whatever runs it. */
const plainly = (reads: Read[]) =>
  Schema.String.check(
    Schema.makeFilter(() => {
      const all: ReadonlyMap<string, unknown> =
        Fiber.getCurrent()?.context.mapUnsafe ?? new Map<string, unknown>();
      const values = keys.flatMap((key) => all.get(tags[key].key) ?? []);
      reads.push({ who: "plain", at: "check", values, runtime: all.has(Journal.key) });
      return true;
    }),
  );
// Plants: run the check of a saved event, of a message, of a down message, of an event's words or of an output's waits without a fiber of its own.
it.effect.prop(
  "C7 property: a plain check that a host runs has nothing of that host around it: of a saved event, a message, a down message, an event's words and an output's waits",
  { reader: held },
  ({ reader }) =>
    Effect.gen(function* () {
      const reads: Read[] = [];
      const Plain = plainly(reads);
      const w = world(undefined, [], undefined, Plain);
      const ledger = yield* Ledger.pipe(Effect.provide(MemoryLedger.layer()));
      const around = Effect.provideContext(from("reader", reader));
      const alone = (when: string) => {
        expect(reads.length, when).toBeGreaterThan(0);
        for (const { values, runtime } of reads.splice(0))
          expect([values, runtime], when).toEqual([[], false]);
      };
      yield* on(
        ledger,
        Effect.gen(function* () {
          const service = yield* w.open(ledger, () => Context.empty());
          const { id } = ready(yield* w.start(service));
          yield* w.send(service, "main", "say", "say");
          reads.length = 0;
          const { read } = yield* ledger.transaction((tx) => ({
            read: ProcessLedger.observation(
              tx,
              { name: nameOf("main"), id, program: w.programs.one, version: "1" },
              undefined,
              "history",
            ),
          }));
          const { events } = Option.getOrThrow(yield* read.pipe(around));
          expect(events.map(({ event }) => event)).toEqual([
            { _tag: "event", name: "said", data: "hello" },
          ]);
        }),
      );
      alone("a saved event");
      const said = Program.say(Plain, (text) => ({ _tag: "notice", text }));
      const Down = Schema.Struct({ _tag: Plain }).annotate({ actions: [] });
      const declaration = Program.make("words", {
        args: {},
        inputs: { say: Schema.Struct({ word: Plain }).annotate({ actions: [] }) },
        outputs: { now: Program.sayWait(Plain, (text) => [text]) },
        events: { said },
        startup: { actions: [] },
        needs: [],
      });
      const implementation = Program.implement(declaration, {
        inputs: { say: () => Effect.void },
        outputs: () => Effect.succeed({ now: "a push" }),
      });
      const words = Result.getOrThrow(Program.bind({ declaration, implementation }));
      yield* Effect.sync(() => {
        expect(
          ProcessLedger.acceptsInput([words], "words", { _tag: "say", data: { word: "hello" } }),
        ).toBe(true);
        alone("a message");
        expect(readsDown(Down)).toBe(true);
        alone("a down message");
        expect(Program.wordsFrom(declaration, { name: "said", data: "hello" })).toEqual({
          _tag: "notice",
          text: "hello",
        });
        alone("the words of an event");
        expect(Program.waitsFrom(declaration, { now: "a push" })).toEqual(["a push"]);
        alone("the waits of an output");
      }).pipe(around);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: ask for what `runsWith` is to run before it has set the services aside, and the first check sees those of the flow.
it.effect.prop(
  "C7 property: a flow that tells on a step's event runs none of that event's code with its own services, its first plain check and the way it is saved among them",
  { flow: held, first: Arbitrary.schema(Schema.Boolean) },
  ({ flow, first }) =>
    Effect.gen(function* () {
      const reads: Read[] = [];
      // A check before its effects and one after them, whichever way it goes.
      const Said = plainly(reads).pipe(
        Schema.decodeTo(noting(reads, "event"), SchemaTransformation.passthrough()),
      );
      const Marked = Schema.declare((value: unknown): value is "mark" => value === "mark", {
        toCodecJson: () => {
          const all = Fiber.getCurrent()?.context.mapUnsafe;
          const values = keys.flatMap((key) => all?.get(tags[key].key) ?? []);
          reads.push({ who: "event", at: "save", values, runtime: !!all?.has(Journal.key) });
          return Schema.link<"mark">()(Schema.Literal("mark"), SchemaTransformation.passthrough());
        },
      });
      const declaration = Program.make("steps", {
        args: {},
        inputs: {},
        outputs: {},
        events: { said: Schema.Struct({ word: Said, mark: Marked }) },
        startup: { actions: [] },
        needs: [],
      });
      const own: unknown[] = [];
      const steps = Program.make("steps").pipe(
        Program.inputs(Schema.String, (word) =>
          Effect.gen(function* () {
            const { metadata } = yield* Program.Step;
            const tell = ProcessLedger.republish(
              declaration,
              "said",
              { word, mark: "mark" },
              metadata,
            );
            const look = Effect.contextWith((context: Context.Context<never>) =>
              Effect.sync(() =>
                own.push(keys.flatMap((key) => context.mapUnsafe.get(tags[key].key) ?? [])),
              ),
            );
            yield* first ? Effect.andThen(tell, look) : Effect.andThen(look, tell);
          }),
        ),
        Program.flow(declaration, () => Effect.void),
      );
      const program = Program.supervise(steps, { restart: ProcessLedger.restartAfter([]) });
      const ledger = yield* memoryLedger();
      yield* on(
        ledger,
        Effect.gen(function* () {
          const service = yield* ProcessLedger.recover({
            place,
            programs: [program],
            versions: new Map([[program, "1"]]),
            installation: {
              contextOf: () => from("flow", flow),
              waiting: new Set(),
              resolve: () => program,
              accepts: () => true,
              build: () => "1",
            },
          });
          ready(
            yield* service.startChild(
              { name: nameOf("main"), program, version: "1" },
              { id: "start" },
            ),
          );
          reads.length = 0;
          yield* service.send(nameOf("main"), "hello", { id: "say" });
          for (let i = 0; own.length === 0 || !reads.some(({ at }) => at === "decode"); i++) {
            if (i === 200) return yield* Effect.die(new Error("the flow said nothing"));
            yield* TestClock.adjust(1);
            yield* Effect.promise(() => new Promise((next) => setImmediate(next)));
          }
        }),
      );
      // What the flow held itself, before or after it told, stayed as it was.
      expect(own).toEqual([said("flow", flow)]);
      expect(new Set(reads.map(({ at }) => at))).toEqual(
        new Set(["save", "check", "encode", "decode", "end"]),
      );
      for (const { at, values, runtime } of reads)
        expect([at, values, runtime]).toEqual([at, [], false]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: look for a need among the caller's services; skip the look when the job is taken back.
it.effect.prop(
  "C7 property: whether a program has what it needs is asked of what it is given, not of who starts it",
  { given: Arbitrary.schema(Schema.Boolean), caller: Arbitrary.schema(Schema.Boolean) },
  ({ given, caller }) =>
    Effect.gen(function* () {
      const w = world(undefined, [{ service: Help, contract }]);
      const ledger = yield* memoryLedger();
      const around = Effect.provideContext(helped(caller));
      const contextOf = (has: boolean) => () => helped(has);
      const started = yield* on(
        ledger,
        Effect.gen(function* () {
          const service = yield* w.open(ledger, contextOf(given)).pipe(around);
          const answer = yield* w.start(service).pipe(around);
          if (given) {
            yield* w.send(service, "main", "child", "child").pipe(around);
            expect(new Set(w.looks.map(({ who }) => who))).toEqual(new Set(["one", "kid"]));
          }
          return answer._tag;
        }),
      );
      expect(started).toBe(given ? "started" : "not_started");
      if (!given) return;
      const again = (has: boolean) =>
        Effect.exit(on(ledger, w.open(ledger, contextOf(has)).pipe(around)));
      expect(Exit.isSuccess(yield* again(false))).toBe(false);
      expect(Exit.isSuccess(yield* again(true))).toBe(true);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: give the programs the plain service, whose sends ask no host.
it.effect(
  "C5 scenario: a program's own send goes through its host's check, as itself, also after a reopen",
  () =>
    Effect.gen(function* () {
      const w = world();
      const ledger = yield* memoryLedger();
      const sent: unknown[] = [];
      const open = w.open(ledger, () => Context.empty(), undefined, {
        sendFrom: (issuer, name, _key, message, _metadata, _replay, source) =>
          Effect.sync(() => {
            sent.push({ issuer, name, message, source });
          }),
      });
      // The app's own sends ask no host. This one is in the inbox already.
      const tell = (key: string) =>
        Effect.andThen(mail(ledger, nameOf("main"), key, { _tag: "work", data: "tell" }), w.quiet);
      const told = (issuer: unknown) => ({ issuer, name: "kid", message: "told", source: "main" });
      const id = yield* on(
        ledger,
        Effect.gen(function* () {
          const service = yield* open;
          const answer = ready(yield* w.start(service));
          yield* tell("tell");
          return answer.id;
        }),
      );
      expect(sent).toEqual([told(id)]);
      yield* on(ledger, Effect.andThen(open, tell("again")));
      expect(sent).toEqual([told(id), told(id)]);
    }).pipe(Effect.scoped),
);
