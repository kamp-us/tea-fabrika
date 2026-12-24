// D7's half that this package holds, and D14: a delivery through a real project host, over real Git. Only real Git follows a rename in a
// merge, and only `openWith` proves what an installer is given.
import { execFileSync } from "node:child_process";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import * as RealGit from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { Door } from "@kalfa/kernel";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, FileSystem, Layer, Result, Schema, Stream } from "effect";

import {
  depth,
  draws,
  gitSettings,
  landed,
  queued,
  reasonOf,
  review,
  robot,
  rule,
  waiting,
  world,
} from "./Deliveries.test-support.ts";
import { QueueHosts, SendDoor } from "./index.ts";
import { delivery, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, openWith, type QueueingHost } from "./node.ts";

/** A bare repository on disk whose `main` holds these files. */
const repository = Effect.fnUntraced(function* (files: Readonly<Record<string, string>>) {
  const bare = (yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped()) + "/repo.git";
  execFileSync("git", ["init", "--quiet", "--bare", bare]);
  const who = { NAME: "person", EMAIL: "person@local.invalid" };
  const env = Object.fromEntries(
    ["AUTHOR", "COMMITTER"].flatMap((role) =>
      Object.entries(who).map(([key, value]) => [`GIT_${role}_${key}`, value]),
    ),
  );
  const git = (args: readonly string[], input?: string) =>
    execFileSync("git", ["--git-dir", bare, ...args], {
      encoding: "utf8",
      env: { ...process.env, ...env },
      ...(input === undefined ? {} : { input }),
    }).trim();
  const index = Object.entries(files).map(([path, text]) => {
    const blob = git(["hash-object", "-w", "--stdin"], text);
    return `100644 ${blob}\t${path}\n`;
  });
  git(["update-index", "--add", "--index-info"], index.join(""));
  git(["update-ref", "refs/heads/main", git(["commit-tree", git(["write-tree"]), "-m", "seed"])]);
  const built = yield* Layer.build(RealGit.layer({ path: bare, settings: gitSettings }));
  return Context.get(built, Repository);
});
const text = Array.from({ length: 20 }, (_, n) => `step ${n}\n`).join("");

// Plant: judge the change's own paths alone.
it.effect.prop(
  "D14 a change to a file that the target moved into CI waits for a listed person, and sends nothing until then",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, yield* repository({ "drafts/x.yaml": text }));
      const root = (yield* w.headOf(w.main))!;
      const c1 = yield* w.commit([root], { "drafts/x.yaml": text + "mine\n" });
      const at = yield* w.site(undefined, c1);
      yield* w.push(
        w.main,
        yield* w.commit([root], { "drafts/x.yaml": undefined, ".github/x.yaml": text }),
      );
      yield* w.approve(at.change, c1, robot);
      const b = w.bindingOf(at);
      w.meet({});
      expect(yield* w.look(b)).toEqual(waiting(review));
      expect(w.sends()).toBe(0);
      yield* w.approve(at.change, c1);
      expect(yield* w.look(b)).toEqual(queued(c1));
      const m1 = (yield* w.merge)!;
      expect(yield* w.look(b)).toEqual(landed(m1));
      const [file] = yield* Effect.orDie(w.git.diff(root, m1)).pipe(
        Effect.map((changes) => changes.filter(({ path }) => path === ".github/x.yaml")),
      );
      expect(file).toBeDefined();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);

// Plants: give the installer's `queue` the ask in place of the saved message; leave `most` out.
it.effect.prop(
  "D7 an installer's `queue` follows one saved `ready` to its merge, and every look opens the project again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, yield* repository({ README: "read me\n" }));
      const file = yield* fileOf;
      const { name: title, version } = w.entry;
      const data = Schema.Struct({ commit: Schema.String }).annotate({ actions: [] });
      const declaration = Program.make("deliver", {
        args: {},
        inputs: { ready: data, observe: data },
        outputs: {},
        events: {},
        startup: { actions: [] },
        needs: [],
      });
      const none = () => Effect.void;
      const implementation = Program.implement(declaration, {
        inputs: { ready: none, observe: none },
      });
      const program = Result.getOrThrow(
        Program.bind({ declaration, implementation }, { name: title }),
      );
      let host: QueueingHost | undefined;
      const options = {
        file,
        computer: Computer.cases.project.make({ project: w.project, place: w.computer }),
        senders: [w.guest],
        programs: [program],
        versions: new Map([[program, version]]),
        messageBytes: 1000,
      } as const;
      const launch = openWith(options, (given) => {
        host = given;
        return Effect.succeed(Context.empty());
      });
      yield* Effect.scoped(launch);
      // The project's people, rooms and rights, without the processes of the world's own tests.
      yield* seed(file, {
        ...w.ledger,
        streams: (prefix) =>
          Stream.filter(w.ledger.streams(prefix), (each) => !each.startsWith("processes/")),
      });
      const { door, sendDoor } = yield* w.bind(options.senders);
      const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.provideService(Door, door),
          Effect.provideService(SendDoor, sendDoor),
          Effect.scoped,
        );
      const at = yield* w.site(
        Object.fromEntries(
          Array.from({ length: 30 }, (_, n) => [
            `.github/workflows/number-${n}.yaml`,
            "on: push\n",
          ]),
        ),
      );
      const name = Process.Name.make("lander");
      const message = { _tag: "ready", data: { commit: at.c1 } };
      const { id, first } = yield* run(
        Effect.gen(function* () {
          const p = yield* launch;
          const born = started(
            yield* p.start(
              { name, room: w.room, id: delivery("start") },
              { name, program, version },
            ),
          );
          const to = { name, id: born.id, room: w.room, computer: w.computer };
          const sent = yield* p.submit(to, delivery("ready"), message);
          if (sent._tag !== "accepted") return yield* Effect.die(sent);
          return { id: born.id, first: delivery(sent.entry) };
        }),
      );
      const look = (ask: unknown = message, saved: Schema.Json = message) =>
        run(
          Effect.gen(function* () {
            yield* launch;
            return yield* host!.queue(
              [title, version, first, saved],
              {
                entry: w.entry,
                repository: w.repository,
                relationships: [w.row],
                ci: [],
                within: () => Result.succeed(false),
              },
              ask,
            );
          }),
        ).pipe(
          Effect.provideService(ProcessLedger.Recipient, id),
          Effect.provideService(QueueHosts, w.hosts()),
        );
      w.meet({});
      expect(yield* look()).toEqual(waiting(review));
      // The rule covers no CI path now, so the look would name all thirty.
      yield* w.setRule({ checks: [], needs: [] });
      const long = yield* look();
      expect(JSON.stringify(long).length).toBeLessThan(600);
      expect(long).toMatchObject({ _tag: "waiting", more: expect.any(Number) });
      yield* w.setRule(rule);
      const observe = { ...message, _tag: "observe" };
      expect(yield* reasonOf(look(observe))).toBe("invalid");
      expect(yield* reasonOf(look(observe, observe))).toBe("invalid");
      yield* w.approve(at.change, at.c1);
      expect(yield* look()).toEqual(queued(at.c1));
      expect(w.sends()).toBe(1);
      const m1 = yield* w.merge;
      expect(yield* look()).toEqual(landed(m1));
      expect(yield* w.headOf(w.main)).toBe(m1);
      expect(w.sends()).toBe(1);
      expect(w.entries(at.change)).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  { ...depth, timeout: 60_000 },
);
