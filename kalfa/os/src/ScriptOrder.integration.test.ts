import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { EntryId, type Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { blank } from "./Bindings.test-support.ts";
import { wire } from "./Defaults.test-support.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, disk, fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { build, native, root, script, version } from "./Pack.test-support.ts";
import { mailOf, setup } from "./RoomFlow.test-support.ts";
import {
  message,
  observeOn,
  packOf,
  published,
  review,
  saves,
  send,
  stream,
} from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { openStartup, prepareStartup, StartupHost } from "./startup.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "O8 installed fabsh recovers original sends and skips only canceled reviews on SQLite",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { pack, ordinary, reviews, received } = yield* packOf([send, review, send]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, tree),
      );
      const file = yield* fileOf;
      const options = { ...f.installed, file, programs: plan.programs, versions: plan.versions };
      let ledger: Ledger["Service"];
      const host = openWith(options, (active) => {
        ledger = active.ledger;
        return Effect.context<Tree>();
      }).pipe(Effect.provideService(Tree, tree));
      yield* Effect.scoped(host);
      yield* seed(file, f.ledger);
      const first = "c" + draw.id,
        next = "n" + draw.word;
      const tick = TestClock.adjust(
        Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck,
      );
      const original = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* host;
          const observe = observeOn(ledger!);
          const prompt = yield* p
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: () => Effect.succeed(plan.declaration),
            })
            .prompt(f.path);
          status(yield* prompt.line("from /packs/sample use task"), "local");
          status(yield* prompt.line("task as after", f.key), "accepted");
          const [request] = yield* p.find();
          const decision = yield* observe("os/steps", p.step(request!.send), (v) => !!v);
          if (decision?.result._tag !== "started") return yield* Effect.die("missing script");
          const to = decision.result.to;
          const children = yield* Effect.forEach(plan.children, (_, slot) =>
            Effect.gen(function* () {
              const name = Script.childName(to.id, slot);
              const worker = Option.getOrThrow(
                yield* observe(ProcessLedger.streamOf(name), p.whereis(name), Option.isSome),
              );
              return { name, id: worker.id! };
            }),
          );

          const publish = Effect.fnUntraced(function* (
            slot: number,
            key: string,
            value: string,
            count: number,
          ) {
            const call = message(slot === 0 ? "report" : "cancel", value);
            expect((yield* p.submit(to, delivery(key), call))._tag).toBe("accepted");
            const journal = stream(children[slot]!);
            // Do not spend the only clock advance while the publication still awaits application.
            yield* observe(
              journal,
              read(ledger!, journal),
              (rows) => published(rows).length === count,
            );
          });
          yield* publish(0, "first", first, 1);
          yield* tick;
          yield* received(2, 1);
          expect(ordinary).toEqual([first, first]);
          expect(reviews).toEqual([first]);
          yield* publish(0, "next", next, 2);
          yield* publish(1, "cancel", next, 1);
          return { to, children };
        }).pipe(Effect.provideService(SendDoor, sendDoor), Effect.provideService(Tree, tree)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* host;
          for (const { name, id } of original.children)
            expect(Option.getOrThrow(yield* p.whereis(name)).id).toBe(id);
          expect(
            (yield* p.submit(original.to, delivery("next"), message("report", next)))._tag,
          ).toBe("accepted");
          yield* tick;

          const life = ProcessLedger.streamOf(original.to.name);
          yield* observeOn(ledger!)(life, read(ledger!, life), (rows) =>
            rows.some((r) => r.type === "released"),
          );
          const sink = original.children[2]!;
          const sent = (yield* read(ledger!, "inbox/" + sink.name)).map(mailOf);
          expect(sent.map((m) => m.to.id)).toEqual(Array(4).fill(sink.id));
          expect(sent.map((m) => m.message)).toEqual(
            [first, first, next, next].map((commit) => ({ _tag: "check", data: { commit } })),
          );
          expect(new Set(sent.map((m) => m.send.local)).size).toBe(4);
          expect(reviews).toEqual([first]);
          expect(yield* read(ledger!, "inbox/" + original.children[3]!.name)).toHaveLength(2);
        }).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor)),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

