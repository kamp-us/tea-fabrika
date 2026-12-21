import { expect, it } from "@effect/vitest";
import { HumanId, IdentityUnavailable, Membership, ProjectId, Sender } from "@kalfa/identity";
import { RemoteLedger, Unreachable } from "@kalfa/ledger";
import * as Ledger from "@kalfa/ledger/memory";
import { PermissionsUnavailable, RelationshipStore } from "@kalfa/permissions";
import * as Store from "@kalfa/permissions/memory";
import { Process } from "@kalfa/program";
import { Recorder } from "@kalfa/quality/vitest";
import { Effect, Layer, Option, Redacted } from "effect";

import { depth, draws, empty, fixture } from "./Host.test-support.ts";
import { Host, model } from "./index.ts";
import { remember } from "./programs/Root.ts";

const watch = Layer.unwrap(
  Effect.map(RelationshipStore, (real) => Recorder.layer(RelationshipStore, real)),
);
const journal = Layer.unwrap(
  Effect.map(RemoteLedger, (real) => Recorder.layer(RemoteLedger, real)),
).pipe(Layer.provide(Ledger.layer()));
const untouched = Effect.gen(function* () {
  expect(yield* Recorder.calls(RemoteLedger)).toEqual([]);
});

it.effect.prop(
  "O1 only a current command sender of this project reaches permissions",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { installed, request, access, membership, revoke, window } = yield* fixture(draw);
      const { caller } = installed;
      if (!Sender.guards.command(caller))
        return yield* Effect.die(new Error("command sign-in failed"));
      const denied = Effect.gen(function* () {
        const host = yield* Host;
        expect((yield* Effect.flip(host.start(request))).reason).toBe("unauthenticated");
        expect(yield* Recorder.calls(RelationshipStore)).toEqual([]);
        yield* untouched;
      });
      const services = Layer.merge(watch.pipe(Layer.provide(access)), journal);
      const refuse = (who: Sender | undefined, members = membership, project = installed.project) =>
        denied.pipe(
          Effect.provide(
            Host.layer({ ...installed, caller: who, project }).pipe(
              Layer.provideMerge(Layer.merge(services, Layer.succeed(Membership, members))),
            ),
          ),
        );
      yield* refuse(undefined);
      yield* refuse(caller, yield* empty);
      yield* refuse(caller, membership, ProjectId.make("different"));
      yield* refuse(Sender.cases.window.make({ key: caller.key, actsFor: caller.actsFor }));
      const windowKey = yield* window;
      yield* refuse(Sender.cases.window.make({ key: windowKey, actsFor: caller.actsFor }));
      yield* refuse({ ...caller, key: windowKey });
      yield* refuse({ ...caller, actsFor: HumanId.make("different") });
      yield* Effect.gen(function* () {
        const host = yield* Host;
        const first = yield* host.start(request);
        expect(first._tag).toBe("started");
        const live = yield* host.whereis(request.name);
        yield* revoke;
        for (const id of [request.id, request.id + "-again"]) {
          expect((yield* Effect.flip(host.start({ ...request, id }))).reason).toBe(
            "unauthenticated",
          );
        }
        expect(yield* host.whereis(request.name)).toEqual(live);
        expect(yield* Recorder.calls(RelationshipStore, "read")).toHaveLength(1);
      }).pipe(
        Effect.provide(
          Host.layer(installed).pipe(
            Layer.provideMerge(Layer.merge(services, Layer.succeed(Membership, membership))),
          ),
        ),
      );
      yield* refuse(caller);
    }),
  depth,
);

