import { expect, it } from "@effect/vitest";
import { read as parse } from "@kalfa/fabsh";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Exit, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { accepting, wire } from "./Defaults.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { Request } from "./Fabsh.ts";
import { Script } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { stepName } from "./Pause.ts";
import { Input } from "./programs/Flow.ts";
import { lab, line } from "./PromptBinding.test-support.ts";
import { decisions, facts, mailOf } from "./RoomFlow.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { refusals } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

// I4. Plant: hand the plan no bindings (what main did), and this is red.
it.effect.prop(
  "I4 property: a prompt with on a script saves the chosen process id, and its steps start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.serve("svc" + draw.word);
      const p = yield* f.prompt({ chosen: svc });
      const reply = yield* p.line(line(f.role, "chosen"));
      expect(reply).toMatchObject({ _tag: "accepted" });
      const [saved] = yield* f.run(f.p.find());
      const [mail] = yield* read(f.ledger, InboxLedger.streamOf(saved!.to.name));
      expect(mailOf(mail!).message).toMatchObject({
        start: { bindings: [{ role: f.role, to: svc.to }] },
      });
      yield* f.appended("os/steps");
      const [decision] = (yield* decisions(f.ledger, 1)) as { result: { to: typeof svc.to } }[];
      const { to } = decision!.result;
      const [start] = yield* read(f.ledger, ProcessLedger.streamOf(to.name));
      expect(start!.body).toMatchObject({
        args: { borrowed: [{ ...svc.to, role: f.role }], chosen: [f.role] },
      });
      // A launch whose role is missing or never served ends before its first step.
      yield* f.appended(ProcessLedger.streamOf(Script.childName(to.id, 0)));
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plants: give every role the first service, or keep only the first role, and this is red.
it.effect.prop(
  "I4 property: each role of one with keeps its own service, whatever the services are called",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, {
        source:
          "from . use pull\nuse @own\ninputs go p.go\npull with { changes: @own } as p\npull as q",
        roles: [],
      });
      // Each service has the other role's name.
      const actors = { changes: yield* f.serve("a"), own: yield* f.serve("b") };
      const p = yield* f.prompt(actors);
      const pairs = ["own: @changes", "changes: @own"];
      if (draw.order) pairs.reverse();
      status(yield* p.line(`named with { ${pairs.join(", ")} } as job`), "accepted");
      yield* f.appended("os/steps");
      const [decision] = (yield* decisions(f.ledger, 1)) as {
        result: { to: typeof actors.own.to };
      }[];
      const [start] = yield* read(f.ledger, ProcessLedger.streamOf(decision!.result.to.name));
      const { borrowed } = (start!.body as { args: { borrowed: { role: string }[] } }).args;
      expect(new Map(borrowed.map(({ role, ...to }) => [role, to]))).toEqual(
        new Map([
          ["own", actors.changes.to],
          ["changes", actors.own.to],
        ]),
      );
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plants: answer for a service in a room its asker may not see, drop the lookup's refusal, the fit check or the refusal of a program that is no script, and this is red.
it.effect.prop(
  "I4 property: an unknown or private actor, a role the script does not leave open, a service that does not fit and a native program each refuse and save nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.serve("svc");
      const shut = "shut" + draw.id;
      yield* f.add("public", shut, shut, "own");
      const actors = {
        chosen: svc,
        shut: yield* f.serve("shut", "listener", shut),
        other: yield* f.serve("other", "other", shut),
        misfit: yield* f.serve("misfit", "other"),
        hidden: { ...svc, to: { ...svc.to, name: Process.Name.make("steps/" + svc.to.id + "/a") } },
        gone: { ...svc, to: { ...svc.to, id: id() } },
        relabeled: { ...svc, version: version(9) },
      };
      const p = yield* f.prompt(actors);
      const before = (yield* facts(f.ledger)).length;
      for (const [source, code] of [
        [line(f.role, "nobody"), "unknown-actor"],
        [line(f.role, "hidden"), "unknown-actor"],
        [line(f.role, "shut"), "unknown-actor"],
        [line(f.role, "other"), "unknown-actor"],
        [line("absent", "chosen"), "binding"],
        [line(f.role, "misfit"), "binding"],
        [line("changes", "chosen", "push"), "unsupported"],
        [line(f.role, "gone"), "denied"],
        [line(f.role, "relabeled"), "denied"],
      ] as const)
        expect(yield* p.line(source), source).toMatchObject({ _tag: "refused", fault: { code } });
      expect(yield* f.sends).toEqual([]);
      expect((yield* facts(f.ledger)).length).toBe(before);
      status(yield* p.line(line(f.role, "chosen")), "accepted");
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plant: leave the service's room out of admission, and this is red.
it.effect.prop(
  "I4 property: a sender who may not use the service's room is refused before anything is saved, and an edge to a service outside the room is not supported",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const at = "closed" + draw.id;
      yield* f.add("public", at, at, "own");
      yield* f.setup(at);
      yield* f.grant(at, "reader");
      const p = yield* f.prompt({ chosen: yield* f.serve("svc", "listener", at) });
      expect(yield* p.line(line(f.role, "chosen"))).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      expect(yield* f.sends).toEqual([]);
      expect(yield* p.line("@chosen: ready -> @chosen.go")).toMatchObject({
        _tag: "refused",
        fault: { code: "unsupported" },
      });
      yield* f.grant(at, "user");
      status(yield* p.line(line(f.role, "chosen")), "accepted");
    }).pipe(Effect.scoped),
  depth,
);

