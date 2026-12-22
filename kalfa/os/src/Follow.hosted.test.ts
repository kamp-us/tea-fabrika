import { expect, it } from "@effect/vitest";
import { RemoteLedger, Unreachable } from "@kalfa/ledger";
import { Journal, Process, Program } from "@kalfa/program";
import { RegisteredRunnerObject, startHosted } from "@kalfa/program/cloudflare";
import { JournalLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Redacted, Schema } from "effect";

import { picture, requests } from "./Follow.test-support.ts";
import { serveProject, state } from "./Hosted.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { installation } from "./Versions.ts";

const Named = Schema.Struct({ id: Process.Id });

it.effect.prop(
  "J9 a job still starting is followed after the hosted registry releases its name's earlier job late",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const seen: number[] = [];
      const program = Program.make("worker").pipe(
        Program.inputs(Schema.Int, (value) => Effect.sync(() => void seen.push(value))),
      );
      const f = yield* lab(draw, [program]);
      const facts = read(f.ledger, ProcessLedger.streamOf(f.name));

      // The hosted registry writes to the lab's ledger. A row of the type in `lost` is never saved.
      let lost = "";
      const calls = yield* serveProject(
        RemoteLedger.of({
          ...f.runner,
          append: (stream, key, entry, options) =>
            entry.type === lost
              ? Effect.fail(new Unreachable({ cause: Redacted.make("lost " + lost) }))
              : f.runner.append(stream, key, entry, options),
        }),
      );
      const installed = { program, version: version(1) };
      const Runner = RegisteredRunnerObject({
        programs: [installed],
        place: f.computer,
        ledger: () => ({ namespace: { getByName: () => calls }, name: "workspace" }),
      });
      const durable = new Map<string, ReturnType<typeof state>>();
      const runners = {
        getByName: (id: string) => {
          const ctx = durable.get(id) ?? state(id);
          durable.set(id, ctx);
          return new Runner(ctx, {});
        },
      };
      const alarm = (id: string) => Effect.promise(async () => runners.getByName(id).alarm());
      const start = (request: string) =>
        startHosted(
          { place: f.computer, runners },
          { ...installed, name: f.name, request, room: "public" },
        ).pipe(Effect.provideService(RemoteLedger, f.runner));

      const p = commands(
        f.runner,
        { project: f.project, place: f.computer },
        [f.guest],
        [program],
        f.root,
        undefined,
        undefined,
        installation([program], new Map([[program, installed.version]])).executable,
      );
      const ask = (request: typeof Program.FollowRequest.Type) =>
        Effect.map(f.run(p.follow(request)), picture);
      const room = (yield* (yield* f.browser()).open("/public")).read;

      const first = yield* start("first");
      if (first._tag !== "started" || !first.id) return yield* Effect.die("the first job started");
      const old = { id: first.id, name: f.name, room: "public", computer: f.computer };

      // Another life opens the old job's journal. The registry learns of it at the job's next input.
      const journal = yield* Journal.pipe(
        Effect.provide(JournalLedger.layer()),
        Effect.provideService(RemoteLedger, f.runner),
      );
      yield* journal.open(f.name + "#" + old.id);
      expect((yield* f.run(f.p.submit(old, f.local, draw.word)))._tag).toBe("accepted");
      lost = "released";
      yield* alarm(old.id);

      lost = "started";
      yield* Effect.flip(start("next"));
      lost = "";
      const claimed = (yield* facts).at(-1)!;
      expect(claimed.type).toBe("starting");
      const job = { name: f.name, id: Schema.decodeUnknownSync(Named)(claimed.body).id };
      expect(job.id).not.toBe(old.id);

      const steps = [{ id: job.id, activity: "starting" }];
      const early = requests(job, "early");
      const opened = yield* ask(early.open);
      expect(opened, "opened before the release").toMatchObject({ _tag: "opened", steps });

      yield* alarm(old.id);
      expect(
        (yield* facts).map(({ type, body }) => [type, Schema.is(Named)(body) ? body.id : body]),
        "every row on the name, each saved by the registry",
      ).toEqual([
        ["starting", old.id],
        ["started", old.id],
        ["taken_over", { _tag: "taken_over", pid: first.pid }],
        ["starting", job.id],
        ["released", old.id],
      ]);
      expect(yield* ask(requests(job, "now").open), "opened now").toMatchObject({
        _tag: "opened",
        steps,
      });
      expect(yield* ask(early.next(opened.through)), "the open follow's next page").toMatchObject({
        _tag: "updated",
        steps,
      });
      const { jobs } = yield* f.run(p.inspect({ read: room }));
      expect(
        jobs.filter(({ id }) => id === job.id),
        "the room's jobs",
      ).toMatchObject([{ state: "starting" }]);

      // The new job then starts as any other.
      yield* alarm(job.id);
      expect((yield* facts).at(-1)).toMatchObject({ type: "started", body: { id: job.id } });
      expect(yield* ask(requests(job, "running").open)).toMatchObject({
        _tag: "opened",
        steps: [{ id: job.id, activity: "idle" }],
      });
      expect(seen, "the old job lost its journal before it took the input").toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
