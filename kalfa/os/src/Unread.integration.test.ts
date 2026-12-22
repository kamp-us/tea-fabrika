import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { type AddressInfo, connect, createServer, type Socket } from "node:net";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process } from "@kalfa/program";
import {
  type Cause,
  Effect,
  Fiber,
  FileSystem,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { vi } from "vitest";

import os from "../package.json" with { type: "json" };
import { delivery, fileOf, seed, started } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { join as joinRoom } from "./Posts.test-support.ts";
import { issue, place } from "./Routing.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

// One project and one laptop, each with its own disk home, reached only over loopback.
const installed = Effect.fnUntraced(function* (draw: Parameters<typeof fixture>[0]) {
  const entry = os.publishConfig.exports["./node"].default;
  const node: typeof import("./node.ts") = createRequire(import.meta.url)(
    join(import.meta.dirname, "..", entry),
  );
  const { open, Computer, prepare, connectProject } = node;
  const fs = yield* FileSystem.FileSystem;
  const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
    Effect.promise(() => realpath(path)),
  );
  const home = yield* scratch;
  const peerHome = yield* scratch;
  const original = dns.lookup;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
        if (host !== "mini.local" && host !== "127.0.0.1") throw new Error("unexpected network");
        Reflect.apply(original, dns, ["127.0.0.1", ...args]);
      }),
    ),
    (spy) => Effect.sync(() => spy.mockRestore()),
  );
  const f = yield* fixture(draw);
  const file = yield* fileOf;
  const room = "public";
  const name = Process.Name.make("mine");
  // Use the same Node program registry as the published entry.
  const { Program }: typeof import("@kalfa/program") = createRequire(import.meta.url)(
    "@kalfa/program",
  );
  const declaration = Program.make("receiver", {
    args: {},
    inputs: { mention: Schema.Struct({ room: Schema.String }).annotate({ actions: [] }) },
    outputs: {},
    events: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: { mention: () => Effect.void },
  });
  const registration = "/bin/receiver";
  const program = Result.getOrThrow(
    Program.bind({ declaration, implementation }, { name: registration }),
  );
  const release = version(187);
  let actor: typeof Process.Id.Type | undefined;
  const project = open({
    computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
    file,
    authorityHome: yield* scratch,
    senders: [f.host],
    programs: [program],
    versions: new Map([[program, release]]),
    mentionTargets: [
      { name, room, program, scope: { _tag: "personal", human: f.owner, requires: [] } },
    ],
    shell: {
      top: (alias) =>
        actor && alias === name
          ? {
              to: { name, room, id: actor, computer: f.computer },
              registration,
              version: release,
              declaration,
            }
          : undefined,
    },
  });
  yield* Effect.scoped(project);
  yield* seed(file, f.ledger);
  const prepared = yield* prepare(f.project, f.owner, f.device, home);
  const second = yield* prepare(f.project, f.member, f.other, peerHome);
  const options = { name: "reminders", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
  const binding = yield* Effect.scoped(
    Effect.gen(function* () {
      const runner = yield* project;
      actor = started(
        yield* runner
          .start(
            { name, room, id: delivery("login") },
            { name, program, role: "flow", version: release },
          )
          .pipe(Effect.provideService(Door, (yield* f.bind([f.host])).door)),
      ).id;
      const binding = yield* runner.gateway!.register(prepared);
      yield* runner.gateway!.register(second);
      yield* runner.gateway!.setup(options);
      return binding;
    }),
  );
  const laptop = Effect.gen(function* () {
    const runner = yield* project;
    const input = JSON.stringify(yield* runner.gateway!.listen(options));
    const one = yield* open({
      computer: Computer.cases.personal.make({ project: f.project, place, owner: f.owner }),
      file: join(home, "history.db"),
      programs: [],
      senders: [binding.sender],
    });
    const calls = yield* one.attach(binding, []);
    const peer = (yield* connectProject(input, peerHome)).posts;
    const post = Effect.fnUntraced(function* (id: string, words: string) {
      const pin = yield* peer.open("/public");
      const reply = yield* peer.submit(pin, delivery(id), words);
      if (reply._tag !== "posted") return expect.fail("post");
      return "post:" + reply.entry;
    });
    return { input, one, calls, post };
  });
  return { laptop, terminal: node.terminal };
});

