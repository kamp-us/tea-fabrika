// The laws of ticket 4298: each line of the start file stands alone. What stops one never stops the project from opening.
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Exit, Schema, Scope, Stream } from "effect";

import { actions, job as jobOf, line as control } from "./Confirmation.test-support.ts";
import { depth, lab, nameOf, needs, statuses } from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { file, key, lab as startup, line, name } from "./Startup.test-support.ts";
import { openStartup, StartupHost } from "./startup.ts";
import { draws } from "./Tree.test-support.ts";

const oneOf = <const A extends readonly (string | number)[]>(values: A) =>
  Arbitrary.schema(Schema.Literals(values));
const back = "Go back to the earlier kalfa";
const renamed = ', or give the line a new name after "as".';
const other = "main is not running: this kalfa has another version of it. ";
const none = "main is not running: this kalfa does not have its program. ";
const provider =
  'A program this line uses has stopped or changed. Choose another one after "with", and give the line a new name after "as".';
const kinds = ["old", "new", "gone"] as const;

// Plants: refuse the open for a start that is not allowed; run it on the installed version; say what the saved fate says; drop the line of
// a program that is not here.
it.effect.prop(
  "SL1 property: a line whose program has another version or is gone says so at every open, the others run, and the build it was accepted for goes on with the same start",
  {
    ...draws,
    opens: Arbitrary.schema(
      Schema.Literals(["new gone", "gone new", "new old gone", "gone old new", "new new gone"]),
    ),
  },
  Effect.fnUntraced(function* ({ opens: order, ...draw }) {
    const opens = order.split(" ") as (typeof kinds)[number][];
    const f = yield* lab(draw, { names: ["board", "notes", "ci"] });
    const builds = {
      old: undefined,
      new: yield* f.another(["board", "notes", "ci"], ["ci"]),
      gone: yield* f.another(["board", "notes"], []),
    };
    const lines = ["summon board as first", "summon ci as main", "summon notes as last"];
    yield* Effect.scoped(Effect.flatMap(f.open(), (p) => p.deploy(f.file("one", lines))));
    const all = yield* f.history(f.ledger);
    // The line's own start is the second one. It is cut at its claim, its registration, its journal and its first life, or not at all.
    const cuts = [
      all.filter((row) => row.stream === "os/startup" && row.type === "requested")[1]!,
      ...["starting", "opened", "started"].map((type) =>
        all.find((row) => row.type === type && /^(?:processes|journal)\/main\b/u.test(row.stream))!,
      ),
      all.at(-1)!,
    ];
    let turn = 0;
    /** One open of this build, as a new kalfa on the same history. */
    const open = Effect.fnUntraced(function* (
      ledger: Ledger["Service"],
      kind: (typeof kinds)[number],
      text = lines,
    ) {
      const by = builds[kind];
      const next = yield* f.cut(ledger, undefined, by?.admitted);
      const reports = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest], next, false, by?.installation);
          const reports = yield* p.deploy(f.file("open" + turn++, text));
          if (draw.order) yield* p.job("board", "job" + turn);
          return reports;
        }),
      );
      const rows = yield* f.rowsOf("main", next);
      return { next, said: statuses(reports), starting: rows.filter((r) => r.type === "starting") };
    });
    for (const { position: last, type } of cuts) {
      let ledger = yield* f.cut(f.ledger, last);
      const [first] = (yield* f.rowsOf("main", ledger)).filter((r) => r.type === "starting");
      const why = (kind: string) => type + ", then " + kind;
      let started = !!first;
      for (const kind of [...opens, "old"] as const) {
        const { next, said, starting } = yield* open(ledger, kind);
        ledger = next;
        for (const name of ["first", "last"])
          expect(said.get(nameOf(name))?.status, why(kind)).toMatch(/^(?:started|running)$/u);
        const main = said.get(nameOf("main"))!;
        if (kind === "old") {
          expect(main.status, why(kind)).toMatch(/^(?:started|running)$/u);
          expect(main.reason).toBeUndefined();
          started = true;
        } else
          expect(main, why(kind)).toMatchObject({
            status: "waiting",
            line: lines[1],
            number: 3,
            reason: kind === "new" ? other + back + renamed : none + back + ".",
          });
        expect(starting, why(kind)).toHaveLength(started ? 1 : 0);
        if (first) expect(starting[0]!.body).toEqual(first.body);
      }
      // An edited line whose program runs is not down.
      const edited = lines.map((text) => text.replace("ci as", "ci  as"));
      const { said } = yield* open(ledger, "old", edited);
      const main = said.get(nameOf("main"));
      expect(main).toMatchObject({ status: "changed" });
      expect(main).not.toHaveProperty("reason");
    }
  }, Effect.scoped),
  depth,
);

