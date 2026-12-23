// The optional members of a provider, as a program started from the start file gets them (ticket 4269).
import { expect, it } from "@effect/vitest";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Exit, Option, Schema, type Scope } from "effect";

import { Writer } from "./Given.test-support.ts";
import { waitFor } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { id as newId } from "./Send.test-support.ts";
import type { Choice } from "./Start.ts";
import {
  contract,
  file,
  key as request,
  lab,
  name,
  parts,
  stop,
  Watch,
} from "./Startup.test-support.ts";
import { openStartup, StartupHost } from "./startup.ts";
import { depth, draws } from "./Tree.test-support.ts";

type Part = keyof typeof parts;
type Provider = Program.Provider<Program.Operation>;
type Good = Provider & Record<string, unknown>;
const all = Object.keys(parts) as ReadonlyArray<Part>;
const without = (good: Good, key: string) =>
  Object.fromEntries(Object.entries(good).filter(([each]) => each !== key));
const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
/** Any of the members, none and all among them, and a turn that picks one. */
const some = { ...draws, bits: between(0, 7), turn: between(0, 5) };
interface Drawn {
  readonly id: number;
  readonly bits: number;
  readonly turn: number;
}
/** Every class in every run, each with a project of its own. */
const each =
  <C, E>(
    classes: (drawn: Drawn) => ReadonlyArray<C>,
    law: (drawn: Drawn, one: C) => Effect.Effect<void, E, Scope.Scope>,
  ) =>
  (drawn: Drawn) =>
    Effect.forEach(classes(drawn), (one) => Effect.scoped(law(drawn, one)), { discard: true });
type Entries = StartupHost["Service"]["installation"]["entries"];
const chosen = (bits: number) => all.filter((_, i) => bits & (1 << i));
const lines = (words: string) =>
  [
    "from . use config",
    "from /packs/fabrika use sync_tickets, mirror",
    "summon config as first",
    "summon config as second",
    words,
  ].join("\n");
const both = lines(
  "summon sync_tickets with { provider: @first } as tracker\nsummon mirror with { provider: @second } as copy",
);

/** A project whose host offers `offered`, and supplies each process with what `supplying` makes of a good provider. */
const project = Effect.fnUntraced(function* (
  n: number,
  offered: Readonly<Record<string, unknown>> | undefined,
  /** The members of the project's own service, when it has one. No program lists `my_part`. */
  own?: ReadonlyArray<Part | "my_part">,
  /** What the installed programs say they need, when it is not what the lab gave them. */
  needing: (entries: Entries) => Entries = (entries) => entries,
) {
  const made = yield* lab(n, 0, "shared");
  const { installation } = made.host;
  const entries = needing(installation.entries);
  const host = { ...made.host, installation: { ...installation, entries } };
  const seen: Array<readonly [who: string, by: string | undefined, input: number]> = [];
  const state = {
    supplying: (good: Good, _choice: Choice): unknown => good,
    /** The project stops just before it runs this name, so the start stays saved and has not run. */
    cut: undefined as string | undefined,
    /** A provider's call never answers, so a program that asks in its init stays there. */
    hangs: false,
  };
  let checked: Parameters<StartupHost["Service"]["registry"]>[0]["checked"] | undefined;
  const entryOf = (name: string) => entries.get("/packs/fabrika/" + name)!;
  const ownOf = (keys: ReadonlyArray<Part | "my_part">) => {
    const one = (who: string, contract: Program.Operation) => ({
      contract,
      call: (input: unknown) =>
        Effect.sync(() => {
          seen.push([who, "the project", input as number]);
          return input;
        }),
    });
    const members = keys.map(
      (key) => [key, one(key, key === "my_part" ? contract : parts[key])] as const,
    );
    return Object.assign(one("call", contract), Object.fromEntries(members));
  };
  const open = openStartup.pipe(
    Effect.provideService(
      StartupHost,
      StartupHost.of({
        ...host,
        ...(offered && {
          optional: new Map([[Watch.key, offered as Record<string, Program.Operation>]]),
        }),
        ...(own && { services: Context.make(Watch, ownOf(own) as unknown as Watch["Service"]) }),
        registry: (given) => {
          checked = given.checked;
          return Effect.map(host.registry(given), (registry) => ({
            ...registry,
            start: (child, call) =>
              Effect.suspend(() =>
                child.name === state.cut
                  ? Effect.die(new Error("the project stopped"))
                  : registry.start(child, call),
              ),
          }));
        },
        supply: (choice, need) => {
          if (choice.bindings.length === 0) return undefined;
          const by = choice.bindings[0]!.id;
          const one = (who: string, contract: Program.Operation, add: number) => ({
            contract,
            call: (input: unknown) =>
              Effect.suspend(() => {
                seen.push([who, by, input as number]);
                return state.hangs ? Effect.never : Effect.succeed((input as number) + add);
              }),
          });
          const good = Object.assign(
            one("call", need, 0),
            Object.fromEntries(
              Object.entries(offered ?? parts).map(([key, contract], i) => [
                key,
                one(key, contract as Program.Operation, 100 * (i + 1)),
              ]),
            ),
          );
          return state.supplying(good, choice) as Provider;
        },
      }),
    ),
  );
  /** The service as a step of this program reads it. */
  const watch = (program = "sync_tickets") =>
    Context.get(
      checked!.get(entryOf(program).program) as Context.Context<never> as Context.Context<Watch>,
      Watch,
    );
  /** A call in the name of a process that runs this program. */
  const as = <A, E>(
    who: typeof Process.Id.Type | undefined,
    call: Effect.Effect<A, E>,
    program = "sync_tickets",
  ) => {
    const { source, version } = entryOf(program);
    return call.pipe(
      Effect.provideService(ProcessLedger.Recipient, who),
      Effect.provideService(Writer, { registration: source.registration, version }),
      Effect.exit,
    );
  };
  return { ...made, open, seen, state, entryOf, watch, as };
});

