// F1 and F2 over real files: a starting commit outlives a restart, and a real project finds the job behind a step's saved request.
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as ci from "@kalfa/fabrika/ci";
import { Repository } from "@kalfa/git/Repository";
import { AgentId, AgentName, Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { BranchHosts, type ControlAuthority, Script, SendDoor, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, FileSystem, Layer, Option, Result, Schema } from "effect";
import { Digest } from "effect/crypto";

import { computer, database, mounted, place, project, read } from "./CI.test-support.ts";
import { sources, target } from "./SessionFiles.test-support.ts";
import { memory } from "./Tracker.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

const live = Layer.merge(NodeServices.layer, Digest.layerWebCrypto);
const folder = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped());

it.live("F1 a job started again after a restart keeps its starting commit", () =>
  Effect.gen(function* () {
    const file = join(yield* folder, "project.db");
    const source = yield* sources;
    const job = Process.Id.make(crypto.randomUUID());
    /** One life of the project: a guard of its own, over the same file. */
    const pinned = Effect.scoped(
      Effect.gen(function* () {
        const host = tracker();
        const layer = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)), undefined, [
          TicketAdmission,
        ]).pipe(Layer.provide(Layer.succeed(TicketAdmission, host.admission)));
        const files = host.files({ project, jobOf: () => Effect.die("nobody asks") });
        return yield* files
          .pin(job, target)
          .pipe(
            Effect.provideService(BranchHosts, source.branches),
            Effect.provideService(Ledger, yield* Ledger.pipe(Effect.provide(layer))),
          );
      }),
    );
    yield* source.move(source.commits[0]);
    expect(yield* pinned).toBe(source.commits[0]);
    yield* source.move(source.commits[1]);
    expect(yield* pinned).toBe(source.commits[0]);
  }).pipe(Effect.scoped, Effect.provide(live)),
);

const version = ProgramVersion.make("c".repeat(64));
const Told = Schema.Struct({ job: Process.Id });
const authority: ControlAuthority = {
  verify: () => Result.fail("denied"),
  policy: () => ({ project: "allow" }),
};