// Plant: leave the held name in the way of the new one, or say nothing of a program that is down once its line is out of the file.
it.effect.prop(
  "SL2 property: a new name after as starts the installed version, also after another open, and the old one is told as removed and not running",
  { ...draws, cut: oneOf([0, 1, 2, 3]) },
  Effect.fnUntraced(function* ({ cut, ...draw }) {
    const f = yield* lab(draw, { names: ["board", "ci"] });
    const by = yield* f.another(["board", "ci"], ["ci"]);
    yield* Effect.scoped(
      Effect.flatMap(f.open(), (p) => p.deploy(f.file("one", ["summon ci as main"]))),
    );
    const all = yield* f.history(f.ledger);
    const from = all.findIndex((row) => row.type === "requested");
    let ledger = yield* f.cut(f.ledger, all[Math.min(from + cut, all.length - 1)]!.position);
    let id: string | undefined;
    for (const [n, status] of (["started", "running"] as const).entries()) {
      ledger = yield* f.cut(ledger, undefined, by.admitted);
      const reports = yield* Effect.scoped(
        Effect.flatMap(f.open([f.guest], ledger, false, by.installation), (p) =>
          p.deploy(f.file("again" + n, ["summon ci as next"])),
        ),
      );
      const said = statuses(reports);
      expect(said.get(nameOf("next"))).toMatchObject({ status });
      id ??= said.get(nameOf("next"))!.actual!.id;
      expect(said.get(nameOf("next"))!.actual!.id).toBe(id);
      expect(said.get(nameOf("main"))).toMatchObject({
        status: "removed",
        reason: other + back + " to run it.",
      });
    }
  }, Effect.scoped),
  depth,
);

// Plants: say from the saved fate alone that a program runs; let a cut start run while its provider is down.
it.effect.prop(
  "SL6 property: a line whose provider is down in this version waits and names it, a use of the provider is refused with the same words, and a cut start goes on when it is back",
  { ...draws, cut: Arbitrary.schema(Schema.Boolean) },
  Effect.fnUntraced(function* ({ cut, ...draw }) {
    const f = yield* lab(draw, { names: ["ci", "good"], needs: [needs[0]], serving: ["good"] });
    const by = yield* f.another(["ci", "good"], ["good"]);
    const lines = ["summon good as good", "summon ci with { ci: @good } as main"];
    yield* Effect.scoped(Effect.flatMap(f.open(), (p) => p.deploy(f.file("one", lines))));
    const all = yield* f.history(f.ledger);
    const at = cut ? "processes/main" : "processes/good";
    const last = all.find(
      (row) => row.stream === at && row.type === (cut ? "starting" : "started"),
    )!;
    // Without the cut start, the line comes to a history that has its provider alone.
    let ledger = yield* f.cut(f.ledger, cut ? last.position : last.position + 1);
    const reason = "good is not running: this kalfa has another version of it. " + back + renamed;
    for (const n of [0, 1]) {
      ledger = yield* f.cut(ledger, undefined, by.admitted);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest], ledger, false, by.installation);
          const said = statuses(yield* p.deploy(f.file("new" + n, lines)));
          expect(said.get(nameOf("good"))).toMatchObject({ status: "waiting", reason });
          expect(said.get(nameOf("main"))).toMatchObject({ status: "pending", reason });
          expect(yield* p.use(key("use" + n), [nameOf("good")])).toEqual({
            _tag: "refused",
            name: "good",
            reason,
          });
        }),
      );
      expect((yield* f.rowsOf("main", ledger)).map((row) => row.type)).toEqual(
        cut ? ["starting"] : [],
      );
    }
    ledger = yield* f.cut(ledger);
    const said = yield* Effect.scoped(
      Effect.flatMap(f.open([f.guest], ledger), (p) => p.deploy(f.file("old", lines))),
    );
    expect(statuses(said).get(nameOf("main"))?.status).toMatch(/^(?:started|running)$/u);
    expect((yield* f.rowsOf("main", ledger)).map((row) => row.type)).toEqual([
      "starting",
      "started",
    ]);
  }, Effect.scoped),
  depth,
);

type Lab = Effect.Success<ReturnType<typeof startup>>;
const typesOf = (f: Lab, of: string) =>
  Effect.map(read(f.ledger, ProcessLedger.streamOf(name(of))), (rows) => rows.map((r) => r.type));
