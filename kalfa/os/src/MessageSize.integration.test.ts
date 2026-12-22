// Z7, Z11 and Z15: the size limit on a real project file.
import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process, Program } from "@kalfa/program";
import { Arbitrary, Effect, FileSystem, Queue, Schema } from "effect";
import { vi } from "vitest";

import { SendDoor } from "./index.ts";
import {
  allowed,
  delivery,
  disk,
  fileOf,
  installation,
  isolated,
  seed,
  started,
  target,
} from "./node.test-support.ts";
import { Computer, connectProject, open, prepare } from "./node.ts";
import { history } from "./Posts.test-support.ts";
import { depth, fixture } from "./Tree.test-support.ts";

// Plant: check the size before the earlier receipt, and it is red on the exact resend.
it.live.prop(
  "Z7 a lower limit refuses new messages, leaves the file as it was, and still finds the receipt of a larger one it accepted before",
  {
    size: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 9_000 }))),
  },
  ({ size }) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const program = Program.make("checks").pipe(Program.inputs(Schema.String, () => Effect.void));
      const options = { ...installation(file, () => Effect.void), programs: [program] };
      const large = "x".repeat(size);
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const { id } = started(yield* p.start(target, { name: target.name, program }));
          const to = { name: target.name, id };
          yield* p.send(to, delivery("before"), large);
          return to;
        }),
      );
      // JSON adds two quotes, so this limit is one byte short of the message.
      const lower = { ...options, messageBytes: size + 1 };
      // An open writes rows of its own, so this reads only what a send can write.
      const sent = Effect.scoped(
        Effect.map(Effect.flatMap(disk(file), history), (rows) =>
          rows.filter(({ stream }) => /^(?:inbox\/|os\/(?!code$))/u.test(stream)),
        ),
      );
      const before = yield* sent;
      expect(before).toHaveLength(2);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(lower);
          yield* p.send(to, delivery("before"), large);
          const answer = yield* Effect.match(p.send(to, delivery("after"), large), {
            onFailure: ({ reason }): string => reason,
            onSuccess: () => "sent",
          });
          expect(answer).toBe("too-large");
        }),
      );
      expect(yield* sent).toEqual(before);
      yield* Effect.scoped(
        Effect.flatMap(open(lower), (p) => p.send(to, delivery("after"), large.slice(1))),
      );
    }).pipe(
      Effect.scoped,
      Effect.provideService(Door, allowed),
      Effect.provideService(SendDoor, isolated),
      Effect.provide(NodeServices.layer),
    ),
  depth,
);

// Plant: check the size when a receipt is read, and it is red.
it.live.prop(
  "Z11 a message saved before the limit was lowered still reaches its program when the file opens again, whole, and its receipt still reads",
  {
    size: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 9_000 }))),
  },
  ({ size }) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const taken = yield* Queue.unbounded<string>();
      let cut = true;
      const program = Program.make("checks").pipe(
        Program.inputs(Schema.String, function* (message) {
          yield* Queue.offer(taken, message);
          if (cut) yield* Effect.never;
        }),
      );
      const options = { ...installation(file, () => Effect.void), programs: [program] };
      const large = "x".repeat(size);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const { id } = started(yield* p.start(target, { name: target.name, program }));
          yield* p.send({ name: target.name, id }, delivery("before"), large);
          expect(yield* Queue.take(taken)).toBe(large);
        }),
      );
      cut = false;
      // The first open replays the step that was cut, and the second replays its saved end.
      for (const again of [true, false])
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* open({ ...options, messageBytes: 100 });
            if (again) expect(yield* Queue.take(taken)).toBe(large);
            expect(yield* p.find()).toMatchObject([{ decision: { _tag: "accepted" } }]);
          }),
        );
    }).pipe(
      Effect.scoped,
      Effect.provideService(Door, allowed),
      Effect.provideService(SendDoor, isolated),
      Effect.provide(NodeServices.layer),
    ),
  depth,
);

const scratch = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* fs.makeTempDirectoryScoped();
  return yield* Effect.promise(() => realpath(path));
});

