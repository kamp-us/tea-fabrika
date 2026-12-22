// Z7, Z11, Z15 and Z16: the size limit on a real project file.
import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process, Program } from "@kalfa/program";
import { Arbitrary, ConfigProvider, Effect, FileSystem, Queue, Schema } from "effect";
import { vi } from "vitest";

import { SendDoor } from "./index.ts";
import { dispatch, host, receiver } from "./MiniReceiver.ts";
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
import { Owner } from "./RoutingLedger.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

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
      // An open and a taken message write rows of their own, so this reads only what a send can write.
      const sent = Effect.scoped(
        Effect.map(Effect.flatMap(disk(file), history), (rows) =>
          rows.filter(({ stream }) => /^(?:inbox\/|os\/(?!(?:code|lives|takes)$))/u.test(stream)),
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
    ...draws,
    size: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 9_000 }))),
  },
  ({ size, ...draw }) =>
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
      // Its receipt is read with what its job still owes, so the project has a history and a member.
      const f = yield* fixture(draw);
      const options = {
        file,
        programs: [program],
        senders: [f.guest],
        computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
      } as const;
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(options.senders);
      const large = "x".repeat(size);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          const { id } = started(
            yield* p
              .start({ ...target, room: "public" }, { name: target.name, program })
              .pipe(Effect.provideService(Door, door)),
          );
          yield* p
            .send({ name: target.name, id }, delivery("before"), large)
            .pipe(Effect.provideService(SendDoor, sendDoor));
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
            expect(yield* p.find().pipe(Effect.provideService(SendDoor, sendDoor))).toMatchObject([
              { decision: { _tag: "accepted" } },
            ]);
          }),
        );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

const scratch = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* fs.makeTempDirectoryScoped();
  return yield* Effect.promise(() => realpath(path));
});

/** Sends `mini.local` to this machine. */
const loopback = Effect.acquireRelease(
  Effect.sync(() => {
    const original = dns.lookup;
    return vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
      if (host !== "mini.local" && host !== "127.0.0.1") throw new Error("unexpected network");
      Reflect.apply(original, dns, ["127.0.0.1", ...args]);
    });
  }),
  (spy) => Effect.sync(() => spy.mockRestore()),
);
/** Runs a law with a settings folder of its own. The default provider keeps the environment it first saw. */
const withSettings = <A, E, R>(law: (home: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    yield* loopback;
    const home = yield* scratch;
    const env = { ...process.env, KALFA_HOME: home };
    return yield* law(home).pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
const reasonOf = <A, E extends { readonly reason: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.match(effect, {
    onFailure: ({ reason }): string => reason,
    onSuccess: () => "sent",
  });

// Plants: lose the limit on its way from the settings file, or from the installation to the project's posts, its prompt, its connection or its queue.
it.live(
  "Z15 scenario: the limit of the settings file and of an installation holds on every way in, on the project and through a real connection",
  () =>
    withSettings(
      Effect.fnUntraced(function* (home) {
        const fs = yield* FileSystem.FileSystem;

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
      }),
    ),
);

// Plants: drop the setting where the mini opens its project, or where a laptop opens its receiver.
it.live(
  "Z16 scenario: the mini and a laptop's receiver each hold the limit of their own settings file",
  () =>
    withSettings(
      Effect.fnUntraced(function* (home) {
        const fs = yield* FileSystem.FileSystem;
        const limit = (bytes: number) =>
          fs.writeFileString(
            join(home, "kalfa.toml"),
            "[project]\nmessage-bytes = " + bytes + "\n",
          );
        const f = yield* fixture({ id: 520, word: 711, order: false });
        const mini = yield* scratch;
        const laptop = yield* scratch;
        const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
        yield* Effect.scoped(host(computer, f.host, mini));
        yield* seed(join(mini, "history.db"), f.ledger);
        const prepared = yield* prepare(f.project, f.member, f.other, laptop);
        const words = "x".repeat(1_500);

        yield* limit(1_000);
        const { gateway } = yield* host(computer, f.host, mini);
        const binding = yield* gateway.register(prepared);
        const input = JSON.stringify(
          yield* gateway.setup({
            name: "size",
            hostname: "mini.local",
            bind: "127.0.0.1",
            port: 0,
          }),
        );
        yield* limit(5_000);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { posts } = yield* connectProject(input, laptop);
            const read = yield* posts.open("/public");
            expect(yield* reasonOf(posts.submit(read, delivery("far"), words))).toBe("invalid");
            expect(yield* reasonOf(posts.submit(read, delivery("near"), "near"))).toBe("sent");
          }),
        );

        yield* limit(1_000);
        const { calls, self } = yield* receiver(join(laptop, "history.db"), prepared, binding);
        const owner = Owner.cases.personal.make(binding);
        const send = (local: string, message: string) =>
          reasonOf(
            dispatch(calls, owner, self.to, delivery(local), message).pipe(
              Effect.provideService(SendDoor, calls.door),
            ),
          );
        expect(yield* send("large", words)).toBe("too-large");
        expect(yield* send("fits", "fits")).toBe("sent");
      }),
    ),
);
