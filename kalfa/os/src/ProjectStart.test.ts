// The laws of ticket 4204: one project host starts the programs of its start file and those of its rooms.
// Each generator counts the cases it reached, so a guard behind another guard is tested too.
import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Exit, Option, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { Writer } from "./Given.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { lines } from "./ProjectLines.ts";
import {
  acts,
  causes,
  depth,
  kinds,
  lab,
  nameOf,
  needs,
  placesOf,
  statuses,
} from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { draws } from "./Tree.test-support.ts";

const oneOf = <const A extends readonly (string | number)[]>(values: A) =>
  Arbitrary.schema(Schema.Literals(values));
const programNames = ["ci", "board", "notes"] as const;
const recheck = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck;

it.effect.prop(
  "L2 property: a start file's claim is stamped as the project, and a room's as the person who asked",
  { ...draws, ...kinds },
  ({ shift, more, ...draw }) =>
    Effect.gen(function* () {
      const { names, places, lines } = placesOf(shift, more);
      const f = yield* lab(draw, { names });
      const { reports, jobs } = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest]);
          const jobs = [];
          for (const [i, name] of names.entries())
            if (places[i] !== "file") jobs.push(yield* p.job(name, "job" + i));
          return { jobs, reports: yield* p.deploy(f.file("first", lines)) };
        }),
      );
      expect(reports.map((r) => r.status)).toEqual(lines.map(() => "started"));
      const project = {
        writer: { _tag: "runner" },
        identity: { _tag: "project", project: f.project, program: "root" },
      };
      for (const { actual } of reports) {
        const claim = (yield* f.rowsOf(actual!.name)).filter((row) => row.type === "starting");
        expect(claim).toHaveLength(1);
        expect(claim[0]!.metadata).toMatchObject(project);
      }
      for (const { name } of jobs) {
        const claim = (yield* f.rowsOf(name)).filter((row) => row.type === "starting");
        expect(claim).toHaveLength(1);
        expect(claim[0]!.metadata).toMatchObject({
          writer: { _tag: "runner" },
          identity: { _tag: "stamped", senders: [f.guest] },
        });
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L3 property: a child that a start file's program starts is refused, and leaves no claim",
  draws,
  Effect.fnUntraced(function* (draw) {
    // Its own name, another line's name, a room step's name and a free one.
    for (const child of ["ci", "later", "steps/x", "leaf" + draw.id])
      yield* Effect.gen(function* () {
        const f = yield* lab(draw, {
          names: ["ci", "board"],
          own: { what: "child", by: "init", peer: nameOf("peer"), child: nameOf(child) },
        });
        const p = yield* f.open();
        const reports = yield* p.deploy(
          f.file("first", ["summon board as peer", "summon ci as ci", "summon board as later"]),
        );
        const first = statuses(reports);
        expect(first.get(nameOf("ci"))?.status).toBe("started");
        expect(first.get(nameOf("later"))?.status).toBe("started");
        expect(f.seen.own).toEqual([child === "ci" ? '"already_present"' : '"not_started"']);
        expect(f.seen.inits).toEqual(["board", "ci", "board"]);
        const claims = (yield* f.rowsOf(child)).filter((row) => row.type === "starting");
        expect(claims).toHaveLength(child === "ci" || child === "later" ? 1 : 0);
        for (const claim of claims)
          expect(claim.body).toMatchObject({ parent: { process: "root", id: f.root } });
      }).pipe(Effect.scoped);
  }),
  depth,
);