it.effect.prop(
  "F8 installed fabsh keeps a waiting question and its spent cap on SQLite",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const count = 1 + (draw.id % 2);
      const { pack, received, ordinary } = yield* packOf(
        [`${send} max ${count} per @right: fresh then -> ? -> @sink.check`],
        undefined,
        false,
      );
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, tree),
      );
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const open = (senders: Parameters<typeof openWith>[0]["senders"] = f.chain) =>
        openWith(
          { ...f.installed, senders, file, programs: plan.programs, versions: plan.versions },
          (active) => {
            ledger = active.ledger;
            return Effect.context<Tree>();
          },
        ).pipe(Effect.provideService(Tree, tree));
      const host = open();
      yield* Effect.scoped(host);
      yield* seed(file, f.ledger);
      const tick = TestClock.adjust(
        Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck,
      );
      const value = "c" + draw.word;
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* host;
          const observe = observeOn(ledger!);
          const prompt = yield* p
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: () => Effect.succeed(plan.declaration),
            })
            .prompt(f.path);
          status(yield* prompt.line("from /packs/sample use task"), "local");
          status(yield* prompt.line("task as job", f.key), "accepted");
          const [request] = yield* p.find();
          const answer = yield* observe("os/steps", p.step(request!.send), Boolean);
          if (answer?.result._tag !== "started") return yield* Effect.die("missing script");
          const to = answer.result.to;
          const child = Effect.fnUntraced(function* (slot: number) {
            const name = Script.childName(to.id, slot);
            const worker = Option.getOrThrow(
              yield* observe(ProcessLedger.streamOf(name), p.whereis(name), Option.isSome),
            );
            return { name, id: worker.id! };
          });
          const left = yield* child(0),
            right = yield* child(1),
            sink = yield* child(2);
          expect(
            (yield* p.submit(to, delivery("burst"), message("report", value, count + 1)))._tag,
          ).toBe("accepted");
          yield* observe(
            stream(left),
            read(ledger!, stream(left)),
            (rows) => published(rows).length === 1,
          );
          yield* tick;
          yield* received(count);
          // The last mapped send precedes the question. Observe the applied
          // decision for that next index before closing the file.
          const history = yield* observe(stream(to), read(ledger!, stream(to)), (rows) =>
            saves(rows).some(
              ({ applied, state }) => applied && state.choice?.trigger.index === count,
            ),
          );
          const latest = saves(history).at(-1)!.state;
          expect(latest.counts).toEqual([{ line: 0, remaining: 0 }]);
          expect(latest.questions).toMatchObject([
            {
              owner: to.id,
              recipient: sink.id,
              input: "check",
              publicInputs: ["timeout"],
              line: 0,
              branch: "otherwise",
              trigger: { index: count, source: left.id },
            },
          ]);
          return { to, left, right, questions: latest.questions };
        }).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* host;
          const { to, left, right, questions } = first;
          const call = Effect.fnUntraced(function* (
            key: string,
            type: string,
            source: typeof left,
            n: number,
          ) {
            expect((yield* p.submit(to, delivery(key), message(type, value)))._tag).toBe(
              "accepted",
            );
            const journal = stream(source);
            yield* observeOn(ledger!)(
              journal,
              read(ledger!, journal),
              (rows) => published(rows).length === n,
            );
            yield* tick;
            const history = yield* observeOn(ledger!)(
              stream(to),
              read(ledger!, stream(to)),
              (rows) => {
                const turns = new Set(
                  saves(rows).flatMap(({ applied, state }) =>
                    applied && state.choice?.trigger.source === source.id
                      ? [state.choice.trigger.turn]
                      : [],
                  ),
                );
                return turns.size === n;
              },
            );
            return saves(history);
          });
          expect((yield* call("miss", "unrelated", left, 2)).at(-1)?.state).toMatchObject({
            questions,
            counts: [{ line: 0, remaining: 0 }],
          });
          yield* call("again", "refill", right, 1);
          yield* call("again", "refill", right, 1);
          const rows = yield* call("next", "report", left, 3);
          const refills = rows
            .flatMap((r) => r.state.choice?.branches ?? [])
            .filter((b) => b.branch === "refill");
          expect(refills).toEqual([
            { branch: "refill", reason: "refill", line: 0, before: 0, after: count },
          ]);
          expect(rows.at(-1)?.state).toMatchObject({
            questions,
            counts: [{ line: 0, remaining: count - 1 }],
            held: [{ message: { _tag: "check", data: { commit: value } } }],
          });
          // The question takes only its saved answer, so a typed line is set aside and the question stays open.
          const typed = { _tag: "timeout", data: { commit: "typed" } };
          expect((yield* p.submit(to, delivery("typed"), typed))._tag).toBe("accepted");
          yield* call("still", "unrelated", left, 4);
          expect(ordinary).toEqual(Array(count).fill(value));
        }).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor)),
      );
      // A person opens the same file later. An agent stands in the chain above, so it could not answer.
      const person = yield* f.bind([f.host]);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open([f.host]);
          const prompt = yield* p
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: () => Effect.succeed(plan.declaration),
            })
            .prompt(f.path);
          const line = "@job timeout --commit answer";
          const asked = yield* prompt.line(line);
          if (asked._tag !== "confirmationRequired" || !asked.question)
            return yield* Effect.die("not asked: " + JSON.stringify(asked));
          expect(asked.question.details).toContain(
            "Then sink also gets 1 held message: left passed.",
          );
          const answer = { source: line, question: asked.question.id, kind: "script" } as const;
          status(yield* prompt.submit(answer), "accepted");
          yield* received(count + 2);
          expect(ordinary).toEqual([...Array(count).fill(value), "answer", value]);
          const journal = stream(first.to);
          const rows = yield* observeOn(ledger!)(journal, read(ledger!, journal), (rows) => {
            const last = saves(rows).at(-1)!;
            return !!last.applied && !last.state.questions?.length;
          });
          expect(saves(rows).at(-1)?.state).toMatchObject({
            questions: [],
            counts: [{ line: 0, remaining: count - 1 }],
            held: [],
          });
        }).pipe(
          Effect.provideService(Tree, person.tree),
          Effect.provideService(SendDoor, person.sendDoor),
        ),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Ticket 3831. A stand-in ledger cannot show that the row survives a real file.
