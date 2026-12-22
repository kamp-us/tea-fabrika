import { expect, it } from "@effect/vitest";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import type { Program } from "@kalfa/program";
import { Context, Effect, Result } from "effect";

import { readersOf } from "./Access.ts";
import { delivery, waitFor } from "./node.test-support.ts";
import { access, proof } from "./Read.ts";
import { inspection } from "./Requests.ts";
import { read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { service } from "./ServiceChange.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";
import { SendDoor } from "./Tree.ts";
import { installation } from "./Versions.ts";
import { stamped } from "./Writers.ts";

// Plants: ask whether the first version is installed, or ask before access is checked; read a finished message with that version's reader.
it.effect.prop(
  "K1 property: a request read asks only for the version now serving, only after access, and shows what became of a message the first version finished",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* service(draw.id, draw.order);
      const { ledger } = f;
      const members = yield* fixture(draw);
      yield* members.grant("etc", "user");
      yield* members.grant("etc", "reader");
      const copied = new Map<string, number>();
      const copy = Effect.gen(function* () {
        for (const stream of [Identity.STREAM, Permissions.STREAM]) {
          const rows = yield* read(members.ledger, stream);
          for (const { id, type, body, metadata } of rows.slice(copied.get(stream) ?? 0))
            yield* ledger.append(stream, id, { type, body, metadata });
          copied.set(stream, rows.length);
        }
      });
      yield* copy;
      const chain = [members.guest] as const;
      const { runner } = yield* stamped(Context.make(Ledger, ledger), chain);
      const { project, place } = f.host.computer;
      const door = SendDoor.bound(project, place, chain);
      const change = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open();
          const started = yield* f.start(p);
          const { id, name, registration } = started.change;
          const sent = yield* commands(
            runner,
            { project, place },
            chain,
            [f.a.entries.get(registration)!.program],
            f.root,
          )
            .submit({ id, name, room: "etc", computer: place }, delivery("one"), {
              _tag: "add",
              data: 2,
            })
            .pipe(Effect.provideService(SendDoor, door));
          expect(sent._tag).toBe("accepted");
          yield* waitFor(() => f.events.length === 3);
          expect((yield* p.changeService(started.change))._tag).toBe("selected");
          return started.change;
        }),
      );
      const versions = new Map([
        [f.a.entries.get(change.registration)!.program, change.from],
        [f.b.entries.get(change.registration)!.program, change.to],
      ]);
      const a = f.a.entries.get(change.registration)!.program;
      const b = f.b.entries.get(change.registration)!.program;
      const pin = yield* ledger.transaction((tx) =>
        Result.getOrThrow(
          proof(
            Result.getOrThrow(access(tx, project, chain)),
            "etc",
            project,
            place,
            readersOf(chain),
          ),
        ),
      );
      const inspect = Effect.fnUntraced(function* (
        programs: readonly Program.Any[],
        source: Ledger["Service"] = runner,
      ) {
        const asked: unknown[] = [];
        const known = installation(programs, versions);
        const inspect = inspection(source, { project, place }, chain, (start) => {
          asked.push(start.version);
          return known.executable(start);
        });
        const answer = yield* inspect({ read: pin }).pipe(
          Effect.provideService(SendDoor, door),
          Effect.result,
        );
        return { asked: [...new Set(asked)], answer };
      });
      for (const [programs, shown] of [
        [[a], false],
        [[b], true],
        [[a, b], true],
        [[], false],
      ] as const) {
        const { answer, asked } = yield* inspect(programs);
        const { jobs, team } = Result.getOrThrow(answer);
        expect(jobs.map((job) => [job.id, job.version])).toEqual(
          shown ? [[change.id, change.to]] : [],
        );
        expect(team.map((sent) => [sent.name, sent.work])).toEqual([
          [change.name, shown ? { _tag: "taken", entry: "one" } : { _tag: "unknown" }],
        ]);
        expect(asked).toEqual([change.to]);
      }
      // Lost journal rows are an error, not a hidden job, when the serving build is installed.
      const damaged = wrap(runner, (tx) => ({
        ...tx,
        read: (stream, after, options) => {
          const page = tx.read(stream, after, options);
          return stream.startsWith("journal/") ? { ...page, entries: page.entries.slice(1) } : page;
        },
      }));
      expect(Result.isFailure((yield* inspect([b], damaged)).answer)).toBe(true);
      yield* members.revoke;
      yield* copy;
      const revoked = yield* inspect([a, b]);
      expect(Result.isFailure(revoked.answer)).toBe(true);
      expect(revoked.asked).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);