it.effect.prop(
  "L4 property: one program from the file and from a room runs twice, with two ids that survive a reopen",
  { ...draws, count: oneOf([1, 2]), roomFirst: Arbitrary.schema(Schema.Boolean) },
  ({ count, roomFirst, ...draw }) =>
    Effect.gen(function* () {
      const names = programNames.slice(0, count);
      // Only a person with access to the program's own room may send to the file's copy.
      const f = yield* lab(draw, { names, limited: true });
      const lines = names.map((name) => "summon " + name + " as " + name);
      const both = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.host]);
          const deploy = p.deploy(f.file("first", lines));
          const jobs = Effect.forEach(names, (name, i) => p.job(name, "job" + i));
          const [rooms, reports] = roomFirst
            ? [yield* jobs, yield* deploy]
            : yield* Effect.map(Effect.all([deploy, jobs]), ([a, b]) => [b, a] as const);
          expect(reports.map((r) => r.status)).toEqual(names.map(() => "started"));
          return [...rooms, ...reports.map((r) => r.actual!)];
        }),
      );
      expect(new Set(both.map((process) => process.id)).size).toBe(2 * count);
      const p = yield* f.open([f.host]);
      expect((yield* p.deploy(f.file("second", lines))).map((r) => r.status)).toEqual(
        names.map(() => "running"),
      );
      for (const { name, id } of both)
        expect(Option.getOrThrow(yield* p.registry.whereis(name)).id).toBe(id);
      for (const [i, to] of both.entries()) {
        expect((yield* p.work(to, i))._tag).toBe("accepted");
      }
      yield* Effect.repeat(
        Effect.sync(() => f.seen.work.length),
        { until: (n) => n >= both.length },
      );
      expect(f.seen.work.map((w) => w.process).toSorted()).toEqual(
        both.map((process) => process.id).toSorted(),
      );
    }).pipe(Effect.scoped),
  depth,
);

// C8. Plant: skip a role that the project supplies also when the script names it, as main did before 4371.
it.effect.prop(
  "C8 property: a line whose script lacks a process for a role is refused at once, and a line that says started has a job that lives and runs its step",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const [need] = needs;
      const { role } = need.contract;
      // `ci` is the step, which needs the role. `board` serves it and `notes` does not.
      const yes = [true, false];
      const cases = ["board", "notes", undefined].flatMap((provider) =>
        yes.flatMap((supplied) => yes.map((named) => ({ provider, supplied, named }))),
      );
      for (const { provider, supplied, named } of cases) {
        const f = yield* lab(draw, {
          names: programNames,
          needs: [need],
          supplied: supplied ? [role] : [],
          offering: ["board"],
          serving: [role],
          scripts: {
            job: `${named ? `use @${role}\n` : ""}from . use ci\nci as step`,
          },
          limited: true,
        });
        const p = yield* f.open([f.host]);
        const summons = provider ? [`summon ${provider} as ${role}`] : [];
        const report = statuses(
          yield* p.deploy(f.file("first", [...summons, "summon job as job"])),
        );
        const { status, reason, actual } = report.get(nameOf("job")) ?? report.get(nameOf(role))!;
        const claims = (yield* f.rowsOf("job")).filter((row) => row.type === "starting");
        // The project answers a step alone. A role that the script names is a process, whoever else could answer.
        const asks = named || !supplied;
        if (asks && provider !== "board") {
          expect(claims).toEqual([]);
          expect([status, reason]).toEqual([
            "refused",
            provider
              ? `Step step needs operation "check" version 1 from role "${role}", and @${role} does not serve it. What differs: operation.`
              : `Nobody supplies the role "${role}". Add a summon line for @${role} or bind it with "with".`,
          ]);
          continue;
        }
        expect([status, claims.length]).toEqual(["started", 1]);
        expect((yield* p.wake(actual!))._tag).toBe("accepted");
        const ended = Effect.map(f.rowsOf("job"), (rows) =>
          rows.some(({ type }) => type === "exited" || type === "released"),
        );
        const settled = Effect.map(ended, (over) => over || f.seen.inits.includes("ci"));
        yield* Effect.repeat(settled, { until: (done) => done });
        expect(yield* ended, "the job ended").toBe(false);
        if (supplied) expect(f.seen.calls).toMatchObject([{ by: "project", role }]);
      }
      // A called script names the role too, and its caller fills it with a step of its own. So nobody asks the project's line for it.
      for (const summoned of yes) {
        const f = yield* lab(draw, {
          names: programNames,
          needs: [need],
          supplied: [role],
          offering: ["board"],
          serving: [role],
          scripts: {
            inner: `use @${role}\nfrom . use ci\nci as step`,
            job: `from . use ci, board, inner\nboard as mine\ninner with { ${role}: @mine } as first\nci as own`,
          },
          limited: true,
        });
        const p = yield* f.open([f.host]);
        const summons = summoned ? [`summon board as ${role}`] : [];
        const report = statuses(
          yield* p.deploy(f.file("first", [...summons, "summon job as job"])),
        );
        const { status, reason, actual } = report.get(nameOf("job")) ?? report.get(nameOf(role))!;
        expect([status, reason, actual?.bindings]).toEqual(["started", undefined, []]);
        expect((yield* p.wake(actual!))._tag).toBe("accepted");
        // The caller's own step runs, and what it needs still comes from the project.
        yield* Effect.repeat(
          Effect.sync(() => f.seen.calls.length),
          { until: (n) => n > 0 },
        );
        expect(f.seen.inits).toEqual(expect.arrayContaining(["board", "ci"]));
        expect(f.seen.calls[0]).toMatchObject({ by: "project", role });
      }
    }).pipe(Effect.scoped),
  // Each run goes through every case.
  { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) } },
);