it.effect.prop(
  "O2 only this human's use of this room admits work and outages retain their causes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { installed, request, grant, membership, access } = yield* fixture(draw);
      const members = Layer.succeed(Membership, membership);
      const exercise = (
        store: Layer.Layer<RelationshipStore>,
        identity = members,
        cause?: IdentityUnavailable | PermissionsUnavailable,
      ) =>
        Effect.gen(function* () {
          const host = yield* Host;
          for (const refused of [
            Effect.flip(host.start(request)),
            Effect.flip(host.show(request)),
          ]) {
            const failure = yield* refused;
            expect(failure.reason).toBe(cause === undefined ? "denied" : "unavailable");
            if (cause !== undefined)
              expect(failure.cause && Redacted.value(failure.cause)).toBe(cause);
          }
          expect(yield* Recorder.calls(RelationshipStore)).toHaveLength(
            cause?._tag === "IdentityUnavailable" ? 0 : 2,
          );
          yield* untouched;
        }).pipe(
          Effect.provide(
            Host.layer(installed).pipe(
              Layer.provideMerge(
                Layer.mergeAll(identity, watch.pipe(Layer.provide(store)), journal),
              ),
            ),
          ),
        );
      for (const store of [
        Store.layer(model, []),
        grant("other", installed.room),
        grant(installed.caller.actsFor, installed.room + "other"),
      ]) {
        yield* exercise(store);
      }
      const granted = yield* RelationshipStore.pipe(Effect.provide(access));
      const denied = yield* RelationshipStore.pipe(Effect.provide(Store.layer(model, [])));
      let current = granted;
      const changing = Layer.succeed(RelationshipStore, {
        read: Effect.suspend(() => current.read),
      });
      yield* Effect.gen(function* () {
        const host = yield* Host;
        expect((yield* host.start(request))._tag).toBe("started");
        const before = yield* Recorder.calls(RemoteLedger);
        expect(before.length).toBeGreaterThan(0);
        current = denied;
        expect((yield* Effect.flip(host.start(request))).reason).toBe("denied");
        expect(yield* Recorder.calls(RemoteLedger)).toEqual(before);
      }).pipe(
        Effect.provide(
          Host.layer(installed).pipe(
            Layer.provideMerge(Layer.mergeAll(members, changing, journal)),
          ),
        ),
      );
      const reason = new Unreachable({ cause: Redacted.make(new Error("offline")) });
      const identity = new IdentityUnavailable({ reason });
      yield* exercise(
        access,
        Layer.succeed(Membership, { ...membership, view: Effect.fail(identity) }),
        identity,
      );
      const permissions = new PermissionsUnavailable({ reason });
      yield* exercise(
        Layer.succeed(RelationshipStore, { read: Effect.fail(permissions) }),
        members,
        permissions,
      );
    }),
  depth,
);

it.effect.prop(
  "O3 only a single valid name and delivery id enter the installed room",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { installed, request, services } = yield* fixture(draw);
      const invalid = (room: string, input: unknown) =>
        Effect.gen(function* () {
          const host = yield* Host;
          expect((yield* Effect.flip(host.start(input))).reason).toBe("invalid");
          expect(yield* host.whereis(request.name)).toEqual(Option.none());
          yield* untouched;
        }).pipe(
          Effect.provide(
            Host.layer({ ...installed, room }).pipe(
              Layer.provideMerge(journal),
              Layer.provide(services),
            ),
          ),
        );
      for (const room of ["", "/", "a/b", "a\\b", "a#b", "a:b", "a b", "\t" + installed.room]) {
        yield* invalid(room, request);
      }
      for (const key of ["name", "id"]) {
        for (const value of ["", null, 13, request.id + " "]) {
          yield* invalid(installed.room, { ...request, [key]: value });
        }
      }
      for (const override of [
        { id: "x/y" },
        { id: "x".repeat(256) },
        { name: "Upper" },
        { name: "x//y" },
        { room: "other" },
        { program: remember },
        { child: "other" },
        { metadata: { sender: "claimed" } },
        { sender: "claimed" },
      ]) {
        yield* invalid(installed.room, { ...request, ...override });
      }
    }),
  depth,
);

it.effect.prop(
  "O4 root starts the installed child and reports the actual registry answer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { installed, request, services } = yield* fixture(draw);
      const registry = yield* Process.layerMemory().pipe(Layer.build);
      const real = yield* Process.pipe(Effect.provideContext(registry));
      const run = Effect.gen(function* () {
        const host = yield* Host;
        const start = Effect.fnUntraced(function* (name: typeof Process.Name.Type) {
          const answer = yield* host.start({ ...request, name });
          if (answer._tag !== "started") return yield* Effect.die(new Error("no child started"));
          const live = Option.getOrThrow(yield* real.whereis(name));
          expect(live).toMatchObject({ pid: answer.pid, program: "remember" });
          return answer.pid;
        });
        const pid = yield* start(request.name);
        expect(yield* host.start({ ...request, id: request.id + "-again" })).toEqual({
          _tag: "already_started",
          pid,
        });
        expect(yield* start(Process.Name.make(request.name + "-other"))).not.toBe(pid);
        const starts = yield* Recorder.calls(Process, "startChild");
        expect(starts).toHaveLength(3);
        for (const [child, options] of starts) {
          expect(child.program === remember).toBe(true);
          expect(options.caller?.name).toBe("root");
        }
      });
      const recorded = yield* Layer.build(Recorder.layer(Process, real));
      yield* run.pipe(
        Effect.provide(
          Host.layer(installed, Layer.succeedContext(recorded)).pipe(Layer.provide(services)),
        ),
        Effect.provideContext(recorded),
      );
      for (const answer of [
        Process.StartAnswer.make({ _tag: "already_present" }),
        Process.StartAnswer.make({
          _tag: "not_started",
          reason: { _tag: "defect", class: "Unavailable" },
        }),
      ]) {
        const failing = Layer.succeed(Process, {
          ...real,
          startChild: () => Effect.succeed(answer),
        });
        const actual = yield* Host.use((host) => host.start(request)).pipe(
          Effect.provide(Host.layer(installed, failing).pipe(Layer.provide(services))),
        );
        expect(actual).toEqual(answer);
      }
    }).pipe(Effect.scoped),
  depth,
);
