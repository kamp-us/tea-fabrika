// The decided `plan` script on a real project file, with the pack installed as the app installs it. Nothing here pays, reads a ticket or
// saves a plan: each service gives one ready answer, and the planner's late reply goes back through the project host, as an app's would.
import { read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import * as work from "@kalfa/fabrika/work/plan_work";
import { Reserve, reserve } from "@kalfa/fabrika/work/reserve";
import { Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { Program, Tool } from "@kalfa/program";
import { Context, Effect, Schema } from "effect";

import { computer, database, mounted, place, project } from "./CI.test-support.ts";
import type { buildPacks } from "./Packs.ts";
import { nameScribe, publishedOn, questionOn } from "./Published.test-support.ts";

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
  const type = (line: string, id?: string, question?: string) =>
    live(
      prompt.submit(
        { source: line, ...(question && { question, kind: "script" as const }) },
        id === undefined ? undefined : Program.DeliveryId.make(id),
      ),
    );
  const asks = questionOn((line) => live(prompt.look({ source: line })));
  const { ledger } = trusted!;
  yield* nameScribe(type, ledger);
  const published = publishedOn(ledger);
  return { type, asks, asked, chosen, published, plan };
});
