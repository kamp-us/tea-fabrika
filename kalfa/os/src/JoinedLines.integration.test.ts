import dns from "node:dns";
import { realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Context, Effect, FileSystem, Schedule } from "effect";
import { Digest } from "effect/crypto";
import { vi } from "vitest";

import os from "../package.json" with { type: "json" };
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { native, version } from "./Pack.test-support.ts";
import { programFor, setupOwner } from "./RoomFlow.test-support.ts";
import { place } from "./Routing.test-support.ts";
import { read } from "./Send.test-support.ts";
import { fixture } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";

// Fixed: one path through one installation. Plant: look the names up in the laptop's own history.
it.live(
  "J3 the built package carries a laptop's start, pause, resume, input and connection over a real socket, each once",
  () =>
    Effect.gen(function* () {
      const load = createRequire(import.meta.url);
      const { Computer, openWith, prepare }: typeof import("@kalfa/os/node") = load(
        join(import.meta.dirname, "..", os.publishConfig.exports["./node"].default),
      );
      // Node and Vitest each have their own program registry. Bind in the host's graph.
      const { Program, Process }: typeof import("@kalfa/program") = load("@kalfa/program");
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
      const fs = yield* FileSystem.FileSystem;
      const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
        Effect.promise(() => realpath(path)),
      );
      const f = yield* setupOwner({ id: 5, word: 7, order: false });
      const ci = yield* programFor(Effect.void, { Program, Process });
      const { selected } = f;
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const project = openWith(
        {
          computer: f.installed.computer,
          senders: [f.host],
          file,
          authorityHome: yield* scratch,
          programs: [ci.program],
          versions: new Map([[ci.program, selected.version]]),
          shell: {
            direct: new Map([[ci.registration, { ...selected, declaration: ci.declaration }]]),
          },
        },
        (opened) => {
          ledger = opened.ledger;
          return Effect.succeed(Context.empty());
        },
      );
      yield* Effect.scoped(project);
      yield* seed(file, f.ledger);
      const { gateway } = yield* project;
      const home = yield* scratch;
      const binding = yield* gateway!.register(yield* prepare(f.project, f.owner, f.device, home));
      const at = { name: "lines", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const setup = JSON.stringify(yield* gateway!.setup(at));
      const { sender } = binding;
      const laptop = yield* openWith(
        {
          computer: Computer.cases.personal.make({
            project: f.project,
            place,
            owner: sender.actsFor,
          }),
          file: join(home, "history.db"),
          programs: [],
          senders: [sender],
        },
        () => Effect.succeed(Context.empty()),
      );
      const calls = yield* laptop.attach(binding, []);
      const { remote } = yield* calls.connect(setup);
      const ask = Effect.provideService(SendDoor, calls.door);
      const prompt = yield* laptop.fabsh({ remote }).prompt(f.path).pipe(ask);
      const say = (line: string, key?: string) =>
        prompt.line(line, key === undefined ? undefined : delivery(key)).pipe(ask);
      const rows = (stream: string) => read(ledger!, stream);
      expect(yield* say("from /bin use ci")).toEqual({ _tag: "local" });
      for (const [n, alias] of ["t7", "after"].entries()) {
        expect(yield* say(f.line(n, alias))).toMatchObject({ _tag: "accepted" });
        yield* Effect.repeat(rows("os/steps"), {
          until: (all) => all.length === n + 1,
          schedule: Schedule.spaced("10 millis"),
        });
      }
      for (const [n, line] of [
        "pause @t7",
        "resume @t7",
        "@t7 check --commit c1",
        "@t7: progress -> @after.verify",
      ].entries()) {
        const first = yield* say(line, "line-" + n);
        expect(first, line).toMatchObject({ _tag: "accepted" });
        // The same request again brings the first receipt back.
        expect(yield* say(line, "line-" + n), line).toEqual(first);
      }
      expect((yield* rows("os/pauses")).map((row) => row.type)).toEqual(["pause", "resume"]);
      const saved = [...(yield* rows("os/sends")), ...(yield* rows("os/controls"))];
      expect(saved).toHaveLength(6);
      for (const row of saved)
        expect(row.metadata.identity).toEqual({ _tag: "stamped", senders: [sender] });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  120_000,
);

// Fixed: one path through one installation. Plant: run it on a build that gives a member no use of the project's rooms.
it.live(
  "P10 through the built package, a joined laptop's member sends to a start file's process in /packs and may not stop it",
  () =>
    Effect.gen(function* () {
      const load = createRequire(import.meta.url);
      const built = (entry: "./node" | "./build" | "./startup") =>
        load(join(import.meta.dirname, "..", os.publishConfig.exports[entry].default));
      const { Computer, openWith, prepare }: typeof import("@kalfa/os/node") = built("./node");
      const { assemble }: typeof import("@kalfa/os/build") = built("./build");
      const { prepareStartup }: typeof import("@kalfa/os/startup") = built("./startup");
      const { Program, Process }: typeof import("@kalfa/program") = load("@kalfa/program");
      const { ProcessLedger }: typeof import("@kalfa/program/ledger") =
        load("@kalfa/program/ledger");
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
      const fs = yield* FileSystem.FileSystem;
      const scratch = Effect.flatMap(fs.makeTempDirectoryScoped(), (path) =>
        Effect.promise(() => realpath(path)),
      );
      const f = yield* fixture({ id: 5, word: 7, order: false });
      const ci = yield* programFor(Effect.void, { Program, Process });
      const { declaration, implementation } = ci;
      const release = version(1);
      const pack = yield* assemble("sample", [
        native("ci", { declaration, implementation }, release),
      ]).pipe(Effect.provide(Digest.layerWebCrypto));
      const installation = yield* prepareStartup({
        packs: [pack],
        changes: [],
        direct: [],
        restart: ProcessLedger.restartAfter([10]),
      });
      for (const change of pack.changes) yield* f.change(change);
      const room = pack.changes.find((change) => change.parent === "packs")!.entry.id;
      const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
      const file = yield* fileOf;
      yield* Effect.scoped(
        openWith({ computer, senders: [f.host], file, programs: [] }, () =>
          Effect.succeed(Context.empty()),
        ),
      );
      yield* seed(file, f.ledger);
      // The service as the project's prompt knows it, once the start file has made it.
      let service: ReturnType<NonNullable<import("./Fabsh.ts").Fabsh["top"]>>;
      const project = yield* openWith(
        {
          computer,
          senders: [f.host],
          file,
          authorityHome: yield* scratch,
          programs: [],
          startup: { installation, grants: () => true },
          shell: { top: (name) => (name === "ci" ? service : undefined) },
        },
        () => Effect.succeed(Context.empty()),
      );
      const reports = yield* project
        .startup!.deploySource("from /packs/sample use ci\nsummon ci --ticket 1 as ci\n")
        .pipe(Effect.provideService(SendDoor, SendDoor.bound(f.project, f.computer, [f.host])));
      expect(reports.map(({ status }) => status)).toEqual(["started"]);
      const { name, id } = reports[0]!.actual!;
      service = {
        to: { name, id, room, computer: f.computer },
        registration: "/packs/sample/ci",
        version: release,
        declaration,
      };
      const { gateway } = project;
      const home = yield* scratch;
      const binding = yield* gateway!.register(yield* prepare(f.project, f.member, f.other, home));
      const at = { name: "lines", hostname: "mini.local", bind: "127.0.0.1", port: 0 };
      const setup = JSON.stringify(yield* gateway!.setup(at));
      const { sender } = binding;
      const laptop = yield* openWith(
        {
          computer: Computer.cases.personal.make({
            project: f.project,
            place,
            owner: sender.actsFor,
          }),
          file: join(home, "history.db"),
          programs: [],
          senders: [sender],
        },
        () => Effect.succeed(Context.empty()),
      );
      const calls = yield* laptop.attach(binding, []);
      const { remote } = yield* calls.connect(setup);
      const ask = Effect.provideService(SendDoor, calls.door);
      const prompt = yield* laptop.fabsh({ remote }).prompt("/packs/sample").pipe(ask);
      const say = (line: string) => prompt.line(line).pipe(ask);
      expect(yield* say("@ci check --commit c1")).toMatchObject({ _tag: "accepted" });
      yield* ci.received(1);
      expect(ci.inputs[0]).toMatchObject({ identity: { _tag: "stamped", senders: [sender] } });
      expect(yield* say("stop @ci --yes")).toMatchObject({
        _tag: "refused",
        fault: {
          code: "denied",
          explanation: "@ci belongs to the project. Nobody can stop it from a room.",
        },
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  120_000,
);
