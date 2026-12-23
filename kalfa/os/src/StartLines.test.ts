// The laws of ticket 4298: each line of the start file stands alone. What stops one never stops the project from opening.
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Exit, Schema, Scope, Stream } from "effect";

import { actions, job as jobOf, line as control } from "./Confirmation.test-support.ts";
import { depth, lab, nameOf, needs, statuses } from "./ProjectStart.test-support.ts";
import { fields, service, world } from "./RestartOffer.test-support.ts";
import { read } from "./Send.test-support.ts";
import { until as reached } from "./StartActs.test-support.ts";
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
// The cuts run apart, each with every draw, because one draw opens the project four or five times for each of them.
for (const cut of ["at requested", "at starting", "at opened", "at started", "nowhere"])
  it.effect.prop(
    `SL1 property: a line whose program has another version or is gone says so at every open, the others run, and the build it was accepted for goes on with the same start, cut ${cut}`,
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
      // The line's own start is the second one.
      const { position: last, type } =
        cut === "nowhere"
          ? all.at(-1)!
          : cut === "at requested"
            ? all.filter((row) => row.stream === "os/startup" && row.type === "requested")[1]!
            : all.find(
                (row) =>
                  "at " + row.type === cut && /^(?:processes|journal)\/main\b/u.test(row.stream),
              )!;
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
        return {
          next,
          said: statuses(reports),
          starting: rows.filter((r) => r.type === "starting"),
        };
      });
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
    }, Effect.scoped),
    depth,
  );