// I4. Plant: ask every saved binding for its process, and the host cannot read the line an earlier build saved.
it.effect.prop(
  "I4 property: a start saved with only an actor's name still decodes, beside one with its process",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const to = { name: "svc", id: id(), room: "public", computer: "place" + draw.word };
      const saved = (binding: object) => ({
        _tag: "start",
        start: {
          program: {
            name: "task",
            version: version(draw.word),
            source: { room: "bin", registration: "/bin/task" },
          },
          args: {},
          bindings: [binding],
        },
        selections: [],
      });
      for (const binding of [
        { role: "r" + draw.id, actor: "svc" },
        { role: "r" + draw.id, to },
      ]) {
        const read = yield* Schema.decodeUnknownEffect(Input)(saved(binding), {
          onExcessProperty: "error",
        });
        expect(read).toMatchObject({ start: { bindings: [binding] } });
      }
    }),
  depth,
);

// D15 at the prompt. Plants: leave the check out; ask it of the project's own program too; ask it although the line, or the calling script, gives a value;
// answer it before the sender's access to the chosen service; name no called script.
it.effect.prop(
  "D15 property: a prompt line whose `with` chooses a program with no accepted answer is refused at that `with` and saves nothing, unless a value is given or an answer accepted",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const inner = `use @config
from . use pull
args --age = @config.maxAge
pull --age $age as p`;
      const own = "so --age cannot ask it. Supply --age.";
      for (const [source, called, value, ending] of [
        [inner, {}, " --age 45sec", own],
        // The line has no such argument, so it names the called script that left it out, as its line does.
        ["from . use inner\ninner as i", { inner }, undefined, "so --age of i cannot ask it."],
        ["from . use inner\ninner", { inner }, undefined, "so --age of inner cannot ask it."],
        ["from . use inner\ninner --age 45sec as i", { inner }, "", own],
      ] as const) {
        const f = yield* lab(draw, { source, called, roles: ["config"], ages: true });
        const accept = yield* accepting(f);
        const at = "closed" + draw.id;
        yield* f.add("public", at, at, "own");
        yield* f.setup(at);
        const p = yield* f.prompt({
          config: yield* f.serve("config"),
          spare: yield* f.serve("spare", "urgent"),
          hidden: yield* f.serve("hidden", "urgent", at),
        });
        const line = (actor: string, given = "") =>
          `named${given} with { config: @${actor} } as job`;
        const answer = (program: string, at: number) => ({
          program,
          operation: "maxAge",
          version: version(at),
          answer: wire(30),
          source: "project file" as const,
        });
        const before = (yield* facts(f.ledger)).length;
        // To a sender who may neither read nor use that service's room, it is a name that nobody holds.
        const hidden = yield* p.line(line("hidden"));
        expect(hidden).toMatchObject({ _tag: "refused", fault: { code: "unknown-actor" } });
        const named = JSON.stringify(hidden).replaceAll("hidden", "nobody");
        expect(named).toBe(JSON.stringify(yield* p.line(line("nobody"))));
        // It says nothing about the settings to a sender who may read that service's room but not use it.
        yield* f.grant(at, "reader");
        expect(yield* p.line(line("hidden"))).toMatchObject({
          _tag: "refused",
          fault: { code: "denied" },
        });
        if (value !== "")
          for (const [i, answers] of [
            undefined,
            [answer("listener", 7)],
            [answer("urgent", 8)],
          ].entries()) {
            if (i) yield* accept("a" + i, answers);
            const reply = yield* p.line(line("spare"));
            expect(reply).toMatchObject({
              _tag: "refused",
              fault: {
                code: "binding",
                explanation: "@spare has no accepted answer for maxAge, " + ending,
              },
            });
            const { start, end } = (reply as { fault: { range: { start: number; end: number } } })
              .fault.range;
            expect(line("spare").slice(start, end)).toBe("@spare");
          }
        expect(yield* f.sends).toEqual([]);
        expect(yield* read(f.ledger, "os/steps")).toEqual([]);
        expect((yield* facts(f.ledger)).length).toBe(before);
        if (value !== undefined) status(yield* p.line(line("spare", value)), "accepted");
        else if (draw.order) {
          // The role's own name is a choice like any other: it needs its program's answer too.
          expect(yield* p.line(line("config"))).toMatchObject({
            _tag: "refused",
            fault: { explanation: "@config has no accepted answer for maxAge, " + ending },
          });
          yield* accept("own", [answer("listener", 7)]);
          status(yield* p.line(line("config")), "accepted");
        } else {
          yield* accept("last", [answer("urgent", 9)]);
          status(yield* p.line(line("spare")), "accepted");
          yield* f.appended("os/defaults");
          const [row] = yield* read(f.ledger, "os/defaults");
          expect(row!.body).toMatchObject({
            request: { program: "urgent", version: version(9) },
            answer: wire(30),
            activation: "last",
          });
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

const start = (role: string, alias: string) => `task with { ${role}: @chosen } as ${alias}`;

// I5. Plants: start the job without the change that admission saved, and it waits for a version that is gone; keep that change nowhere
// but in the host's memory, and the same after a stop.
it.effect.prop(
  "I5 property: a prompt start on a service that switched before the line starts its steps, also when the host stops first",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      const svc = yield* f.change(yield* f.serve("svc"), "newer");
      const p = yield* f.prompt({ chosen: svc });
      yield* p.line(start(f.role, "first"));
      yield* f.job(1);
      if (draw.order) yield* Scope.close(f.scope(), Exit.void);
      status(yield* p.line(start(f.role, "second")), "accepted");
      if (draw.order) yield* f.reopen();
      for (const n of [1, 2]) expect(yield* f.asked(yield* f.job(n))).toBe("goes on");
    }).pipe(Effect.scoped),
  depth,
);

for (const before of ["never switched", "switched"] as const)
  for (const when of ["before the room starts the job", "after the job started"] as const)
    // I5. Plant: read the last change when the room starts the job, not when the line is accepted.
    it.effect.prop(
      `I5 property: a prompt start whose service switches ${when} waits against one deadline and goes on when the line's version returns (${before} before the line)`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const f = yield* lab(draw, undefined, { role: "own", switches: true });
          const [own, next] =
            before === "switched"
              ? (["newer", "listener"] as const)
              : (["listener", "newer"] as const);
          let svc = yield* f.serve("svc");
          if (before === "switched") svc = yield* f.change(svc, own);
          const p = yield* f.prompt({ chosen: svc });
          // The first line opens the room, so the next one can be accepted while the host is stopped.
          status(yield* p.line(start(f.role, "first")), "accepted");
          yield* f.job(1);
          if (when === "after the job started") {
            status(yield* p.line(start(f.role, "second")), "accepted");
            expect(yield* f.asked(yield* f.job(2))).toBe("goes on");
            svc = yield* f.change(svc, next);
          } else {
            yield* Scope.close(f.scope(), Exit.void);
            status(yield* p.line(start(f.role, "second")), "accepted");
            svc = yield* f.select(svc, next);
            yield* f.reopen();
          }
          const { bindings, metadata } = yield* f.accepted(2);
          expect(bindings).toEqual([{ role: f.role, to: svc.to }]);
          // The same entry as an earlier build saved, unless the service had switched by then.
          if (before === "never switched")
            expect(Object.keys(metadata).toSorted()).toEqual(["flow", "identity", "writer"]);
          const job = yield* f.job(2);
          expect(yield* f.asked(job)).toBe("waits");
          yield* f.reopen();
          expect(yield* f.asked(job)).toBe("waits");
          svc = yield* f.change(svc, own);
          expect(yield* f.asked(job)).toBe("goes on");
          yield* f.change(svc, next);
          expect(yield* f.asked(job)).toBe("waits");
          expect((yield* f.deadlines(job)).size).toBe(1);
        }).pipe(Effect.scoped),
      depth,
    );

