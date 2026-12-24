// The laws of ticket 4444: a script that the start file starts begins its steps by itself, by a row of the permission list.
// What a law expects comes from a small table here, never from the product's own reading of the rows.
import { createHash } from "node:crypto";

import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { EntryId, Ledger, type NewEntry } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Exit, Option, Result, Schema } from "effect";

import { Reader } from "./Access.ts";
import { readAccess } from "./AccessFile.ts";
import { job as controlOf, line as typed } from "./Confirmation.test-support.ts";
import { approvals } from "./Control.test-support.ts";
import { controls } from "./Control.ts";
import { guardFor } from "./Execution.ts";
import {
  type Crash,
  stepRunner,
  elsewhere,
  type Job,
  lab,
  missingRow,
  nameOf,
  packed,
  type Row,
  stampOf,
} from "./StepRunner.test-support.ts";
import { draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 120_000 };
const oneOf = <const A extends readonly (string | boolean)[]>(values: A) =>
  Arbitrary.schema(Schema.Literals(values));
const row = [stepRunner("relay")];
const program = (name: string) => ({ _tag: "program", id: "sample/" + name });

/** Every write between a start line and the first event that its script passes on, in order. */
const points = {
  "the timer": (stream: string, text: string) =>
    stream.startsWith("journal/job#") && text.includes('"init_ok"'),
  "the timer's own step": (stream: string, text: string) =>
    stream.startsWith("journal/job#") && text.includes('"_tag":"fired"'),
  "the claim of the first step": (stream: string, text: string, entry: NewEntry) =>
    stream.startsWith("processes/flow/") &&
    entry.type === "starting" &&
    text.includes('"process":"job"') &&
    text.includes(packed + "source"),
  "the claim of the second step": (stream: string, text: string, entry: NewEntry) =>
    stream.startsWith("processes/flow/") &&
    entry.type === "starting" &&
    text.includes('"process":"job"') &&
    text.includes(packed + "sink"),
  "the script's own saved answer": (stream: string, text: string) =>
    stream.startsWith("journal/job#") && text.includes('"_tag":"answered"'),
  "the end of its first turn": (stream: string, text: string) =>
    stream.startsWith("journal/job#") && text.includes('"step_ok"'),
  "the start message's receipt": (stream: string, text: string) =>
    stream === "os/sends" && text.includes('"start-0'),
  "the event": (stream: string, text: string) =>
    stream.startsWith("journal/flow/") && text.includes('"made"'),
  // The send that carries the event to the second step. The start message and the script's own wake-ups go elsewhere.
  "the event's receipt": (stream: string, text: string) =>
    stream === "os/sends" && /"name":"flow\/[^/"]+\/1"/u.test(text) && text.includes('"accepted"'),
} as const;
type Point = keyof typeof points;
const pointNames = Object.keys(points) as [Point, ...Point[]];
const crashAt = (point: Point, saved: boolean): Crash => ({
  saved,
  at: (stream, entry) => points[point](stream, JSON.stringify(entry.body), entry),
});
type Lab = Effect.Success<ReturnType<typeof lab>>;
const count = (rows: readonly { readonly text: string }[], part: string) =>
  rows.filter(({ text }) => text.includes(part)).length;