// Plant: leave the held name in the way of the new one, or say nothing of a program that is down once its line is out of the file.
it.effect.prop(
  "SL2 property: a new name after as starts the installed version of a program or of a script whose step changed, also after another open, and the old one is told as removed and not running",
  { ...draws, cut: oneOf([0, 1, 2, 3]) },
  Effect.fnUntraced(function* ({ cut, ...draw }) {
    for (const [program, why] of [
      ["ci", other],
      ["check", "main is not running: this kalfa has another version of a program it runs. "],
    ] as const)
      yield* Effect.scoped(
        Effect.gen(function* () {
          const f = yield* lab(draw, { names: ["ci", "board"], script: "check" });
          const by = yield* f.another(["ci", "board"], ["ci"]);
          yield* Effect.scoped(
            Effect.flatMap(f.open(), (p) => p.deploy(f.file("one", [`summon ${program} as main`]))),
          );
          const all = yield* f.history(f.ledger);
          const from = all.findIndex((row) => row.type === "requested");
          let ledger = yield* f.cut(f.ledger, all[Math.min(from + cut, all.length - 1)]!.position);
          let id: string | undefined;
          for (const [n, status] of (["started", "running"] as const).entries()) {
            ledger = yield* f.cut(ledger, undefined, by.admitted);
            const reports = yield* Effect.scoped(
              Effect.flatMap(f.open([f.guest], ledger, false, by.installation), (p) =>
                p.deploy(f.file("again" + n, [`summon ${program} as next`])),
              ),
            );
            const said = statuses(reports);
            expect(said.get(nameOf("next")), program).toMatchObject({ status });
            id ??= said.get(nameOf("next"))!.actual!.id;
            expect(said.get(nameOf("next"))!.actual!.id).toBe(id);
            expect(said.get(nameOf("main")), program).toMatchObject({
              status: "removed",
              reason: why + back + " to run it.",
            });
          }
        }),
      );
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

// Plant: let a deploy join a cut start that this open holds back.
it.live.prop(
  "SL12 property: a cut start that was held as the project opened, and may run now, stays pending until the next open, which goes on with it",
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
      f.denied.add("/packs/fabrika/listener");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open;
          f.denied.clear();
          const reports = yield* p.deploy(file("held", text)).pipe(Effect.timeout("5 seconds"));
          expect(reports[0]).toMatchObject({ name: "changes", status: "pending" });
          expect(yield* typesOf(f, "changes")).toEqual(["starting"]);
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const [report] = yield* (yield* f.open).deploy(file("next", text));
          expect(report).toMatchObject({ name: "changes", status: "running" });
        }),
      );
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

/** Why the program that the other lines use is down in the new kalfa: another version of a script's step, of the program, or none here. */
const downs = {
  part: `this kalfa has another version of a program it runs. ${back}${renamed}`,
  version: `this kalfa has another version of it. ${back}${renamed}`,
  gone: `this kalfa does not have its program. ${back}.`,
} as const;

// Plants: ask only on a program's own line why it is down; run a start whose provider is a script with another step; ask for the summon
// line of a program that is not here; say why a used program is down only to a line that is not saved.
// The four classes run apart, with a share of the cases each, because one draw opens the project at every cut.
for (const { why, served, title } of [
  { why: "part", served: true, title: "a script with another step" },
  { why: "part", served: false, title: "a script with another step that nothing here lets serve" },
  { why: "version", served: true, title: "another version" },
  { why: "gone", served: true, title: "no program" },
] as const)
  it.effect.prop(
    `SL8 property: every line that uses a program that is down here waits with that program's own reason, wherever the start was cut, in any order and also with its line taken out, nothing of it runs or is saved, and the earlier kalfa goes on with the same starts, ${title}`,
    {
      ...draws,
      /** The line that is first in the file. */
      first: oneOf(["used", "user"]),
      /** Whether the line names its provider, or gets the one that is named as its role. */
      named: Arbitrary.schema(Schema.Boolean),
    },
    Effect.fnUntraced(function* ({ first, named, ...draw }) {
      const used = named ? "good" : "ci";
      const f = yield* lab(draw, {
        names: why === "part" ? ["ci", "board", "notes"] : ["board", "notes", "ci"],
        needs: [needs[0]],
        asks: "board",
        serving: served ? [used, "main"] : [],
        ...(why === "part" && { script: "check" }),
      });
      const by = yield* why === "gone"
        ? f.another(["board", "notes"], [])
        : f.another(why === "part" ? ["ci", "board", "notes"] : ["board", "notes", "ci"], ["ci"]);
      const pair = [
        `summon ${why === "part" ? "check" : "ci"} as ${used}`,
        `summon board ${named ? `with { ci: @${used} } ` : ""}as main`,
      ];
      const lines = first === "used" ? pair : pair.toReversed();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open();
          yield* p.deploy(f.file("one", lines));
          for (const name of served ? [used, "main"] : [used])
            expect((yield* p.use(key("kept" + name), [nameOf(name)]))._tag).toBe("ready");
        }),
      );
      // Two lines that no kalfa has seen yet: one uses the program that is down, one uses the line that uses it.
      const far = "summon board with { ci: @main } as far";
      const near = `summon board with { ci: @${used} } as near`;
      const both = first === "used" ? [...lines, near, far] : [far, near, ...lines];
      const file = [...both, "summon notes as last"];
      const all = yield* f.history(f.ledger);
      const claims = all.filter((row) => row.type === "requested");
      const cuts = [
        claims[0],
        all.find((row) => row.stream === "processes/" + used && row.type === "starting"),
        all.find((row) => row.stream === "processes/" + used && row.type === "started"),
        claims[1],
        all.find((row) => row.stream === "processes/main" && row.type === "starting"),
        all.at(-1),
      ].filter((row) => row !== undefined);
      /** Every claim of the used program's start, and every claim of the file that was given up. */
      const claimsOf = (ledger: Ledger["Service"]) =>
        Effect.map(read(ledger, "os/startup"), (rows) =>
          rows
            .filter(({ type, body }) => {
              const { record } = body as { record: { choice?: { name: string } } };
              return type === "refused" || (type === "requested" && record.choice?.name === used);
            })
            .map((row) => row.id),
        );
      for (const { position: last, type, stream } of cuts) {
        const at = [why, served, stream, type].join(" ");
        let ledger = yield* f.cut(f.ledger, last);
        const rows = yield* f.rowsOf("main", ledger);
        const own = yield* f.rowsOf(used, ledger);
        const claim = yield* claimsOf(ledger);
        const runs = rows.some((row) => row.type === "started");
        // The last open comes with the used line taken out of the file.
        for (const n of [0, 1]) {
          const out = n === 1;
          const text = out ? file.filter((line) => line !== pair[0]) : file;
          const words = out ? downs[why].split(". ")[0] + ". " + back + " to run it." : downs[why];
          const reason = `${used} is not running: ${words}`;
          ledger = yield* f.cut(ledger, undefined, by.admitted);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const p = yield* f.open([f.guest], ledger, false, by.installation);
              const said = statuses(yield* p.deploy(f.file("new" + n, text)));
              const is = (name: string) => said.get(nameOf(name));
              expect(is(used), at).toMatchObject({ status: out ? "removed" : "waiting", reason });
              expect(is("near"), at).toMatchObject({ status: "pending", reason });
              for (const name of ["main", "far"])
                if (runs) expect(is(name)?.status, at).toMatch(/^(?:started|running)$/u);
                else expect(is(name), at).toMatchObject({ status: "pending", reason });
              expect(is("last")?.status, at).toBe(n ? "running" : "started");
              // Whoever asks for it hears the same, also who asked before it was down.
              for (const name of [used, "main", "near"])
                expect(
                  yield* p.use(key((out ? "out" : "kept") + name), [nameOf(name)]),
                  at,
                ).toMatchObject({
                  _tag: "refused",
                  reason,
                });
            }),
          );
          expect(yield* claimsOf(ledger), at).toEqual(claim);
          expect(yield* f.rowsOf(used, ledger), at).toEqual(own);
          if (!runs) expect(yield* f.rowsOf("main", ledger), at).toEqual(rows);
          expect(yield* f.rowsOf("near", ledger), at).toEqual([]);
        }
        ledger = yield* f.cut(ledger);
        const said = yield* Effect.scoped(
          Effect.flatMap(f.open([f.guest], ledger), (p) => p.deploy(f.file("back", lines))),
        );
        for (const name of served ? [used, "main"] : [used]) {
          const report = statuses(said).get(nameOf(name));
          expect(report?.status, at).toMatch(/^(?:started|running)$/u);
          expect(report, at).not.toHaveProperty("reason");
          const now = yield* f.rowsOf(name, ledger);
          expect(
            now.filter((row) => row.type === "starting"),
            at,
          ).toHaveLength(1);
          const saved = name === "main" ? rows : own;
          expect(now.slice(0, saved.length), at).toEqual(saved);
        }
        expect(yield* claimsOf(ledger), at).toEqual(claim);
      }
    }, Effect.scoped),
    { arbitrary: { runs: runsFor({ fast: 4, full: 15 }) } },
  );