// SO1. Plants: leave the members out; give every process the member of the first one's provider; swap a member for `call`.
it.effect.prop(
  "SO1 property: a process gets each member its host offers, from the provider its own line chose, and none its host does not offer",
  some,
  each(
    ({ bits }) => [0, bits, 7],
    Effect.fnUntraced(function* ({ id, turn }, bits) {
      const offered = chosen(bits);
      const p = yield* project(id, Object.fromEntries(offered.map((key) => [key, parts[key]])));
      const started = yield* p.open;
      const reports = yield* started.deploy(file("one", both));
      expect(reports.map((r) => r.status)).toEqual(["started", "started", "started", "started"]);
      const [first, second, tracker, copy] = reports.map((r) => r.actual!.id);
      const service = p.watch();
      expect(service.contract).toBe(p.entryOf("sync_tickets").declaration.needs[0]!.contract);
      for (const key of all)
        expect(service[key]?.contract, key).toBe(offered.includes(key) ? parts[key] : undefined);

      p.seen.length = 0;
      const pairs = [
        [tracker, first],
        [copy, second],
      ] as const;
      const uses = offered.flatMap((key, i) =>
        pairs.map(([who, by]) => ({ key, i, who, by, input: turn + i })),
      );
      const turned = uses.map((_, i) => uses[(i + turn) % uses.length]!);
      for (const { key, i, who, input } of turned)
        expect(yield* p.as(who, service[key]!.call(input))).toEqual(
          Exit.succeed(input + 100 * (i + 1)),
        );
      expect(p.seen).toEqual(turned.map(({ key, by, input }) => [key, by, input]));
    }),
  ),
  depth,
);

