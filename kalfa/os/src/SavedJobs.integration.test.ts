// Ticket 4298 on the real host and one SQLite file.
import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Context, Effect, Option, Schema } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { SendDoor } from "./index.ts";
import {
  allowed,
  delivery,
  fileOf,
  installation,
  seed,
  started,
  target,
} from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { version } from "./Pack.test-support.ts";
import { lab } from "./ProjectStart.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

/** The bodies in this file that `where` finds, now all this text. Gives back what puts them right. */
const damage = (
  file: string,
  edit: (body: string) => string,
  where: string,
  ...values: string[]
) => {
  const db = new DatabaseSync(file);
  const at = " FROM ledger_entries WHERE " + where;
  const rows = db.prepare("SELECT position, body" + at).all(...values);
  expect(rows).toHaveLength(1);
  const set = db.prepare("UPDATE ledger_entries SET body = ? WHERE position = ?");
  const [row] = rows;
  set.run(edit(String(row!["body"])), row!["position"]!);
  db.close();
  return () => {
    const again = new DatabaseSync(file);
    again
      .prepare("UPDATE ledger_entries SET body = ? WHERE position = ?")
      .run(row!["body"]!, row!["position"]!);
    again.close();
  };
};

// Plants: stop the open for a program without a version that is not here; close its job; do not read the args of a job without a version.
it.live.prop(
  "SJ3 property: a job whose program this kalfa leaves out waits, the project opens, and the program goes on under the same id once it is back, with a version or without one. With args its program does not take it is held as unreadable",
  { versioned: Arbitrary.schema(Schema.Boolean), opens: Arbitrary.schema(Schema.Literals([1, 2])) },
  ({ versioned, opens }) =>
    Effect.gen(function* () {
      const options = installation(yield* fileOf, () => Effect.void);
      const [program] = options.programs;
      const own = versioned ? { version: version(1) } : {};
      const versions = new Map(versioned ? [[program, version(1)] as const] : []);
      const none = () => Effect.succeed(Context.empty());
      const there = openWith({ ...options, versions }, none);
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* there;
          return started(yield* p.start(target, { name: target.name, program, ...own }));
        }),
      );
      for (let n = 0; n < opens; n++)
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* openWith({ ...options, programs: [] }, none);
            expect(p.unreadable).toEqual([]);
          }),
        );
      const mend = damage(
        options.file,
        (body) => JSON.stringify({ ...JSON.parse(body), args: 1 }),
        "type = 'starting' AND stream = ?",
        ProcessLedger.streamOf(target.name),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* there;
          expect(p.unreadable).toMatchObject([{ id: first.id, what: "job" }]);
        }),
      );
      mend();
      const again = yield* Effect.scoped(Effect.flatMap(there, (p) => p.whereis(target.name)));
      expect(Option.getOrUndefined(again)?.id).toBe(first.id);
    }).pipe(
      Effect.scoped,
      Effect.provideService(Door, allowed),
      Effect.provide(NodeServices.layer),
    ),
  depth,
);

// Plants: let either row stop the open; name the answer as a message.
it.live.prop(
  "SJ8 property: a room with a message, or an answer to one, that is not JSON in the file is held alone, the start file's jobs run, and the room goes on once it reads",
  { ...draws, torn: Arbitrary.schema(Schema.Literals(["{", "", "not JSON"])) },
  ({ torn, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, { names: ["board"] });
      const file = yield* fileOf;
      const { sendDoor } = yield* f.bind([f.guest]);
      const open = openWith(
        {
          file,
          computer: { _tag: "project", project: f.project, place: f.computer },
          senders: [f.guest],
          programs: [],
          startup: {
            installation: f.installation,
            contracts: new Map(),
            available: () => true,
            authorize: () => true,
            grants: () => true,
            supply: () => undefined,
          },
        },
        () => Effect.succeed(Context.empty()),
      );
      yield* Effect.scoped(open);
      yield* seed(file, f.ledger);
      const lines = ["summon board as good"];
      yield* Effect.gen(function* () {
        const start = Effect.fnUntraced(function* (alias: string) {
          const p = yield* open;
          const reports = yield* p.startup!.deploy(f.file(alias, lines));
          const prompt = yield* p.fabsh({ packs: f.packs }).prompt("/public");
          status(yield* prompt.line("from /packs/sample use board"), "local");
          return { p, reports, reply: yield* prompt.line("board as " + alias, delivery(alias)) };
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { p, reply } = yield* start("first");
            status(reply, "accepted");
            const { send } = (yield* p.find()).at(-1)!;
            const step = yield* Effect.repeat(p.step(send), { until: (value) => !!value });
            expect(step?.result._tag).toBe("started");
          }),
        );
        for (const [n, [where, what]] of (
          [
            ["stream LIKE 'inbox/rooms/%'", "message"],
            ["stream = 'os/steps'", "room"],
          ] as const
        ).entries()) {
          const mend = damage(file, () => torn, where);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { p, reports, reply } = yield* start("held" + n);
              expect(reports).toMatchObject([{ status: "running" }]);
              expect(p.unreadable).toMatchObject([{ room: "public", what }]);
              expect(reply._tag).toBe("pending");
            }),
          );
          mend();
        }
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { p, reply } = yield* start("after");
            expect(p.unreadable).toEqual([]);
            status(reply, "accepted");
          }),
        );
      }).pipe(Effect.provideService(SendDoor, sendDoor));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