// Plants: refuse the open; say of a used program that has ended only that the line may not start; hold the start instead of ending it;
// give the reason of a new process under the name.
for (const cut of ["requested", "starting"])
  it.effect.prop(
    `SL9 property: a start whose provider has ended stops its own line alone, wherever it was cut: every open works, the other line and a room job run, and a new name with another provider starts, cut at ${cut}`,
    { ...draws, before: Arbitrary.schema(Schema.Boolean) },
    Effect.fnUntraced(function* ({ before, ...draw }) {
      const f = yield* lab(draw, {
        names: ["ci", "good", "board"],
        needs: [needs[0]],
        serving: ["good", "more"],
      });
      const by = yield* f.another(["ci", "good", "board"], ["ci"]);
      const used = ["summon good as good", "summon ci with { ci: @good } as main"];
      const lines = before ? ["summon board as last", ...used] : [...used, "summon board as last"];
      yield* Effect.scoped(Effect.flatMap(f.open(), (p) => p.deploy(f.file("one", lines))));
      const all = yield* f.history(f.ledger);
      const claim = all.find(
        (row) => row.type === "requested" && JSON.stringify(row.body).includes('"name":"main"'),
      )!;
      const last =
        cut === "requested"
          ? claim
          : all.find((row) => row.stream === "processes/main" && row.type === cut)!;
      let ledger = yield* f.cut(f.ledger, last.position, by.admitted);
      const { id } = (yield* f.rowsOf("good", ledger))[0]!.body as { id: typeof f.root };
      // It ends in a kalfa that has another version of the line's own program, so the cut start is held meanwhile.
      yield* Effect.scoped(
        Effect.flatMap(f.open([f.guest], ledger, false, by.installation), (p) =>
          p.stop({ name: nameOf("good"), id }),
        ),
      );
      const saved = yield* f.rowsOf("main", ledger);
      expect(saved.map((row) => row.type)).toEqual(cut === "requested" ? [] : ["starting"]);
      const next = ["summon good as more", "summon ci with { ci: @more } as next"];
      for (const n of [0, 1]) {
        ledger = yield* f.cut(ledger);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* f.open([f.guest], ledger);
            const said = statuses(yield* p.deploy(f.file("again" + n, [...lines, ...next])));
            const main = said.get(nameOf("main"))!;
            expect(main.reason, cut).toBe(provider);
            expect(main.status, cut).toMatch(/^(?:refused|pending)$/u);
            expect(said.get(nameOf("last"))!.status, cut).toMatch(
              n ? /^running$/u : /^(?:started|running)$/u,
            );
            expect(said.get(nameOf("next"))!.status, cut).toBe(n ? "running" : "started");
            yield* p.job("board", "job" + n);
          }),
        );
        const types = (yield* f.rowsOf("main", ledger)).map((row) => row.type);
        expect(types, cut).not.toContain("started");
        if (cut === "starting") expect(types).toContain("released");
      }
      if (cut === "starting") return;
      // Another process under that name is not the one it was given, so it is no reason to wait for the earlier kalfa.
      ledger = yield* f.cut(ledger);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open([f.guest], ledger);
          expect((yield* p.use(key("again"), [nameOf("good")]))._tag).toBe("ready");
        }),
      );
      const changed = yield* f.another(["ci", "good", "board"], ["good"]);
      ledger = yield* f.cut(ledger, undefined, changed.admitted);
      const reports = yield* Effect.scoped(
        Effect.flatMap(f.open([f.guest], ledger, false, changed.installation), (p) =>
          p.deploy(f.file("changed", lines)),
        ),
      );
      const said = statuses(reports);
      expect(said.get(nameOf("good"))!.status).toBe("waiting");
      expect(said.get(nameOf("main"))).toMatchObject({ status: "refused", reason: provider });
    }, Effect.scoped),
    depth,
  );