// Plants: answer with the step's own id; believe a request that this step was not sent.
it.live(
  "F2 a step inside a script asks for the outermost job, the same one its paid turn is counted for",
  () =>
    Effect.gen(function* () {
      const file = join(yield* folder, "project.db");
      const pack = yield* assemble("fabrika", [
        { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
        {
          path: "outer.fab",
          bytes: new TextEncoder().encode(
            [
              "from . use ci\n",
              "inputs check inner.check\n",
              "ci as inner\n",
              ...["passed", "failed", "canceled", "unchecked"].map(
                (event) => `@inner: ${event} -> ${event}`,
              ),
              "",
            ].join("\n"),
          ),
        },
      ]);
      const { caller } = yield* Effect.scoped(mounted(file, pack, true));
      let trusted: Node.PayingHost | undefined;
      /** The project's tree, over the file until the runner has it open and through the runner after that. */
      const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
        Effect.scoped(
          Effect.gen(function* () {
            const ledger = trusted
              ? Layer.succeed(Ledger, trusted.ledger)
              : Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
            const layer = Tree.layer({ project, computer: place, senders: [caller] });
            const built = yield* Effect.orDie(Layer.build(layer.pipe(Layer.provide(ledger))));
            return yield* use(Context.get(built, Tree));
          }),
        );
      const tree = Tree.of({
        open: (...args) => reading((at) => at.open(...args)),
        resume: (...args) => reading((at) => at.resume(...args)),
        check: (...args) => reading((at) => at.check(...args)),
      });
      const plan = yield* Script.prepare(pack, "/packs/fabrika", "outer").pipe(
        Effect.provideService(Tree, tree),
      );
      const { name: named } = yield* pack
        .inspect("/packs/fabrika", "ci")
        .pipe(Effect.flatMap(pack.resolve), Effect.provideService(Tree, tree));
      // The rows of a session go to a Ledger with the guard. No installed project has it yet (ticket 4206).
      const store = yield* memory;
      const source = yield* sources;
      const agent = Sender.cases.agent.make({
        id: AgentId.make("scout"),
        name: AgentName.make("scout"),
        actsFor: caller.actsFor,
      });
      const told: unknown[] = [];
      const runner = yield* Node.openWith(
        {
          file,
          computer,
          programs: plan.programs,
          versions: plan.versions,
          senders: [caller],
          authority,
        },
        (host) => {
          trusted = host;
          const turns = host.turns({
            current: () => Result.succeed({ reservation: null, about: "brief", same: true }),
            budget: () => Result.succeed(1),
          });
          const files = store.host.files({ project, jobOf: host.jobOf });
          return Effect.succeed(
            Context.make(ci.Observe, { contract: ci.observe, call: () => Effect.void }).pipe(
              Context.add(Tree, tree),
              Context.add(ci.Check, {
                contract: ci.check,
                call: ({ commit, id }) =>
                  Effect.gen(function* () {
                    const request = (local = id): Parameters<typeof host.jobOf>[0] => [
                      named,
                      version,
                      local,
                      { _tag: "check", data: { commit } },
                    ];
                    const own = yield* ProcessLedger.Recipient;
                    const origin = {
                      start: Process.Id.make(crypto.randomUUID()),
                      // The session's own name for its job is the step's id, which is not the outermost job.
                      work: {
                        starter: caller.actsFor,
                        room: "public",
                        agent: agent.id,
                        role: "planner",
                        job: String(own),
                      },
                      caller: "signed",
                    };
                    const ask = (local?: typeof id) =>
                      files
                        .ask(
                          request(local),
                          origin,
                          { _tag: "prompt", text: "work" },
                          { commit: source.commits[0], edits: false, roleBrief: null },
                          () => Effect.succeed({ reference: crypto.randomUUID() }),
                        )
                        .pipe(
                          Effect.provideService(Ledger, store.ledger),
                          Effect.provideService(Repository, source.git),
                          Effect.provide(Digest.layerWebCrypto),
                        );
                    const forged = yield* Effect.flip(ask(Program.DeliveryId.make("other")));
                    const { reference } = yield* ask();
                    yield* turns.ask(request(), {
                      reference,
                      agent,
                      work: "work",
                      reservation: 1,
                      about: "brief",
                    });
                    const row = yield* files
                      .of(origin)
                      .pipe(
                        Effect.provideService(Ledger, store.ledger),
                        Effect.provide(Digest.layerWebCrypto),
                      );
                    told.push({ own, forged: forged._tag, job: Option.getOrThrow(row).job });
                  }).pipe(
                    Effect.catchCause((cause) => Effect.sync(() => told.push(cause))),
                    Effect.asVoid,
                  ),
              }),
            ),
          );
        },
      ).pipe(Effect.provideService(Tree, tree));
      const type = <A, E, R>(run: Effect.Effect<A, E, R>) =>
        run.pipe(
          Effect.provideService(SendDoor, SendDoor.bound(project, place, [caller])),
          Effect.provideService(Tree, tree),
        );
      const prompt = yield* type(
        runner
          .fabsh({
            packs: new Map([["fabrika", pack]]),
            script: () => Effect.succeed(plan.declaration),
          })
          .prompt("/public"),
      );
      expect(yield* type(prompt.line("from /packs/fabrika use outer"))).toMatchObject({
        _tag: "local",
      });
      const line = yield* type(prompt.line("outer as job"));
      if (line._tag !== "accepted") return yield* Effect.die(line);
      const sent = (yield* type(runner.find())).find(
        ({ decision }) => decision._tag === "accepted" && decision.entry === line.entry,
      )!;
      const until = <A, E, R>(look: Effect.Effect<A | undefined, E, R>) =>
        Effect.repeat(
          Effect.tap(look, () => Effect.sleep("10 millis")),
          {
            until: (found) => found !== undefined,
          },
        ).pipe(
          Effect.timeout("12 seconds"),
          Effect.map((found) => found!),
        );
      const { result } = yield* until(type(runner.step(sent.send)));
      if (result._tag !== "started") return yield* Effect.die(result);
      const message = { _tag: "check", data: { commit: source.commits[0] } };
      expect(
        yield* type(runner.submit(result.to, Program.DeliveryId.make("go"), message)),
      ).toMatchObject({ _tag: "accepted" });
      const [first] = yield* until(Effect.sync(() => (told.length ? told : undefined)));
      const job = result.to.id;
      expect(first).toMatchObject({ job, forged: "TicketFailure" });
      expect(first).not.toMatchObject({ own: job });
      const asked = yield* read(trusted!.ledger, "os/turns");
      expect(asked.map(({ body }) => Schema.decodeUnknownSync(Told)(body).job)).toEqual([job]);
    }).pipe(Effect.scoped, Effect.provide(live)),
  60_000,
);