// I5. Plant: drop admission's check of the version, and the line looked up before the switch is accepted.
it.effect.prop(
  "I5 property: a switch between the prompt's lookup and admission refuses the line, and one that came back is judged by the version it has at admission",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      const looked = yield* f.serve("svc");
      const p = yield* f.prompt({ chosen: looked });
      const moved = yield* f.change(looked, "newer");
      expect(yield* p.line(start(f.role, "early"))).toMatchObject({
        _tag: "refused",
        fault: { code: "denied" },
      });
      expect(yield* f.sends).toEqual([]);
      const back = yield* f.change(moved, "listener");
      status(yield* p.line(start(f.role, "late")), "accepted");
      const job = yield* f.job(1);
      expect(yield* f.asked(job)).toBe("goes on");
      yield* f.change(back, "newer");
      expect(yield* f.asked(job)).toBe("waits");
    }).pipe(Effect.scoped),
  depth,
);

// I5. Plant: read the line without refusing fields it may not have.
it.effect.prop(
  "I5 property: a line that brings a change of its own is refused, and the room never gets it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      const svc = yield* f.change(yield* f.serve("svc"), "newer");
      const host = yield* f.host({ chosen: svc });
      const source = start(f.role, "job");
      const id = delivery("line" + draw.word);
      const [node] = parse(source, "prompt").nodes;
      const work = yield* host.prepare({ id, source, entry: "prompt", choices: [] }, node);
      if (work._tag !== "dispatch") return yield* Effect.die(work);
      const forged = structuredClone(work.request) as {
        message: { start: { bindings: Array<Record<string, Schema.Json>> } };
      };
      forged.message.start.bindings[0]!["change"] = "change0";
      const { to } = Schema.decodeUnknownSync(Request)(work.request);
      expect(yield* host.admit(id, forged)).toMatchObject({
        _tag: "refused",
        fault: { code: "invalid" },
      });
      expect(yield* read(f.ledger, InboxLedger.streamOf(to.name))).toEqual([]);
      status(yield* host.admit(delivery("again" + draw.word), work.request), "accepted");
      expect(yield* f.asked(yield* f.job(1))).toBe("goes on");
    }).pipe(Effect.scoped),
  depth,
);

