// A script started at the prompt counts on the project for every `use @name` nobody fills. The start file must name each one.
import { expect, it } from "@effect/vitest";
import type { Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect } from "effect";

import { connect } from "./Connection.ts";
import { status } from "./Fabsh.test-support.ts";
import { projectHost } from "./Gateway.ts";
import { delivery, waitFor } from "./node.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import { failed } from "./ProjectFile.ts";
import { lab, line } from "./PromptBinding.test-support.ts";
import { decisions, facts } from "./RoomFlow.test-support.ts";
import { pinOf, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { id, read } from "./Send.test-support.ts";
import { activate, summon as serving, words } from "./ServiceCheck.test-support.ts";
import { summoned } from "./StartLedger.ts";
import {
  both,
  file,
  key,
  lab as project,
  line as summon,
  stamp,
  stop,
} from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const config = "from . use config\nsummon config as ";
const refused = (explanation: string) => ({ _tag: "refused", fault: { explanation } });

// Plants: treat a missing line as declared; read the first file and not the last; look only at who holds the name; ask only the started
// script's own `use` lines; ask for a role the line's `with` fills; refuse a service that is only down.
it.effect.prop(
  "V1 property: a script whose use @name has no line in the current start file is refused at the prompt and saves nothing, also when a script it calls has the use, and one with a line or a with starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const inner = "use @own\nfrom . use pull\ninputs go p.go\npull with { changes: @own } as p";
      const f = yield* lab(
        draw,
        draw.order
          ? { source: inner, roles: [] }
          : { source: "from . use inner\ninner as i", called: { inner }, roles: [] },
        { switches: true },
      );
      const at = { project: f.project, root: f.root, place: f.computer };
      const svc = yield* f.serve("svc");
      const p = yield* f.prompt({ chosen: svc });
      const before = (yield* facts(f.ledger)).length;
      const no = Effect.fnUntraced(function* (explanation: string) {
        expect(yield* p.line("named as job")).toMatchObject(refused(explanation));
        expect(yield* f.sends).toEqual([]);
        expect((yield* facts(f.ledger)).length).toBe(before);
      });
      yield* no(words.missing("own"));
      yield* activate(
        f.ledger,
        at,
        "other",
        config + "owner\nsummon broken\n// summon config as own",
      );
      yield* no(words.missing("own"));
      yield* activate(f.ledger, at, "named", config + "own");
      yield* activate(f.ledger, at, "gone", "from . use config");
      yield* no(words.missing("own"));
      status(yield* p.line(line("own", "chosen", "named")), "accepted");
      // A line counts once its process runs.
      yield* serving(f, "back", { own: [] });
      status(yield* p.line("named as next"), "accepted");
      expect(yield* decisions(f.ledger, 2)).toMatchObject([
        { result: { _tag: "started" } },
        { result: { _tag: "started" } },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: check only the first name; ask for a role that an earlier step of the calling script fills.
it.effect.prop(
  "V1 property: each of two services needs its own line, and a called script's role that an earlier step fills needs none",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const names = draw.order ? ["own", "second"] : ["second", "own"];
      const uses = names.map((name) => `use @${name}\n`).join("");
      const f = yield* lab(
        draw,
        { source: uses + "from . use pull\npull as p", roles: [] },
        { switches: true },
      );
      const at = { project: f.project, root: f.root, place: f.computer };
      const p = yield* f.prompt({});
      for (const [i, name] of names.entries()) {
        yield* serving(f, "only" + i, { [name]: [] });
        expect(yield* p.line("named as job")).toMatchObject(refused(words.missing(names[1 - i]!)));
      }
      expect(yield* f.sends).toEqual([]);
      // Both run by now, each from a line that the last file did not have beside the other's.
      yield* activate(f.ledger, at, "both", names.map((name) => config + name).join("\n"));
      status(yield* p.line("named as job"), "accepted");
      const filled = yield* lab(draw, {
        source: "from . use pull, quiet\npull as s\nquiet with { own: @s } as i",
        called: { quiet: "use @own\nfrom . use pull\npull as p" },
        roles: [],
      });
      status(yield* (yield* filled.prompt({})).line("named as job"), "accepted");
    }).pipe(Effect.scoped),
  depth,
);

// Plants: skip the look at who holds the name; answer the check before the sender's use of the room.
it.effect.prop(
  "V1 property: a name another process holds is refused in its own words, and a sender who may not use the room hears only that",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      const at = { project: f.project, root: f.root, place: f.computer };
      const closed = "closed" + draw.id;
      yield* f.add("public", closed, closed, "own");
      yield* f.setup(closed);
      yield* f.grant(closed, "reader");
      yield* f.use(closed);
      yield* activate(f.ledger, at, "named", config + "own");
      yield* f.serve("own");
      const p = yield* f.run(f.p.fabsh(f.options({})).prompt("/public/" + closed));
      expect(yield* p.line("task as job")).toMatchObject(refused(words.taken("own")));
      yield* f.use(closed, "Delete");
      expect(yield* p.line("task as job")).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      expect(yield* f.sends).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: name the process whatever its room; hide it from a person who may read that room.
it.effect.prop(
  "V1 property: only a person who may read the room of the process that holds the name hears that it is taken",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      const vault = "vault" + draw.id;
      yield* f.add("public", vault, vault, "own");
      yield* f.setup(vault);
      // To use a room is not yet to read it.
      yield* f.use(vault);
      const at = { project: f.project, root: f.root, place: f.computer };
      yield* activate(f.ledger, at, "named", config + "own");
      yield* f.serve("own", "listener", vault);
      const p = yield* f.prompt({});
      const hidden = yield* p.line("task as job");
      expect(hidden).toMatchObject(refused("The computer cannot accept this line."));
      expect(JSON.stringify(hidden)).not.toContain("@own");
      // The person typed no name here, so the whole answer is the plain one, and it gives no name away.
      if (hidden._tag !== "refused") throw new Error("not refused");
      const { range: _, ...said } = hidden.fault;
      expect(said).toEqual({
        code: "unknown-actor",
        explanation: "The computer cannot accept this line.",
        related: [],
      });
      // A name they did type is told back to them.
      expect(yield* p.line("task with { own: @ghost } as job")).toMatchObject({
        fault: {
          code: "unknown-actor",
          explanation: "No @ghost here. Check the name and try again.",
        },
      });
      yield* f.grant(vault, "reader");
      yield* f.use(vault, "Delete");
      expect(yield* p.line("task as job")).toMatchObject(refused(words.taken("own")));
      expect(yield* f.sends).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Without the project's own service the same line is refused: R9 in StartFileRoles.test.ts. Plant: ask for every need of a step.
it.effect.prop(
  "V1 property: a step's own need that the project supplies, under a role the script does not use, asks for no start line",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "changes", supplies: true });
      status(yield* (yield* f.prompt({})).line("task as job"), "accepted");
    }).pipe(Effect.scoped),
  depth,
);

