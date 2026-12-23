// The decided `plan` script on a real project file, with the pack installed as the app installs it. Nothing here pays, reads a ticket or
// saves a plan: each service gives one ready answer, and the planner's late reply goes back through the project host, as an app's would.
import { read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import * as work from "@kalfa/fabrika/work/plan_work";
import { Reserve, reserve } from "@kalfa/fabrika/work/reserve";
import { Ledger, Revision } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { Program, Tool } from "@kalfa/program";
import { Context, Effect, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { computer, database, mounted, place, project } from "./CI.test-support.ts";
import type { buildPacks } from "./Packs.ts";

const brief = Schema.decodeUnknownSync(work.declaration.events.ready.fields.brief)({
  ticket: 7,
  revision: 1,
  author: { _tag: "human", id: "a" },
  title: "Help link",
  titleVersion: 1,
  body: "",
  bodyVersion: 1,
  criteria: [],
  status: "triage",
  assignmentVersion: 1,
  links: [],
});
const plan = {
  source: "ticket/7/plan/v1",
  version: "v1",
  inputs: "i1",
  result: "r1",
  parts: [{ text: "# Plan" }],
  corrections: [],
  project,
  ticket: 7,
  accepted: 1,
  request: { issuer: "p", local: "q" },
} as const;
const question = {
  question: "Where does Help go?",
  choices: [
    { name: "support", means: "Our own page at /support." },
    { name: "outside", means: "The chat provider's page." },
  ],
};

const Event = Schema.Struct({ name: Schema.String, data: Schema.Json });
const Row = Schema.Struct({
  record: Schema.Struct({
    msg: Schema.Struct({
      _tag: Schema.Literal("step_ok"),
      // A script keeps each of its events beside whom it speaks for.
      value: Schema.Struct({
        events: Schema.Array(Schema.Union([Event, Schema.Struct({ event: Event })])),
      }),
    }),
  }),
});
const events = (body: unknown) =>
  Option.match(Schema.decodeUnknownOption(Row)(body), {
    onNone: () => [],
    onSome: ({ record }) =>
      record.msg.value.events.map((saved) => ("event" in saved ? saved.event : saved)),
  });

export const scene = Effect.fnUntraced(function* (
  path: string,
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
) {
  const { caller } = yield* mounted(path, pack, true);
  const senders = [caller] as const;
  let source: Tree["Service"];
  const readBy = Tree.pipe(
    Effect.provide(Tree.layer({ project, computer: place, senders })),
    Effect.map((built) => void (source = built)),
  );
  // One tree for the prepared script and for the host, which holds the file alone while it is open.
  const tree = Tree.of({
    open: (path) => Effect.suspend(() => source.open(path)),
    resume: (read) => Effect.suspend(() => source.resume(read)),
    check: (...args) => Effect.suspend(() => source.check(...args)),
  });
  const planning = yield* Effect.gen(function* () {
    const db = Sqlite.fromNodeSqlite(yield* database(path));
    yield* readBy.pipe(Effect.provide(Sqlite.layer(db)));
    return yield* Script.prepare(pack, "/packs/fabrika", "plan");
  }).pipe(Effect.provideService(Tree, tree), Effect.scoped);

  const asked: Parameters<work.Prepare["Service"]["call"]>[0][] = [];
  const chosen: Parameters<work.Answer["Service"]["call"]>[0][] = [];
  const [, version] = [...planning.versions].find(
    ([program]) => Program.binding(program).name === "/packs/fabrika/work/plan_work",
  )!;
  const services = (host: Node.ProjectHost) =>
    Context.make(ReadTicket, {
      contract: read,
      call: () => Effect.succeed({ _tag: "found", brief } as const),
    }).pipe(
      Context.add(Reserve, {
        contract: reserve,
        call: ({ brief }) => Effect.succeed({ _tag: "held", brief } as const),
      }),
      Context.add(work.Check, {
        contract: work.check,
        call: () => Effect.succeed({ _tag: "absent" } as const),
      }),
      Context.add(work.Prepare, {
        contract: work.prepare,
        call: (input) =>
          Effect.gen(function* () {
            asked.push(input);
            const { id, token, brief } = input;
            const data = Tool.succeed(token, {
              request: id,
              outcome: { _tag: "asks", ...question },
            });
            const original = yield* host.bind("/packs/fabrika/work/plan_work", version, id, {
              _tag: "prepare",
              data: { brief },
            });
            yield* original.answer(
              token.id,
              Schema.decodeUnknownSync(Schema.Json)({ _tag: "@prepared", data }),
            );
          }).pipe(Effect.orDie),
      }),
      Context.add(work.Answer, {
        contract: work.answer,
        call: (input) =>
          Effect.sync(() => {
            chosen.push(input);
            return { _tag: "ready", brief, plan, choice: input.choice } as const;
          }),
      }),
    );
  let trusted: Node.ProjectHost | undefined;
  const runner = yield* Node.openWith(
    { file: path, computer, programs: planning.programs, versions: planning.versions, senders },
    (host) => {
      trusted = host;
      return Effect.as(
        readBy.pipe(Effect.provideService(Ledger, host.ledger)),
        Context.add(services(host), Tree, tree),
      );
    },
  ).pipe(Effect.provideService(Tree, tree));
  const door = SendDoor.bound(project, place, senders);
  const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
  const prompt = yield* live(
    runner
      .fabsh({
        packs: new Map([["fabrika", pack]]),
        script: () => Effect.succeed(planning.declaration),
      })
      .prompt("/public"),
  );
  const type = (line: string, id?: string) =>
    live(prompt.line(line, id === undefined ? undefined : Program.DeliveryId.make(id)));
  // `--by @scribe` must name somebody in the room. Which program it runs is for the provider to judge, and this one takes any.
  yield* type("from /packs/fabrika/work use reserve");
  yield* type("reserve --work land as scribe", "scribe");
  const { ledger } = trusted!;
  // A name counts once its process has started.
  const started = ledger.streams("processes/steps/").pipe(
    Stream.flatMap((stream) => ledger.read(stream, Revision.make(0))),
    Stream.runCollect,
    Effect.map((rows) => rows.some(({ type }) => type === "started")),
  );
  while (!(yield* started)) yield* TestClock.withLive(Effect.sleep("20 millis"));
  /** Each event of this name that the job's processes published, once there are `count`. A script looks for its steps' news every ten seconds. */
  const published = Effect.fnUntraced(function* (event: string, count = 1) {
    for (let n = 0; n < 60; n++) {
      const found: Schema.Json[] = [];
      for (const stream of yield* Stream.runCollect(ledger.streams("journal/")))
        for (const { body } of yield* Stream.runCollect(ledger.read(stream, Revision.make(0))))
          for (const { name, data } of events(body)) if (name === event) found.push(data);
      if (found.length >= count) return found;
      yield* TestClock.adjust("10 seconds");
      yield* TestClock.withLive(Effect.sleep("20 millis"));
    }
    return yield* Effect.die("no " + event);
  });
  return { type, asked, chosen, published, plan };
});
