// L1 of ticket 4204 on the real project host: one SQLite file, one recovery.
import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { EntryId, type Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Option, Schema } from "effect";

import { actions, job as jobOf, line } from "./Confirmation.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { SendDoor, Tree } from "./index.ts";
import { copy, delivery, disk, fileOf, seed } from "./node.test-support.ts";
import { bin, openWith } from "./node.ts";
import { progress } from "./Progress.test-support.ts";
import { depth, kinds, lab, placesOf } from "./ProjectStart.test-support.ts";
import { read } from "./Send.test-support.ts";
import { ScriptHost } from "./Send.ts";
import { draws } from "./Tree.test-support.ts";

const opens = Arbitrary.schema(Schema.Literals([1, 2, 3]));

// Live: the real host waits for its clock now and then, and nothing here moves a test clock.
it.live.prop(
  "L1 property: one project has one recovery, so each process has one life for each open, and rooms and start file see the same names",
  { ...draws, ...kinds, opens },
  ({ shift, more, opens, ...draw }) =>
    Effect.gen(function* () {
      const { names, places, lines } = placesOf(shift, more);
      const f = yield* lab(draw, { names });
      const file = yield* fileOf;
      const { sendDoor } = yield* f.bind([f.guest]);
      let ledger: Ledger["Service"];
      const open = openWith(
        {
          file,
          computer: { _tag: "project", project: f.project, place: f.computer },
          senders: [f.guest],
          programs: [],
          startup: {
            installation: f.installation,
            contracts: new Map(),
            available: () => true,
            authorize: () => true,
            grants: () => true,
            supply: () => undefined,
          },
        },
        (host) => {
          ledger = host.ledger;
          return Effect.succeed(Context.empty());
        },
      );
      yield* Effect.scoped(open);
      yield* seed(file, f.ledger);
      const ids = new Map<typeof Process.Name.Type, typeof Process.Id.Type>();
      for (let n = 0; n < opens; n++)
        yield* Effect.gen(function* () {
          const p = yield* open;
          expect(p.startup, "the project host joins the start file").toBeDefined();
          const prompt = yield* p.fabsh({ packs: f.packs }).prompt("/public");
          if (n === 0)
            for (const [i, name] of names.entries()) {
              if (places[i] === "file") continue;
              status(yield* prompt.line("from /packs/sample use " + name), "local");
              status(yield* prompt.line(name + " as job" + i, delivery("job" + i)), "accepted");
              const sent = (yield* p.find()).at(-1)!;
              const step = yield* Effect.repeat(p.step(sent.send), { until: (value) => !!value });
              if (step?.result._tag !== "started") return yield* Effect.die(step);
              ids.set(step.result.to.name, step.result.to.id);
            }
          const reports = yield* p.startup!.deploy(f.file("open" + n, lines));
          expect(reports.map((r) => r.status)).toEqual(
            lines.map(() => (n === 0 ? "started" : "running")),
          );
          for (const { actual } of reports) {
            if (n === 0) ids.set(actual!.name, actual!.id);
            expect(actual!.id).toBe(ids.get(actual!.name));
          }
          for (const [name, id] of ids) {
            expect(Option.getOrThrow(yield* p.whereis(name)).id).toBe(id);
            expect(Option.getOrThrow(yield* p.startup!.registry.whereis(name)).id).toBe(id);
          }
        }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
      expect(ids.size).toBe(places.flatMap((place) => (place === "both" ? [1, 2] : [1])).length);
      yield* Effect.gen(function* () {
        yield* open;
        for (const [name, id] of ids) {
          const rows = yield* read(ledger!, ProcessLedger.streamOf(name));
          const lives = rows.filter((row) => row.type === "started");
          expect(rows.filter((row) => row.type === "starting")).toHaveLength(1);
          // The last open is the one that reads.
          expect(lives, name).toHaveLength(opens + 1);
          expect(lives.map((row) => row.body)).toEqual(
            lives.map(() => expect.objectContaining({ id })),
          );
        }
      }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// A guarded act of each kind: a timer set in `init` and set again by each timer, and a child it asks for in the timer's step.
// The drawn classes run apart, a quarter of the cases each, because the live timers of every copy make each case long.
for (const copies of [1, 2])
  for (const order of [false, true]) {
    const { at, watch } = progress("L14", 60_000, 2_000);
    it.live.prop(
      `L14 property: a start file's process works on its timers after its start and after a reopen, and a room's copy beside it keeps its person's rules, ${copies} in the start file, order ${order}`,
      { id: draws.id, word: draws.word },
      (drawn) =>
        Effect.gen(function* () {
          const draw = { ...drawn, order };
          const own = {
            what: "child",
            by: "timer",
            repeats: true,
            peer: Process.Name.make("peer"),
            child: Process.Name.make("leaf-child"),
          } as const;
          const f = yield* lab(draw, { names: ["ci", "board"], own });
          const file = yield* fileOf;
          const { sendDoor } = yield* f.bind([f.guest]);
          const open = openWith(
            {
              file,
              computer: { _tag: "project", project: f.project, place: f.computer },
              senders: [f.guest],
              programs: [],
              startup: { installation: f.installation, grants: () => true },
            },
            () => Effect.succeed(Context.empty()),
          );
          at("fill the project");
          yield* Effect.scoped(open);
          yield* seed(file, f.ledger);
          const lines = [
            "summon board as peer",
            ...["one", "two"].slice(0, copies).map((name) => "summon ci as " + name),
          ];
          /** What this process answered its own timers since the last look. */
          const answers = (id: typeof Process.Id.Type, from: number) =>
            f.seen.own.filter((_, i) => i >= from && f.seen.by[i] === id);
          const acted = (id: typeof Process.Id.Type, from: number) =>
            Effect.gen(function* () {
              for (let left = 400; left > 0 && answers(id, from).length < 2; left--)
                yield* Effect.sleep(5);
              return answers(id, from).slice(0, 2);
            });
          let room: typeof Process.Id.Type | undefined;
          const ids: Array<typeof Process.Id.Type> = [];
          for (const n of [0, 1])
            yield* Effect.gen(function* () {
              const from = f.seen.own.length;
              const p = yield* open;
              at("deploy the start file, open " + (n + 1));
              const deploy = p.startup!.deploySource(f.file("open", lines).source);
              const reports = yield* deploy.pipe(
                Effect.timeoutOption("5 seconds"),
                Effect.map(Option.getOrUndefined),
              );
              expect(
                reports?.map((r) => r.status),
                "the start answered",
              ).toEqual(lines.map(() => (n === 0 ? "started" : "running")));
              const started = reports!.slice(1).map((r) => r.actual!.id);
              if (n === 0) ids.push(...started);
              expect(started).toEqual(ids);
              // Nobody stands behind the start file's process, so it gets no child, also when the copy's child has the name.
              for (const id of ids) {
                const own = yield* acted(id, from);
                expect(own, "its own timers").toHaveLength(2);
                expect(own).not.toContain('"started"');
                if (n === 0) expect(own[0]).toBe('"not_started"');
              }
              if (n === 0) {
                at("start the copy in the room");
                const prompt = yield* p.fabsh({ packs: f.packs }).prompt("/public");
                status(yield* prompt.line("from /packs/sample use ci"), "local");
                status(yield* prompt.line("ci as job", delivery("job")), "accepted");
                const sent = (yield* p.find()).at(-1)!;
                const step = yield* Effect.repeat(p.step(sent.send), { until: (value) => !!value });
                if (step?.result._tag !== "started") return yield* Effect.die(step);
                room = step.result.to.id;
              }
              at("the copy's timers");
              // The person's copy gets one, once.
              const copy = yield* acted(room!, from);
              expect(copy).toHaveLength(2);
              if (n === 0) expect(copy[0]).toBe('"started"');
            }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
        }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), watch),
      { arbitrary: { runs: runsFor({ fast: 3, full: 8 }) }, timeout: 60_000 },
    );
  }

// No pack's `.fab` program starts from a start file yet, so this law sends as such a script would: with the script service its
// process is given, as the sender of a message it got. It asks for that service in the start file's own process.
it.live.prop(
  "L15 property: beside a start file, a script's send whose sender lost access is set aside on record, by the host's own writer, and the next one is delivered",
  { ...draws, more: Arbitrary.schema(Schema.Literals([1, 2])) },
  ({ more, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { names: ["ci", "board"] });
      for (const person of [f.them, f.me]) yield* f.grant("packs", "user", person);
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      // What a script sends with, as its host has it.
      let scripts: ScriptHost["Service"];
      const open = (sender: typeof f.guest) =>
        openWith(
          {
            file,
            computer: { _tag: "project", project: f.project, place: f.computer },
            senders: [sender],
            programs: [],
            startup: { installation: f.installation, grants: () => true },
          },
          (host) => {
            ledger = host.ledger;
            return Effect.map(ScriptHost, (own) => {
              scripts = own;
              return Context.empty();
            });
          },
        );
      yield* Effect.scoped(open(f.host));
      yield* seed(file, f.members);
      const source = f.file("open", ["summon ci as ci"]).source;
      /** Opens the project, and has the start file's process take one message from this sender. */
      const asked = Effect.fnUntraced(function* (sender: typeof f.guest, n: number) {
        const p = yield* open(sender);
        const [ci] = (yield* p.startup!.deploySource(source)).map((r) => r.actual!);
        const { sendDoor } = yield* f.bind([sender]);
        const before = f.seen.work.length;
        const { name, id, room } = ci!;
        const sent = yield* p
          .submit({ name, id, room, computer: f.computer }, delivery("ask" + n), {
            _tag: "work",
            data: { n },
          })
          .pipe(Effect.provideService(SendDoor, sendDoor));
        expect(sent).toMatchObject({ _tag: "accepted" });
        yield* Effect.repeat(Effect.sleep(5), { until: () => f.seen.work.length > before });
        return { p, sendDoor, metadata: f.seen.work.at(-1)!.metadata };
      });
      // A script may send only to a step of its own. The room's own flow and the job it started stand in for the two.
      const { lost, to, flow } = yield* Effect.gen(function* () {
        const { p, sendDoor, metadata } = yield* asked(f.guest, 1);
        const to = yield* Effect.gen(function* () {
          const prompt = yield* p.fabsh({ packs: f.packs }).prompt("/public");
          status(yield* prompt.line("from /packs/sample use board"), "local");
          status(yield* prompt.line("board as job", delivery("job")), "accepted");
          const sent = (yield* p.find()).at(-1)!;
          const step = yield* Effect.repeat(p.step(sent.send), { until: (value) => !!value });
          return step?.result._tag === "started" ? step.result.to : yield* Effect.die(step);
        }).pipe(Effect.provideService(SendDoor, sendDoor));
        const claim = (yield* read(ledger, ProcessLedger.streamOf(to.name)))[0]!.body as {
          readonly parent: { readonly id: typeof Process.Id.Type };
        };
        return { lost: metadata, to, flow: claim.parent.id };
      }).pipe(Effect.scoped);
      yield* f.revoke;
      yield* seed(file, f.members);
      yield* Effect.gen(function* () {
        const { metadata } = yield* asked(f.host, 2);
        const forward = (key: string, n: number, from: typeof metadata) =>
          scripts.dispatch(flow, {
            to: { ...to, computer: f.computer },
            local: delivery(key),
            message: { _tag: "work", data: { n } },
            metadata: from,
          });
        for (let i = 0; i < more; i++) yield* forward("lost" + i, 90 + i, lost);
        // Offered again, as at the next open, it stays refused.
        yield* forward("lost0", 90, lost);
        yield* forward("kept", 3, metadata);
        const got = () => f.seen.work.filter((w) => w.process === to.id).map((w) => w.n);
        yield* Effect.repeat(Effect.sleep(5), { until: () => got().length > 0 });
        expect(got()).toEqual([3]);
        const refused = (yield* read(ledger, "os/sends")).filter((row) =>
          JSON.stringify(row.body).includes('"refused"'),
        );
        expect(refused.map((row) => row.body)).toMatchObject(
          Array.from({ length: more }, () => ({ decision: { _tag: "refused", reason: "denied" } })),
        );
        // The person who opened the project stands behind the row, never the start file's own writer.
        for (const row of refused) {
          expect(row.metadata.writer).toMatchObject({ _tag: "runner" });
          expect(row.metadata.identity).toMatchObject({ _tag: "stamped", senders: [f.host] });
        }
      }).pipe(Effect.scoped);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Plant: leave `admitted.install` out of the host's open, and the stop is answered `unavailable`.
it.live.prop(
  "L25 property: on the project host, a start file's program that a person stops or kills ends, and every reopen says it is stopped, by the same id",
  { ...draws, action: Arbitrary.schema(Schema.Literals(actions)) },
  ({ action, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { names: ["ci", "board"], limited: true });
      const file = yield* fileOf;
      const { sendDoor } = yield* f.bind([f.host]);
      let ledger: Ledger["Service"];
      const open = openWith(
        {
          file,
          computer: { _tag: "project", project: f.project, place: f.computer },
          senders: [f.host],
          programs: [],
          startup: { installation: f.installation, grants: () => true },
        },
        (host) => {
          ledger = host.ledger;
          return Effect.succeed(Context.empty());
        },
      );
      yield* Effect.scoped(open);
      yield* seed(file, f.members);
      const lines = ["summon ci as ci", "summon board as board"];
      const rows = () => read(ledger, "processes/ci");
      const { name, id, ended } = yield* Effect.gen(function* () {
        const p = yield* open;
        const [ci] = yield* p.startup!.deploySource(f.file("open", lines).source);
        const { name, id, room } = ci!.actual!;
        const ask = jobOf({ name, id, room, computer: f.computer }, action, "end");
        expect(yield* p.control(line(ask), "prompt", ask)).toMatchObject({ _tag: "ending" });
        for (let i = 0; i < 400 && (yield* rows()).at(-1)?.type !== "released"; i++)
          yield* Effect.sleep(5);
        expect((yield* rows()).at(-1)?.type).toBe("released");
        return { name, id, ended: yield* rows() };
      }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
      for (const more of [[], ["summon board as more"]])
        yield* Effect.gen(function* () {
          const p = yield* open;
          const source = f.file("open", [...lines, ...more]).source;
          const [ci, board] = yield* p.startup!.deploySource(source);
          expect(ci).toMatchObject({ status: "stopped", actual: { name, id } });
          expect(board).toMatchObject({ status: "running" });
          expect(yield* rows()).toEqual(ended);
        }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
      expect(f.seen.inits.filter((n) => n === "ci")).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Plants: leave the later versions out of the host, or run the later version of a name without a saved change.
it.live.prop(
  "L27 property: on the project host, a start file's program runs a later version only once a change to it is saved, and a room's copy keeps its own",
  { ...draws, asks: Arbitrary.schema(Schema.Boolean) },
  ({ asks, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { names: ["ci", "board"] });
      // The same program as another build of the pack has it.
      const later = yield* lab(draw, { names: ["board", "ci"] });
      const next = later.installation.entries.get("/packs/sample/ci")!;
      const file = yield* fileOf;
      const { sendDoor } = yield* f.bind([f.guest]);
      let ledger: Ledger["Service"];
      const open = openWith(
        {
          file,
          computer: { _tag: "project", project: f.project, place: f.computer },
          senders: [f.guest],
          programs: [],
          startup: { installation: f.installation, grants: () => true, replacements: [next] },
        },
        (host) => {
          ledger = host.ledger;
          return Effect.succeed(Context.empty());
        },
      );
      yield* Effect.scoped(open);
      yield* seed(file, f.ledger);
      yield* f.grant("packs", "user", f.them);
      yield* seed(file, f.members);
      const source = f.file("open", ["summon ci as ci"]).source;
      type To = { name: typeof Process.Name.Type; id: typeof Process.Id.Type; room: string };
      let copy: To | undefined;
      let turn = 0;
      for (const n of [0, 1])
        yield* Effect.gen(function* () {
          const p = yield* open;
          const [report] = yield* p.startup!.deploySource(source);
          const line = report!.actual!;
          const { name, id } = line;
          const work = Effect.fnUntraced(function* (to: To) {
            const by = (it: typeof f) => it.seen.work.filter((w) => w.process === to.id).length;
            const before = [by(f), by(later)];
            const sent = yield* p.submit(
              { name: to.name, id: to.id, room: to.room, computer: f.computer },
              delivery("work" + turn++),
              { _tag: "work", data: { n: turn } },
            );
            expect(sent._tag).toBe("accepted");
            for (let i = 0; i < 400 && by(f) + by(later) === before[0]! + before[1]!; i++)
              yield* Effect.sleep(5);
            return by(f) > before[0]! ? "first" : by(later) > before[1]! ? "later" : "nobody";
          });
          const switched = asks ? "later" : "first";
          if (n === 0) {
            const prompt = yield* p.fabsh({ packs: f.packs }).prompt("/public");
            status(yield* prompt.line("from /packs/sample use ci"), "local");
            status(yield* prompt.line("ci as job", delivery("job")), "accepted");
            const sent = (yield* p.find()).at(-1)!;
            const step = yield* Effect.repeat(p.step(sent.send), { until: (value) => !!value });
            if (step?.result._tag !== "started") return yield* Effect.die(step);
            copy = step.result.to;
            expect(yield* work(line)).toBe("first");
            if (asks)
              expect(
                yield* p.startup!.changeService({
                  request: EntryId.make("change"),
                  name,
                  id,
                  registration: "/packs/sample/ci",
                  from: f.installation.entries.get("/packs/sample/ci")!.version,
                  to: next.version,
                }),
              ).toMatchObject({ _tag: "selected" });
          }
          expect(yield* work(line)).toBe(switched);
          expect(yield* work(copy!)).toBe("first");
          const rows = yield* read(ledger, ProcessLedger.streamOf(name));
          expect(rows.filter((row) => row.type === "starting")).toHaveLength(1);
          const mine = rows.filter((row) =>
            JSON.stringify(row.metadata).includes('"_tag":"project"'),
          );
          expect(mine.map((row) => row.type)).toEqual(
            asks ? ["starting", "selected"] : ["starting"],
          );
        }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Plant: leave the programs of `/bin` out where the host joins a start file.
it.live.prop(
  "L28 property: help and deps answer from /bin in a project with a start file and in one without",
  { ...draws, joined: Arbitrary.schema(Schema.Boolean) },
  ({ joined, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { names: ["ci", "board"] });
      for (const change of bin.changes) yield* f.change(change);
      const file = yield* fileOf;
      const { tree, sendDoor } = yield* f.bind([f.guest]);
      const { installation } = f;
      let ledger: Ledger["Service"];
      const open = openWith(
        {
          file,
          computer: { _tag: "project", project: f.project, place: f.computer },
          senders: [f.guest],
          ...(joined
            ? { programs: [], startup: { installation, grants: () => true } }
            : { programs: installation.programs, versions: installation.versions }),
        },
        (host) => {
          ledger = host.ledger;
          return Effect.succeed(Context.make(Tree, tree));
        },
      );
      yield* Effect.scoped(open);
      yield* seed(file, f.members);
      yield* Effect.gen(function* () {
        const p = yield* open;
        if (joined) {
          const reports = yield* p.startup!.deploySource(
            f.file("open", ["summon ci as ci"]).source,
          );
          expect(reports.map((r) => r.status)).toEqual(["started"]);
        }
        const prompt = yield* p.fabsh({ packs: f.packs }).prompt("/public");
        for (const [name, said] of [
          ["help", "described"],
          ["deps", "listed"],
        ] as const) {
          status(yield* prompt.line(name + " --program ci as " + name, delivery(name)), "accepted");
          const sent = (yield* p.find()).at(-1)!;
          const step = yield* Effect.repeat(p.step(sent.send), { until: (value) => !!value });
          if (step?.result._tag !== "started") return yield* Effect.die(step);
          const { to } = step.result;
          const rows = () => read(ledger, ProcessLedger.streamOf(to.name));
          for (let i = 0; i < 400 && (yield* rows()).at(-1)?.type !== "released"; i++)
            yield* Effect.sleep(5);
          const program = bin.programs.find(
            (each) => Program.binding(each).name === "/bin/" + name,
          )!;
          const seen = yield* ledger
            .transaction((tx) => ({
              read: ProcessLedger.publications(tx, {
                ...to,
                owner: sent.to.id!,
                program,
                version: bin.versions.get(program)!,
              }),
            }))
            .pipe(Effect.flatMap(({ read }) => read));
          expect(Option.getOrThrow(seen).events.map(({ event }) => event)).toMatchObject([
            { name: said },
          ]);
        }
      }).pipe(Effect.scoped, Effect.provideService(SendDoor, sendDoor));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Plants: refuse the open for a start that is not allowed, or run it on the installed version.
it.live.prop(
  "L29 property: on the project host, a start that was cut says why it waits in a build with another version, the other line runs, and the earlier build goes on with it",
  { ...draws, cut: Arbitrary.schema(Schema.Literals(["requested", "starting", "started"])) },
  ({ cut, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { names: ["board", "ci"] });
      const later = yield* f.another(["board", "ci"], ["ci"]);
      const { sendDoor } = yield* f.bind([f.guest]);
      const lines = ["summon ci as ci", "summon board as board"];
      const host = (file: string, installation: typeof f.installation) =>
        openWith(
          {
            file,
            computer: { _tag: "project", project: f.project, place: f.computer },
            senders: [f.guest],
            programs: [],
            startup: { installation, grants: () => true },
          },
          () => Effect.succeed(Context.empty()),
        );
      /** What each line is after one open of this file by this build. */
      const opened = (file: string, installation: typeof f.installation, n: number) =>
        host(file, installation).pipe(
          Effect.flatMap((p) => p.startup!.deploySource(f.file("open" + n, lines).source)),
          Effect.scoped,
          Effect.provideService(SendDoor, sendDoor),
        );
      const whole = yield* fileOf;
      yield* Effect.scoped(host(whole, f.installation));
      yield* seed(whole, f.members);
      yield* opened(whole, f.installation, 0);
      const file = yield* fileOf;
      const claims = yield* Effect.gen(function* () {
        const source = yield* disk(whole);
        const rows = yield* f.history(source);
        const row = rows.find(
          (row) =>
            row.type === cut &&
            (cut === "requested"
              ? row.stream === "os/startup"
              : row.stream === ProcessLedger.streamOf(Process.Name.make("ci"))),
        )!;
        yield* copy(source, yield* disk(file), row.position);
        return rows.filter((r) => r.type === "starting" && r.position <= row.position).length;
      }).pipe(Effect.scoped);
      for (const n of [1, 2]) {
        const [ci, board] = yield* opened(file, later.installation, n);
        expect(ci).toMatchObject({
          status: "waiting",
          reason: expect.stringContaining("this kalfa has another version of it"),
        });
        expect(board!.status).toBe(n === 1 ? "started" : "running");
      }
      const [ci, board] = yield* opened(file, f.installation, 3);
      expect(ci!.status).toMatch(/^(?:started|running)$/u);
      expect(board!.status).toBe("running");
      const rows = yield* Effect.scoped(
        Effect.flatMap(disk(file), (ledger) =>
          read(ledger, ProcessLedger.streamOf(Process.Name.make("ci"))),
        ),
      );
      expect(rows.filter((row) => row.type === "starting")).toHaveLength(1);
      expect(claims).toBe(cut === "requested" ? 0 : 1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