const losses = [
  "stopped",
  "no grant",
  "no provider",
  "less",
  "stranger",
  "nobody",
  "needless",
] as const;
// SO2. Plants: pass the provider's own member on as it is; look only once, at the open; leave out the check of the grants.
it.effect.prop(
  "SO2 property: a process that lost its name, its grants or its provider, or never had them, is answered by no member and by no call",
  some,
  each(
    () => losses,
    Effect.fnUntraced(function* ({ id, turn }, how) {
      const p = yield* project(id, parts);
      const started = yield* p.open;
      const reports = yield* started.deploy(file("one", both));
      const [first, , tracker] = reports.map((r) => r.actual!);
      const service = p.watch();
      const uses = [service, ...all.map((key) => service[key]!)];
      for (const use of uses)
        expect(Exit.isSuccess(yield* p.as(tracker!.id, use.call(1)))).toBe(true);

      let who: typeof Process.Id.Type | undefined = tracker!.id;
      if (how === "stopped") yield* stop(started, p.root, tracker!);
      if (how === "no grant") p.denied.add(tracker!.program);
      if (how === "no provider") p.state.supplying = () => undefined;
      if (how === "less") p.state.supplying = (good) => without(good, all[turn % all.length]!);
      if (how === "stranger") who = newId();
      if (how === "nobody") who = undefined;
      if (how === "needless") who = first!.id;
      p.seen.length = 0;
      for (const use of uses) expect(Exit.isFailure(yield* p.as(who, use.call(1)))).toBe(true);
      expect(p.seen).toEqual([]);
    }),
  ),
  depth,
);

/** The same provider with this member put in place of the one it has, if any. */
const put = (good: Good, key: string, value: unknown) => ({ ...good, [key]: value });
/** What can be wrong with one member of a provider, each alone, with the member the reason names. The other members are good. */
const faults = {
  unlisted: (good: Good, key: Part) => [put(good, "my_" + key, good[key]), "my_" + key],
  plain: (good: Good, key: Part) => [put(good, "my_" + key, 1), "my_" + key],
  method: (good: Good, key: Part) => {
    const kind = { ["my_" + key]: () => Effect.void };
    return [Object.assign(Object.create(kind), good), "my_" + key];
  },
  "other contract": (good: Good, key: Part) => [
    put(good, key, { ...(good[key] as Provider), contract: { ...parts[key] } }),
    key,
  ],
  "no call": (good: Good, key: Part) => [put(good, key, { contract: parts[key] }), key],
  "more inside": (good: Good, key: Part) => [
    put(good, key, { ...(good[key] as Provider), more: 1 }),
    key,
  ],
  missing: (good: Good, key: Part) => [without(good, key), key],
  undefined: (good: Good, key: Part) => [put(good, key, undefined), key],
} as const;
const offers = {
  /** The provider has it and the program lists it, but the host did not say so. */
  unoffered: (key: Part) => without(parts as never, key),
  /** The host and its provider agree on a member, with a contract that is not the one the program lists. */
  "offered other": (key: Part) => ({ ...parts, [key]: { ...parts[key] } }),
  /** The host and its provider agree on a member the program does not know. */
  "offered unknown": (key: Part) => ({ ...parts, ["my_" + key]: parts[key] }),
};
const wrong = [
  ...(Object.keys(faults) as ReadonlyArray<keyof typeof faults>),
  ...(Object.keys(offers) as ReadonlyArray<keyof typeof offers>),
];

// SO3. Plants: each guard of the check left out, one at a time.
it.effect.prop(
  "SO3 property: a provider with a member that cannot be passed on, or without one its host offers, is refused at the start by the member's name, and its program never runs",
  some,
  each(
    () => wrong,
    Effect.fnUntraced(function* ({ id, turn }, how) {
      const key = all[turn % all.length]!;
      const p = yield* project(id, how in offers ? offers[how as keyof typeof offers](key) : parts);
      let named: string = how === "offered unknown" ? "my_" + key : key;
      p.state.supplying = (good, choice) => {
        if (choice.program.endsWith("/mirror") && how in faults) return good;
        if (how === "unoffered")
          return put(good as Good, key, { contract: parts[key], call: () => Effect.succeed(1) });
        if (!(how in faults)) return good;
        const [bad, name] = faults[how as keyof typeof faults](good as Good, key);
        named = name as string;
        return bad;
      };
      const started = yield* p.open;
      const reports = yield* started.deploy(file("one", both));
      const [, , tracker, copy] = reports;
      expect(tracker).toMatchObject({ status: "refused" });
      expect(tracker!.reason).toContain('"provider"');
      expect(tracker!.reason).toContain(JSON.stringify(named));
      expect(tracker!.reason).toContain(
        how === "missing" || how === "undefined" ? "is missing" : "does not know",
      );
      // The other line's provider is good, unless the host's offer itself is wrong.
      expect(copy!.status).toBe(how in faults ? "started" : "refused");
      expect(p.seen.map(([, by]) => by)).toEqual(how in faults ? [reports[1]!.actual!.id] : []);
      expect(Option.isNone(yield* started.registry.whereis(name("tracker")))).toBe(true);
      expect(yield* started.use(request("work"), [name("tracker")])).toMatchObject({
        _tag: "refused",
        reason: tracker!.reason,
      });
    }),
  ),
  depth,
);