// Plants: take a service that waits for a member's restart for one that has ended; refuse the line of a saved start
// that waits for it; keep a start for one provider though another one has ended.
for (const { cut, ends, so } of [
  {
    cut: "requested",
    ends: false,
    so: "once a member approves the restart the next open goes on with the same start",
  },
  {
    cut: "starting",
    ends: false,
    so: "once a member approves the restart the next open goes on with the same start",
  },
  {
    cut: "requested",
    ends: true,
    so: "it says that a provider has ended once another one of it has",
  },
  { cut: "starting", ends: true, so: "it ends once another provider of it has ended" },
])
  it.effect.prop(
    `SL10 property: a cut start whose provider ran out of restarts is kept as it was saved and its line waits and says so, also with another version of the provider here, and ${so}, cut at ${cut}`,
    { ...draws, other: Arbitrary.schema(Schema.Boolean) },
    Effect.fnUntraced(function* ({ other, ...draw }) {
      const state = { hangs: false, stops: false };
      const claimed = (ledger: Ledger["Service"]) =>
        Effect.map(Effect.orDie(read(ledger, "os/startup")), (rows) =>
          rows.filter(
            ({ type, body }) =>
              type === "refused" ||
              (type === "requested" &&
                (body as { record: { choice: { name: string } } }).record.choice.name === "main"),
          ),
        );
      const f = yield* world(draw, {
        asking: {
          needs,
          serving: [service, "peer"],
          first: Effect.suspend(() => (state.hangs ? Effect.never : Effect.void)),
        },
        // The project's computer stops right after it saved the claim.
        over: (ledger) => ({
          ...ledger,
          transaction: (run) =>
            Effect.gen(function* () {
              if (state.stops && (yield* claimed(ledger)).length > 0) return yield* Effect.never;
              return yield* ledger.transaction(run);
            }),
        }),
      });
      const main = Effect.suspend(() => f.rowsOf("main", f.ledger));
      const lines = [
        "summon tracker as tracker",
        "summon leaf as peer",
        "summon board with { ci: @tracker, board: @peer } as main",
        "summon leaf as last",
      ];
      // It comes to the file once its provider waits.
      const near = "summon board with { ci: @tracker, board: @peer } as near";
      const scope = yield* Effect.scope;
      state.stops = cut === "requested";
      state.hangs = cut === "starting";
      yield* f.now.at.project.deploy(f.file("cut", lines)).pipe(Effect.forkIn(scope));
      yield* reached(
        Effect.map(
          cut === "requested" ? claimed(f.ledger) : main,
          (rows) => rows.at(-1)?.type === cut,
        ),
      );
      state.stops = false;
      if (cut === "requested") yield* f.reopen();
      yield* f.exhaust;
      const saved = yield* main;
      const claim = yield* claimed(f.ledger);
      expect(claim).toHaveLength(1);
      expect(saved.map((row) => row.type)).toEqual(cut === "requested" ? [] : ["starting"]);
      state.hangs = false;
      const by = yield* f.another(["tracker", "board"], ["tracker"]);
      const deploy = (request: string) =>
        Effect.map(
          Effect.suspend(() => f.now.at.project.deploy(f.file(request, [...lines, near]))),
          (reports) => {
            const said = statuses(reports);
            expect(said.get(nameOf("last"))?.status).toMatch(/^(?:started|running)$/u);
            return said;
          },
        );
      for (const [n, changed] of [false, other, true, false].entries()) {
        yield* f.reopen(changed ? by.installation : f.installation);
        const said = yield* deploy("open" + n);
        const reason = changed ? `tracker is not running: ${downs.version}` : provider;
        const types = (yield* main).map((row) => row.type);
        expect(types, "open " + n).toEqual(saved.map((row) => row.type));
        expect(said.get(service)?.status).toBe("waiting");
        for (const name of ["main", "near"])
          expect(said.get(nameOf(name)), "open " + n).toMatchObject({ status: "pending", reason });
        expect(yield* claimed(f.ledger), "open " + n).toEqual(claim);
      }
      if (ends) {
        const [peer] = yield* f.rowsOf("peer", f.ledger);
        const id = fields(peer!)["id"] as typeof f.root;
        yield* f.now.at.project.stop({ name: nameOf("peer"), id });
        yield* f.reopen();
        const said = yield* deploy("ended");
        expect(said.get(nameOf("main"))).toMatchObject({
          status: cut === "requested" ? "refused" : "pending",
          reason: provider,
        });
        if (cut === "starting") expect((yield* main).at(-1)?.type).toBe("released");
        return;
      }
      f.state.broken = false;
      const lives = yield* f.count("started");
      expect((yield* f.approve(f.people.member, "yes"))._tag).toBe("done");
      yield* f.reaches("started", lives + 1);
      expect(yield* main).toEqual(saved);
      for (const n of [0, 1]) {
        yield* f.reopen();
        const said = yield* deploy("back" + n);
        const report = said.get(nameOf("main"));
        expect(report?.status).toMatch(n ? /^running$/u : /^(?:started|running)$/u);
        expect(report).not.toHaveProperty("reason");
        const rows = yield* main;
        expect(rows.slice(0, saved.length)).toEqual(saved);
        const starts = rows.filter((row) => row.type === "starting");
        expect(starts).toHaveLength(1);
        expect(report?.actual?.id).toBe(fields(starts[0]!)["id"]);
        expect(yield* claimed(f.ledger)).toEqual(claim);
      }
    }, Effect.scoped),
    { arbitrary: { runs: runsFor({ fast: 3, full: 10 }) } },
  );

