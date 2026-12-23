// LW28 and LJ21: a watch is canceled only by the one who asked for it (ticket 4503). LW28 runs the pack's real program on the journal of a memory
// Ledger. It lives here and not in the pack, since the pack's memory journal keeps a step's events out of a law's sight, and the pack may not import
// the Ledger. LJ21 reads who asked out of rows in the shape the project host saves them. No project file and no process here; LJ22 and LJ23, in
// Listener.integration.test.ts, run on a real one.
import { expect, it } from "@effect/vitest";
import * as listener from "@kalfa/fabrika/listener";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, Program, Tool } from "@kalfa/program";
import { JournalLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
  Stream,
} from "effect";

import { canonical, pick, REPO, SEED, sha256 } from "./Listener.test-support.ts";
import { findAsker } from "./Listener.ts";

const check = (fast: number, full: number) => ({
  arbitrary: { runs: runsFor({ fast, full }), seed: SEED },
});
const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

// ---- LW28: the real program

const program = Result.getOrThrow(
  Program.bind(
    { declaration: listener.declaration, implementation: listener.implementation },
    { name: "/packs/fabrika/listener" },
  ),
);
const args = {
  repo: REPO,
  "min-watch-interval": Duration.seconds(10),
  "catch-up-every": Duration.minutes(5),
};

type Input = Stream.Success<Parameters<ReturnType<typeof program>>[0]>;
type Asked = typeof listener.read.input.Type;
type FromAsker = NonNullable<listener.Reader["Service"]["fromAsker"]>;

/** A host that answers `yes` for every cancel, and notes in `asks` each watch it was asked about. */
const answering = (asks: string[], yes: boolean): FromAsker => ({
  contract: listener.fromAsker,
  call: ({ watch }) =>
    Effect.sync(() => {
      asks.push(watch);
      return yes;
    }),
});

/** The ways a host does not say that a cancel is from the asker. */
const refusals = {
  "says no": (asks: string[]) => answering(asks, false),
  "has no such member": () => undefined,
  "has one of another contract": (asks: string[]) => ({
    ...answering(asks, true),
    contract: { ...listener.fromAsker },
  }),
} satisfies Record<string, (asks: string[]) => FromAsker | undefined>;
const HOWS = Object.keys(refusals) as Array<keyof typeof refusals>;

const published = Schema.decodeUnknownOption(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.Literal("step_ok"),
        value: Schema.Struct({ events: Schema.Array(Schema.Json) }),
      }),
    }),
  }),
);

/** One journal on a memory Ledger, and lives of the listener on it, one for each message. */
const lab = Effect.gen(function* () {
  const services = yield* Layer.build(
    JournalLedger.layer().pipe(Layer.provideMerge(Memory.layer())),
  );
  const ledger = Context.get(services, Ledger);
  /** Each read once, by its token, in the order first asked: a life sends a waiting read again. */
  const reads = new Map<string, Asked>();
  /** Gives the listener one message on a host that says this of a cancel, and gives what it shows then. */
  const live = (message: Input, fromAsker?: FromAsker) =>
    Stream.make(message).pipe(
      program(args),
      Stream.runCollect,
      Effect.map((outputs) => outputs.at(-1)),
      Effect.provideContext(services),
      Effect.provideService(
        listener.Reader,
        listener.Reader.of({
          contract: listener.read,
          call: (input) =>
            Effect.sync(() => {
              if (!reads.has(input.token.id)) reads.set(input.token.id, input);
            }),
          ...(fromAsker === undefined ? {} : { fromAsker }),
        }),
      ),
    );
  /** Every event the listener has published, in order, as its journal holds them. */
  const told = Effect.gen(function* () {
    const events: Array<Schema.Json> = [];
    for (const stream of yield* Stream.runCollect(ledger.streams("journal/")))
      for (const { body } of yield* Stream.runCollect(ledger.read(stream, Revision.make(0))))
        events.push(
          ...Option.match(published(body), {
            onNone: () => [],
            onSome: ({ record }) => record.msg.value.events,
          }),
        );
    return events;
  });
  const asked = () => [...reads.values()].map(({ read }) => ({ ...read }));
  /** The answer to the newest read of this watch, in a step of its own. */
  const reply = (id: string, watch: string, answer: Schema.Json) => {
    const call = [...reads.values()].findLast(({ read }) => read.watch === watch);
    if (call === undefined) throw new Error("no read of " + watch);
    const data = Tool.succeed(call.token, {
      read: call.read,
      answer,
      hash: sha256(canonical(answer)),
    });
    return Program.deliver({ _tag: "@read", data } as const, {
      id: Program.DeliveryId.make(id),
    });
  };
  return { live, told, asked, reply };
});
type Lab = Effect.Success<typeof lab>;

const watchOf = (id: string, subject: listener.Subject) =>
  Program.deliver({ _tag: "watch", data: { subject } } as const, {
    id: Program.DeliveryId.make(id),
  });
const cancelOf = (id: string, watch: string) =>
  Program.deliver({ _tag: "cancel", data: { watch: Program.DeliveryId.make(watch) } } as const, {
    id: Program.DeliveryId.make(id),
  });