const later = [
  "the same request",
  "a new request",
  "a check",
  "a reopen",
  "a reopen after a stop inside its init",
] as const;
// SO4. Plants: say what a lost grant says; open no project with such a start saved; run one that was in its init; let a grant that is lost too have the member's reason.
it.effect.prop(
  "SO4 property: a saved start whose provider changed since is refused by the member's name wherever it is asked for, and the project still opens",
  some,
  each(
    () => later.flatMap((how) => (["fresh", "less"] as const).map((change) => ({ how, change }))),
    Effect.fnUntraced(function* ({ id, turn }, { how, change }) {
      const p = yield* project(id, parts);
      const key = all[turn % all.length]!;
      const [named, words] =
        change === "less" ? [key, "is missing"] : (["fresh", "does not know"] as const);
      const changed = () => {
        p.state.supplying = (good, choice) => {
          if (choice.program.endsWith("/mirror")) return good;
          return change === "less" ? without(good, key) : { ...good, fresh: good[key] };
        };
      };
      const fits = (reason: string | undefined) => {
        expect(reason).toContain(JSON.stringify(named));
        expect(reason).toContain(words);
      };
      if (how.startsWith("a reopen")) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const started = yield* p.open;
            if (how === "a reopen") {
              p.state.cut = "tracker";
              const cut = yield* Effect.exit(started.deploy(file("one", both)));
              expect(Exit.isFailure(cut)).toBe(true);
              return;
            }
            p.state.hangs = true;
            yield* Effect.forkScoped(started.deploy(file("one", both)));
            yield* waitFor(() => p.seen.length > 0);
          }),
        );
        p.state.cut = undefined;
        p.state.hangs = false;
        // A lost grant holds the start too: the project opens, and its init does not run.
        p.denied.add("/packs/fabrika/sync_tickets");
        p.seen.length = 0;
        for (const _ of [1, 2]) yield* Effect.scoped(p.open);
        expect(p.seen, "a start without its grant does not run").toEqual([]);
        p.denied.clear();
        changed();
        const reports = yield* (yield* p.open).deploy(file("one", both));
        expect(reports.map((r) => r.status)).toEqual(["started", "started", "refused", "started"]);
        fits(reports[2]!.reason);
        expect(
          p.seen.map(([, by]) => by),
          "its init does not run",
        ).toEqual([reports[1]!.actual!.id]);
        return;
      }
      const started = yield* p.open;
      const reports = yield* started.deploy(file("one", both));
      const wanted = [name("tracker")];
      expect(yield* started.use(request("work"), wanted)).toMatchObject({ _tag: "ready" });
      const ask = Effect.gen(function* () {
        if (how !== "a check")
          return yield* started.use(request(how === "a new request" ? "more" : "work"), wanted);
        const answer = yield* p.ledger.transaction((tx) => ({
          answer: started.check(tx, request("work")),
        }));
        return yield* Effect.fromResult(answer.answer);
      });
      changed();
      const refused = yield* ask;
      expect(refused).toMatchObject({ _tag: "refused", name: "tracker" });
      fits("reason" in refused ? refused.reason : undefined);
      if (how === "a new request") return;
      p.denied.add(reports[2]!.actual!.program);
      expect(yield* ask, "the grant is lost too").toMatchObject({
        reason: "The program no longer has its grants.",
      });
    }),
  ),
  depth,
);