const until = Effect.fnUntraced(function* (f: Lab, of: string, type: string) {
  while (!(yield* typesOf(f, of)).includes(type)) yield* Effect.sleep(5);
});
/** End a start-file process as a person does from their prompt. */
const end = Effect.fnUntraced(function* (f: Lab, of: string, action: (typeof actions)[number]) {
  const rows = yield* read(f.ledger, ProcessLedger.streamOf(name(of)));
  const { id, room } = rows.find((row) => row.type === "starting")!.body as never as {
    id: Lab["root"];
    room: string;
  };
  const { submit } = yield* f.controller;
  const to = { name: name(of), id, room, computer: f.host.computer.place };
  const ask = jobOf(to, action, "end");
  expect((yield* submit(control(ask), "prompt", ask))._tag).toBe("ending");
});

// Plants: refuse the open; hold the start instead of ending it.
it.live.prop(
  "SL3 property: a start whose provider a person ended in its init ends alone, its line says why, and it runs with another provider",
  { ...draws, act: oneOf(["none", ...actions]) },
  ({ act, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* startup(draw.id);
      let hang = true;
      const host = StartupHost.of({
        ...f.host,
        supply: (choice, need) =>
          choice.bindings[0]?.role === "provider"
            ? { contract: need, call: (v) => (hang ? Effect.never : Effect.succeed(v)) }
            : undefined,
      });
      const open = openStartup.pipe(Effect.provideService(StartupHost, host));
      const source = (board: string, mine: string) =>
        [
          "from /packs/fabrika/tickets/providers use local",
          "from /packs/fabrika use sync_tickets",
          "summon local as board",
          ...(board === "board" ? [] : ["summon local as " + board]),
          `summon sync_tickets with { provider: @${board} } as ${mine}`,
        ].join("\n");
      const scope = yield* Scope.fork(yield* Effect.scope);
      const p = yield* open.pipe(Scope.provide(scope));
      yield* p.deploy(file("start", source("board", "mine"))).pipe(Effect.forkIn(scope));
      yield* until(f, "mine", "starting");
      if (act !== "none") {
        yield* end(f, "board", act);
        yield* until(f, "board", "released");
      }
      yield* Scope.close(scope, Exit.void);
      hang = false;
      const deploy = (request: string, text: string, of = "mine") =>
        Effect.scoped(Effect.flatMap(open, (p) => p.deploy(file(request, text)))).pipe(
          Effect.map((reports) => reports.find((report) => report.name === of)!),
        );
      for (const n of [1, 2]) {
        const mine = yield* deploy("again" + n, source("board", "mine"));
        if (act === "none") {
          expect(mine).toMatchObject({ name: "mine", status: "running" });
          expect(mine).not.toHaveProperty("reason");
        } else {
          expect(mine).toMatchObject({ name: "mine", status: "pending", reason: provider });
          expect(yield* typesOf(f, "mine")).toEqual([
            "starting",
            "closing",
            "answered",
            "released",
          ]);
        }
      }
      for (const status of ["started", "running"])
        expect(yield* deploy("next" + status, source("other", "next"), "next")).toMatchObject({
          status,
        });
    }).pipe(Effect.scoped),
  depth,
);

const listens = (text: string) => ["from /packs/fabrika use listener", text].join("\n");
// Plant: look a declined start up by its request alone.
it.live.prop(
  "SL4 property: a stop or kill in a program's first start holds at every open and with an edited file, until a use starts it once",
  { ...draws, act: oneOf(actions), closed: Arbitrary.schema(Schema.Boolean) },
  ({ act, closed, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* startup(draw.id);
      f.state.init = Effect.never;
      const scope = yield* Scope.fork(yield* Effect.scope);
      const p = yield* f.open.pipe(Scope.provide(scope));
      yield* p.deploy(file("first", listens(line("a")))).pipe(Effect.forkIn(scope));
      yield* until(f, "changes", "starting");
      if (closed) yield* Scope.close(scope, Exit.void);
      yield* end(f, "changes", act);
      if (!closed) {
        yield* until(f, "changes", "released");
        yield* Scope.close(scope, Exit.void);
      }
      f.state.init = Effect.void;
      const starts = Effect.map(
        typesOf(f, "changes"),
        (types) => types.filter((t) => t === "starting").length,
      );
      for (const [n, text] of ["a", "a", "b"].entries()) {
        const [report] = yield* Effect.scoped(
          Effect.flatMap(f.open, (p) => p.deploy(file("open" + n, listens(line(text))))),
        );
        expect(report).toMatchObject({ name: "changes", status: "stopped" });
        expect(yield* starts).toBe(1);
      }
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open;
          yield* p.deploy(file("use", listens(line("b"))));
          expect((yield* p.use(key("asked"), [name("changes")]))._tag).toBe("ready");
          expect((yield* p.deploy(file("then", listens(line("b")))))[0]?.status).toBe("running");
        }),
      );
      expect(yield* starts).toBe(2);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: close a start that only lost its right for now.