const WAS = { state: "was" };
const NEXT = { state: "next" };
/** One run of the listener with nothing forged in it. `x` is asked and canceled by its asker, so that its id is an ended one. */
const STEPS: ReadonlyArray<(f: Lab) => readonly [Input, FromAsker?]> = [
  () => [watchOf("x", { _tag: "reviews", repository: REPO, number: 3 })],
  () => [cancelOf("drop-x", "x"), answering([], true)],
  () => [watchOf("w", { _tag: "reviews", repository: REPO, number: 1 })],
  () => [watchOf("v", { _tag: "checks", repository: REPO, commit: "c1" })],
  (f) => [f.reply("was-w", "w", WAS)],
  (f) => [f.reply("was-v", "v", WAS)],
  () => [
    Program.deliver({ _tag: "catch_up", data: {} } as const, {
      id: Program.DeliveryId.make("again"),
    }),
  ],
  (f) => [f.reply("next-w", "w", NEXT)],
  (f) => [f.reply("next-v", "v", NEXT)],
];
/** The watches that are live after each step. */
const LIVE: ReadonlyArray<ReadonlyArray<string>> = [
  ["x"],
  [],
  ["w"],
  ...Array.from({ length: STEPS.length - 3 }, () => ["w", "v"]),
];
/** From this step on `w` and `v` are both live, idle after some steps and being read after others. */
const BOTH = 3;

const forged = Arbitrary.all({
  /** One of each way, on a live watch, so every run has them all. */
  each: Arbitrary.all(
    HOWS.map((how) =>
      Arbitrary.all({
        after: between(BOTH, STEPS.length - 1),
        target: pick(["w", "v"] as const),
        how: pick([how]),
      }),
    ),
  ),
  /** And any more, of ids live, ended and unknown. */
  more: Arbitrary.array(
    Arbitrary.all({
      after: between(0, STEPS.length - 1),
      target: pick(["w", "v", "x", "nobody"] as const),
      how: pick(HOWS),
    }),
    { minLength: 1, maxLength: 4 },
  ),
}).pipe(Arbitrary.map(({ each, more }) => [...each, ...more]));

// LW28. Plants: trust a missing member; skip the contract check; cancel before asking; ask for an unknown id; tell `canceled` on a no.
it.effect.prop(
  "LW28 property: a `cancel` that the host does not say is from the asker, because it says no, has no such member or has one of another contract, changes nothing: with any such ones mixed into a genuine run, over watches idle and being read, what the listener shows after each step, what it tells and the reads it asks are those of the run without them, and each changed answer is still told. The host is asked only about a live watch. With a yes the watch tells `canceled` once and is gone",
  { forged, yesAfter: between(BOTH, STEPS.length - 1) },
  ({ forged, yesAfter }) =>
    Effect.gen(function* () {
      const run = (extra: typeof forged) =>
        Effect.gen(function* () {
          const f = yield* lab;
          const shown: Array<unknown> = [];
          for (const [n, step] of STEPS.entries()) {
            const now = yield* f.live(...step(f));
            shown.push(now);
            for (const [k, { after, target, how }] of extra.entries()) {
              if (after !== n) continue;
              const asks: string[] = [];
              const then = yield* f.live(cancelOf(`forged-${k}`, target), refusals[how](asks));
              const where = `cancel ${target}, host ${how}, after step ${n}`;
              expect(then, where + ": it shows the same").toEqual(now);
              expect(asks, where + ": what the host was asked").toEqual(
                how === "says no" && LIVE[n]!.includes(target) ? [target] : [],
              );
            }
          }
          return { shown, told: yield* f.told, asked: f.asked() };
        }).pipe(Effect.scoped);
      const honest = yield* run([]);
      const mixed = yield* run(forged);
      expect(mixed.asked, "the reads asked").toEqual(honest.asked);
      expect(mixed.shown, "what it shows").toEqual(honest.shown);
      expect(mixed.told, "what it tells").toEqual(honest.told);
      expect(
        honest.told.filter((event) => JSON.stringify(event).includes('"next"')),
        "both changed answers are told",
      ).toHaveLength(2);

      yield* Effect.gen(function* () {
        const f = yield* lab;
        for (const step of STEPS.slice(0, yesAfter + 1)) yield* f.live(...step(f));
        const before = yield* f.told;
        const asks: string[] = [];
        const yes = answering(asks, true);
        const then = yield* f.live(cancelOf("own", "w"), yes);
        expect(Object.keys(then?.watches ?? {}), "the watch is gone").toEqual(["v"]);
        const after = yield* f.told;
        expect(after.slice(before.length), "one `canceled`").toMatchObject([
          { name: "canceled", data: { watch: "w" } },
        ]);
        yield* f.live(cancelOf("own-again", "w"), yes);
        yield* f.live(cancelOf("nobody", "nobody"), yes);
        expect(asks, "asked once, of the live watch").toEqual(["w"]);
        expect(yield* f.told, "and nothing more is told").toEqual(after);
      }).pipe(Effect.scoped);
    }),
  check(10, 40),
);

