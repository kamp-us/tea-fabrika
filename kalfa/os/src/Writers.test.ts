import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "@effect/vitest";
import { Membership, readOrigin } from "@kalfa/identity";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Arbitrary, Context, Effect, Option, Result, Schema, Stream } from "effect";

import { depth, draws, fixture } from "./Host.test-support.ts";
import { Host } from "./index.ts";
import { joined } from "./Startup.test-support.ts";
import { fixture as projectFixture } from "./Tree.test-support.ts";
import { settled } from "./TreeLedger.ts";
import { projectWriter, provider, writer } from "./Writers.ts";

/** Every stream name under `os/` in the product code of this repo, read from the code itself. */
const repo = join(import.meta.dirname, "../../..");
const named = new Set(
  ["kalfa/*/src/**/*.ts", "fabrikalfa/*/src/**/*.ts"]
    .flatMap((pattern) => globSync(pattern, { cwd: repo }))
    .filter((file) => !/\.test(-support)?\.ts$/u.test(file))
    .flatMap((file) => [
      ...readFileSync(join(repo, file), "utf8").matchAll(/["'`](os\/[a-z][a-z-]*)/gu),
    ])
    .map(([, name]) => name!),
);
/** These say themselves who may write a row, with an admission of their own. A new one is named here on purpose. */
const open = ["os/tree", "os/access"];

const refresh = { _tag: "refresh" };
const watch = Program.make("watch").pipe(
  Program.inputs(
    Schema.Union([Schema.TaggedStruct("refresh", {}), Process.Down, Process.Timeout]),
    () => Effect.void,
  ),
);
const encoded = Program.make("encoded").pipe(
  Program.inputs(Schema.fromJsonString(Process.Down), () => Effect.void),
);
const rows = (ledger: Ledger["Service"], stream: string) =>
  Stream.runCollect(ledger.read(stream, Revision.make(0)));

it.effect.prop(
  "O8 the installed host starts the checked child on its private ledger",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { installed, request, membership, access, revoke } = yield* fixture(draw);
      yield* Effect.gen(function* () {
        const host = yield* Host;
        expect(Object.keys(host).toSorted()).toEqual(["show", "start", "whereis"]);
        const answer = yield* host.start(request);
        if (answer._tag !== "started") return yield* Effect.die(new Error("child did not start"));
        expect(Option.getOrThrow(yield* host.whereis(request.name))).toMatchObject({
          pid: answer.pid,
          program: "remember",
        });
        yield* revoke;
        expect((yield* Effect.flip(host.start(request))).reason).toBe("unauthenticated");
      }).pipe(
        Effect.provide(Host.installed(installed)),
        Effect.provideService(Membership, membership),
        Effect.provide(access),
      );
    }),
  depth,
);

