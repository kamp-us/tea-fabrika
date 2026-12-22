import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { BadEntry, EntryId } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Fiber, Option, Result } from "effect";
import { Command } from "effect/cli";
import { TestConsole } from "effect/testing";

import { actions, job, line, released } from "./Confirmation.test-support.ts";
import { connect } from "./Connection.ts";
import { decisions as receipts, denied, signals } from "./Control.test-support.ts";
import { projectHost } from "./Gateway.ts";
import { delivery } from "./node.test-support.ts";
import { lab, nameOf, request } from "./Pause.test-support.ts";
import { memoryContent } from "./PostContent.ts";
import { projectPosts } from "./Posts.ts";
import { laptop } from "./Project.test-support.ts";
import { decisions, setup, setupOwner } from "./RoomFlow.test-support.ts";
import { place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { screen, type, key, enter } from "./Terminal.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "F1 the installed prompt and exec offer the exact line before ending",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { prompt, exec, p: installed, run } = yield* f.memory();
      const p = yield* prompt(f.path, { control: () => Effect.succeed({ _tag: "local" }) });
      let index = 0;
      for (const action of actions) {
        for (const route of ["prompt", "exec", "command"]) {
          const first = route === "prompt";
          const alias = "job" + ++index;
          const source = action + " @" + alias;
          const yes = source + " --yes";
          const offer = first ? p.line : exec;
          expect(yield* offer(source)).toMatchObject({
            _tag: "refused",
            fault: { code: "NoProcess" },
          });
          expect((yield* p.line(f.line(draw.id, alias)))._tag).toBe("accepted");
          yield* decisions(f.ledger, index);
          for (const bad of [yes + " --yes", yes + "\nexit"])
            expect((yield* offer(bad))._tag).toBe("refused");
          const before = (yield* TestConsole.logLines).length;
          const reply =
            route !== "command"
              ? yield* offer(source)
              : yield* Effect.flip(
                  run(
                    Command.runWith(installed.fabsh(f.options).command, {
                      version: "0.0.0",
                      renderErrors: false,
                    })(["fabsh", "exec", "--room", f.path, source]),
                  ).pipe(Effect.provide(NodeServices.layer)),
                );
          expect(reply).toMatchObject({
            _tag: "confirmationRequired",
            question: { line: yes, id: expect.any(String), details: expect.any(Array) },
          });
          if (route === "command" && reply._tag === "confirmationRequired" && reply.question) {
            expect(reply.question.details.length).toBeGreaterThan(0);
            expect(
              (yield* TestConsole.logLines)
                .slice(before)
                .flatMap((text) => String(text).split("\n")),
            ).toEqual([...reply.question.details, yes]);
          }
          expect(yield* read(f.ledger, signals)).toHaveLength(index - 1);
          const confirmation = yield* (first ? exec : p.line)(yes);
          expect(confirmation._tag).toBe("ending");
        }
      }
      expect(yield* read(f.ledger, signals)).toHaveLength(index);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F2 a registered public job needs no current executable and a retry cannot retarget",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      for (const action of actions) {
        const { to } = yield* f.fake(nameOf("t" + draw.id + action));
        const ask = job(to, action, action);
        for (const target of [
          { ...to, id: id() },
          { ...to, room: "root" },
          { ...to, computer: Process.Place.make("wrong") },
        ]) {
          const bad = job(target, action, id());
          expect(yield* f.submit(line(bad), "prompt", bad)).toEqual({
            _tag: "refused",
            reason: "NoProcess",
          });
        }
        for (const name of [
          "rooms/private",
          "steps/private",
          "unnamed/private",
          "flow/" + to.id + "/1",
        ]) {
          const target = yield* f.fake(nameOf(name), "public", to);
          const bad = { ...job(target.to, action, id()), name: nameOf("alias") };
          expect((yield* f.submit(line(bad), "prompt", bad))._tag).toBe("refused");
          yield* target.fact({ _tag: "released", process: name, id: target.to.id });
        }
        for (const bad of [
          ask.action + " @other --yes",
          line(ask) + " --yes",
          line(ask) + "\nexit",
          ask.action + " @" + ask.name,
        ])
          expect((yield* Effect.flip(f.submit(bad, "exec", ask))).reason).toBe("invalid");
        expect((yield* f.submit(line(ask), "exec", ask))._tag).toBe("ending");
        for (const bad of [
          { ...ask, to: { ...to, id: id() } },
          { ...ask, choice: { _tag: "answer", question: id() } as const },
        ])
          expect((yield* Effect.flip(f.submit(line(bad), "exec", bad))).reason).toBe("conflict");
        expect((yield* Effect.flip(f.act(request(to, "pause", action)))).reason).toBe("conflict");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 a second prompt cannot redirect an offered or unqualified yes to a successor",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { prompt, exec, rooms } = yield* f.memory();
      const p = yield* prompt();
      const q = yield* prompt();
      const command = (draw.order ? "stop" : "kill") + " @after";
      const yes = command + " --yes";
      yield* p.line(f.first);
      yield* decisions(f.ledger, 1);
      const to = (yield* rooms.local(f.room, "after"))!.to;
      const before = yield* p.line(command, f.key);
      expect(before).toHaveProperty("question.id");
      if (before._tag !== "confirmationRequired" || !before.question)
        return yield* Effect.die("no question");
      yield* q.line("@after finish");
      yield* released(f.ledger, to.name);
      yield* q.line(f.second);
      yield* decisions(f.ledger, 2);
      const current = yield* q.line(command);
      expect(current).not.toEqual(before);
      expect((yield* exec(yes))._tag).not.toBe("ending");
      expect(
        (yield* p.submit({ source: yes, question: before.question.id }, delivery("old")))._tag,
      ).toBe("refused");
      expect(yield* read(f.ledger, signals)).toEqual([]);
      const accepted = yield* q.line(yes, delivery("new"));
      expect(accepted._tag).toBe("ending");
      yield* released(f.ledger, to.name);
      expect(yield* q.line(yes, delivery("new"))).toMatchObject({ _tag: "ended" });
      expect(yield* read(f.ledger, signals)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F4 each actor needs room use and the particular action at admission",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const agent = yield* f.summon;
      const who = "agent:" + encodeURIComponent(agent.id);
      const chain = yield* f.connect([f.host, agent, f.guest]);
      yield* f.add("public", f.room, f.room, "own");
      yield* f.setup(f.room);
      yield* f.add(f.room, "nested", "nested");
      for (const r of ["reader", "user"]) yield* f.grant(f.room, r);
      for (const r of ["agentReader", "agentUser"]) yield* f.grant(f.room, r, who);
      for (const role of ["role:a", "role:b"]) {
        yield* f.fact(role, "owner", f.me, "First");
        yield* f.fact(role, "member", f.them);
        yield* f.fact(role, "agentMember", who);
      }
      const enders: [(typeof actions)[number], Parameters<typeof job>[0]][] = [];
      for (const action of actions) {
        const { to } = yield* f.fake(nameOf(action + "t"), "nested");
        const check = Effect.fnUntraced(function* () {
          const input = job(to, action, id(), { _tag: "ask" });
          return yield* chain.submit(line(input), "prompt", input);
        });
        const roles = new Map([
          ["role:a", "allow"],
          ["role:b", "deny"],
        ] as const);
        for (const ordered of [roles, new Map([...roles].reverse())]) {
          for (const subject of [f.me, who, f.them, undefined]) {
            f.book.set((room, verb) =>
              room === f.room && action === verb
                ? {
                    everyone: "deny",
                    roles: ordered,
                    individuals: new Map([
                      [f.me, "allow"],
                      ...(subject ? [[subject, "deny"] as const] : []),
                    ]),
                  }
                : { project: "deny" },
            );
            expect((yield* check())._tag).toBe(subject ? "refused" : "confirmationRequired");
          }
        }
        for (const relation of ["reader", "user"]) {
          yield* f.grant(f.room, relation, f.them, "Delete");
          expect(yield* check()).toEqual(denied);
          yield* f.grant(f.room, relation);
        }
        enders.push([action, to]);
      }
      expect(yield* read(f.ledger, signals)).toEqual([]);
      for (const stream of [
        "os/confirmations",
        "os/endings",
        "os/children",
        "os/lives",
        "os/restarts",
        "os/takes",
      ])
        yield* Effect.flip(
          f.client.append(stream, EntryId.make("forged"), { type: "decision", body: {} }),
        );
      // A job that already ended still answers only somebody who may end it.
      for (const [action, to] of enders) {
        const answer = Effect.fnUntraced(function* (rule: "allow" | "deny") {
          f.book.set(() => ({ everyone: rule }));
          const input = job(to, action, id());
          return yield* chain.submit(line(input), "prompt", input);
        });
        // The rules changed since the questions above, so the first answer asks again.
        yield* answer("allow");
        expect((yield* answer("allow"))._tag).toBe("ending");
        expect(yield* answer("deny")).toEqual(denied);
        expect((yield* answer("allow"))._tag).toBe("ending");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F7 rollback, concurrent answers and a retry retain one winning signal",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { to } = yield* f.fake();
      const [stop, kill] = [job(to, "stop", "one"), job(to, "kill", "two")];
      for (const stream of [signals, "os/endings", "processes/" + to.name, receipts]) {
        const broken = yield* f.connect(
          [f.guest],
          wrap(f.ledger, (tx) => ({
            ...tx,
            append: (s, k, e) =>
              s === stream ? Result.fail(new BadEntry({ part: "entry" })) : tx.append(s, k, e),
          })),
        );
        expect((yield* Effect.flip(broken.submit(line(stop), "exec", stop))).reason).toBe(
          "unavailable",
        );
        expect(yield* read(f.ledger, signals)).toEqual([]);
        expect(yield* read(f.ledger, "os/endings")).toEqual([]);
      }
      const other = yield* f.connect([f.host]);
      const plain = job(to, "stop", "ask-other", { _tag: "ask" });
      const offer = yield* other.submit(line(plain), "prompt", plain);
      if (offer._tag !== "confirmationRequired" || !offer.question)
        return yield* Effect.die("missing question");
      const results = yield* Effect.all(
        [f.submit(line(stop), "exec", stop), other.submit(line(kill), "prompt", kill)],
        { concurrency: "unbounded" },
      );
      expect(results[0]._tag).toBe("ending");
      expect(results[1]).toEqual(results[0]);
      const answer = job(to, "stop", "answered-other", {
        _tag: "answer",
        question: offer.question.id,
      });
      expect(yield* other.submit(line(answer), "exec", answer)).toEqual(results[0]);
      expect(yield* read(f.ledger, signals)).toHaveLength(1);
      expect(yield* read(f.ledger, "os/endings")).toHaveLength(1);
      const device = yield* f.connect([yield* f.neighbor]);
      expect(yield* device.submit(line(stop), "exec", stop)).toEqual(results[0]);
      const bad = yield* f.connect(
        [f.guest],
        wrap(f.ledger, (tx) => ({
          ...tx,
          get: (s, k) => (s === signals ? Option.none() : tx.get(s, k)),
        })),
      );
      expect((yield* Effect.flip(bad.submit(line(stop), "exec", stop))).reason).toBe("unavailable");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F3 editing a filled answer cannot end a replacement after another prompt confirms",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { prompt, rooms, runner, run } = yield* f.memory();
      const { computer, root } = f;
      const p = commands(
        runner,
        f.installed.computer,
        f.chain,
        rooms.programs,
        root,
        undefined,
        rooms,
        rooms.executable,
        (options) =>
          projectPosts(
            runner,
            computer,
            { ...f.installed.computer, root },
            f.chain,
            memoryContent(),
            options,
            rooms,
          ).client,
      );
      const other = yield* prompt();
      const command = (draw.order ? "stop" : "kill") + " @after";
      const yes = command + " --yes";
      yield* other.line(f.first);
      yield* decisions(f.ledger, 1);
      const original = (yield* rooms.local(f.room, "after"))!.to;
      const term = yield* screen({ run }, p.fabsh(f.options), f.path, true, 16);
      yield* term.send(type(command), enter);
      yield* term.see("? Tab");
      yield* term.send(key("tab"), type(" "));
      yield* term.see("> " + yes + " ");
      expect((yield* other.line(yes))._tag).toBe("ending");
      yield* released(f.ledger, original.name);
      yield* other.line(f.second);
      yield* decisions(f.ledger, 2);
      const next = (yield* rooms.local(f.room, "after"))!.to;
      expect(next.id).not.toBe(original.id);
      yield* term.send(enter);
      yield* term.end;
      yield* Fiber.join(term.fiber);
      expect(yield* read(f.ledger, signals)).toHaveLength(1);
      expect((yield* rooms.local(f.room, "after"))?.to).toEqual(next);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: hold the saved choice of a stop to the limit, or refuse its record from a connected computer, and it is red.
it.effect.prop(
  "F1 a stop or kill gets through at the smallest message size, at the project's own prompt and from a connected computer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const limit = { messageBytes: 1_000 };
      const f = yield* setupOwner(draw);
      const { prompt, rooms, runner, run } = yield* f.memory();
      const computer = { ...f.installed.computer, ...limit };
      const p = commands(
        runner,
        computer,
        f.chain,
        rooms.programs,
        f.root,
        undefined,
        rooms,
        rooms.executable,
      );
      const host = yield* projectHost(f.ledger, computer, f.root, rooms.programs, {
        rooms,
        options: f.options,
      });
      const { home, ledger } = yield* laptop(f.owner);
      const prepared = yield* home.prepare(f.project, f.owner, f.device);
      const binding = yield* host.register(prepared);
      const { remote } = routing({
        ledger,
        computer: { project: f.project, place, ...limit },
        root: binding.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
        outgoingOnly: true,
      });
      const link = yield* connect(yield* wire(host), prepared, yield* home.signer(prepared));
      const starter = yield* prompt();
      let index = 0;
      for (const way of ["project", "laptop"])
        for (const action of actions)
          for (const asks of [true, false]) {
            const alias = "job" + ++index;
            expect((yield* starter.line(f.line(draw.id, alias)))._tag).toBe("accepted");
            yield* decisions(f.ledger, index);
            const { to } = (yield* rooms.local(f.room, alias))!;
            const shell = p.fabsh(way === "laptop" ? { remote: remote(link) } : f.options);
            const q = yield* run(shell.prompt(f.path));
            const source = action + " @" + alias;
            const yes = source + " --yes";
            const label = [way, action, asks].join(" ");
            if (asks) {
              const offer = yield* run(q.line(source));
              expect(offer, label).toMatchObject({ _tag: "confirmationRequired" });
              if (offer._tag !== "confirmationRequired" || !offer.question)
                return yield* Effect.die("no question");
              const answer = { source: yes, question: offer.question.id };
              expect((yield* run(q.submit(answer, delivery("yes" + alias))))._tag, label).toBe(
                "ending",
              );
            } else expect((yield* run(q.line(yes)))._tag, label).toBe("ending");
            yield* released(f.ledger, to.name);
          }
      // The limit is on: a message that is too large is refused at the same prompt.
      const q = yield* run(p.fabsh(f.options).prompt(f.path));
      expect(yield* run(q.line("@job1 check --commit " + "x".repeat(1_000)))).toMatchObject({
        fault: { code: "too-large" },
      });
    }).pipe(Effect.scoped),
  depth,
);