/** The process of the only line of that name. */
const jobOf = Effect.fnUntraced(function* (f: Lab, name = "job") {
  const starts = yield* f.startsOf(name);
  expect(starts, name + " is started once").toHaveLength(1);
  const { id } = Schema.decodeUnknownSync(ProcessLedger.Starting, { onExcessProperty: "ignore" })(
    starts[0]!.body,
  );
  return { name: nameOf(name), id } satisfies Job;
});
/** One start of each step, one start message to the first, and its event passed on once. */
const begunOnce = Effect.fnUntraced(function* (f: Lab, why: string) {
  const job = yield* jobOf(f);
  const [a, b] = [yield* f.stepOf(job.id, 0), yield* f.stepOf(job.id, 1)];
  expect(yield* f.startsOf(a.name), why).toHaveLength(1);
  expect(yield* f.startsOf(b.name), why).toHaveLength(1);
  expect(count(yield* f.inbox(a.name), '"@wake"'), why).toBe(1);
  expect(count(yield* f.inbox(b.name), '"take"'), why).toBe(1);
  expect(new Set(f.taken.map(({ id, n }) => id + " " + n)), why).toEqual(new Set([b.id + " 1"]));
  return { job, a, b };
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const line = (f: Lab, request = "first") => f.file(request, ["summon relay as job"]);

/** How many of the points the second host may die at, for each death of the first. A fast run turns through them, a full one takes them all. */
const seconds = runsFor({ fast: 3, full: pointNames.length });
const deathsOf = pointNames
  .flatMap((point) => [false, true].map((saved) => ({ point, saved })))
  .map((death, at) => ({
    ...death,
    nexts: pointNames
      .map((_, i) => pointNames[(at + i * 4) % pointNames.length]!)
      .slice(0, seconds),
  }));

it.effect.each(deathsOf)(
  "R3 scenario: a host that dies at $point (saved: $saved), and then once more anywhere, starts each step once and passes its event on once",
  ({ point, saved, nexts }) =>
    Effect.gen(function* () {
      for (const [at, next] of [undefined, ...nexts].entries()) {
        const f = yield* lab({ id: at + 1, word: at, order: saved });
        const first = yield* f.life(row, (p) => p.deploy(line(f)), crashAt(point, saved));
        expect(first.died, "the first host reaches " + point).toBe(true);
        if (point === "the event's receipt") {
          // The death is at the send that carries the event itself, and the event is there only when that was saved.
          const b = yield* f.stepOf((yield* jobOf(f)).id, 1);
          expect(count(yield* f.inbox(b.name), '"take"')).toBe(saved ? 1 : 0);
          expect((yield* f.sends).filter(({ to }) => to.name === b.name)).toHaveLength(
            saved ? 1 : 0,
          );
          expect(f.taken).toEqual([]);
        }
        if (next) {
          // The second host does not reach a write that the first one had saved already.
          yield* f.life(row, (p) => p.deploy(line(f)), crashAt(next, at % 2 === 0));
        }
        const last = yield* f.life(row, (p) => p.deploy(line(f)));
        expect(last.died).toBe(false);
        yield* begunOnce(f, `${point}, then ${next}`);
      }
    }).pipe(Effect.scoped),
  { timeout: 300_000 },
);

it.effect.each(deathsOf)(
  "R3 scenario: beside a step whose output never ends, a script that a host left at $point (saved: $saved) starts each step once and passes the other step's event on once",
  ({ point, saved }) =>
    Effect.gen(function* () {
      for (const gone of [false, true]) {
        const f = yield* lab({ id: 1, word: 2, order: saved }, ["beside"]);
        const rows = [stepRunner("beside")];
        const file = (request: string) => f.file(request, ["summon beside as job"]);
        const first = yield* f.life(rows, (p) => p.deploy(file("first")), crashAt(point, saved));
        expect(first.died, "the first host reaches " + point).toBe(true);
        if (gone) {
          const before = doings(yield* f.history);
          yield* f.life([], (p) => p.deploy(file("second")));
          expect(doings(yield* f.history), "with the row gone").toEqual(before);
        }
        yield* f.life(rows, (p) =>
          Effect.gen(function* () {
            yield* p.deploy(file("third"));
            yield* f.settle();
            // The host is still open here, and the endless step is not over.
            const { job } = yield* begunOnce(f, `${point}, row gone: ${gone}`);
            const { name } = yield* f.stepOf(job.id, 2);
            const facts = (yield* f.rowsOf(ProcessLedger.streamOf(name))).map(({ type }) => type);
            expect(facts.filter((type) => type === "starting")).toHaveLength(1);
            expect(facts).not.toContain("released");
          }),
        );
        // No look of the script asks for that output, also none while its row was gone.
        expect(f.output.begun).toBe(0);
      }
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

const linesOf = {
  relay: { name: "one", needs: ["relay"] },
  other: { name: "two", needs: ["other"] },
  outer: { name: "three", needs: ["outer", "relay"] },
} as const;
const three = ["relay", "other", "outer"] as const;

it.effect.prop(
  "R2 property: a line starts exactly when every row its script needs is there, and one that lacks a row is told each of them, saves nothing, and starts once the rows are there",
  { ...draws, among: Arbitrary.schema(Schema.Tuple([Schema.Boolean, Schema.Boolean])) },
  ({ among, ...draw }) =>
    Effect.gen(function* () {
      const classes = new Set<string>();
      // Every way to have or lack the row of the called script, with the two others drawn.
      for (const relays of [false, true]) {
        const f = yield* lab(draw, three);
        const has = { relay: relays, other: among[0], outer: among[1] };
        const rows = three.filter((name) => has[name]).map(stepRunner);
        const source = [
          ...three.map((name) => `summon ${name} as ${linesOf[name].name}`),
          "summon sink as plain",
        ];
        const { value } = yield* f.life(rows, (p) => p.deploy(f.file("first", source)));
        const reports = new Map(Option.getOrThrow(value).map((r) => [r.name, r]));
        expect(reports.get(nameOf("plain"))?.status).toBe("started");
        for (const script of three) {
          const { name, needs } = linesOf[script];
          const lacks = needs.filter((need) => !has[need]);
          classes.add(script + " lacks " + lacks.length);
          const report = reports.get(nameOf(name));
          expect(report?.status, name).toBe(lacks.length ? "refused" : "started");
          if (!lacks.length) continue;
          expect(report).toMatchObject({ reason: lacks.map(missingRow).join(" ") });
          expect(yield* f.rowsOf("processes/" + name)).toEqual([]);
          const book = (yield* f.rowsOf("os/startup")).map(({ body }) => JSON.stringify(body));
          expect(
            book.filter(
              (text) => text.includes('"requested"') && text.includes(`"name":"${name}"`),
            ),
          ).toEqual([]);
        }
        const again = yield* f.life(three.map(stepRunner), (p) =>
          p.deploy(f.file("second", source)),
        );
        for (const { name, status } of Option.getOrThrow(again.value))
          expect(["started", "running"], String(name)).toContain(status);
        for (const script of three) {
          const job = yield* jobOf(f, linesOf[script].name);
          expect(yield* f.startsOf((yield* f.stepOf(job.id, 0)).name)).toHaveLength(1);
        }
      }
      expect(classes).toContain("outer lacks " + (among[1] ? 0 : 1));
      expect(classes).toContain("outer lacks " + (among[1] ? 1 : 2));
    }).pipe(Effect.scoped),
  depth,
);

it.effect(
  "R4 scenario: with nobody present, a start line's script begins its step under the project's stamp, keeps it over three opens, and nobody sends it a start message",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 1, word: 2, order: false }, ["still"]);
      const ids: Array<readonly [Job, Job]> = [];
      for (const open of ["first", "second", "third"]) {
        yield* f.life([stepRunner("still")], (p) =>
          p.deploy(f.file(open, ["summon still as job"])),
        );
        const job = yield* jobOf(f);
        ids.push([job, yield* f.stepOf(job.id, 0)]);
      }
      expect(ids).toEqual([ids[0], ids[0], ids[0]]);
      const [start] = yield* f.startsOf(ids[0]![1].name);
      expect(start!.metadata.initiator).toMatchObject(stampOf(f.project));
      expect(yield* f.inbox("job")).toEqual([]);
      expect(yield* f.sends).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect.prop(
  "R5 property: what a person starts or sends acts as that person with and without the row, and only the start line's script acts as its program",
  { ...draws, by: oneOf([true, false]) },
  ({ by, ...draw }) =>
    Effect.gen(function* () {
      const person = { _tag: "human", id: "b" + draw.word };
      for (const granted of [by, !by]) {
        const f = yield* lab(draw);
        const rows = granted ? row : [];
        yield* f.life(rows, (p) =>
          Effect.gen(function* () {
            yield* p.deploy(line(f));
            const guest = yield* p.as(f.guest);
            const reply = yield* guest.line("relay", "mine");
            expect(reply._tag).toBe("accepted");
            yield* f.settle();
            // The person's job runs the same script, and still may not send as the program.
            const step = (yield* f.sends).find(
              ({ to, senders }) => to.name.endsWith("/1") && same(senders, [person]),
            );
            const { issuer } = step!.send;
            const to = { ...step!.to, room: "public", computer: f.computer };
            const own = { to, local: "own", metadata: stampOf(f.project) };
            const message = { _tag: "take", data: { n: 8 } };
            yield* Effect.exit(
              p.p.scripts.dispatch(issuer as Job["id"], { ...own, message } as never),
            );
          }),
        );
        const sent = yield* f.sends;
        // The one it asked for as the program is refused, so it is counted at the inbox below.
        const takes = sent.filter(
          ({ to, send }) => to.name.startsWith("flow/") && send.local !== "own",
        );
        const byPerson = takes.filter(({ senders }) => same(senders, [person]));
        const byProgram = takes.filter(({ senders }) => same(senders, [program("relay")]));
        // The person's job sends one start message and one event, and so does the project's where it may.
        expect(byPerson, "sent as the person").toHaveLength(2);
        expect(byProgram, "sent as the program").toHaveLength(granted ? 2 : 0);
        expect(takes, "sent at all").toHaveLength(granted ? 4 : 2);
        const mail = yield* f.inbox(byPerson.at(-1)!.to.name);
        expect(count(mail, '"take"'), "the event at the person's step, and nothing else").toBe(1);
        if (!granted) continue;
        const job = yield* jobOf(f);
        const b = yield* f.stepOf(job.id, 1);
        yield* f.life(rows, (p) =>
          Effect.gen(function* () {
            const guest = yield* p.as(f.guest);
            yield* guest.send(job, "asked", { _tag: "again", data: { n: 7 } });
          }),
        );
        const after = (yield* f.sends).filter(({ to }) => to.name === b.name);
        expect(after.map(({ senders }) => senders)).toEqual([[program("relay")], [person]]);
      }
    }).pipe(Effect.scoped),
  depth,
);
it.effect(
  "R5 scenario: a person still reads their own messages and jobs in the room, and is asked before the script ends, once its program has sent messages there",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 1, word: 2, order: false });
      yield* f.setup("packs");
      yield* f.grant("packs", "user", f.them);
      yield* f.share;
      const { value } = yield* f.life(row, (p) =>
        Effect.gen(function* () {
          yield* p.deploy(line(f));
          yield* f.settle();
          const job = yield* jobOf(f);
          const b = yield* f.stepOf(job.id, 1);
          expect((yield* f.sends).map(({ to }) => to.name)).toContain(b.name);
          const guest = yield* p.as(f.guest);
          yield* guest.send(job, "asked", { _tag: "again", data: { n: 7 } });
          yield* f.settle();
          const { read: pin } = yield* (yield* f.browser([f.guest], f.ledger)).open(
            "/packs/sample",
          );
          const seen = yield* guest.inspect({ read: pin });
          const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [f.host]);
          const place = { project: f.project, place: f.computer };
          const bound = yield* controls(place, [f.host], approvals().authority);
          const to = { ...job, room: f.room, computer: f.computer };
          const ask = controlOf(to, "stop", "ask", { _tag: "ask" });
          return {
            job,
            b,
            seen,
            asked: yield* bound.forRunner(runner, f.root)(typed(ask), "prompt", ask),
          };
        }),
      );
      const { job, b, seen, asked } = Option.getOrThrow(value);
      expect(seen.jobs.map(({ id }) => id)).toEqual([job.id]);
      expect(asked).toMatchObject({
        question: { details: expect.arrayContaining(["Step " + b.name]) },
      });
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect.prop(
  "R6 property: a guard lets a script start its own step as the project, and no start that is anything else",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const asked: Array<{ readonly stream: string; readonly entry: NewEntry }> = [];
      let starts: Parameters<typeof guardFor>[6];
      // The host dies as it is about to save the first step, so the step's own start is still to come.
      const rows = [stepRunner("relay"), stepRunner("source")];
      const crash: Crash = {
        saved: false,
        at: (stream, entry) => {
          const own = points["the claim of the first step"](
            stream,
            JSON.stringify(entry.body),
            entry,
          );
          if (own) asked.push({ stream, entry });
          return own;
        },
      };
      yield* f.life(
        rows,
        (p) => {
          ({ starts } = p);
          return p.deploy(f.file("first", ["summon source as native", "summon relay as job"]));
        },
        crash,
      );
      expect(asked, "the script asks to start its step").toHaveLength(1);
      const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [f.guest]);
      const place = { project: f.project, place: f.computer };
      const guard = guardFor(runner, place, f.root, undefined, undefined, undefined, starts);
      const job = yield* jobOf(f);
      const native = yield* jobOf(f, "native");
      const body = Schema.decodeUnknownSync(ProcessLedger.Starting)(asked[0]!.entry.body);
      const parent = body.parent!;
      const claim = Effect.fnUntraced(function* (owner: Job, change: object = {}) {
        const next = { ...body, ...change };
        const stream = ProcessLedger.streamOf(nameOf(next.process));
        const { revision } = yield* f.ledger.transaction((tx) => tx.head(stream));
        const answer = yield* Effect.exit(
          guard.claim(
            owner,
            stream,
            EntryId.make("starting:" + next.id),
            { type: "starting", body: next as Schema.Json },
            revision,
            stampOf(f.project),
          ),
        );
        return Exit.isSuccess(answer) ? answer.value : "failed";
      });
      const other = f.installation.entries.get(packed + "sink")!;
      const wrong: Readonly<Record<string, readonly [Job, object?]>> = {
        "another program": [job, { program: packed + "sink", version: other.version }],
        "another program at the same version": [job, { program: packed + "sink" }],
        "another version of its program": [job, { version: other.version }],
        "another name": [job, { process: "flow/other" }],
        "another room": [job, { room: "public" }],
        "a parent with another id": [job, { parent: { ...parent, id: native.id } }],
        "a parent with another name": [job, { parent: { ...parent, process: "native" } }],
        "a native program with a row": [
          native,
          { parent: { ...parent, process: "native", id: native.id } },
        ],
      };
      for (const [why, ask] of Object.entries(wrong))
        expect(yield* claim(...ask), why).toBe("denied");
      // The host's own check of who asks fails before the guard can answer, so the rule is asked directly here.
      const wrongId = { ...job, id: native.id };
      expect(yield* claim(wrongId, { parent: { ...parent, id: native.id } })).toBe("failed");
      expect(yield* f.ledger.transaction((tx) => starts!.acts(tx, wrongId))).toBe("no");
      expect(yield* f.ledger.transaction((tx) => starts!.acts(tx, job))).toBe("may");
      expect(yield* f.startsOf(body.process)).toEqual([]);
      expect(yield* claim(job)).toHaveProperty("position");
      // From the moment its end is saved, before the host has closed it and after, it starts nothing.
      const closing: Crash = {
        saved: false,
        at: (stream, entry) => stream === "processes/job" && entry.type === "released",
      };
      for (const crash of [closing, undefined]) {
        const life = yield* f.life(
          rows,
          (p) => {
            ({ starts } = p);
            // The next host finishes the end by itself.
            return crash ? p.stop(job) : Effect.void;
          },
          crash,
        );
        expect(life.died).toBe(!!crash);
        const types = (yield* f.rowsOf("processes/job")).map(({ type }) => type);
        expect(types).toContain("closing");
        expect(types.includes("released")).toBe(!crash);
        expect(yield* f.ledger.transaction((tx) => starts!.acts(tx, job))).toBe("no");
        expect(yield* f.ledger.transaction((tx) => starts!.begins(tx, job, body))).toBe("no");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect(
  "R4 scenario: only a start line's own script begins on a timer. One that a script calls and one that a person starts begin by their start message",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 2, word: 3, order: true }, ["outer", "relay"]);
      yield* f.life([stepRunner("outer"), stepRunner("relay")], (p) =>
        Effect.gen(function* () {
          yield* p.deploy(f.file("first", ["summon outer as job"]));
          const guest = yield* p.as(f.guest);
          expect((yield* guest.line("relay", "mine"))._tag).toBe("accepted");
        }),
      );
      const job = yield* jobOf(f);
      const inner = yield* f.stepOf(job.id, 0);
      // What each process saved when it was born: the timer that begins it, or nothing.
      const births = (yield* f.history).flatMap(({ stream, body }) => {
        const text = JSON.stringify(body);
        return stream.startsWith("journal/") && text.includes('"init_ok"')
          ? [{ stream, timer: text.includes('"begin":{"timer"') }]
          : [];
      });
      expect(births, "the line's script, the one it calls and the person's").toHaveLength(3);
      expect(births.filter(({ timer }) => timer)).toEqual([
        { stream: `journal/job#${job.id}`, timer: true },
      ]);
      expect(yield* f.startsOf((yield* f.stepOf(inner.id, 0)).name)).toHaveLength(1);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "R6 scenario: a script sends as its program to its own steps, and to no other process",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 5, word: 6, order: true });
      yield* f.life(row, (p) =>
        Effect.gen(function* () {
          yield* p.deploy(f.file("first", ["summon sink as plain", "summon relay as job"]));
          yield* f.settle();
          const [job, plain] = [yield* jobOf(f), yield* jobOf(f, "plain")];
          const b = yield* f.stepOf(job.id, 1);
          const metadata = stampOf(f.project);
          const send = (to: Job, n: number) =>
            Effect.exit(
              p.p.scripts.dispatch(job.id, {
                to: { ...to, room: f.room, computer: f.computer },
                local: ("own-" + n) as never,
                message: { _tag: "take", data: { n } },
                metadata,
              } as never),
            );
          yield* send(b, 5);
          yield* send(plain, 6);
        }),
      );
      const job = yield* jobOf(f);
      const b = yield* f.stepOf(job.id, 1);
      expect(count(yield* f.inbox(b.name), '"n":5')).toBe(1);
      expect(yield* f.inbox("plain")).toEqual([]);
      expect(f.taken.map(({ n }) => n)).toEqual([1, 5]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect.each([{ rows: [] }, { rows: [stepRunner("starter")] }])(
  "R6 scenario: a native program that starts a child is refused, and sends nothing as the project, with these rows: $rows",
  ({ rows }) =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 3, word: 4, order: true });
      yield* f.life(rows, (p) =>
        Effect.gen(function* () {
          const [report] = yield* p.deploy(f.file("first", [f.starterLine("job")]));
          expect(report).toMatchObject({ name: "job", status: "started" });
          yield* f.settle();
          const job = yield* jobOf(f);
          expect(f.tried, "its timer asked for the child").not.toEqual([]);
          const step = `flow/${job.id}/0`;
          expect(yield* f.startsOf(step), "as the project").toEqual([]);
          // A person may start it through the program, as that person. It is still no step of a script.
          const guest = yield* p.as(f.guest);
          yield* guest.send(job, "asked", { _tag: "begin", data: {} });
          yield* f.settle();
          const [start] = yield* f.startsOf(step);
          expect(start?.metadata.initiator).toMatchObject({ identity: { _tag: "stamped" } });
          const to = { ...(yield* f.stepOf(job.id, 0)), room: f.room, computer: f.computer };
          for (const [at, metadata] of [stampOf(f.project), start!.metadata.initiator].entries())
            yield* Effect.exit(
              p.p.scripts.dispatch(job.id, {
                to,
                local: ("own" + at) as never,
                message: { _tag: "take", data: { n: 5 } },
                metadata,
              } as never),
            );
          expect(yield* f.inbox(step)).toEqual([]);
          const permits = (room: string) =>
            f.ledger.transaction((tx) =>
              p.p.scripts.permits(tx, stampOf(f.project) as never, room, job),
            );
          expect(yield* permits(elsewhere.room), "another room").toBe(false);
        }),
      );
      expect(f.taken).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "R6 scenario: a script begins with a process that its line lent it from another room, and sends nothing there",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 5, word: 7, order: false }, ["lender"]);
      yield* f.life([stepRunner("lender")], (p) =>
        Effect.gen(function* () {
          yield* p.deploy(
            f.file("first", [
              "summon keeper as board",
              "summon lender with { provider: @board } as job",
            ]),
          );
          yield* f.settle();
          const [job, board] = [yield* jobOf(f), yield* jobOf(f, "board")];
          const { room } = f.installation.entries.get(packed + "far/keeper")!.source;
          expect(room).not.toBe(f.room);
          expect(yield* f.startsOf((yield* f.stepOf(job.id, 0)).name)).toHaveLength(1);
          yield* Effect.exit(
            p.p.scripts.dispatch(job.id, {
              to: { ...board, room, computer: f.computer },
              local: "own" as never,
              message: { _tag: "take", data: { n: 6 } },
              metadata: stampOf(f.project),
            } as never),
          );
        }),
      );
      expect(yield* f.inbox("board")).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect.each([
  { program: "keeper", where: "another room" },
  { program: "sink", where: "its own room" },
] as const)(
  "R6 scenario: an event that goes to the script's own step and to a process its line lent it from $where reaches the step alone, and the other send is refused and saved",
  ({ program: board }) =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 6, word: 3, order: false }, ["passer"]);
      const { value } = yield* f.life([stepRunner("passer")], (p) =>
        p.deploy(
          f.file("first", [
            `summon ${board} as board`,
            "summon passer with { provider: @board } as job",
          ]),
        ),
      );
      expect(Option.getOrThrow(value).map(({ status }) => status)).toEqual(["started", "started"]);
      const b = yield* f.stepOf((yield* jobOf(f)).id, 1);
      expect(yield* f.heard(b.name)).toEqual([{ n: 1, senders: [program("passer")] }]);
      expect(yield* f.inbox("board")).toEqual([]);
      expect((yield* f.sends).filter(({ to }) => to.name === "board")).toMatchObject([
        { senders: [program("passer")], decision: { _tag: "refused", reason: "denied" } },
      ]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

/** Everything a program does: a start, a send, a message it takes, and a message put aside. */
const doings = (rows: readonly Row[]) =>
  rows
    .filter(
      ({ stream, type }) =>
        type === "starting" || ["os/sends", "os/takes", "os/refusals"].includes(stream),
    )
    .map(({ stream, id }) => stream + " " + id);

it.effect.each([
  ["the timer's own step", false],
  ["the claim of the second step", false],
  ["the event", true],
  ["the event's receipt", false],
  ["the event's receipt", true],
] as const)(
  "R7 scenario: with the row gone at %s (saved: %s), nothing starts, nothing is sent and waiting mail stays. The row comes back, and the same process goes on",
  ([point, saved]) =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 7, word: 8, order: saved });
      const crash = crashAt(point, saved);
      const first = yield* f.life(row, (p) => p.deploy(line(f)), crash);
      expect(first.died).toBe(true);
      const job = yield* jobOf(f);
      if (point === "the event's receipt") {
        const mail = yield* f.inbox((yield* f.stepOf(job.id, 1)).name);
        expect(count(mail, '"take"'), "the event waits at the step").toBe(saved ? 1 : 0);
      }
      const before = doings(yield* f.history);
      const away = yield* f.life([], (p) =>
        Effect.gen(function* () {
          const reports = yield* p.deploy(line(f, "second"));
          const used = yield* p.use(EntryId.make("used"), [nameOf("job")]);
          expect(used).toMatchObject({ _tag: "refused", reason: missingRow("relay") });
          return reports;
        }),
      );
      expect(Option.getOrThrow(away.value)).toMatchObject([
        { name: "job", status: "waiting", reason: missingRow("relay"), actual: { id: job.id } },
      ]);
      expect(doings(yield* f.history)).toEqual(before);
      expect(f.taken).toEqual([]);
      const back = yield* f.life(row, (p) => p.deploy(line(f, "third")));
      expect(Option.getOrThrow(back.value)).toMatchObject([
        { name: "job", status: "running", actual: { id: job.id } },
      ]);
      expect((yield* begunOnce(f, point)).job).toEqual(job);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