it.effect.prop(
  "L13 property: a start file's process gets the same answers whoever opens the project, and never the opener's access",
  draws,
  Effect.fnUntraced(function* (draw) {
    // Building a project is most of the work, so the cases of one kind of program share one. Each case has a ledger of its own.
    const labs = new Map<string, Effect.Success<ReturnType<typeof built>>>();
    const built = Effect.fnUntraced(function* (by: "init" | "timer") {
      const own = {
        what: acts[0] as (typeof acts)[number],
        by,
        peer: nameOf("peer"),
        child: nameOf("leaf-child"),
      };
      return { own, f: yield* lab(draw, { names: ["ci", "board"], own, limited: true }) };
    });
    for (const by of ["init", "timer"] as const) labs.set(by, yield* built(by));
    for (const by of causes)
      for (const what of acts) {
        // One opener may use the room and the other may not. Nothing the process gets may tell them apart.
        const seen = yield* Effect.forEach([true, false], (access) =>
          Effect.gen(function* () {
            const { f, own: acting } = labs.get(by === "init" ? by : "timer")!;
            acting.what = what;
            for (const list of Object.values(f.seen)) if (Array.isArray(list)) list.length = 0;
            const { room } = f;
            const ledger = yield* f.cut(f.ledger);
            const file = f.file("first", ["summon board as peer", "summon ci as ci"]);
            if (by === "saved timer")
              yield* Effect.scoped(
                Effect.flatMap(f.open([f.host], ledger, true), (p) => p.deploy(file)),
              );
            const p = yield* f.open([access ? f.host : f.guest], ledger);
            const reports = yield* p.deploy(file);
            // Its timer fires, by the saved start line alone. What the timer's step asks for is refused as before.
            if (by !== "init")
              for (let i = 0; i < 20 && !f.seen.own.length; i++) yield* TestClock.adjust(recheck);
            const peer = Option.getOrThrow(yield* p.registry.whereis(nameOf("peer"))).id!;
            const own = [...f.seen.own];
            // A person with access is still served, under that person's own stamp, whoever opened the project.
            const person = yield* p.connect([f.host]);
            const target =
              by === "init" ? reports[1]!.actual! : { name: nameOf("peer"), id: peer, room };
            expect((yield* person.work(target, 1))._tag).toBe("accepted");
            yield* Effect.repeat(
              Effect.sync(() => f.seen.work.length),
              { until: (n) => n > 0 },
            );
            expect(f.seen.work).toMatchObject([
              { process: target.id, n: 1, metadata: { identity: { senders: [f.host] } } },
            ]);
            const outsider = yield* p.connect([f.guest]);
            expect((yield* outsider.work(target, 2))._tag).toBe("refused");
            const streams = ["inbox/peer", "processes/leaf-child", "processes/ci", "outputs/ci"];
            const rows = yield* Effect.forEach(streams, (stream) => read(ledger, stream));
            // Nothing of its own is written with the opener's authority behind it.
            for (const row of rows.flat())
              if (row.metadata.initiator !== undefined)
                expect(row.metadata.initiator).toMatchObject({ identity: { senders: [f.host] } });
            return {
              own,
              reports: reports.map((r) => r.status),
              types: rows.map((list) => list.map((row) => row.type)),
            };
          }).pipe(Effect.scoped),
        );
        expect(seen[0]).toEqual(seen[1]);
        const kept = { send: "failed", child: '"not_started"', follow: "failed", output: "null" };
        expect(seen[0]!.own).toEqual([kept[what]]);
      }
  }, Effect.scoped),
  depth,
);