// ---- LJ21: who asked, out of the saved rows

const encodeStart = Schema.encodeSync(Schema.toCodecJson(ProcessLedger.Starting));

/** The nth id the host gave out. */
const idOf = (n: number) =>
  Process.Id.make("00000000-0000-4000-8000-" + String(n).padStart(12, "0"));

const ada = { _tag: "human", id: "ada" };
const noor = { _tag: "human", id: "noor" };
/** An agent of ada's, which is not ada. */
const agent = { _tag: "agent", id: "scribe", owner: "ada" };

// LJ21. Plants: stop at the sending process; count the flow as a job; look only at the current holder of a name; go past the root; compare the
// whole sender chain; compare the issuer alone.
it.effect.prop(
  "LJ21 property: who asked is the outermost job that sent a message, whatever step of it did, also one started again under one name or one of a script it runs; a second job under a reused name is another; and when no job sent it, as from a prompt, a room's flow or the root, it is the first sender alone, so two people in one flow differ, and an agent and its person. A message that is not addressed names nobody",
  { scripts: between(1, 3), registered: pick([true, false]) },
  ({ scripts, registered }) =>
    Effect.gen(function* () {
      const ledger = yield* Ledger;
      let ids = 0;
      const root = { process: "root", id: idOf(ids) };
      /** Saves the start of a process under this name, as a child of `parent`, as the host does. */
      const start = Effect.fnUntraced(function* (
        process: string,
        parent?: { readonly process: string; readonly id: typeof Process.Id.Type },
        id = idOf((ids += 1)),
      ) {
        const name = Process.Name.make(process);
        const body = encodeStart({
          _tag: "starting",
          process: name,
          id,
          request: "request-" + id,
          program: "program",
          place: Process.Place.make("local"),
          journal: process + "#" + id,
          shutdown: 0,
          ...(parent === undefined
            ? {}
            : { parent: { ...parent, pid: Process.Pid.make("pid-of-" + parent.id) } }),
        });
        yield* ledger.append(ProcessLedger.streamOf(name), EntryId.make("starting:" + id), {
          type: "starting",
          body,
        });
        return { process, id };
      });
      // The root program may have a start of its own, under the root's id.
      if (registered) yield* start("root", undefined, root.id);
      const flow = yield* start("rooms/public", root);
      const land = yield* start(`steps/${flow.id}/land`, flow);
      const step = yield* start(`steps/${land.id}/read`, land);
      const again = yield* start(step.process, land);
      let script = land;
      for (let n = 0; n < scripts; n += 1)
        script = yield* start(`steps/${script.id}/script`, script);
      const deep = yield* start(`steps/${script.id}/read`, script);
      const ship = yield* start(`steps/${flow.id}/ship`, flow);
      const reused = yield* start(land.process, flow);
      const held = yield* start("held", root);
      const heldStep = yield* start(`steps/${held.id}/read`, held);

      const mail = (issuer: typeof Process.Id.Type, senders: ReadonlyArray<Schema.Json>) => ({
        type: "addressed",
        body: {
          to: { name: "changes", id: idOf(999), computer: "local", room: "public" },
          send: { issuer, local: "local" },
          senders,
          message: { _tag: "cancel", data: { watch: "w" } },
        },
      });
      const job = ({ id }: typeof land) => ({ job: id });
      const person = (sender: Schema.Json) => ({ sender });
      const sent = [
        ["a job", mail(land.id, [ada]), job(land)],
        ["its step", mail(step.id, [ada]), job(land)],
        ["that step started again", mail(again.id, [ada]), job(land)],
        ["a step of a script it runs", mail(deep.id, [ada]), job(land)],
        ["another job of the same person", mail(ship.id, [ada]), job(ship)],
        ["a second job under a reused name", mail(reused.id, [ada]), job(reused)],
        ["a job of the start file", mail(held.id, [ada]), job(held)],
        ["its step", mail(heldStep.id, [ada]), job(held)],
        ["the room's flow, for ada", mail(flow.id, [ada]), person(ada)],
        ["the room's flow, for noor", mail(flow.id, [noor]), person(noor)],
        ["a prompt of ada", mail(idOf(900), [ada]), person(ada)],
        ["another prompt of ada", mail(idOf(901), [ada]), person(ada)],
        ["ada through her computer", mail(idOf(902), [ada, ada]), person(ada)],
        ["a prompt of noor", mail(idOf(903), [noor]), person(noor)],
        ["ada's agent", mail(idOf(904), [agent, ada]), person(agent)],
        ["the agent again", mail(idOf(905), [agent, ada]), person(agent)],
        ["the project host", mail(root.id, [ada]), person(ada)],
        ["a message that is not addressed", { type: "message", body: {} }, undefined],
      ] as const;
      const streams = yield* Stream.runCollect(ledger.streams("processes/"));
      const found = yield* ledger.transaction((tx) =>
        sent.map(([who, entry]) => [who, findAsker(tx, [...streams], entry)]),
      );
      expect(found).toEqual(sent.map(([who, , asker]) => [who, asker]));
    }).pipe(Effect.provide(Memory.layer())),
  check(12, 60),
);