it.live(
  "U10 scenario: the published Node client reopens a private mark behind a later mention",
  () =>
    Effect.gen(function* () {
      const { laptop } = yield* installed({ id: 504, word: 278, order: true });
      const session = Effect.gen(function* () {
        const { input, one, calls, post } = yield* laptop;
        const { remote, posts } = yield* calls.connect(input);
        const prompt = one.fabsh({ remote }).prompt("/public");
        const display = issue(
          calls,
          Effect.flatMap(prompt, (p) => p.display),
        );
        const tab = yield* display;
        expect(tab.unread).toBeDefined();
        return {
          post,
          posts,
          tab,
          display,
          calls,
          refresh: (...args: Parameters<NonNullable<typeof tab.unread>>) =>
            issue(calls, tab.unread!(...args)),
        };
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { post, posts, tab, display, calls, refresh } = yield* session;
          const { state } = yield* posts.change(joinRoom(tab.pin, 1));
          const other = yield* display;
          const first = yield* post("first", "result");
          const second = yield* post("second", "@mine question");
          expect(yield* refresh({ mode: "quiet" })).toMatchObject({
            unread: 2,
            mentions: 1,
            alerts: 0,
          });
          yield* post("third", "@mine wait");
          expect(
            yield* refresh({
              revision: state.revision,
              through: second,
              displayed: [first, second],
            }),
          ).toMatchObject({ unread: 1, mentions: 1 });
          expect(yield* issue(calls, other.unread!())).toMatchObject({
            unread: 1,
            mentions: 1,
            mode: "quiet",
            alerts: 0,
          });
        }),
      );
      const { refresh } = yield* session;
      expect(yield* refresh()).toMatchObject({ unread: 1, mentions: 1, mode: "quiet", alerts: 0 });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

// A loopback line to the project that can stop carrying bytes and later deliver them all.
const line = Effect.fnUntraced(function* (input: string) {
  const file: { address: string } = JSON.parse(input);
  const port = Number(new URL(file.address).port);
  const sockets = new Set<Socket>();
  const held: (() => void)[] = [];
  let up = true;
  const carry = (from: Socket, to: Socket) => {
    sockets.add(from);
    from.on("error", () => to.destroy());
    from.on("close", () => to.destroy());
    from.on("data", (bytes) => {
      if (up) to.write(bytes);
      else held.push(() => to.write(bytes));
    });
  };
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      createServer((near) => {
        const far = connect(port, "127.0.0.1");
        carry(near, far);
        carry(far, near);
      }),
    ),
    (server) =>
      Effect.sync(() => {
        server.close();
        for (const socket of sockets) socket.destroy();
      }),
  );
  yield* Effect.callback<void>((resume) => {
    server.listen(0, "127.0.0.1", () => resume(Effect.void));
  });
  const { port: local } = server.address() as AddressInfo;
  return {
    input: JSON.stringify({ ...file, address: "wss://mini.local:" + local + "/" }),
    waiting: () => held.length > 0,
    drop: () => {
      up = false;
    },
    restore: () => {
      up = true;
      for (const send of held.splice(0)) send();
    },
  };
});

const key = (name: string, input?: string): Terminal.UserInput => ({
  input: Option.fromUndefinedOr(input),
  key: { name, ctrl: false, meta: false, shift: false },
});
const back = key("pageup");
const escape = key("escape");
const until = (done: () => boolean) => Effect.repeat(Effect.sleep("5 millis"), { until: done });
const press = (letter: string) => key("", letter);

