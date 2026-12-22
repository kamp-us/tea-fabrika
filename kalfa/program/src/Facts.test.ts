// F1 to F6: the facts the registry tells about each life. Every law runs in memory on every pull request: the memory journal, or the recording
// journal, a recording facts port under the registry, memory records, and Effect's TestClock. The same facts on the Ledger are
// `ProcessLedger.test.ts`'s.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Layer, Option, Schema, SchemaAST } from "effect";

import {
  ENDS,
  type End,
  factLists,
  keptRecords,
  layerWith,
  modelWhereis,
  notingCallers,
  pick,
  recordingFacts,
  runEnd,
  SUPERVISED_ENDS,
  type Told,
  WRITES,
  writesOf,
} from "./Facts.test-support.ts";
import { Journal, Process } from "./index.ts";
import {
  advance,
  accepts,
  type Ended,
  decode,
  empty,
  EndedFact,
  Exited,
  Fact,
  fateOf,
  isHeld,
  Owed,
  Started,
  whereisFrom,
} from "./internal/facts.ts";
import { ExitReason, NoProc } from "./internal/schemas.ts";
import {
  between,
  bossSupervised,
  CUTS,
  type Cut,
  counting,
  End as EndChild,
  goodNames,
  makeLab,
  nameOf,
  notesOf,
  pidOf,
  SEED,
  Spawn,
  send,
  tracker,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { recording } from "./Recording.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** Every key an AST names, its own and every nested struct's, through unions and optional keys. */
const keysIn = (ast: SchemaAST.AST): ReadonlyArray<string> => {
  if (SchemaAST.isObjects(ast)) {
    return ast.propertySignatures.flatMap((property) => [
      String(property.name),
      ...keysIn(property.type),
    ]);
  }

  return SchemaAST.isUnion(ast) ? ast.types.flatMap(keysIn) : [];
};

/** A struct's own keys, sorted. */
const ownKeys = (ast: SchemaAST.AST): ReadonlyArray<string> =>
  SchemaAST.isObjects(ast)
    ? ast.propertySignatures.map((property) => String(property.name)).toSorted()
    : [];

const FORBIDDEN = ["by", "at", "time", "sender", "args"];

// ---- F1: the ruled fields

// F1. Plant: add `at: DateTimeUtc` to `Started`, and the started keys line is red; add `by` to `parent`, and the nested line is red.
it("F1 vector: a fact holds the ruled fields and no others: `started` has exactly `_tag`, `id`, `pid`, `process`, `program`, `parent` (optional), `place` and `journal`; `exited` has exactly `_tag`, `pid`, `reason` and `down` (optional); no fact schema, nested ones included, has a key `by`, `at`, `time`, `sender` or `args`", () => {
  // vector: the ruled field list of issue 1765 and the ticket; the schemas themselves are the input.
  expect(ownKeys(Started.ast), "started's keys").toEqual(
    ["_tag", "id", "journal", "parent", "pid", "place", "process", "program"].toSorted(),
  );
  expect(ownKeys(Exited.ast), "exited's keys").toEqual(["_tag", "down", "pid", "reason"]);

  for (const schema of [Started, Exited]) {
    expect(
      keysIn(schema.ast).filter((key) => FORBIDDEN.includes(key)),
      "no key for time, sender or args, at any depth",
    ).toEqual([]);
  }

  const app = {
    _tag: "started",
    pid: "p-1",
    process: "n:0",
    program: "alpha",
    place: "tab-1",
    journal: "n:0#k",
  };

  expect(Schema.is(Started)(app), "parent may be left out").toBe(true);
  expect(Schema.is(Started)({ ...app, parent: { process: "boss", pid: "p-0" } }), "or given").toBe(
    true,
  );
});

// ---- F2: exited takes only how a pid ends

const ENDED_TAGS = ["normal", "shutdown", "killed", "defect"];

// F2. Plant: use the full `ExitReason` as the exited reason, and `taken_over` and `noproc` are taken: red.
it.effect.prop(
  "F2 property: `exited` takes only how a pid ends: for every drawn exit reason, an `exited` fact decodes when the reason is `normal`, `shutdown`, `killed` or `defect` with its class, and is refused when it is `taken_over` or `noproc`",
  { reason: Arbitrary.schema(Schema.Union([ExitReason, NoProc])) },
  ({ reason }) =>
    Effect.sync(() => {
      expect(
        Schema.is(Exited)({ _tag: "exited", pid: "p-1", reason }),
        `${reason._tag} is ${ENDED_TAGS.includes(reason._tag) ? "taken" : "refused"}`,
      ).toBe(ENDED_TAGS.includes(reason._tag));
    }),
  check(100),
);

// ---- F3: the fold

// F3. Plant: answer the first `started`, and a list with two starts is red; let an `exited` of an older pid hide the newer one, and it is red;
// answer `live` for a pid that exited, and it is red.
it.effect.prop(
  "F3 property: the fold: for every drawn fact list a stream can hold, `whereisFrom` answers the pid, place and program of the newest `started` when its pid has no `exited`, and none otherwise, as a plain model does",
  { list: factLists },
  ({ list }) =>
    Effect.sync(() => {
      expect(whereisFrom(list), JSON.stringify(list)).toEqual(modelWhereis(list));
    }),
  check(200),
);

// ---- F4: one started per ready life, one exited per started

/** The facts of one end, on a recording port, with the records the run kept. */
const endOn = (end: End, drawn: string, seconds: number) => {
  const port = recordingFacts({ hang: end === "startedHangs" });
  const kept = keptRecords();
  const services = Layer.mergeAll(Journal.layerMemory, kept.layer, layerWith(port.facts));

  return Effect.map(
    runEnd(end, drawn, seconds, services, {
      told: () => port.told.length,
      records: () => kept.records.length,
    }),
    (seen) => ({ ...seen, told: port.told, records: kept.records }),
  );
};

/** Each `exited` names the pid of the `started` just before it, and no two `started` share a pid. */
const pairsHold = (told: ReadonlyArray<Told>) => {
  const pids = told.flatMap(({ fact }) => (fact._tag === "started" ? [fact.pid] : []));

  expect(new Set(pids).size, "every ready life has its own pid").toBe(pids.length);

  for (const [index, { fact }] of told.entries()) {
    if (fact._tag === "exited") {
      expect(told[index - 1]?.fact, `the exited at ${index} follows its started`).toMatchObject({
        _tag: "started",
        pid: fact.pid,
      });
    }
  }
};

// F4. Plant: write `exited` at the run's end again after `restarting`, and `pastPolicy` is red, two; map an interrupt to `shutdown`, and
// `pastShutdown` is red; write `exited` for a pid that was never ready, and `initDies` is red; write the `exited` after the wait, and the
// before-the-wait line is red; tell the end from `decided` in place of `down`, and `killWhileDown` is red, its `exited` lost.
it.effect.prop(
  "F4 property: the registry writes one `started` per ready life and one `exited` per `started`: for every drawn end, the input ending, a gentle or a hard terminate, a defect with or without supervision, a restart, a policy that runs out, a kill in the restart wait, a kill while down with the policy not yet answered, the layer's scope closing, a supervised init that dies once, and the scope closing while a `started` is still out, the port hears `started` then exactly one `exited` per pid whose `started` was sent, with the reason the table gives; an init that fails or dies writes nothing; a supervised defect's `exited` comes before the restart record and before the wait ends",
  { end: pick(ENDS), drawn: goodNames, seconds: between(1, 5) },
  ({ end, drawn, seconds }) =>
    Effect.gen(function* () {
      const seen = yield* endOn(end, drawn, seconds);

      expect(writesOf(seen.told), `${end}: what was written`).toEqual(WRITES[end]);
      pairsHold(seen.told);

      for (const { process, fact } of seen.told) {
        expect(process, "every fact is about the child").toBe(drawn);

        if (fact._tag === "started") {
          expect([fact.process, fact.program, fact.place], "who and where").toEqual([
            drawn,
            "kid",
            "memory",
          ]);
        }
      }

      const first = seen.told[0]?.fact;

      if (end === "startedHangs") {
        expect(seen.answer, "never ready: the start answers the interrupt").toEqual({
          _tag: "not_started",
          reason: { _tag: "defect", class: "Interrupted" },
        });
      } else if (first !== undefined) {
        expect(seen.answer, "the first started is the pid the start answered").toEqual({
          _tag: "started",
          id: "id" in first ? first.id : undefined,
          pid: first.pid,
        });
      }

      if (end === "supervisedRestart") {
        expect(
          seen.beforeWait,
          "the exited is told before the restart record and before the wait ends",
        ).toEqual({
          told: 2,
          records: 0,
        });
      }
    }),
  check(50),
);

// ---- F5: the journal key

// F5. Plant: write the process name as `journal`, and the two-starts line is red; mint the key per life, and the restart line is red.
it.effect.prop(
  "F5 property: the journal key: for every drawn supervised end and every drawn name started twice, each `started`'s `journal` is the key the life opened its journal under, the same for every life of one start, and new for each start",
  { end: pick(SUPERVISED_ENDS), drawn: goodNames, seconds: between(1, 5) },
  ({ end, drawn, seconds }) =>
    Effect.gen(function* () {
      const supervised = recording();
      const port = recordingFacts();
      const kept = keptRecords();

      yield* runEnd(
        end,
        drawn,
        seconds,
        Layer.mergeAll(supervised.layer, kept.layer, layerWith(port.facts)),
      );

      const keys = port.told.flatMap(({ fact }) => (fact._tag === "started" ? [fact.journal] : []));

      expect(supervised.names.length, `${end}: one open across the restarts`).toBe(1);
      expect(keys, `${end}: every life's key is the open's`).toEqual(
        keys.map(() => supervised.names[0]),
      );

      const twice = recording();
      const again = recordingFacts();
      const lab = makeLab();
      const reused = Effect.gen(function* () {
        const process = yield* Process;
        const name = nameOf(drawn);

        for (const id of ["a", "b"]) {
          yield* process.startChild({ name, program: tracker }, { id });
          yield* process.terminateChild(name, { id: `t-${id}` });
        }
      }).pipe(
        Effect.provide(Layer.mergeAll(twice.layer, kept.layer, lab.layer, layerWith(again.facts))),
        Effect.scoped,
      );

      yield* reused;

      const starts = again.told.flatMap(({ fact }) =>
        fact._tag === "started" ? [fact.journal] : [],
      );

      expect(starts.length, "two starts").toBe(2);
      expect(new Set(starts).size, "two starts, two keys").toBe(2);
      expect(starts, "each the key its start opened").toEqual(twice.names);
    }),
  check(50),
);

// ---- F6: the parent

const CHILD = "kid:1";

/** The cut run of 2136's R5 and R6 on a recording port: what the port heard, who launched the child, and the parent's live pid at the end. */
const cutRun = (cut: Cut) => {
  const lab = makeLab();
  const port = recordingFacts();
  const wrapped = counting(cut === "afterExecute" ? CHILD : undefined);
  const noting = notingCallers();
  const process = noting.layer.pipe(
    Layer.provide(wrapped.layer),
    Layer.provide(layerWith(port.facts)),
  );

  return Effect.gen(function* () {
    const service = yield* Process;
    const parent = nameOf("boss");

    yield* service.startChild({ name: parent, program: bossSupervised }, { id: "boss" });
    yield* send(parent, Spawn.make({ cut, child: CHILD }));
    yield* until(
      () => notesOf(lab.bench, "boss/answers").length >= (cut === "afterKept" ? 2 : 1),
      "the spawn step ended",
    );
    yield* untilEffect(pidOf(parent), Option.isSome, "the parent is live");
    yield* send(parent, EndChild.make({ child: CHILD }));
    yield* until(() => notesOf(lab.bench, "boss/end").length >= 1, "the end step ended");

    return {
      told: port.told,
      launcher: noting.callers.get(CHILD)?.[0],
      parentNow: Option.getOrUndefined(yield* pidOf(parent)),
    };
  }).pipe(
    Effect.provide(Layer.mergeAll(Journal.layerMemory, SupervisorMemory.layer, lab.layer, process)),
  );
};

// F6. Plant: write the parent's current pid at `ready`, and the cut after the start is red; write `parent: undefined` for the app's start, and
// the app line is red, the key is there.
it.effect.prop(
  "F6 property: the parent: for every cut of a supervised parent's step around its start, the child's `started.parent` is the parent's process name and its pid at the call that launched the child, which is no longer live once the parent restarted after the call; an app's start has no `parent` key",
  { cut: pick(CUTS) },
  ({ cut }) =>
    Effect.gen(function* () {
      const seen = yield* cutRun(cut);
      const startedOf = (process: string) =>
        seen.told.flatMap(({ fact }) =>
          fact._tag === "started" && fact.process === process ? [fact] : [],
        );
      const child = startedOf(CHILD);
      const boss = startedOf("boss");

      expect(child.length, "the child started once").toBe(1);
      expect(seen.launcher, "a process launched it").toBeDefined();
      expect(child[0]?.parent, "its parent, by name and by pid at the call").toEqual({
        process: "boss",
        id: boss[0]?.id,
        pid: seen.launcher?.pid,
      });

      if (cut !== "before") {
        expect(
          child[0]?.parent?.pid,
          "the parent restarted after the call: the pid is its old one",
        ).not.toBe(seen.parentNow);
      }

      for (const fact of boss) {
        expect(Object.hasOwn(fact, "parent"), "the app's start has no parent key").toBe(false);
      }
    }),
  check(50),
);

// ---- F15: the facts of a supervised life, and the fate a send reads

/** The supervised ends and what each writes, every fact in order: `exited` with its `down` key, then the policy's answer or the end in the wait. */
const LIVES: Record<
  "unsupervisedDefect" | "supervisedRestart" | "pastPolicy" | "killInWait" | "killWhileDown",
  ReadonlyArray<string>
> = {
  unsupervisedDefect: ["started", "exited defect"],
  supervisedRestart: ["started", "exited defect down", "owed", "started", "exited shutdown"],
  pastPolicy: ["started", "exited defect down", "owed", "started", "exited defect down", "ended"],
  killInWait: ["started", "exited defect down", "owed", "ended"],
  killWhileDown: ["started", "exited defect down", "ended"],
};

/** One fact as F15 compares it: its tag, an exited's reason and its `down` key. */
const lineOf = ({ fact }: Told): string =>
  fact._tag === "exited"
    ? `exited ${fact.reason._tag}${"down" in fact && fact.down === true ? " down" : ""}`
    : fact._tag;

/** (l') A drawn fact list over three pids, of all four facts, in any order a stream may hold them. */
const fateLists = Arbitrary.array(
  Arbitrary.all({
    tag: pick(["started", "exited", "exited", "owed", "ended"] as const),
    pid: pick(["p-0", "p-1", "p-2"] as const),
    down: pick([false, true]),
    reason: pick<Ended>([
      { _tag: "normal" },
      { _tag: "killed" },
      { _tag: "defect", class: "Crash" },
    ]),
  }),
  { maxLength: 12 },
).pipe(
  Arbitrary.map((moves) =>
    moves.map((move): Fact => {
      const pid = Process.Pid.make(move.pid);

      switch (move.tag) {
        case "started":
          return {
            _tag: "started",
            pid,
            process: nameOf("n:0"),
            program: "alpha",
            place: Process.Place.make("tab-1"),
            journal: "n:0#k",
          };
        case "exited":
          return move.down && move.reason._tag === "defect"
            ? { _tag: "exited", pid, reason: move.reason, down: true }
            : { _tag: "exited", pid, reason: move.reason };
        case "owed":
          return { _tag: "owed", pid };
        case "ended":
          return { _tag: "ended", pid };
      }
    }),
  ),
);

/** The table's model of a fate: the newest `started`, then the last fact about its pid after it. */
const modelFate = (list: ReadonlyArray<Fact>) => {
  const at = list.findLastIndex((fact) => fact._tag === "started");
  const newest = list[at];

  if (newest === undefined || newest._tag !== "started") {
    return { _tag: "gone" };
  }

  const last = list.slice(at + 1).findLast((fact) => fact.pid === newest.pid);

  if (last === undefined) {
    return { _tag: "live", pid: newest.pid, place: newest.place, program: newest.program };
  }

  switch (last._tag) {
    case "exited":
      return "down" in last && last.down === true
        ? { _tag: "down", last: last.pid }
        : { _tag: "gone" };
    case "owed":
      return { _tag: "owed", last: last.pid };
    default:
      return { _tag: "gone" };
  }
};

// F15. Plant: write `exited` with no `down` in the `down` hook, and every supervised end is red; skip `ended` on a kill in the wait, and
// killInWait and killWhileDown are red, the name stays owed or down; fold `owed` as gone, and the fold line is red.
it.effect.prop(
  "F15 property: the facts of a supervised life: a death after the first ready writes `exited { down: true }`, then `owed` on a yes or `ended` on a no; a kill while down or owed writes `ended`; an unsupervised defect writes `exited` with no `down`; and `fateOf` over every drawn list of the four facts equals the table's model",
  {
    end: pick(Object.keys(LIVES) as ReadonlyArray<keyof typeof LIVES>),
    drawn: goodNames,
    list: fateLists,
  },
  ({ end, drawn, list }) =>
    Effect.gen(function* () {
      const port = recordingFacts();
      const kept = keptRecords();

      yield* runEnd(
        end,
        drawn,
        2,
        Layer.mergeAll(Journal.layerMemory, kept.layer, layerWith(port.facts)),
      );

      expect(port.all.map(lineOf), `${end}: every fact, in order`).toEqual(LIVES[end]);
      expect(fateOf(list), JSON.stringify(list)).toEqual(modelFate(list));
    }),
  check(100),
);

// F1, amended. Plant: leave `down` off `Exited`, and the keys line is red; leave `owed` out of the union, and its line is red.
it("F1 vector, amended: `exited` gains the optional `down`, only beside a defect; `owed` and `ended` hold exactly `_tag` and `pid`; the fact union reads all four, and none has a key for time, sender or args", () => {
  // vector: the ruled field list of the plan; the schemas themselves are the input.
  expect(ownKeys(Exited.ast), "exited's keys").toEqual(["_tag", "down", "pid", "reason"]);
  expect(ownKeys(Owed.ast), "owed's keys").toEqual(["_tag", "pid"]);
  expect(ownKeys(EndedFact.ast), "ended's keys").toEqual(["_tag", "pid"]);

  for (const schema of [Owed, EndedFact, Fact]) {
    expect(
      keysIn(schema.ast).filter((key) => FORBIDDEN.includes(key)),
      "no key for time, sender or args",
    ).toEqual([]);
  }

  const crash = { _tag: "defect", class: "Crash" };

  expect(
    Schema.is(Fact)({ _tag: "exited", pid: "p-1", reason: crash, down: true }),
    "down beside a defect",
  ).toBe(true);
  expect(
    Schema.is(Fact)({ _tag: "exited", pid: "p-1", reason: { _tag: "normal" }, down: true }),
    "down only beside a defect",
  ).toBe(false);
  expect(Schema.is(Fact)({ _tag: "owed", pid: "p-1" }), "owed").toBe(true);
  expect(Schema.is(Fact)({ _tag: "ended", pid: "p-1" }), "ended").toBe(true);
});

it.effect.prop(
  "F16 only the registered wire format carries a restart decision or approval",
  { wait: between(0, 500), at: between(0, 10000), name: goodNames },
  ({ wait, at, name }) =>
    Effect.sync(() => {
      const death = {
        _tag: "exited",
        pid: "failed",
        down: true,
        reason: { _tag: "defect", class: "Error" },
      };
      const decision = {
        _tag: "restart",
        delivery: "input",
        restarts: 1,
        at,
        due: at + wait,
        next: "next",
      };
      const grant = {
        _tag: "owed",
        pid: "failed",
        approval: { id: crypto.randomUUID(), request: name, next: "next" },
      };
      const ordinary = Schema.decodeUnknownOption(Fact, { onExcessProperty: "error" });
      for (const saved of [{ ...death, decision }, grant]) {
        expect(Option.isNone(ordinary(saved))).toBe(true);
        expect(Option.getOrThrow(decode(saved))).toEqual(saved);
      }
      for (const invalid of [
        { ...death, decision, down: undefined },
        { ...death, decision, reason: { _tag: "normal" } },
        { ...death, decision: { ...decision, extra: 1 } },
        { ...grant, approval: { ...grant.approval, request: "" } },
      ])
        expect(Option.isNone(decode(invalid))).toBe(true);
    }),
  check(25),
);

const approvals = Arbitrary.array(
  Arbitrary.all({
    failed: pick(["p6", "p7"] as const),
    next: pick(["p6", "p7", "p8", "p9"] as const),
    request: pick(["a", "b"] as const),
    mine: pick([true, true, true, false]),
  }),
  { minLength: 1, maxLength: 4 },
);

// Plants: take a `next` that lived before; take an approval after a stop; read the `ended` of a kept local job as its last word.
it.effect.prop(
  "F17 one approval gives a held job one life, under a pid that never lived, and never after a stop",
  {
    kind: pick(["service", "flow", "hosted", "room", "step"] as const),
    approvals,
    /** The stop is saved before this approval. */
    stop: between(0, 6),
    ended: pick([true, true, false]),
  },
  ({ kind, approvals, stop, ended }) =>
    Effect.sync(() => {
      const [id, owner] = [crypto.randomUUID(), crypto.randomUUID()];
      const process = kind === "flow" ? "rooms/a" : "job";
      const parent = { process: "parent", id: owner, pid: "parent" };
      const life = {
        process,
        id,
        program: "p",
        place: "here",
        journal: process + "#" + id,
        parent,
      };
      const start = {
        service: { role: "root", version: "v", waits: [] },
        flow: { role: "flow" },
        hosted: { restart: { waits: [], exhaustion: "hold" } },
        room: { restart: { waits: [], exhaustion: "room" } },
        step: {},
      }[kind];
      const reason = { _tag: "defect", class: "Bad" };
      const decision =
        kind === "service"
          ? { local: { _tag: "stop", id, version: "v", restarts: 0, at: 1 } }
          : kind === "hosted" || kind === "room"
            ? { decision: { _tag: "stop", delivery: "q", restarts: 0, at: 1 } }
            : {};
      let now = empty;
      const add = (fact: object) => {
        const read = Option.getOrThrow(decode(fact));
        expect(accepts(now, read, process), JSON.stringify(fact)).toBe(true);
        now = advance(now, read);
      };
      const request = JSON.stringify([owner, "start"]);
      add({ _tag: "starting", ...life, ...start, shutdown: 1, request });
      // An earlier life, which a local runner lost without a word. A hosted job has no such life.
      const lost = kind !== "hosted" && kind !== "room";
      if (lost) add({ _tag: "started", ...life, pid: "p6" });
      add({ _tag: "started", ...life, pid: "p7" });
      add({ _tag: "exited", pid: "p7", down: true, reason, ...decision });
      if (ended) add({ _tag: "ended", pid: "p7" });
      const kept = kind !== "step";
      expect(isHeld(now)).toBe(kept && ended);
      // What the rule says, from the drawn list alone: the first good approval, unless a stop came before it.
      const good = approvals.findIndex(
        ({ failed, next, mine }) =>
          mine && failed === "p7" && next !== "p7" && !(lost && next === "p6"),
      );
      const wins =
        ended && kept && kind !== "room" && good >= 0 && good < stop ? approvals[good] : undefined;
      for (const [index, { failed, next, request, mine }] of approvals.entries()) {
        if (index === stop) add({ _tag: "stopping", process, id, operation: "stop" });
        const approval = { id: mine ? id : crypto.randomUUID(), request, next };
        add({ _tag: "owed", pid: failed, approval });
      }
      expect(now.approval?.next).toBe(wins?.next);
      if (!wins) return;
      for (const pid of ["p7", "p8", "p9"]) {
        const fact = Option.getOrThrow(decode({ _tag: "started", ...life, pid }));
        expect(accepts(now, fact, process), pid).toBe(pid === wins.next);
      }
      add({ _tag: "started", ...life, pid: wins.next });
      expect(isHeld(now)).toBe(false);
      // A stop that came after the approval still stands. The runner's one door reads it.
      expect(now.stopping).toBe(stop < approvals.length ? "stop" : undefined);
      if (now.stopping) return;
      // The new life fails too. Its approval is spent, and so are the request and every pid that lived.
      add({ _tag: "exited", pid: wins.next, down: true, reason, ...decision });
      add({ _tag: "ended", pid: wins.next });
      expect(isHeld(now)).toBe(true);
      for (const used of ["p7", wins.next])
        add({ _tag: "owed", pid: wins.next, approval: { id, request: "new", next: used } });
      add({ _tag: "owed", pid: wins.next, approval: { id, request: wins.request, next: "p10" } });
      expect(now.approval).toBeUndefined();
    }),
  check(300),
);