// Plants: close a start for its provider's wrong part though a step of the start itself is not here; hold it though its provider has ended.
it.effect.prop(
  "SL11 property: a script start whose step has another version here is kept when its provider also has a part that nobody knows, and the earlier kalfa goes on with it, but it ends when its provider has ended",
  draws,
  Effect.fnUntraced(function* (draw) {
    const f = yield* lab(draw, {
      names: ["ci", "board"],
      needs: [needs[0]],
      serving: ["good"],
      script: "check",
    });
    const by = yield* f.another(["ci", "board"], ["ci"]);
    const lines = ["summon board as good", "summon check with { ci: @good } as main"];
    yield* Effect.scoped(Effect.flatMap(f.open(), (p) => p.deploy(f.file("one", lines))));
    const all = yield* f.history(f.ledger);
    const last = all.find((row) => row.stream === "processes/main" && row.type === "starting")!;
    const { id } = (yield* f.rowsOf("good"))[0]!.body as { id: typeof f.root };
    for (const ends of [false, true]) {
      let ledger = yield* f.cut(f.ledger, last.position);
      const saved = yield* f.rowsOf("main", ledger);
      f.state.more = true;
      for (const n of [0, 1]) {
        ledger = yield* f.cut(ledger, undefined, by.admitted);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* f.open([f.guest], ledger, false, by.installation);
            const said = statuses(yield* p.deploy(f.file("new" + n, lines)));
            const types = (yield* f.rowsOf("main", ledger)).map((row) => row.type);
            expect(types, "open " + n).toEqual(saved.map((row) => row.type));
            expect(said.get(nameOf("main"))).toMatchObject({
              status: "waiting",
              reason: "main is not running: " + downs.part,
            });
            if (ends && n === 1) yield* p.stop({ name: nameOf("good"), id });
          }),
        );
      }
      f.state.more = false;
      if (ends) {
        ledger = yield* f.cut(ledger, undefined, by.admitted);
        yield* Effect.scoped(f.open([f.guest], ledger, false, by.installation));
        expect((yield* f.rowsOf("main", ledger)).at(-1)?.type).toBe("released");
        continue;
      }
      ledger = yield* f.cut(ledger);
      const said = yield* Effect.scoped(
        Effect.flatMap(f.open([f.guest], ledger), (p) => p.deploy(f.file("back", lines))),
      );
      expect(statuses(said).get(nameOf("main"))?.status).toMatch(/^(?:started|running)$/u);
      const rows = yield* f.rowsOf("main", ledger);
      expect(rows.map((row) => row.type)).toEqual(["starting", "started"]);
      expect(rows.slice(0, 1)).toEqual(saved);
    }
  }, Effect.scoped),
  depth,
);