it.effect.prop(
  "O9 protected streams require a stamped writer and bound paths replace both slots",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        installed: { caller },
        anotherCaller,
        request: { name, id },
      } = yield* fixture(draw);
      const second = yield* anotherCaller;
      const senders = [caller, second] as const;
      const { runner, client } = yield* provider([watch], senders);
      const identity = { _tag: "stamped", senders };
      const direct = {
        _tag: "direct",
        sender: caller,
        signature: Schema.encodeSync(Schema.Uint8ArrayFromBase64Url)(new Uint8Array(64)),
      };
      expect(readOrigin(direct)).toEqual(Option.some("direct"));
      const role = { _tag: "runner" };
      const program = { reply: { process: name, delivery: id }, at: draw.id };
      const metadata = { writer: role, identity: direct, program };
      let serial = 0;
      for (const [prefix, types] of [
        [
          "processes",
          ["started", "ended", "exited", "owed", "taken_over", "registered", "released"],
        ],
        ["supervisor", ["restart", "stop", "taken_over"]],
        ["outputs", ["shown", "refused"]],
      ] as const) {
        const stream = prefix + "/" + name;
        for (const type of types) {
          const entry = { type, body: null, metadata };
          const key = EntryId.make("e" + ++serial);
          expect((yield* Effect.flip(client.append(stream, key, entry)))._tag).toBe(
            "AdmissionRefused",
          );
          expect(
            (yield* Effect.flip(client.transaction((tx) => tx.append(stream, key, entry))))._tag,
          ).toBe("AdmissionRefused");
          const kept = yield* runner.transaction((tx) =>
            Result.getOrThrow(
              tx.append(stream, key, {
                ...entry,
                metadata: { ...metadata, writer: { _tag: "client" } },
              }),
            ),
          );
          expect(yield* client.append(stream, key, entry)).toEqual(kept);
          expect((yield* rows(client, stream)).at(-1)?.metadata).toEqual({
            writer: role,
            identity,
            program,
          });
        }
        for (const near of [prefix, prefix + "s/" + name, "x" + stream]) {
          yield* client.append(near, EntryId.make(id), { type: "message", body: null });
        }
      }
      for (const stream of ["processes/", "supervisor/", "outputs/", "inbox/"]) {
        const incoming = {
          stream: stream + name,
          id: EntryId.make(id),
          type: "message",
          body: refresh,
        };
        for (const slots of [
          {},
          { identity },
          { writer: role },
          { writer: role, identity: direct },
          { writer: role, identity: null },
          { writer: role, identity: { ...identity, extra: true } },
          { writer: { ...role, extra: true }, identity },
          { writer: { _tag: "other" }, identity },
        ]) {
          expect(Result.isFailure(writer({ ...incoming, metadata: slots }, false))).toBe(true);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L10 only the project saves its own records, in every stream the code names",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        installed: { caller },
      } = yield* fixture(draw);
      const { runner, client } = yield* provider([watch], [caller]);
      const streams = [...named].filter((name) => !open.includes(name));
      // The names come from the code, so the law first shows that it found the ones it is about.
      expect(streams).toEqual(expect.arrayContaining(["os/connections", "os/sends", "os/steps"]));
      expect([...named]).toEqual(expect.arrayContaining(open));
      // Both lists have to change together, so nothing opens by itself.
      expect(
        [...settled].filter((name) => /^(?:os|processes|outputs|supervisor)\//u.test(name)).sort(),
      ).toEqual([...open].sort());
      for (const stream of open)
        expect(
          writer(
            { stream, id: EntryId.make("bare"), type: "decision", body: null, metadata: {} },
            false,
          ),
        ).toEqual(Result.void);
      const rule = "@kalfa/program/view/WriterAdmission";
      for (const name of [...streams, "os/new" + draw.id])
        for (const stream of [name, `${name}/a${draw.name}`]) {
          const key = EntryId.make(stream.replaceAll("/", ":"));
          for (const type of ["decision", "removed"]) {
            const entry = { type, body: null, metadata: { writer: { _tag: "runner" } } };
            const answer = yield* Effect.result(client.append(stream, key, entry));
            expect([stream, answer]).toMatchObject([
              stream,
              { _tag: "Failure", failure: { admission: rule } },
            ]);
            const inside = yield* Effect.result(
              client.transaction((tx) => Result.getOrThrow(tx.append(stream, key, entry))),
            );
            expect([stream, inside]).toMatchObject([
              stream,
              { _tag: "Failure", failure: { admission: rule } },
            ]);
          }
          expect(yield* rows(client, stream)).toEqual([]);
          if (stream.startsWith("os/startup")) continue;
          const own = yield* Effect.result(
            runner.append(stream, key, { type: "decision", body: null }),
          );
          // One of these also proves what it holds. That is a second check, after who may write.
          if (own._tag === "Failure")
            expect([stream, own.failure]).toMatchObject([
              "os/endings",
              { admission: "@kalfa/os/JobAdmission" },
            ]);
          expect(yield* rows(client, stream)).toHaveLength(own._tag === "Failure" ? 0 : 1);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "O10 only runner deliveries can carry down and every delivery must fit",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        installed: { caller },
        request: { name, id },
      } = yield* fixture(draw);
      const { runner, client } = yield* provider([watch, encoded], [caller]);
      const stream = "inbox/" + name;
      let serial = 0;
      const next = () => EntryId.make("p" + ++serial);
      for (const program of ["watch", "encoded"]) {
        yield* runner.append("processes/" + name, next(), {
          type: "started",
          body: { _tag: "started", process: name, pid: id, program, journal: id, place: "os" },
        });
        for (const path of [runner, client]) {
          for (const down of [
            { _tag: "down", ref: id, process: name, reason: { _tag: "noproc" } },
            { _tag: "down", ref: id, process: name, pid: id, reason: { _tag: "normal" } },
          ]) {
            const body = program === "watch" ? down : JSON.stringify(down);
            const result = yield* Effect.result(
              path.append(stream, next(), {
                type: "press",
                body,
                metadata: { writer: { _tag: "runner" } },
              }),
            );
            expect(Result.isSuccess(result)).toBe(path === runner);
            if (Result.isFailure(result))
              expect(result.failure).toMatchObject({
                admission: "@kalfa/program/view/InboxAdmission",
              });
          }
          for (const body of [null, { _tag: "timeout", ref: id, at: "2026-12-04T00:00:00.000Z" }]) {
            expect(
              (yield* Effect.flip(path.append(stream, next(), { type: "message", body })))._tag,
            ).toBe("AdmissionRefused");
          }
          if (program === "watch") {
            expect(
              (yield* Effect.flip(
                path.append(stream, EntryId.make("timer:" + id), {
                  type: "message",
                  body: refresh,
                }),
              ))._tag,
            ).toBe("AdmissionRefused");
            yield* path.append(stream, next(), {
              type: "message",
              body: refresh,
              metadata: { identity: null, writer: { _tag: "runner" } },
            });
            expect((yield* rows(path, stream)).at(-1)?.metadata).toEqual({
              identity: { _tag: "stamped", senders: [caller] },
              writer: { _tag: path === runner ? "runner" : "client" },
            });
          }
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S-W a project's own runner writes hand-offs, refusals and what a stop needs to find its jobs again, and no message, send, step, pause or stop",
  { ...draws, down: Arbitrary.schema(Schema.Boolean) },
  (draw) =>
    Effect.gen(function* () {
      const { project, ledger } = yield* projectFixture({
        id: draw.id,
        word: draw.room,
        order: draw.down,
      });
      const raw = Context.get(yield* joined([watch], ledger), Ledger);
      const runner = yield* projectWriter(raw, project, { build: draw.id });
      const id = EntryId.make("e" + draw.id);
      const entry = { type: "admitted", body: refresh };
      for (const stream of ["os/handoffs", "os/refusals", "os/children", "os/lives", "os/takes"])
        yield* runner.append(stream, id, entry);
      const [saved] = yield* rows(raw, "os/handoffs");
      const refused = [
        "inbox/watch",
        "inbox/rooms/7075626c6963",
        "os/sends",
        "os/steps",
        "os/pauses",
        "os/endings",
        "os/confirmations",
      ].filter((stream) =>
        ["message", "addressed"].every((type) =>
          Result.isFailure(
            writer({ stream, id, type, body: refresh, metadata: saved!.metadata }, draw.down),
          ),
        ),
      );
      expect(refused).toHaveLength(7);
    }).pipe(Effect.scoped),
  depth,
);