// SO5. Plants: let the project's service stand in for a chosen provider without the member; look at the project's service, not the chosen one.
it.effect.prop(
  "SO5 property: a line that names a provider without a member is refused by the member's name, and the project's own service never stands in, whether it has that member or not",
  some,
  each(
    () =>
      [true, false].flatMap((has) =>
        [true, false].flatMap((later) => [true, false].map((named) => ({ has, later, named }))),
      ),
    Effect.fnUntraced(function* ({ id, turn }, { has, later, named }) {
      const key = all[turn % all.length]!;
      // Without a name, only the member of the project's own service says that the project has it.
      if (!has && !named) return;
      const own = has ? all : all.filter((each) => each !== key);
      const p = yield* project(id, named ? parts : undefined, own);
      const less = () => {
        p.state.supplying = (good, { program }) =>
          program.endsWith("/mirror") ? good : without(good, key);
      };
      if (!later) less();
      const reports = yield* (yield* p.open).deploy(file("one", both));
      const [first, second, tracker] = reports;
      if (later) {
        less();
        const service = p.watch();
        p.seen.length = 0;
        for (const use of [service, ...all.map((each) => service[each]!)])
          expect(Exit.isFailure(yield* p.as(tracker!.actual!.id, use.call(1)))).toBe(true);
        expect(p.seen).toEqual([]);
        return;
      }
      expect([first, second, tracker].map((r) => r!.status)).toEqual([
        "started",
        "started",
        "refused",
      ]);
      expect(tracker!.reason).toContain(JSON.stringify(key));
      expect(p.seen.map(([, by]) => by)).toEqual([second!.actual!.id]);
    }),
  ),
  depth,
);

// SO6. Plants: a host that names nothing has nothing; it has every listed member; a room's copy goes past the check.
it.effect.prop(
  "SO6 property: where a host names no optional members, a program finds those the project's own service has before any call, and no other",
  some,
  each(
    ({ bits }) => [0, bits, 7],
    Effect.fnUntraced(function* ({ id, turn }, bits) {
      const own = chosen(bits);
      const p = yield* project(id, undefined, own);
      const started = yield* p.open;
      const [tracker] = yield* started.deploy(
        file("one", "from /packs/fabrika use sync_tickets\nsummon sync_tickets as tracker"),
      );
      expect(tracker).toMatchObject({ status: "started" });
      const service = p.watch();
      for (const key of all)
        expect(service[key]?.contract, key).toBe(own.includes(key) ? parts[key] : undefined);
      // The line's own process, and another process of the project, such as a room's copy.
      for (const who of [tracker!.actual!.id, newId()]) {
        p.seen.length = 0;
        for (const key of own)
          expect(yield* p.as(who, service[key]!.call(turn))).toEqual(Exit.succeed(turn));
        expect(p.seen).toEqual(own.map((key) => [key, "the project", turn]));
      }
      yield* stop(started, p.root, tracker!.actual!);
      p.seen.length = 0;
      for (const use of [service, ...own.map((key) => service[key]!)])
        expect(Exit.isFailure(yield* p.as(tracker!.actual!.id, use.call(1)))).toBe(true);
      expect(p.seen).toEqual([]);
    }),
  ),
  depth,
);