const ticks = (f: Lab, request: string) => f.file(request, ["summon ticks as job"]);
const askedFor = (["its own init", "a person"] as const).flatMap((asker) =>
  (["no stop", "a stop", "the row gone"] as const).map((between) => ({ asker, between })),
);
it.effect.each(askedFor)(
  "S2 scenario: what a step says on timers that $asker asked for goes on once each as whoever asked, with $between between the event and its read",
  ({ asker, between }) =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 8, word: 5, order: between === "a stop" }, ["ticks"]);
      const rows = [stepRunner("ticks")];
      const mine = asker === "a person";
      const person = { _tag: "human", id: "b5" };
      if (mine) yield* f.life(rows, (p) => p.deploy(ticks(f, "first")));
      // The first event of this asker is saved, and nobody has read it yet.
      const spoken: Crash = {
        saved: true,
        at: (stream, entry) => {
          const text = JSON.stringify(entry.body);
          return points["the event"](stream, text) && text.includes(`"n":${mine ? 7 : 1}`);
        },
      };
      const first = yield* f.life(
        rows,
        (p) =>
          Effect.gen(function* () {
            yield* p.deploy(ticks(f, "second"));
            if (!mine) return;
            const guest = yield* p.as(f.guest);
            yield* guest.send(yield* jobOf(f), "asked", { _tag: "again", data: { n: 7 } });
          }),
        between === "no stop" ? undefined : spoken,
      );
      expect(first.died).toBe(between !== "no stop");
      const job = yield* jobOf(f);
      const b = yield* f.stepOf(job.id, 1);
      const own = [1, 2].map((n) => ({ n, senders: [program("ticks")] }));
      const theirs = [7, 8].map((n) => ({ n, senders: [person] }));
      if (between !== "no stop") expect(yield* f.heard(b.name)).toEqual(mine ? own : []);
      if (between === "the row gone") {
        const before = doings(yield* f.history);
        yield* f.life([], (p) => p.deploy(ticks(f, "third")));
        expect(doings(yield* f.history)).toEqual(before);
      }
      yield* f.life(rows, (p) => p.deploy(ticks(f, "fourth")));
      expect(yield* f.heard(b.name)).toEqual(mine ? [...own, ...theirs] : own);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);