// Plants: send the reason to a laptop that did not ask; drop it on the project; show the laptop's general refusal; swap the two reasons.
it.effect.prop(
  "V2 property: a connected prompt shows the same words, and a laptop that does not ask gets the answer it knows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      const host = yield* projectHost(
        f.ledger,
        { project: f.project, place: f.computer },
        f.root,
        f.programs,
        { rooms: f.rooms, options: f.options({}) },
      );
      const a = yield* laptop(f.owner);
      const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
      const binding = yield* host.register(prepared);
      const link = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
      const calls = routing({
        ledger: a.ledger,
        computer: { project: f.project, place },
        root: prepared.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
      });
      const source = "task as job";
      const ask = {
        id: delivery("launch"),
        entry: "prompt" as const,
        source,
        choices: [{ room: "/packs/sample", name: "task", origin: { start: 0, end: 4 } }],
      };
      const pin = yield* pinOf(host, binding, "/public");
      const typed = calls.remote(link).prepare(id(), "/public", ask, pin);
      const older = link.exchange({
        _tag: "prepare",
        pin,
        keep: true,
        prompt: id(),
        path: "/public",
        line: ask,
      });
      const range = { start: 0, end: source.length };
      const no = Effect.fnUntraced(function* (explanation: string) {
        expect(yield* typed).toMatchObject({ _tag: "refused", fault: { explanation, range } });
        expect(yield* older).toEqual({ _tag: "failed", reason: "invalid" });
        expect(yield* read(f.ledger, "os/prepared")).toEqual([]);
      });
      yield* no(words.missing("own"));
      const { own } = yield* serving(f, "named", { own: [] });
      expect(yield* typed).toMatchObject({ _tag: "dispatch" });
      yield* f.stop(own!.to.name);
      yield* f.serve("own");
      const rows = (yield* read(f.ledger, "os/prepared")).length;
      expect(yield* typed).toMatchObject(refused(words.taken("own")));
      expect(yield* read(f.ledger, "os/prepared")).toHaveLength(rows);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: send the reason to every laptop; leave the role out; say in the waiting line that nothing was started.