it.effect.prop(
  "D4 installed fabsh gives a job the default it saved, though the project accepts another one while the host is closed, on SQLite",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const config = Program.make("config", {
        ...blank,
        provides: [
          {
            operation: "maxAge",
            version: "1",
            input: Schema.Struct({}),
            answer: Schema.Duration,
            events: {},
          },
        ],
      });
      const step = Program.make("build", {
        ...blank,
        args: { age: Schema.Duration },
        inputs: { go: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
      });
      const of = version(2);
      const pack = yield* build([
        native(
          "config",
          {
            declaration: config,
            implementation: Program.implement(config, { inputs: {} }),
          },
          of,
        ),
        native("build", {
          declaration: step,
          implementation: Program.implement(step, { inputs: { go: () => Effect.void } }),
        }),
        script(
          "land",
          "use @config\nfrom . use build\ninputs go b.go\nargs --age = @config.maxAge\nbuild --age $age as b",
        ),
        script("catalog", "from . use land, config"),
      ]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const registration = root + "/config";
      const actor = { declaration: config, registration, version: of, room: "public" };
      const plan = yield* Script.prepare(pack, root, "catalog", new Map([["config", actor]])).pipe(
        Effect.provideService(Tree, tree),
      );
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const host = openWith(
        { ...f.installed, file, programs: plan.programs, versions: plan.versions },
        (active) => {
          ledger = active.ledger;
          return Effect.context<Tree>();
        },
      ).pipe(Effect.provideService(Tree, tree));
      const session = <A, E, R>(work: Effect.Effect<A, E, R>) =>
        Effect.scoped(work).pipe(
          Effect.provideService(Tree, tree),
          Effect.provideService(SendDoor, sendDoor),
        );
      yield* session(host);
      yield* seed(file, f.ledger);
      /** Accept these answers on the file itself, while no host has it open. */
      const accept = (request: string, seconds: number) =>
        Effect.gen(function* () {
          const startup = yield* openStartup.pipe(
            Effect.provideService(StartupHost, {
              computer: { _tag: "project", project: f.project, place: f.computer },
              root: f.root,
              ledger: yield* disk(file),
              installation: yield* prepareStartup({
                packs: [],
                changes: [],
                direct: [],
                restart: ProcessLedger.restartAfter([]),
              }),
              registry: () => Effect.succeed({} as never),
              contracts: new Map(),
              available: () => true,
              authorize: () => true,
              grants: () => true,
              supply: () => undefined,
            }),
          );
          yield* startup.deploy({
            request: EntryId.make(request),
            deploy: request,
            source: "",
            answers: [
              {
                program: registration,
                operation: "maxAge",
                version: of,
                answer: wire(seconds),
                source: "project file",
              },
            ],
          });
        }).pipe(Effect.scoped);
      const [first, later] = [1 + draw.id, 2 + draw.id + draw.word];
      yield* accept("one", first);
      const saved = Effect.suspend(() => read(ledger!, "os/defaults"));
      const job = yield* session(
        Effect.gen(function* () {
          const p = yield* host;
          const prompt = yield* p
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: ({ name }) =>
                Effect.succeed(plan.imports.get(root + "/" + name)!.declaration),
            })
            .prompt(f.path);
          status(yield* prompt.line("from /packs/sample use land, config"), "local");
          status(yield* prompt.line("config as config", delivery("config")), "accepted");
          const steps = Effect.suspend(() => read(ledger!, "os/steps"));
          yield* observeOn(ledger!)("os/steps", steps, (rows) => rows.length > 0);
          status(yield* prompt.line("land with { config: @config } as job", f.key), "accepted");
          yield* observeOn(ledger!)("os/defaults", saved, (rows) => rows.length > 0);
          const [row] = yield* saved;
          return (row!.body as { request: { from: { id: string } } }).request.from.id;
        }),
      );
      yield* accept("two", later);
      yield* session(
        Effect.gen(function* () {
          yield* host;
          const stream = ProcessLedger.streamOf(
            Script.childName(job as Parameters<typeof Script.childName>[0], 0),
          );
          const rows = yield* observeOn(ledger!)(stream, read(ledger!, stream), (all) =>
            all.some(({ type }) => type === "started"),
          );
          expect(
            rows.filter(({ type }) => type === "starting").map(({ body }) => body),
          ).toMatchObject([{ args: { age: wire(first) } }]);
          expect((yield* saved).map(({ body }) => body)).toMatchObject([
            { answer: wire(first), activation: "one" },
          ]);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