// SO7. Plants: the first program's need speaks for the key; a key whose first need does not fit is left as the project's bare service.
it.effect.prop(
  "SO7 property: two programs that share a service, with another contract or another list of members, each get what they list and never the bare service",
  some,
  each(
    () =>
      (["other contract", "no list"] as const).flatMap((how) =>
        [true, false].map((first) => ({ how, first })),
      ),
    Effect.fnUntraced(function* ({ id, turn }, { how, first }) {
      const p = yield* project(id, undefined, all, (entries) => {
        type Pair = readonly [string, Entries extends ReadonlyMap<string, infer E> ? E : never];
        const changed = Array.from(entries, ([path, entry]): Pair => {
          if (!path.endsWith("/sync_tickets")) return [path, entry];
          const needs = entry.declaration.needs.map((need) => {
            if (need.service.key !== Watch.key) return need;
            const { optional: _, ...bare } = need;
            return how === "no list"
              ? bare
              : { ...need, contract: { ...need.contract, input: Schema.String } };
          });
          return [path, { ...entry, declaration: { ...entry.declaration, needs } }];
        });
        const last = (path: string) => Number(path.endsWith("/sync_tickets") !== first);
        return new Map(changed.toSorted(([a], [b]) => last(a) - last(b)));
      });
      const started = yield* p.open;
      const [copy] = yield* started.deploy(
        file("one", "from /packs/fabrika use mirror\nsummon mirror as copy"),
      );
      expect(copy).toMatchObject({ status: "started" });
      const service = p.watch("mirror");
      const uses = [service, ...all.map((key) => service[key]!)];
      for (const who of [copy!.actual!.id, newId()])
        for (const use of uses)
          expect(yield* p.as(who, use.call(turn), "mirror")).toEqual(Exit.succeed(turn));
      yield* stop(started, p.root, copy!.actual!);
      p.seen.length = 0;
      for (const use of uses)
        expect(Exit.isFailure(yield* p.as(copy!.actual!.id, use.call(1), "mirror"))).toBe(true);
      expect(p.seen).toEqual([]);
    }),
  ),
  depth,
);

// SO8. Plant: leave out whether the project's own service fits the program, for a process no line started.
it.effect.prop(
  "SO8 property: a room's copy gets no answer from the project's own service while that has a part no program lists",
  some,
  each(
    () => [true, false],
    Effect.fnUntraced(function* ({ id, bits, turn }, extra) {
      const listed = chosen(bits);
      const p = yield* project(id, undefined, extra ? [...listed, "my_part"] : listed);
      yield* p.open;
      const service = p.watch();
      for (const use of [service, ...listed.map((key) => service[key]!)])
        expect(Exit.isSuccess(yield* p.as(newId(), use.call(turn)))).toBe(!extra);
      expect(p.seen).toHaveLength(extra ? 0 : listed.length + 1);
    }),
  ),
  depth,
);

// SO9. Plant: leave the version out where a process that no line started is looked up.
it.effect.prop(
  "SO9 property: where two builds of one program list other members, a room's copy is answered as its own build lists them, and never as the other does",
  some,
  each(
    () => [true, false],
    Effect.fnUntraced(function* ({ id, turn }, older) {
      // The other build lists none, so the project's service does not fit it. It stands before or after the one that lists them all.
      const p = yield* project(id, undefined, all, (entries) => {
        const entry = entries.get("/packs/fabrika/sync_tickets")!;
        // Another program stands in for the other build, under the same registration.
        const other = entries.get("/packs/fabrika/mirror")!;
        const needs = other.declaration.needs.map(({ service, contract }) => ({
          service,
          contract,
        }));
        const bare: typeof other = {
          ...other,
          source: entry.source,
          version: version(id + 2),
          declaration: { ...other.declaration, needs },
        };
        const both: [string, typeof entry][] = [
          ["/packs/other/sync_tickets", bare],
          ["/packs/fabrika/sync_tickets", entry],
        ];
        const pairs = [...entries].filter(([, each]) => each !== entry && each !== other);
        pairs.push(...(older ? both : both.reverse()));
        return new Map(pairs);
      });
      yield* p.open;
      const service = p.watch();
      const { source, version: own } = p.entryOf("sync_tickets");
      const as = <A, E>(build: string, call: Effect.Effect<A, E>) =>
        call.pipe(
          Effect.provideService(ProcessLedger.Recipient, newId()),
          Effect.provideService(Writer, { registration: source.registration, version: build }),
          Effect.exit,
        );
      for (const build of [own, version(id + 2)])
        for (const use of [service, ...all.map((key) => service[key]!)])
          expect(Exit.isSuccess(yield* as(build, use.call(turn)))).toBe(build === own);
    }),
  ),
  depth,
);