const binds = ["none", "serves", "wrong", "missing", "stopped"] as const;
const lineOf = { serves: "good", wrong: "other", missing: "gone", stopped: "ended" } as const;
it.effect.prop(
  "L5 property: a need is met by the process its line chose, or else by the project, and by nobody else",
  {
    ...draws,
    second: Arbitrary.schema(
      Schema.UndefinedOr(
        Schema.Struct({ shift: Schema.Literals([0, 1, 2, 3, 4]), same: Schema.Boolean }),
      ),
    ),
    beside: Arbitrary.schema(Schema.Boolean),
  },
  Effect.fnUntraced(function* ({ second: other, beside, ...draw }) {
    const wantedOf = (index: number, supplied: boolean) => {
      // A second need meets every row too, so each one is tried beside a line with the role's own name.
      const second = other && {
        bind: binds[(index + other.shift) % binds.length]!,
        supplied: supplied === other.same,
      };
      const wanted = [
        { ...needs[0], bind: binds[index]!, supplied },
        ...(second ? [{ ...needs[1], ...second }] : []),
      ];
      return draw.order ? wanted.reverse() : wanted;
    };
    // Only the start file knows a bind, so the cases with the same supplies share one project. Each case has a ledger of its own.
    const built = (supplied: boolean) => {
      const wanted = wantedOf(0, supplied);
      return lab(draw, {
        names: ["ci", "good", "other"],
        needs: wanted,
        supplied: wanted.flatMap((need) => (need.supplied ? [need.contract.role] : [])),
        serving: ["good", "ended", "board"],
        limited: true,
      });
    };
    const labs = [
      { supplied: true, f: yield* built(true) },
      { supplied: false, f: yield* built(false) },
    ];
    for (const index of binds.keys())
      for (const { supplied, f } of labs)
        yield* Effect.gen(function* () {
          const wanted = wantedOf(index, supplied);
          const namesake = beside || (!!other && supplied === other.same);
          for (const list of Object.values(f.seen)) list.length = 0;
          const ledger = yield* f.cut(f.ledger);
          const chosen = wanted.flatMap((need) =>
            need.bind === "none" ? [] : [need.contract.role + ": @" + lineOf[need.bind]],
          );
          // `ci` has the name of its own first role, as the pack's program has.
          const summon =
            "summon ci" + (chosen.length ? " with { " + chosen.join(", ") + " }" : "") + " as ci";
          const others = [
            "summon good as good",
            "summon other as other",
            "summon good as ended",
            ...(namesake ? ["summon good as board"] : []),
          ];
          // The table of the plan, one need at a time.
          const answers = wanted.map((need) => {
            const { role } = need.contract;
            if (need.bind !== "none")
              return {
                role,
                by: { serves: "good", wrong: "refused", missing: "never", stopped: "waits" }[
                  need.bind
                ],
              };
            if (need.supplied) return { role, by: "project" };
            return { role, by: namesake && role === "board" ? "board" : "never" };
          });
          const has = (by: string) => answers.some((answer) => answer.by === by);

          // Nothing runs yet. A need that nobody can ever meet is refused before its good neighbor starts.
          if (has("never"))
            yield* Effect.gen(function* () {
              const p = yield* f.open([f.host], yield* f.cut(f.ledger));
              f.state.available = false;
              yield* p.deploy(f.file("early", [summon, ...others]));
              f.state.available = true;
              const decision = yield* p.use(EntryId.make("use"), [nameOf("ci")]);
              expect(decision._tag).toBe("refused");
              expect(f.seen.inits).toEqual([]);
            }).pipe(Effect.scoped);

          const p = yield* f.open([f.host], ledger);
          const before = yield* p.deploy(f.file("others", others));
          expect(before.map((r) => r.status)).toEqual(others.map(() => "started"));
          const running = statuses(before);
          yield* p.stop(running.get(nameOf("ended"))!.actual!);
          const report = statuses(yield* p.deploy(f.file("all", [...others, summon]))).get(
            nameOf("ci"),
          );
          // The refusal names the role nobody supplies, or the process that cannot answer.
          const named = { none: '"%"', missing: "@gone", wrong: "@other" } as const;
          const fault = has("never") ? "never" : has("refused") && !has("waits") ? "refused" : "";
          if (fault) {
            expect(report?.status).toBe("refused");
            const reasons = wanted.flatMap(({ bind, contract: { role } }) =>
              answers.some((answer) => answer.role === role && answer.by === fault) &&
              (bind === "none" || bind === "missing" || bind === "wrong")
                ? [named[bind].replace("%", role)]
                : [],
            );
            expect(reasons.filter((words) => report!.reason!.includes(words))).not.toEqual([]);
          } else if (has("waits")) expect(report?.status).toBe("pending");
          const started = answers.every(({ by }) => ["project", "good", "board"].includes(by));
          expect(report?.status === "started", report?.reason).toBe(started);
          expect(f.seen.inits.filter((name) => name === "ci")).toHaveLength(started ? 1 : 0);
          if (report?.actual) {
            expect((yield* p.work(report.actual, 1))._tag).toBe("accepted");
            yield* Effect.repeat(
              Effect.sync(() => f.seen.calls.length),
              { until: (n) => n === answers.length },
            );
            expect(f.seen.calls).toEqual(
              answers.map(({ role, by }) => ({
                role,
                n: 1,
                process: report.actual!.id,
                by: by === "project" ? by : running.get(nameOf(by))!.actual!.id,
              })),
            );
          }
          // A room's copy has no line, so only the project can answer it, whatever the file says.
          if (wanted.every((need) => need.supplied)) {
            f.seen.calls.length = 0;
            const copy = yield* p.job("ci", "copy");
            yield* p.work(copy, 2);
            yield* Effect.repeat(
              Effect.sync(() => f.seen.calls.length),
              { until: (n) => n === answers.length },
            );
            expect(f.seen.calls).toEqual(
              answers.map(({ role }) => ({ role, n: 2, process: copy.id, by: "project" })),
            );
          }
        }).pipe(Effect.scoped);
  }, Effect.scoped),
  depth,
);