it.live(
  "U10 scenario: a mark that waited for the project lands last and leaves only the unshown post unread",
  () =>
    Effect.gen(function* () {
      const { laptop, terminal } = yield* installed({ id: 611, word: 92, order: false });
      type Laptop = Effect.Success<typeof laptop>;
      const open = Effect.fnUntraced(function* ({ one, calls }: Laptop, input: string) {
        const { remote } = yield* calls.connect(input);
        const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
        const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
        const updates = yield* Queue.unbounded<void>();
        const frames: string[] = [];
        yield* Queue.offer(sizes, { columns: 120, rows: 24 });
        const fiber = yield* issue(
          calls,
          terminal(one.fabsh({ remote }), "/public", Stream.fromQueue(updates)),
        ).pipe(
          Effect.provideService(
            Terminal.Terminal,
            Terminal.make({
              rows: Effect.succeed(24),
              columns: Effect.succeed(120),
              size: Effect.succeed(sizes),
              readInput: Effect.succeed(keys),
              readLine: Effect.die("unexpected second reader"),
              display: (bytes) =>
                Effect.sync(() => {
                  frames.push(bytes);
                }),
            }),
          ),
          Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
            canPrompt: true,
            canColor: false,
            canAnimate: true,
          }),
          Effect.forkScoped,
        );
        // Answer with the first frame painted since the last key that carries the words.
        let from = 0;
        const see = Effect.fnUntraced(function* (words: string) {
          for (let i = 0; i < 300; i++) {
            const frame = frames.slice(from).find((bytes) => bytes.includes(words));
            if (frame !== undefined) return frame;
            if (fiber.pollUnsafe()) yield* Fiber.join(fiber);
            yield* Effect.sleep("20 millis");
          }
          return expect.fail("expected " + JSON.stringify(frames.at(-1)) + " to contain " + words);
        });
        const send = Effect.fnUntraced(function* (...inputs: Terminal.UserInput[]) {
          from = frames.length;
          yield* Queue.offerAll(keys, inputs);
        });
        yield* see("> ");
        return {
          see,
          send,
          wake: Effect.suspend(() => {
            from = frames.length;
            return Queue.offer(updates, undefined);
          }),
          read: until(() => Queue.sizeUnsafe(keys) === 0),
          latest: () => frames.at(-1)!,
          close: Queue.end(keys).pipe(Effect.andThen(Fiber.join(fiber))),
        };
      });
      const [one, two, three, four] = ["post-one", "post-two", "post-three", "post-four"] as const;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const local = yield* laptop;
          const { post } = local;
          const link = yield* line(local.input);
          const a = yield* open(local, local.input);
          const b = yield* open(local, link.input);
          const print = Effect.fnUntraced(function* (words: string, ...tabs: (typeof a)[]) {
            yield* post(words, words);
            for (const tab of tabs) {
              yield* tab.wake;
              yield* tab.see(words);
            }
          });
          yield* a.send(back);
          yield* a.see("Join for updates");
          yield* a.send(press("j"));
          yield* a.see("Joined for updates");
          yield* a.send(escape);
          yield* print("warm-up", a, b);
          // In order, over the same line: one deliberate mark clears a shown post in both prompts.
          yield* b.send(back);
          const shown = yield* b.see("M Mark read");
          expect(shown).toContain("Joined for updates");
          expect(shown).toContain("warm-up");
          expect(shown).toContain("m My requests");
          yield* b.see("1 unread");
          yield* b.send(press("M"));
          yield* b.see("0 unread");
          yield* b.send(escape);
          yield* print(one, a, b);
          yield* print(two, a, b);
          yield* b.send(back);
          const chosen = yield* b.see("2 unread");
          for (const words of [one, two]) expect(chosen).toContain(words);

          link.drop();
          yield* b.send(press("M"));
          yield* b.read;
          yield* until(link.waiting);
          yield* print(three, a);
          yield* a.send(back);
          const range = yield* a.see("3 unread");
          for (const words of [one, two, three]) expect(range).toContain(words);
          yield* a.send(press("M"));
          yield* a.see("0 unread");
          yield* post(four, four);
          yield* a.wake;
          expect(yield* a.see("1 unread")).not.toContain(four);
          expect(b.latest()).not.toMatch(/\b[01] unread/u);

          link.restore();
          expect(yield* b.see("1 unread")).not.toContain(four);
          // Posts three and four reached the project while this line was down.
          yield* b.wake;
          for (const tab of [a, b]) {
            // Only the released row proves that everything before it has settled.
            yield* tab.send(escape);
            yield* tab.see(four);
            yield* tab.wake;
            yield* tab.send(back);
            expect(yield* tab.see("1 unread")).toContain(four);
          }
          for (const tab of [a, b]) {
            yield* tab.wake;
            yield* Effect.sleep("200 millis");
            expect(tab.latest()).toContain("1 unread");
            yield* tab.close;
          }
        }),
      );
      const again = yield* laptop;
      const tab = yield* open(again, again.input);
      // A history view holds the rows that were printed when it opened.
      yield* tab.see(four);
      yield* tab.send(back);
      expect(yield* tab.see("1 unread")).toContain(four);
      yield* tab.close;
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