it.effect(
  "S2 scenario: without the row the script's line starts nothing, and the same script that a person started sends each timer's event as that person",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 8, word: 6, order: false }, ["ticks"]);
      const { value } = yield* f.life([], (p) =>
        Effect.gen(function* () {
          const reports = yield* p.deploy(ticks(f, "first"));
          const guest = yield* p.as(f.guest);
          expect((yield* guest.line("ticks", "mine"))._tag).toBe("accepted");
          return reports;
        }),
      );
      expect(Option.getOrThrow(value)).toMatchObject([
        { name: "job", status: "refused", reason: missingRow("ticks") },
      ]);
      expect(yield* f.startsOf("job")).toEqual([]);
      const person = { _tag: "human", id: "b6" };
      const sink = (yield* f.sends).find(({ to }) => to.name.endsWith("/1"));
      expect(yield* f.heard(sink!.to.name)).toEqual([1, 2].map((n) => ({ n, senders: [person] })));
      expect((yield* f.sends).filter(({ senders }) => !same(senders, [person]))).toEqual([]);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

const waitsAt = (["the timer's own step", "the event's receipt"] as const).flatMap((point) =>
  (["its grant", "its version", "its program"] as const).map((gone) => ({ point, gone })),
);
it.effect.each(waitsAt)(
  "R7 scenario: with $gone away at $point, nothing starts, nothing is sent and waiting mail stays. It comes back, and the same process goes on",
  ({ point, gone }) =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 4, word: 6, order: true });
      const saved = point === "the event's receipt";
      const first = yield* f.life(row, (p) => p.deploy(line(f)), crashAt(point, saved));
      expect(first.died).toBe(true);
      const job = yield* jobOf(f);
      const before = doings(yield* f.history);
      if (gone === "its grant") f.denied.add(packed + "relay");
      // A deploy may put another program at the path of the script, or leave the path empty.
      const other = {
        "its grant": undefined,
        "its version": "a plain program",
        "its program": "nothing",
      } as const;
      const on = other[gone] && (yield* f.without(other[gone]));
      const jobs = saved ? [job, yield* f.stepOf(job.id, 1)] : [job];
      yield* f.life(
        row,
        ({ starts }) =>
          Effect.gen(function* () {
            for (const one of jobs)
              expect(
                yield* f.ledger.transaction((tx) => starts!.acts(tx, one)),
                "what " + one.name + " may do",
              ).toBe("waits");
          }),
        undefined,
        on,
      );
      expect(doings(yield* f.history)).toEqual(before);
      expect(f.taken).toEqual([]);
      f.denied.clear();
      yield* f.life(row, () => Effect.void);
      expect((yield* begunOnce(f, point)).job).toEqual(job);
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect(
  "R7 scenario: a start that was saved and not yet made is held while the row is gone, and made once when it is back",
  () =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 9, word: 1, order: true });
      const first = yield* f.life(row, (p) => p.deploy(line(f)), {
        saved: false,
        at: (stream, entry) => stream === "processes/job" && entry.type === "starting",
      });
      expect(first.died).toBe(true);
      yield* f.life([], (p) => p.deploy(line(f, "second")));
      expect(yield* f.startsOf("job")).toEqual([]);
      yield* f.life(row, (p) => p.deploy(line(f, "third")));
      yield* begunOnce(f, "held");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it.effect.each([false, true])(
  "R7 scenario: a line whose start was cut (saved: %s) says which row it lacks while the project opens, and the same line goes on when the row is back",
  (saved) =>
    Effect.gen(function* () {
      const f = yield* lab({ id: 9, word: 2, order: true });
      const first = yield* f.life(row, (p) => p.deploy(line(f)), {
        saved,
        at: (stream, entry) => stream === "processes/job" && entry.type === "starting",
      });
      expect(first.died).toBe(true);
      const before = doings(yield* f.history);
      const away = yield* f.life([], (p) => p.deploy(line(f, "second")));
      const [report] = Option.getOrThrow(away.value);
      expect(report).toMatchObject({ name: "job", reason: missingRow("relay") });
      expect(["refused", "pending"]).toContain(report!.status);
      expect(doings(yield* f.history)).toEqual(before);
      yield* f.life(row, (p) => p.deploy(line(f, "third")));
      yield* begunOnce(f, "cut");
    }).pipe(Effect.scoped),
  { timeout: 120_000 },
);