it.effect.prop(
  "N4 property: a laptop hears which service a program lacks when it says that it knows the reason, also for a launch that waited, and an older one gets the answer it knows",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { services: Context.empty() });
      const host = yield* projectHost(
        f.ledger,
        { project: f.project, place: f.computer },
        f.root,
        f.programs,
        { rooms: f.rooms, options: f.options({}) },
      );
      const a = yield* laptop(f.owner);
      const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
      const binding = yield* host.register(prepared);
      const live = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
      let down = false;
      const link: typeof live = {
        ...live,
        exchange: (op) =>
          Effect.suspend(() => (down ? Effect.fail(failed("temporary")()) : live.exchange(op))),
      };
      const calls = routing({
        ledger: a.ledger,
        computer: { project: f.project, place },
        root: prepared.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
      });
      const remote = calls.remote(link);
      const pin = yield* pinOf(host, binding, "/public");
      const prompt = id();
      const line = (key: string, source: string) => ({
        id: delivery(key),
        entry: "prompt" as const,
        source,
        choices: [{ room: "/packs/sample", name: "push", origin: { start: 0, end: 4 } }],
      });
      const launch = "push as job" + draw.word;
      const says = 'push needs "changes", and this project does not supply it.';
      yield* remote.prepare(prompt, "/public", line("use", "from /packs/sample use push"), pin);
      expect(yield* remote.prepare(prompt, "/public", line("typed", launch), pin)).toMatchObject({
        _tag: "refused",
        fault: {
          explanation: says + " Nothing was started.",
          range: { start: 0, end: launch.length },
        },
      });
      const plain = { _tag: "failed", reason: "invalid" };
      const kept = { _tag: "launchRefused", reason: "invalid" };
      const reasons = { reasons: true } as const;
      const waits = { ...reasons, waits: true } as const;
      for (const [knows, answer] of [
        [{}, plain],
        [reasons, plain],
        [{ ...reasons, names: true }, plain],
        [waits, kept],
        [{ ...waits, names: true }, kept],
      ] as const)
        expect(
          yield* live.exchange({
            _tag: "prepare",
            keep: true,
            pin,
            prompt: id(),
            path: "/public",
            line: line("older", launch),
            ...knows,
          }),
          JSON.stringify(knows),
        ).toEqual(answer);
      down = true;
      expect(yield* remote.prepare(prompt, "/public", line("late", launch), pin)).toMatchObject({
        _tag: "pending",
      });
      down = false;
      yield* calls.sync(link);
      const { unsent } = yield* remote.inspect({ read: pin });
      expect(unsent!.map(({ detail }) => detail)).toEqual(["r1 not sent · " + says]);
      for (const stream of ["os/prepared", "os/sends"])
        expect(yield* read(f.ledger, stream)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

const changes = Process.Name.make("changes");
const board = Process.Name.make("board");
const imports = "from /packs/fabrika use listener\n";
const answerOf = (f: Effect.Success<ReturnType<typeof project>>, name: typeof Process.Name.Type) =>
  f.ledger.transaction((tx: Transaction) => summoned(tx, f.host, name));

// Plants: count any process under the name, or any under a name whose line once started one; refuse while a line's process is still starting; refuse on down; go on counting a removed line.
it.effect.prop(
  "V3 property: over real starts a line counts while its process starts, runs or is down, and not once the line is gone or another process has the name",
  draws,
  ({ id: n, order }) =>
    Effect.gen(function* () {
      const f = yield* project(n);
      expect(yield* answerOf(f, changes)).toBe("no-line");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open;
          f.state.init = Effect.never;
          yield* Effect.forkScoped(p.deploy(file("first", both("x" + n))));
          yield* waitFor(() => f.calls.length === 1);
          expect(yield* answerOf(f, changes)).toBe("ready");
        }),
      );
      f.state.init = Effect.void;
      const p = yield* f.open;
      const [listener] = yield* p.deploy(file("first", both("x" + n)));
      for (const name of [changes, board]) expect(yield* answerOf(f, name)).toBe("ready");
      yield* p.deploy(file("removed", order ? "" : "from . use config\nsummon config as board"));
      expect(yield* answerOf(f, changes)).toBe("no-line");
      expect(yield* answerOf(f, board)).toBe(order ? "no-line" : "ready");
      yield* p.deploy(file("back", imports + summon("y" + n)));
      expect(yield* answerOf(f, changes)).toBe("ready");
      yield* stop(p, f.root, listener!.actual!);
      expect(yield* answerOf(f, changes)).toBe("ready");
      const actor = Process.Name.make("other");
      const foreign = Effect.fnUntraced(function* (actor: typeof Process.Name.Type) {
        const foreign = id();
        yield* f.ledger.append(ProcessLedger.streamOf(actor), key("starting:" + foreign), {
          type: "starting",
          metadata: stamp(f.project),
          body: {
            _tag: "starting",
            process: actor,
            id: foreign,
            place: f.host.computer.place,
            journal: actor + "#" + foreign,
            program: "/packs/fabrika/listener",
            request: JSON.stringify(["app", "foreign"]),
            shutdown: 5,
          },
        });
      });
      yield* foreign(actor);
      expect(yield* answerOf(f, actor)).toBe("no-line");
      yield* p.deploy(file("other", imports + summon("x", "other")));
      expect(yield* answerOf(f, actor)).toBe("name-taken");
      // The line did start a process once. That one is gone, and its name is another's now.
      yield* p.deploy(file("again", imports + summon("y" + n)));
      expect(yield* answerOf(f, changes)).toBe("ready");
      yield* foreign(changes);
      expect(yield* answerOf(f, changes)).toBe("name-taken");
    }).pipe(Effect.scoped),
  depth,
);