// Plants: lose the limit on its way from the settings file, or from the installation to the project's posts, its prompt, its connection or its queue.
it.live(
  "Z15 scenario: the limit of the settings file and of an installation holds on every way in, on the project and through a real connection",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const original = dns.lookup;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
            if (host !== "mini.local" && host !== "127.0.0.1")
              throw new Error("unexpected network");
            Reflect.apply(original, dns, ["127.0.0.1", ...args]);
          }),
        ),
        (spy) => Effect.sync(() => spy.mockRestore()),
      );
      const home = yield* scratch;
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubEnv("KALFA_HOME", home)),
        () => Effect.sync(() => vi.unstubAllEnvs()),
      );
      const reasonOf = <A, E extends { readonly reason: string }, R>(
        effect: Effect.Effect<A, E, R>,
      ) =>
        Effect.match(effect, {
          onFailure: ({ reason }): string => reason,
          onSuccess: () => "sent",
        });

      const f = yield* fixture({ id: 519, word: 710, order: false });
      const file = yield* fileOf;
      const project = {
        computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
        file,
        authorityHome: yield* scratch,
        senders: [f.host],
        programs: [],
      } as const;
      yield* Effect.scoped(open(project));
      yield* seed(file, f.ledger);
      const a = yield* scratch;
      const prepared = yield* prepare(f.project, f.member, f.other, a);
      const p = yield* open({ ...project, messageBytes: 2_000 });
      const door = SendDoor.bound(f.project, f.computer, [f.host]);
      const words = "x".repeat(3_000);

      // The project's own prompt, posts and queue.
      const prompt = yield* p
        .fabsh({})
        .prompt("/public")
        .pipe(Effect.provideService(SendDoor, door));
      for (const line of ["#" + words, "@after check --commit " + words])
        expect(
          yield* prompt.line(line).pipe(Effect.provideService(SendDoor, door)),
          line.slice(0, 6),
        ).toMatchObject({
          fault: {
            code: "too-large",
            explanation: expect.stringContaining("The limit is 2 KB."),
          },
        });
      const posts = p.posts!;
      const room = yield* posts.open("/public").pipe(Effect.provideService(SendDoor, door));
      expect(
        yield* reasonOf(
          posts.submit(room, delivery("post"), words).pipe(Effect.provideService(SendDoor, door)),
        ),
      ).toBe("too-large");
      const gateway = p.gateway!;
      const binding = yield* gateway.register(prepared);
      const owner = { _tag: "personal", ...binding } as const;
      const to = {
        room: "public",
        name: Process.Name.make("checks"),
        computer: Process.Place.make("personal"),
        id: Process.Id.make(crypto.randomUUID()),
      };
      const calls = p.calls!;
      expect(
        yield* reasonOf(
          calls
            .send(owner, { to, local: delivery("queued"), message: words })
            .pipe(Effect.provideService(SendDoor, calls.door)),
        ),
      ).toBe("too-large");

      // A computer whose own settings let more through meets the project's limit.
      const input = JSON.stringify(
        yield* gateway.setup({
          name: "size",
          hostname: "mini.local",
          bind: "127.0.0.1",
          port: 0,
        }),
      );
      const near = words.slice(0, 1_500);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const remote = yield* connectProject(input, a);
          const read = yield* remote.posts.open("/public");
          expect(yield* reasonOf(remote.posts.submit(read, delivery("far"), words))).toBe(
            "invalid",
          );
          expect(yield* reasonOf(remote.posts.submit(read, delivery("near"), near))).toBe("sent");
        }),
      );

      // Its own settings file can hold less than the project does.
      yield* fs.writeFileString(join(home, "kalfa.toml"), "[project]\nmessage-bytes = 1000\n");
      const { posts: smaller } = yield* connectProject(undefined, a);
      const read = yield* smaller.open("/public");
      expect(yield* reasonOf(smaller.submit(read, delivery("less"), near))).toBe("too-large");
      expect(yield* reasonOf(smaller.submit(read, delivery("less"), "less"))).toBe("sent");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