it("type: a sender is a person, an agent or one of the project's programs, and a match that leaves out the program does not compile", () => {
  expect(Object.keys(Reader.cases)).toEqual(["human", "agent", "program"]);
  // @ts-expect-error A match says what a program is there.
  void (() => Reader.match({ human: () => 1, agent: () => 2 }));
});

const Words = Schema.Literals(["sync_tickets", "deliver", "worker"]);
const Drawn = Schema.Struct({
  subject: Words,
  relation: Schema.Literals(["step_runner", "driver", "pusher", "feeder"]),
  object: Schema.Literals(["own steps", "another's steps", "a pattern", "bare", "a queue"]),
});
const head = [
  "[access]",
  'repository = "acme/shop"',
  "roles = []",
  "rooms = []",
  'controls = { pause = "allow", resume = "allow", stop = "allow", kill = "allow" }',
];
const reading = (row: object) => {
  const { subject, relation, object } = row as Record<string, string>;
  const text = [
    ...head,
    "[[access.relationships]]",
    `subject = "${subject}"`,
    `relation = "${relation}"`,
    `object = "${object}"`,
    "",
  ].join("\n");
  return Effect.result(
    readAccess({
      text,
      revision: CommitId.make("1".repeat(40)),
      digest: createHash("sha256").update(text).digest("hex"),
    }),
  );
};
it.effect.prop(
  "R1 property: only a program's row for its own steps is a step_runner row, read back as written, and every other one is refused at its line with what a program can have",
  { rows: Arbitrary.schema(Schema.Array(Drawn).check(Schema.isMaxLength(3))) },
  ({ rows }) =>
    Effect.gen(function* () {
      const seen = { yes: 0, no: 0 };
      const all: ReadonlyArray<typeof Drawn.Type> = [
        ...rows,
        { subject: "sync_tickets", relation: "step_runner", object: "own steps" },
        { subject: "sync_tickets", relation: "step_runner", object: "another's steps" },
        { subject: "deliver", relation: "step_runner", object: "a pattern" },
        { subject: "worker", relation: "feeder", object: "own steps" },
        // The word that this row had on its branch. No file was ever read with it.
        { subject: "worker", relation: "driver", object: "own steps" },
      ];
      for (const { subject, relation, object } of all) {
        const objects = {
          "own steps": "steps:fabrika/" + subject,
          "another's steps": "steps:fabrika/" + subject + "2",
          "a pattern": "steps:fabrika/**",
          bare: "steps:",
          "a queue": "queue:acme/shop",
        };
        const row = {
          subject: "program:fabrika/" + subject,
          relation,
          object: objects[object],
        };
        const read = yield* reading(row);
        if (relation === "step_runner" && object === "own steps") {
          seen.yes++;
          expect(Result.getOrThrow(read).relationships).toEqual([row]);
          continue;
        }
        seen.no++;
        const failure = Option.getOrThrow(Result.getFailure(read));
        expect(failure).toMatchObject({
          fault: expect.stringContaining(
            "This row is not a right that a program can have: to push branches, queue changes or publish a check of the file's repository, or to start its own steps.",
          ),
          place: { _tag: "repo", line: 6 },
        });
      }
      expect(seen.yes).toBeGreaterThan(0);
      expect(seen.no).toBeGreaterThan(2);
    }),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);