it.live.prop(
  "SL5 property: a cut start that the project may not make now is held and told, and the same start goes on once it may",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* startup(draw.id);
      f.state.init = Effect.never;
      const scope = yield* Scope.fork(yield* Effect.scope);
      const p = yield* f.open.pipe(Scope.provide(scope));
      const text = listens(line("a")) + "\nfrom . use config\nsummon config as board";
      yield* p.deploy(file("first", text)).pipe(Effect.forkIn(scope));
      yield* until(f, "changes", "starting");
      yield* Scope.close(scope, Exit.void);
      f.state.init = Effect.void;
      const before = yield* read(f.ledger, ProcessLedger.streamOf(name("changes")));
      const deploy = (request: string) =>
        Effect.scoped(Effect.flatMap(f.open, (p) => p.deploy(file(request, text))));
      f.denied.add("/packs/fabrika/listener");
      // Opens alone let nothing of it through: no call, and no row but the list of what is installed.
      const called = f.calls.length;
      const rows = Effect.gen(function* () {
        const streams = yield* Stream.runCollect(f.ledger.streams(""));
        return yield* Effect.forEach(
          streams.filter((stream) => stream !== "os/code"),
          (stream) => read(f.ledger, stream),
        );
      });
      const saved = yield* rows;
      yield* Effect.scoped(f.open);
      yield* Effect.scoped(f.open);
      expect(yield* rows).toEqual(saved);
      expect(f.calls).toHaveLength(called);
      for (const status of ["started", "running"]) {
        expect(yield* deploy("denied" + status)).toMatchObject([
          { name: "changes", reason: "The project may not start this program here." },
          { name: "board", status },
        ]);
        expect(yield* read(f.ledger, ProcessLedger.streamOf(name("changes")))).toEqual(before);
      }
      f.denied.clear();
      const [report] = yield* deploy("allowed");
      expect(report).toMatchObject({
        status: "running",
        actual: { id: (before[0]!.body as { id: string }).id },
      });
      expect(yield* typesOf(f, "changes")).toEqual(["starting", "started"]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: start a script that was not registered yet with the steps of this version, or say that the script itself has another version.
it.effect.prop(
  "SL7 property: a script whose step has another version waits and says so, wherever its start was cut, never runs the other step, and goes on in the build it was accepted for",
  { ...draws, cut: oneOf(["requested", "starting", "whole"]) },
  Effect.fnUntraced(function* ({ cut, ...draw }) {
    const f = yield* lab(draw, { names: ["ci", "board"], script: "check" });
    const by = yield* f.another(["ci", "board"], ["ci"]);
    const lines = ["summon check as main", "summon board as last"];
    yield* Effect.scoped(Effect.flatMap(f.open(), (p) => p.deploy(f.file("one", lines))));
    const all = yield* f.history(f.ledger);
    const at = cut === "requested" ? "os/startup" : "processes/main";
    const last = all.find((row) => row.stream === at && row.type === cut) ?? all.at(-1)!;
    let ledger = yield* f.cut(f.ledger, last.position);
    const before = yield* f.rowsOf("main", ledger);
    const reason =
      "main is not running: this kalfa has another version of a program it runs. " + back + renamed;
    for (const n of [0, 1]) {
      ledger = yield* f.cut(ledger, undefined, by.admitted);
      const reports = yield* Effect.scoped(
        Effect.flatMap(f.open([f.guest], ledger, false, by.installation), (p) =>
          p.deploy(f.file("new" + n, lines)),
        ),
      );
      const said = statuses(reports);
      expect(said.get(nameOf("main"))).toMatchObject({ status: "waiting", reason });
      expect(said.get(nameOf("last"))!.status).toMatch(/^(?:started|running)$/u);
      expect((yield* f.rowsOf("main", ledger)).map((r) => r.type)).toEqual(
        before.map((r) => r.type),
      );
    }
    ledger = yield* f.cut(ledger);
    const reports = yield* Effect.scoped(
      Effect.flatMap(f.open([f.guest], ledger), (p) => p.deploy(f.file("back", lines))),
    );
    const main = statuses(reports).get(nameOf("main"))!;
    expect(main.status).toMatch(/^(?:started|running)$/u);
    expect(main).not.toHaveProperty("reason");
    const rows = yield* f.rowsOf("main", ledger);
    expect(rows.filter((row) => row.type === "starting")).toHaveLength(1);
  }, Effect.scoped),
  depth,
);