it.effect.prop(
  "L6 property: a start cut after any write goes on with the same process and one claim",
  {
    ...draws,
    count: oneOf([1, 2]),
    again: Arbitrary.schema(Schema.Boolean),
    step: oneOf([0, 1, 2, 3]),
  },
  Effect.fnUntraced(function* ({ count, again, step, ...draw }) {
    const names = programNames.slice(0, count);
    const f = yield* lab(draw, { names, needs: [needs[0]], supplied: ["ci"] });
    const lines = names.map((name) => "summon " + name + " as " + name);
    const file = f.file("first", lines);
    const seeded = (yield* f.history(f.ledger)).length;
    yield* Effect.scoped(Effect.flatMap(f.open(), (p) => p.deploy(file)));
    const whole = yield* f.history(f.ledger);
    const steps = ["requested", "starting", "started", "confirmed"];
    let between = 0;
    for (const row of whole.slice(seeded)) {
      // The lines of one report are one write.
      if (/^os\/startup\/(?:deploy|etc)$/u.test(row.stream)) continue;
      if (!steps.includes(row.type) && row.position % 4 !== step) continue;
      if (row.type === "started") between++;
      const ledger = yield* f.cut(f.ledger, row.position);
      const claimed = yield* Effect.forEach(names, (name) => f.rowsOf(name, ledger));
      yield* Effect.gen(function* () {
        const p = yield* f.open([f.guest], ledger);
        const reports = yield* p.deploy(again ? file : f.file("second", lines));
        expect(
          reports.filter((r) => r.status !== "started" && r.status !== "running"),
          "cut after " + row.type,
        ).toEqual([]);
        const saved = yield* read(ledger, "os/startup");
        for (const [i, { actual }] of reports.entries()) {
          const rows = yield* f.rowsOf(names[i]!, ledger);
          const claims = rows.filter((r) => r.type === "starting");
          expect(claims).toHaveLength(1);
          expect(claims[0]!.body).toMatchObject({ id: actual!.id });
          const before = claimed[i]!.find((r) => r.type === "starting");
          if (before) expect(before.body).toEqual(claims[0]!.body);
          expect(
            saved.filter(
              (r) => r.type === "confirmed" && JSON.stringify(r.body).includes(actual!.id),
            ),
          ).toHaveLength(1);
          expect(Option.getOrThrow(yield* p.registry.whereis(nameOf(names[i]!))).id).toBe(
            actual!.id,
          );
        }
        expect(saved.filter((r) => r.type === "confirmed")).toHaveLength(count);
      }).pipe(Effect.scoped);
    }
    expect(between).toBe(count);
  }, Effect.scoped),
  depth,
);