// I5. Plant: look the role up as a plain property of the saved changes.
it.effect.prop(
  "I5 property: a role is looked up by its own name only, whatever its script calls it, on a service that switched and on one that did not",
  {
    ...draws,
    role: Arbitrary.schema(Schema.Literals(["constructor", "toString", "valueOf", "__proto__"])),
  },
  ({ role, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role, switches: true });
      const first = yield* f.serve("svc");
      const svc = draw.order ? yield* f.change(first, "newer") : first;
      const p = yield* f.prompt({ chosen: svc });
      status(yield* p.line(start(role, "job")), "accepted");
      const { metadata } = yield* f.accepted(1);
      expect(Object.keys(metadata["changes"] ?? {})).toEqual(draw.order ? [role] : []);
      const job = yield* f.job(1);
      expect(yield* f.asked(job)).toBe("goes on");
      yield* f.change(svc, draw.order ? "listener" : "newer");
      expect(yield* f.asked(job)).toBe("waits");
    }).pipe(Effect.scoped),
  depth,
);

// I5. Plants: end the wait when a message is set aside, or start the wait anew after one.
it.effect.prop(
  "I5 property: a message set aside for its sender's access leaves the wait for a version and its deadline as they were",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, undefined, { role: "own", switches: true });
      const at = "closed" + draw.id;
      yield* f.add("public", at, at, "own");
      yield* f.setup(at);
      yield* f.use(at);
      let svc = yield* f.serve("svc", "listener", at);
      const p = yield* f.prompt({ chosen: svc });
      status(yield* p.line(start(f.role, "job")), "accepted");
      const job = yield* f.job(1);
      if (draw.order) expect(yield* f.asked(job)).toBe("goes on");
      svc = yield* f.change(svc, "newer");
      expect(yield* f.asked(job)).toBe("waits");
      const before = yield* f.deadlines(job);
      expect(before.size).toBe(1);
      svc = yield* f.change(svc, "listener");
      yield* f.use(at, "Delete");
      yield* TestClock.adjust("1 minute");
      const aside = (yield* read(f.ledger, refusals)).length;
      expect(yield* f.asked(job)).toBe("waits");
      expect((yield* read(f.ledger, refusals)).length).toBe(aside + 1);
      expect(yield* f.deadlines(job)).toEqual(before);
      yield* f.use(at);
      expect(yield* f.asked(job)).toBe("goes on");
      yield* f.change(svc, "newer");
      expect(yield* f.asked(job)).toBe("waits");
      expect(yield* f.deadlines(job)).toEqual(before);
    }).pipe(Effect.scoped),
  depth,
);

