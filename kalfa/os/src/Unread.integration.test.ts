import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process } from "@kalfa/program";
import { Effect, FileSystem, Schema, Result } from "effect";
import { vi } from "vitest";

import os from "../package.json" with { type: "json" };
import { delivery, fileOf, seed, started } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { join as joinRoom } from "./Posts.test-support.ts";
import { issue, place } from "./Routing.test-support.ts";
import { fixture } from "./Tree.test-support.ts";

it.live(
  "U10 scenario: the published Node client reopens a private mark behind a later mention",
  () =>
    Effect.gen(function* () {
      const entry = os.publishConfig.exports["./node"].default;
      const { open, Computer, prepare, connectProject }: typeof import("./node.ts") = createRequire(
        import.meta.url,
      )(join(import.meta.dirname, "..", entry));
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
            if (host !== "mini.local" && host !== "127.0.0.1")
              throw new Error("unexpected network");
            Reflect.apply(original, dns, ["127.0.0.1", ...args]);
          }),
        ),
        (spy) => Effect.sync(() => spy.mockRestore()),
      );
      const f = yield* fixture({ id: 504, word: 278, order: true });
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
      const session = Effect.gen(function* () {
        const runner = yield* project;
        const input = JSON.stringify(yield* runner.gateway!.listen(options));
        const one = yield* open({
          computer: Computer.cases.personal.make({ project: f.project, place, owner: f.owner }),
          file: join(home, "history.db"),
          programs: [],
          senders: [binding.sender],
        });
        const calls = yield* one.attach(binding, []);
        const { remote, posts } = yield* calls.connect(input);
        const prompt = one.fabsh({ remote }).prompt("/public");
        const display = issue(
          calls,
          Effect.flatMap(prompt, (p) => p.display),
        );
        const tab = yield* display;
        expect(tab.unread).toBeDefined();
        return {
          input,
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
          const { input, posts, tab, display, calls, refresh } = yield* session;
          const { state } = yield* posts.change(joinRoom(tab.pin, 1));
          const other = yield* display;
          const peer = (yield* connectProject(input, peerHome)).posts;
          const post = Effect.fnUntraced(function* (id: string, words: string) {
            const pin = yield* peer.open("/public");
            const reply = yield* peer.submit(pin, delivery(id), words);
            if (reply._tag !== "posted") return expect.fail("post");
            return "post:" + reply.entry;
          });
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