const edits = {
  same: (lines: readonly string[]) => lines,
  comment: (lines: readonly string[]) => ["# moved", ...lines],
  another: (lines: readonly string[]) => [...lines, "summon notes as notes"],
  replaced: (lines: readonly string[]) =>
    lines.map((line) => line.replace("summon ci", "summon board")),
};
it.effect.prop(
  "L7 property: a stopped program stays stopped, in every later open and with an edited file",
  { ...draws, opens: oneOf([1, 2, 3, 4]), at: oneOf([0, 1, 2, 3]) },
  Effect.fnUntraced(function* ({ opens, at, ...draw }) {
    for (const edit of [edits.same, edits.comment, edits.another, edits.replaced])
      yield* Effect.gen(function* () {
        const f = yield* lab(draw, { names: programNames, needs: [needs[0]], supplied: ["ci"] });
        const lines = ["summon ci as main", "summon board as other"];
        const stopAt = at % opens;
        let id: string | undefined;
        for (let n = 0; n <= opens; n++)
          yield* Effect.gen(function* () {
            const p = yield* f.open();
            const after = n > stopAt;
            const reports = statuses(
              yield* p.deploySource(f.file("open", after ? edit(lines) : lines).source),
            );
            const main = reports.get(nameOf("main"))!;
            expect(main.actual, main.reason).toBeDefined();
            id ??= main.actual!.id;
            expect(main.actual!.id).toBe(id);
            expect(main.status).toBe(after ? "stopped" : n === 0 ? "started" : "running");
            expect(reports.get(nameOf("other"))!.status).toBe(n === 0 ? "started" : "running");
            if (n === stopAt) yield* p.stop(main.actual!);
            const live = yield* p.registry.whereis(nameOf("main"));
            expect(Option.isSome(live)).toBe(n < stopAt);
          }).pipe(Effect.scoped);
        const rows = yield* f.rowsOf("main");
        expect(rows.filter((row) => row.type === "starting")).toHaveLength(1);
        expect(rows.filter((row) => row.type === "started")).toHaveLength(stopAt + 1);
      }).pipe(Effect.scoped);
  }),
  depth,
);

it.effect.prop(
  "L16 property: a start file that cannot be read or saved refuses with what to do next, and starts nothing",
  { ...draws, writes: Arbitrary.schema(Schema.Literals([0, 1, 2])) },
  Effect.fnUntraced(function* ({ writes, ...draw }) {
    const f = yield* lab(draw, { names: ["ci"] });
    // The disk takes some of the first writes, and then none.
    let left = Infinity;
    const broken: typeof f.ledger = {
      ...f.ledger,
      transaction: (step) =>
        Effect.suspend(() =>
          left-- > 0 ? f.ledger.transaction(step) : Effect.die(new Error("the disk is full")),
        ),
    };
    const p = yield* f.open([f.host], broken);
    left = writes;
    const error = yield* Effect.flip(p.deploySource(f.file("one", ["summon ci as ci"]).source));
    expect(error).toMatchObject({ _tag: "ProjectRefused", reason: lines.notStarted });
    expect(f.seen.inits).toEqual([]);
  }, Effect.scoped),
  depth,
);

const ended =
  'A program this line uses has stopped or changed. Choose another one after "with", and give the line a new name after "as".';