/** One script that hands each of its two roles on to a script it calls, which gives each to a step of its own. */
const joined = {
  source: `from . use inner
use @a
use @b
inputs go p.go
inner with { x: @a, y: @b } as p`,
  called: {
    inner: `from . use pull
use @x
use @y
inputs go q.go
pull with { changes: @x } as q
pull with { changes: @y } as r`,
  },
  roles: ["a", "b"],
};

// I5. Plants: start the job without the change that admission saved; hand a called script its entries without theirs.
it.effect.prop(
  "I5 property: a service given to one role or to two, and handed on to a called script, stands at the version it ran when the line was accepted, for both scripts and against one deadline",
  draws,
  (draw) =>
    Effect.forEach([false, true], (switched) =>
      Effect.gen(function* () {
        const f = yield* lab(draw, joined, { switches: true });
        let svc = yield* f.serve("svc");
        const [own, next] = switched
          ? (["newer", "listener"] as const)
          : (["listener", "newer"] as const);
        if (switched) svc = yield* f.change(svc, own);
        const p = yield* f.prompt({ one: svc, two: yield* f.serve("two") });
        const b = draw.order ? "one" : "two";
        status(yield* p.line(`named with { a: @one, b: @${b} } as job`), "accepted");
        const job = yield* f.job(1);
        const inner = Script.childName(job.id, 0);
        yield* f.appended(ProcessLedger.streamOf(inner));
        const [started] = yield* read(f.ledger, ProcessLedger.streamOf(inner));
        const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Process.Id }))(started!.body);
        const called = { ...job, name: inner, id };
        for (const to of [job, called]) expect(yield* f.asked(to)).toBe("goes on");
        svc = yield* f.change(svc, next);
        for (const to of [job, called]) expect(yield* f.asked(to)).toBe("waits");
        yield* f.reopen();
        for (const to of [job, called]) expect(yield* f.asked(to)).toBe("waits");
        const waits = [...(yield* f.deadlines(job)), ...(yield* f.deadlines(called))];
        expect(new Set(waits).size).toBe(1);
        yield* f.change(svc, own);
        for (const to of [job, called]) expect(yield* f.asked(to)).toBe("goes on");
      }).pipe(Effect.scoped),
    ),
  depth,
);

// I5. Plant: let the room start the job before it asks its own check.
it.effect.prop(
  "I5 property: a saved start on a switched service that the room refuses starts no process and saves nothing about the change, and the next line stands at its own version",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const loop = {
        source: `from . use pull
use @a
use @b
inputs go p.go
pull with { changes: @a } as p
@a: told -> @b.go {}`,
        roles: ["a", "b"],
      };
      const f = yield* lab(draw, loop, { role: "own", switches: true });
      let svc = yield* f.serve("svc");
      if (draw.order) svc = yield* f.change(svc, "newer");
      const before = yield* read(f.ledger, ProcessLedger.streamOf(svc.to.name));
      const old = yield* f.prompt({ one: svc }, f.unchecked);
      status(yield* old.line("named with { a: @one, b: @one } as bad"), "accepted");
      const p = yield* f.prompt({ chosen: svc });
      status(yield* p.line(start(f.role, "job")), "accepted");
      const [refused, second] = (yield* decisions(f.ledger, 2)) as { result: object }[];
      expect(refused!.result).toEqual({ _tag: "refused", reason: "invalid" });
      expect(second!.result).toMatchObject({ _tag: "started" });
      const room = (yield* f.run(f.p.find()))[0]!.to;
      const refusedJob = stepName(room.id!, "bad");
      expect(yield* read(f.ledger, ProcessLedger.streamOf(refusedJob))).toEqual([]);
      expect(yield* read(f.ledger, ProcessLedger.streamOf(svc.to.name))).toEqual(before);
      expect(yield* read(f.ledger, "os/binding-deadlines")).toEqual([]);
      const job = yield* f.job(2);
      expect(yield* f.asked(job)).toBe("goes on");
      yield* f.change(svc, draw.order ? "listener" : "newer");
      expect(yield* f.asked(job)).toBe("waits");
    }).pipe(Effect.scoped),
  depth,
);
