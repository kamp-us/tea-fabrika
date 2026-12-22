import { expect } from "@effect/vitest";
import { defaults, Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Deferred, Effect, Layer, Option, Schema } from "effect";

import { buildPack } from "./build-api.ts";
import { services } from "./build.test-support.ts";
import { acquire } from "./Computer.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { source, version } from "./Pack.test-support.ts";
import { id, read } from "./Send.test-support.ts";
import { type Member, member, opened, settled } from "./StartActs.test-support.ts";
import { file as startFile, listener, name } from "./Startup.test-support.ts";
import { prepareStartup } from "./startup.ts";
import { fixture } from "./Tree.test-support.ts";
import { rules } from "./Writers.ts";

const repository = "kamp-us/tea-fabrika";
const watch = {
  _tag: "watch",
  data: { subject: { _tag: "changeRequest", repository, number: 1 } },
};
/** What the listener hands its reader: the watch, the step that asked, and the request the answer belongs to. */
const Asked = Schema.Struct({
  read: Schema.Struct({ watch: Program.DeliveryId, step: Schema.String }),
  token: Schema.Struct({ tool: Schema.String, id: Schema.String }),
});

/** The repo's own pack, built from its files. */
class Built extends Context.Service<Built, Effect.Success<ReturnType<typeof buildPack>>>()(
  "test/Built",
) {}
export const built = Layer.effect(
  Built,
  buildPack(new URL("../../../.kalfa/packs/fabrika/", import.meta.url), "es2022"),
).pipe(Layer.provide(services));

/** An Effect in real time, or what did not come. */
const answered = <A, E, R>(work: Effect.Effect<A, E, R>, missing: string) =>
  Effect.flatMap(
    settled(work, 15_000),
    Option.match({ onNone: () => Effect.die(new Error(missing)), onSome: Effect.succeed }),
  );

/** One listener line, deployed, watched by a member and reopened. Each life waits until more reads its listener's own timer asked for are answered. */
export const catchesUp = Effect.gen(function* () {
  const pack = yield* Built;
  const installation = yield* prepareStartup({
    packs: [pack],
    restart: ProcessLedger.restartAfter([0]),
    changes: [
      {
        _tag: "added",
        parent: "etc",
        entry: { kind: "program", name: "config", id: version(1) },
      },
    ],
    direct: [
      {
        room: "etc",
        path: "/etc/config",
        version: version(1),
        load: Effect.succeed({ ...source("config", "config", []), version: version(1) }),
      },
    ],
  });
  const entry = installation.entries.get(listener)!;
  const [need] = entry.declaration.needs;
  const f = yield* fixture({ id: 1, word: 1, order: false });
  for (const change of pack.changes) yield* f.change(change);
  yield* f.grant("packs", "user", f.them);
  const file = yield* fileOf;
  yield* seed(file, f.ledger);

  const computer = { _tag: "project" as const, project: f.project, place: f.computer };
  const root = id();
  const asked = new Set<string>();
  /** A code host that answers each read as the app does, through the door of the person who watches. */
  const answer = Effect.fnUntraced(function* (person: Member, input: unknown) {
    const { read, token } = Schema.decodeUnknownSync(Asked)(input);
    const isNew = !asked.has(read.step);
    asked.add(read.step);
    const bound = yield* person.bind(listener, entry.version, read.watch, watch);
    const reply = { read, answer: { n: 1 }, hash: "a".repeat(64) };
    const result = { _tag: "success", value: reply };
    const data = { _tag: "tool_answer", token, result };
    yield* bound.answer("read:" + token.id, { _tag: "@read", data });
    return isNew && read.step.startsWith("timer:");
  });
  const open = Effect.gen(function* () {
    // Each life has its own answers. They end before its file closes, so one still on its way fails no later life.
    const scope = yield* Effect.scope;
    const broken = yield* Deferred.make<never, unknown>();
    let count = 0;
    const admission = rules(installation.programs);
    const raw = yield* Layer.build(
      Sqlite.layer(Sqlite.fromNodeSqlite(yield* acquire(file)), defaults, admission.list).pipe(
        Layer.provide(admission.layer),
      ),
    );
    const person = yield* member({ computer, root }, raw, f.guest, installation.programs);
    const startup = yield* opened(
      {
        computer,
        root,
        installation,
        ledger: Context.get(raw, Ledger),
        contracts: new Map([[need!.service.key, need!.contract]]),
        grants: () => true,
        supply: (_choice, contract) => ({
          contract,
          call: (input) =>
            answer(person, input).pipe(
              Effect.tap((counts) => Effect.sync(() => void (count += counts ? 1 : 0))),
              Effect.andThen(Effect.never),
              Deferred.into(broken),
              Effect.forkIn(scope),
              Effect.asVoid,
            ),
        }),
      },
      person,
    );
    /** Waits until this many more reads the listener's own timer asked for have their answer. One that an earlier life asked does not count. */
    const caughtUp = (more: number) =>
      Effect.suspend(() => {
        const wanted = count + more;
        const all = Effect.gen(function* () {
          while (count < wanted) yield* Effect.sleep("50 millis");
        }).pipe(Effect.raceFirst(Deferred.await(broken)));
        return answered(all, "the listener's timer got no answer to a new read");
      });
    return { ...startup, person, caughtUp, ledger: Context.get(raw, Ledger) };
  });

  yield* Effect.scoped(
    Effect.gen(function* () {
      const p = yield* open;
      const reports = yield* answered(
        p.deploy(
          startFile(
            "first",
            [
              "from . use config",
              "from /packs/fabrika use listener",
              "summon config as codehost",
              `summon listener --repo ${repository} --min-watch-interval 0sec --catch-up-every 1sec as changes`,
            ].join("\n"),
          ),
        ),
        "a start never answered",
      );
      expect(reports.map((r) => r.status)).toEqual(["started", "started"]);
      const job = { ...reports[1]!.actual!, name: name("changes") };
      expect(yield* p.person.send(job, "watch", watch)).toMatchObject({ _tag: "accepted" });
      yield* p.caughtUp(2);
    }),
  );
  yield* Effect.scoped(
    Effect.gen(function* () {
      const p = yield* open;
      yield* p.caughtUp(2);
      const lives = yield* read(p.ledger, ProcessLedger.streamOf(name("changes")));
      expect(lives.filter((e) => e.type === "starting")).toHaveLength(1);
    }),
  );
}).pipe(Effect.scoped, Effect.provide(services));