it.effect.prop(
  "L17 property: a line whose provider has ended is refused for that, and starts once it has both another provider and a new name, never with one of them alone",
  { ...draws, more: Arbitrary.schema(Schema.Boolean) },
  Effect.fnUntraced(function* ({ more, ...draw }) {
    // The line's program runs already, or its start was cut right after its claim.
    for (const cut of [false, true])
      for (const change of ["with", "as", "both"] as const)
        yield* Effect.gen(function* () {
          const why = JSON.stringify({ cut, change });
          const f = yield* lab(draw, {
            names: ["ci", "good"],
            needs: more ? needs : [needs[0]],
            serving: ["good", "ended"],
          });
          const file = (request: string, provider: string, name: string) =>
            f.file(request, [
              "summon good as good",
              "summon good as ended",
              `summon ci with { ${more ? "ci: @good, board" : "ci"}: @${provider} } as ${name}`,
            ]);
          let { ledger } = f;
          if (cut) {
            yield* Effect.scoped(
              Effect.flatMap(f.open([f.host]), (p) => p.deploy(file("one", "ended", "ci"))),
            );
            // The third claim is the line's own.
            const claims = (yield* f.history(ledger)).filter((row) => row.type === "requested");
            ledger = yield* f.cut(ledger, claims[2]!.position);
          }
          const p = yield* f.open([f.host], ledger);
          if (!cut)
            expect(
              (yield* p.deploy(file("one", "ended", "ci"))).map((report) => report.status),
              why,
            ).toEqual(["started", "started", "started"]);
          const provider = Option.getOrThrow(yield* p.registry.whereis(nameOf("ended")));
          yield* p.stop({ name: nameOf("ended"), id: provider.id! });
          const refusal = cut
            ? (yield* p.deploy(file("again", "ended", "ci")))[2]
            : yield* p.use(EntryId.make("ended"), [nameOf("ci")]);
          expect(refusal, why).toMatchObject({ name: "ci", reason: ended });
          const before = f.seen.inits.length;
          const [, , line] = yield* p.deploy(
            file("next", change === "as" ? "ended" : "good", change === "with" ? "ci" : "again"),
          );
          const alone = { with: cut ? "refused" : "changed", as: "pending", both: "started" };
          expect(line?.status, why).toBe(alone[change]);
          expect(f.seen.inits.slice(before), why).toEqual(change === "both" ? ["ci"] : []);
        }).pipe(Effect.scoped);
  }),
  depth,
);

// Plant: let a deploy decide on a cut start that the project may not make now, and the line is refused while its program still starts.
it.effect.prop(
  "L30 property: a line whose first init was cut and waits for its host stays pending at a deploy once its provider has ended, and its start is as it was",
  draws,
  Effect.fnUntraced(function* (draw) {
    const f = yield* lab(draw, {
      names: ["ci", "good"],
      needs: [needs[0]],
      serving: ["good"],
      first: Effect.never,
    });
    const file = (request: string) =>
      f.file(request, ["summon good as good", "summon ci with { ci: @good } as ci"]);
    const scope = yield* Scope.fork(yield* Effect.scope);
    const p = yield* f.open([f.host]).pipe(Scope.provide(scope));
    yield* p.deploy(file("one")).pipe(Effect.forkIn(scope));
    const asked = (times: number) =>
      Effect.repeat(Effect.yieldNow, {
        until: () => f.seen.inits.filter((name) => name === "ci").length === times,
      });
    yield* asked(1);
    yield* Scope.close(scope, Exit.void);
    const before = yield* f.rowsOf("ci");
    const again = yield* f.open([f.host]);
    yield* asked(2);
    const provider = Option.getOrThrow(yield* again.registry.whereis(nameOf("good")));
    yield* again.stop({ name: nameOf("good"), id: provider.id! });
    const reports = statuses(yield* again.deploy(file("two")));
    expect(reports.get(nameOf("ci"))?.status).toBe("pending");
    expect(yield* f.rowsOf("ci")).toEqual(before);
  }, Effect.scoped),
  depth,
);

