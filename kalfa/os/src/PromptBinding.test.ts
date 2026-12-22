import { expect, it } from "@effect/vitest";
import { Process } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Schema } from "effect";

import { accepting, wire } from "./Defaults.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script } from "./index.ts";
import { version } from "./Pack.test-support.ts";
import { Input } from "./programs/Flow.ts";
import { lab, line } from "./PromptBinding.test-support.ts";
import { decisions, facts, mailOf } from "./RoomFlow.test-support.ts";
import { id, read } from "./Send.test-support.ts";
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

// I4. Plants: drop the lookup's refusal, the fit check or the refusal of a program that is no script, and this is red.
it.effect.prop(
  "I4 property: an unknown or private actor, a role the script does not leave open, a service that does not fit and a native program each refuse and save nothing",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const svc = yield* f.serve("svc");
      const actors = {
        chosen: svc,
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

// I4. Plants: leave the service's room out of admission, or ask the same of an edge's ends, and this is red.
it.effect.prop(
  "I4 property: a sender who may not use the service's room is refused before anything is saved, and an edge needs no such use",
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
      status(yield* p.line("@chosen: ready -> @chosen.go"), "accepted");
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
// answer it before the sender's access to the chosen service.
it.effect.prop(
  "D15 property: a prompt line whose `with` chooses a program with no accepted answer is refused at that `with` and saves nothing, unless a value is given or an answer accepted",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const inner = `use @config
from . use pull
args --age = @config.maxAge
pull --age $age as p`;
      for (const [source, called, value] of [
        [inner, {}, " --age 45sec"],
        ["from . use inner\ninner as i", { inner }, undefined],
        ["from . use inner\ninner --age 45sec as i", { inner }, ""],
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
        // It says nothing about the settings to a sender who may not use that service.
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
                explanation:
                  "@spare has no accepted answer for maxAge, so --age cannot ask it. Supply --age.",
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
        else if (draw.order) status(yield* p.line(line("config")), "accepted");
        else {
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
