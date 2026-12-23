import { expect, it } from "@effect/vitest";
import { Membership, readOrigin } from "@kalfa/identity";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Arbitrary, Context, Effect, Exit, Option, Result, Schema, Stream } from "effect";

import { depth, draws, fixture } from "./Host.test-support.ts";
import { Host, SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { answered, saved, scene } from "./ProviderCalls.test-support.ts";
import { Operation } from "./RoutingLedger.ts";
import { joined } from "./Startup.test-support.ts";
import { draws as jobs, fixture as projectFixture } from "./Tree.test-support.ts";
import { projectWriter, provider, writer } from "./Writers.ts";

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
  "S-W a project's own runner writes hand-offs, refusals, deadlines, provider calls and what a stop needs to find its jobs again, and no message, send, step, pause or stop",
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
      for (const stream of [
        "os/handoffs",
        "os/refusals",
        "os/children",
        "os/lives",
        "os/takes",
        "os/binding-deadlines",
        "os/provider-calls/one",
      ])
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

it.effect.prop(
  "S-W property: only a runner says where a script began to listen to a process it borrowed, also the project's own",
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
      const stream = "os/borrowed-lines";
      const id = EntryId.make("e" + draw.id);
      const entry = { type: "listening", body: { since: draw.id } };
      yield* runner.append(stream, id, entry);
      const [saved] = yield* rows(raw, stream);
      expect(saved).toMatchObject(entry);
      const { metadata } = saved!;
      const { writer: _, ...unsigned } = metadata;
      const { installed } = yield* fixture(draw);
      const identity = { _tag: "stamped", senders: [installed.caller] };
      const may = (own: typeof metadata) =>
        Result.isSuccess(writer({ stream, id, ...entry, metadata: own }, draw.down));
      expect(may(metadata)).toBe(true);
      expect(may({ identity, writer: { _tag: "runner" } })).toBe(true);
      expect(may({ identity, writer: { _tag: "client" } })).toBe(false);
      expect(may({ identity })).toBe(false);
      expect(may(unsigned)).toBe(false);
    }).pipe(Effect.scoped),
  depth,
);

// B19. Plants: leave either stream out of the runner's list, and any member of the project can write there.
it.effect.prop(
  "B19 property: only the runner writes a job's deadline or what was sent to a provider: any other writer is refused, with a stamp or without one, and a neighbor of the streams' names is not",
  { ...draws, call: Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z0-9:]{1,40}$/u))) },
  ({ call, ...draw }) =>
    Effect.gen(function* () {
      const {
        installed: { caller },
      } = yield* fixture(draw);
      const { runner, client } = yield* provider([watch], [caller]);
      const identity = { _tag: "stamped", senders: [caller] };
      const entry = {
        type: "sent",
        body: { deadline: draw.id },
        metadata: { writer: { _tag: "runner" }, identity },
      };
      for (const stream of ["os/binding-deadlines", "os/provider-calls/" + call]) {
        const id = EntryId.make("1");
        expect((yield* Effect.flip(client.append(stream, id, entry)))._tag, stream).toBe(
          "AdmissionRefused",
        );
        expect(
          (yield* Effect.flip(client.transaction((tx) => tx.append(stream, id, entry))))._tag,
          stream,
        ).toBe("AdmissionRefused");
        for (const metadata of [
          {},
          { identity },
          { writer: { _tag: "runner" } },
          { writer: { _tag: "client" }, identity },
        ])
          expect(Result.isFailure(writer({ stream, id, ...entry, metadata }, false)), stream).toBe(
            true,
          );
        expect(yield* rows(client, stream)).toEqual([]);
        yield* runner.append(stream, id, entry);
        expect(yield* rows(client, stream)).toHaveLength(1);
      }
      for (const near of [
        "os/binding-deadlines/" + call,
        "os/provider-call",
        "x/os/provider-calls/" + call,
      ])
        yield* client.append(near, EntryId.make("1"), entry);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "B19 property: what was sent to a provider is saved with its input, and nothing a member can ask of the host names those rows, not even for a member who may use the job",
  jobs,
  (draw) =>
    Effect.gen(function* () {
      const { f, ask, job } = yield* scene(draw, "call");
      yield* ask(draw.word);
      expect(yield* answered(f, 1)).toBe("called");
      const [row] = yield* saved(f);
      expect(row?.body["input"]).toBe(draw.word);
      const { id } = job().to;
      for (const [i, name] of [row!.stream, "os/binding-deadlines"].entries()) {
        const asked = {
          _tag: "open",
          id: delivery("read" + i),
          target: id,
          name: Process.Name.make(name),
        } as const;
        const answer = yield* Effect.exit(
          f.p.follow(asked).pipe(Effect.provideService(SendDoor, f.check)),
        );
        expect(Exit.isFailure(answer) || answer.value._tag === "ended", name).toBe(true);
        for (const operation of ["inspect", "receive", "follow", "openRoom"])
          expect(
            Result.isFailure(
              Schema.decodeUnknownResult(Operation, { onExcessProperty: "error" })({
                _tag: operation,
                stream: name,
              }),
            ),
            operation,
          ).toBe(true);
      }
    }).pipe(Effect.scoped),
  depth,
);