it.effect.prop(
  "L22 property: a process a start line ever started never gets the project's service, also once it is stopped or its line is gone",
  {
    ...draws,
    second: Arbitrary.schema(Schema.Boolean),
    end: Arbitrary.schema(Schema.Literals(["stopped", "gone", "again"])),
  },
  Effect.fnUntraced(function* ({ second, end, ...draw }) {
    const f = yield* lab(draw, {
      names: ["ci", "good"],
      needs: second ? needs : [needs[0]],
      supplied: ["ci", "board"],
      serving: ["good"],
    });
    const p = yield* f.open([f.host]);
    const good = "summon good as good";
    const chosen = "summon ci with { ci: @good } as ";
    const reports = yield* p.deploy(f.file("one", [good, chosen + "ci"]));
    const [provider, ci] = reports.map((report) => report.actual!);
    /** The service of the first role, asked in the name of this process. */
    const ask = (id: string) =>
      Effect.exit(
        Context.getUnsafe(p.given(), needs[0].service)
          .call(7)
          .pipe(
            Effect.provideService(ProcessLedger.Recipient, Process.Id.make(id)),
            Effect.provideService(Writer, {
              registration: "/packs/sample/ci",
              version: version(1),
            }),
          ),
      );
    const answered = () => f.seen.calls.splice(0).map((call) => call.by);
    expect((yield* ask(ci!.id))._tag).toBe("Success");
    expect(answered()).toEqual([provider!.id]);
    if (end !== "gone") yield* p.stop(ci!);
    if (end === "gone") yield* p.deploy(f.file("two", [good]));
    if (end === "again") yield* p.deploy(f.file("two", [good, chosen + "again"]));
    yield* ask(ci!.id);
    // While it lives, its own provider may answer. The project never does.
    expect(answered().filter((by) => by !== provider!.id)).toEqual([]);
    // The project does answer a room's copy, so a yes was there to get.
    const copy = yield* p.job("ci", "copy");
    expect((yield* ask(copy.id))._tag).toBe("Success");
    expect(answered()).toEqual(["project"]);
  }, Effect.scoped),
  depth,
);

it.effect.prop(
  "L23 property: outside the start book and the code records, only the claims of the start lines carry the project's stamp",
  { ...draws, ...kinds, act: oneOf(acts), by: oneOf(["init", "timer"]) },
  Effect.fnUntraced(function* ({ shift, more, act, by, ...draw }) {
    const { names, places, lines } = placesOf(shift, more);
    const f = yield* lab(draw, {
      names,
      own: { what: act, by, peer: nameOf("peer"), child: nameOf("leaf-child") },
    });
    yield* Effect.scoped(
      Effect.gen(function* () {
        const p = yield* f.open([f.guest]);
        for (const [i, name] of names.entries())
          if (places[i] !== "file") yield* p.job(name, "job" + i);
        const reports = yield* p.deploy(f.file("first", lines));
        yield* TestClock.adjust(recheck);
        yield* p.stop(reports[0]!.actual!);
      }),
    );
    const mine = lines.map((line) => ProcessLedger.streamOf(nameOf(line.split(" ").at(-1)!)));
    const stamped = (yield* f.history(f.ledger)).filter(
      (row) =>
        !/^os\/(?:startup|code)(?:\/|$)/u.test(row.stream) &&
        JSON.stringify(row.metadata).includes('"_tag":"project"'),
    );
    expect(stamped.map((row) => row.stream + " " + row.type).toSorted()).toEqual(
      mine.map((stream) => stream + " starting").toSorted(),
    );
  }, Effect.scoped),
  depth,
);

// Plant: let a process with no start line ask by any program's need of that service, and the project answers "board" too.
it.effect.prop(
  "L26 property: a room's copy gets the project's service by its own program's contract, never by another program's",
  { ...draws, first: Arbitrary.schema(Schema.Boolean) },
  Effect.fnUntraced(function* ({ first, ...draw }) {
    const f = yield* lab(draw, {
      names: ["ci", "board"],
      needs: [needs[0]],
      supplied: ["ci"],
      apart: true,
    });
    const p = yield* f.open([f.host]);
    for (const [n, name] of (first ? ["ci", "board"] : ["board", "ci"]).entries()) {
      const { program, version } = f.installation.entries.get("/packs/sample/" + name)!;
      const child = { name: nameOf("copy-" + name), program, version, room: "public" };
      const caller = { name: "root", pid: Process.Pid.make("root") };
      const by = { id: child.name, root: f.root, caller };
      const answer = yield* p.registry.start(child as never, by);
      if (answer._tag !== "started") return yield* Effect.die(answer);
      const copy = { ...child, id: answer.id! };
      expect((yield* p.work(copy, n))._tag).toBe("accepted");
      yield* Effect.repeat(TestClock.adjust(1), {
        until: () => f.seen.work.some((work) => work.process === copy.id),
      });
      yield* TestClock.adjust(recheck);
      expect(f.seen.calls.splice(0)).toEqual(
        name === "ci" ? [{ by: "project", role: "ci", process: copy.id, n }] : [],
      );
    }
  }, Effect.scoped),
  depth,
);
