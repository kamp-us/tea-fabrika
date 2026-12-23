// The project's own process in the whole-run laws of `review`, and of `finish_change` over it. Node runs this file directly: a fresh runner
// over the reviewed programs, with every host coming from `localPrograms`. The reviewer is a stand-in that keeps its book in files, so it
// outlives the process: a turn that was paid is a line, and its answer is there once the law has written it. The process ends itself at the
// point it is told, as one does that lost its power, and never by a signal.
import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { NodeServices } from "@effect/platform-node";
import type { Origin } from "@kalfa/agents/program";
import { source } from "@kalfa/fabrika";
import * as changerequest from "@kalfa/fabrika/changerequest";
import * as ci from "@kalfa/fabrika/ci";
import * as deliver from "@kalfa/fabrika/deliver";
import * as review from "@kalfa/fabrika/review";
import { brief } from "@kalfa/fabrika/tickets/read_ticket";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import * as reserve from "@kalfa/fabrika/work/reserve";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Script, SendDoor, SendFailed, Tree } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { Cause, Context, Effect, Layer, Result, Schema, Stream } from "effect";
import { Digest } from "effect/crypto";

import { editRows } from "./Authors.test-support.ts";
import { eventually, filing, holds } from "./ChangeReads.process.test-support.ts";
import { editsOf, gitSettings, saveNewest, write } from "./Changes.test-support.ts";
import {
  computer,
  database,
  mounted,
  place,
  project,
  publicationsOf,
  read,
  Target,
} from "./CI.test-support.ts";
import { Place } from "./LocalHosts.ts";
import { localPrograms } from "./LocalPrograms.ts";
import { agentOf } from "./ReviewRows.test-support.ts";
import type { Said } from "./ReviewRows.ts";
import type { Reviewers } from "./Reviews.ts";
import { history } from "./TicketHistory.ts";
import { plan, request } from "./Tracker.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

/** Where a life ends: before the prompt is sent, right after it, or once a row of this kind is saved. `never` works until it is told to stop. */
const Stop = Schema.Literals(["take", "send", "sent", "verdict", "looked", "never"]);
const Living = Schema.Struct({
  /** The first life files the ticket and starts the job. A later one only comes back. */
  first: Schema.Boolean,
  stop: Stop,
  by: Schema.String,
  /** Whether the project's file lets `review` publish. */
  may: Schema.Boolean,
  /**
   * Whether the job has two `review` processes, both asked about the same commit. Then the money's yes cannot be had until one of them joined
   * the other's turn, and for one look more, so that it has looked at who asked first.
   */
  two: Schema.Boolean,
  /** The job hands each push of its own to the real `finish_change`, and says how that ends. Otherwise it asks `ci` and `review` itself. */
  finishes: Schema.optionalKey(Schema.Boolean),
});
export const Life = Schema.fromJsonString(Living);
const BRANCH = "fabrikalfa/tea";
const version = ProgramVersion.make("c".repeat(64));
const agents = { forge: agentOf("a-forge", "forge"), scout: agentOf("a-scout", "scout") };

const job = (repository: string, by: string, two: boolean) => `from . use changerequest, ci, review
from ./work use reserve

inputs  take slot.take
        propose writer.propose
        push writer.push
        build builds.check
        check reviewer.check
${two ? "        again second.check\n" : ""}outputs busy { why }
        failed { why }

reserve --work land as slot
changerequest --repository ${repository} --branch ${BRANCH} --target main as writer
ci as builds
review --by @${by} --reviewMaxAge 60sec as reviewer
${two ? `review --by @${by} --reviewMaxAge 60sec as second\n` : ""}
@slot: held         -> held
@slot: busy         -> busy!
@slot: failed       -> failed!
@writer: pushed     -> pushed
@writer: refused    -> refused
@writer: moved      -> moved
@builds: passed     -> passed
@builds: failed     -> red
@builds: canceled   -> canceled
@builds: unchecked  -> unchecked
@reviewer: approved -> approved
@reviewer: changes  -> changes
@reviewer: outdated -> outdated
@reviewer: stuck    -> stuck
${two ? ["approved", "changes", "outdated", "stuck"].map((name) => `@second: ${name} -> ${name}\n`).join("") : ""}`;
interface Kind {
  readonly two: boolean;
  readonly finishes: boolean;
}
/**
 * What `land` will do around `finish_change`: hold the ticket, push, and hand each push on. The writer says `pushed` for a person's push too,
 * so its event goes no further here. In `land` the step `check_push` lets only the job's own push through, and this process does the same.
 */
const finishing = (repository: string, by: string) => `from . use changerequest
from ./work use reserve, finish_change

inputs  take slot.take
        propose writer.propose
        push writer.push
        check checks.check
outputs busy { why }
        failed { why }
        landed { commit }
        stopped {}

reserve --work land as slot
changerequest --repository ${repository} --branch ${BRANCH} --target main as writer
finish_change --by @${by} --reviewMaxAge 60sec as checks

@slot: held           -> held
@slot: busy           -> busy!
@slot: failed         -> failed!
@writer: pushed       -> pushed
@writer: refused      -> refused
@writer: moved        -> moved
@checks: failed       -> red
@checks: changes      -> changes
@checks: merge_failed -> merge_failed
@checks: landed       -> landed!
@checks: stopped      -> stopped!
`;
const packed = (repository: string, by: string, { two, finishes }: Kind) =>
  assemble("fabrika", [
    ...Object.entries({
      changerequest,
      ci,
      deliver,
      review,
      "work/read_change_request": reader,
      "work/reserve": reserve,
    }).map(([path, module]) => ({
      path: path + ".fab.ts",
      version,
      load: Effect.succeed({ ...module, version }),
    })),
    ...(finishes
      ? [
          {
            path: "work/finish_change.fab",
            bytes: readFileSync(new URL("work/finish_change.fab", source)),
          },
        ]
      : []),
    {
      path: "job.fab",
      bytes: new TextEncoder().encode(
        finishes ? finishing(repository, by) : job(repository, by, two),
      ),
    },
  ]);
/** For a process whose laws are about other programs. Nobody may ask it for a review. */
export const unreviewed: NonNullable<Parameters<typeof localPrograms>[3]> = {
  tracker: tracker(),
  reviewers: {
    find: () => Effect.fail({ _tag: "NoReviewer" }),
    issue: () => Effect.die("no reviewer"),
    take: () => Effect.die("no reviewer"),
    send: () => Effect.die("no reviewer"),
    said: () => Effect.die("no reviewer"),
  },
};

const run = Effect.fnUntraced(function* (
  root: string,
  hosts: Place,
  base: string,
  { first, stop, by, may, two, finishes = false }: typeof Living.Type,
) {
  const inside = (name: string) => `${root}/${name}`;
  const tell = (name: string, value: unknown) => {
    writeFileSync(inside(name + ".part"), JSON.stringify(value));
    renameSync(inside(name + ".part"), inside(name));
  };
  const has = (name: string) => existsSync(inside(name));
  const crash = Effect.sync(() => process.exit(0));
  const { repository } = hosts;
  const pack = yield* packed(repository, by, { two, finishes });
  const file = inside("project.db");
  const { caller } = yield* mounted(file, pack, first);
  const senders = [caller] as const;
  let ledger: Ledger["Service"] | undefined;
  const reading = <A, E>(use: (tree: Tree["Service"]) => Effect.Effect<A, E>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const from = ledger
          ? Layer.succeed(Ledger, ledger)
          : Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
        const layer = Tree.layer({ project, computer: place, senders }).pipe(Layer.provide(from));
        return yield* use(Context.get(yield* Effect.orDie(Layer.build(layer)), Tree));
      }),
    );
  const tree = Tree.of({
    open: (...args) => reading((at) => at.open(...args)),
    resume: (...args) => reading((at) => at.resume(...args)),
    check: (...args) => reading((at) => at.check(...args)),
  });

  // ---- the reviewer
  /** The tries for the money's yes that came after one request joined the other's turn. */
  let tries = 0;
  const reviewers: Reviewers = {
    find: ({ name }) =>
      Object.hasOwn(agents, name)
        ? Effect.succeed({
            agent: agents[name as keyof typeof agents],
            origin: {} as Origin,
            brief: null,
          })
        : Effect.fail({ _tag: "NoReviewer" }),
    issue: () =>
      Effect.sync(() => {
        appendFileSync(inside("issued"), "turn\n");
        return {
          reference: `turn-${readFileSync(inside("issued"), "utf8").split("\n").length - 1}`,
        };
      }),
    take: () =>
      Effect.gen(function* () {
        if (two) {
          const rows = yield* Effect.orDie(read(ledger!, "reviews/" + project));
          if (rows.some(({ type }) => type === "joined")) tries++;
          if (tries < 2) return yield* new SendFailed({ reason: "unavailable" });
        }
        return stop === "take" ? yield* crash : undefined;
      }),
    send: ({ reference, basis }) =>
      Effect.gen(function* () {
        if (stop === "send") return yield* crash;
        if (!has(reference)) {
          appendFileSync(inside("paid"), basis.commit + "\n");
          writeFileSync(inside(reference), "");
        }
        if (stop === "sent") return yield* crash;
        return undefined;
      }),
    said: ({ reference }) =>
      Effect.sync(() =>
        has(reference) && has("says-" + reference)
          ? (JSON.parse(readFileSync(inside("says-" + reference), "utf8")) as Said)
          : undefined,
      ),
  };

  const { id, entry } = filing(caller.actsFor);
  // The guard refuses this row once the runner has the file.
  if (first)
    yield* Effect.scoped(
      Effect.gen(function* () {
        const raw = Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)));
        const store = Context.get(yield* Layer.build(raw), Ledger);
        yield* store.append("tracker/" + project, id, entry);
      }),
    );
  const git = Context.get(
    yield* Layer.build(Git.layer({ path: hosts.git, settings: gitSettings })),
    Repository,
  );
  // The project finds an edit by its rows. These only make the commits and the rows.
  const edits = editsOf(git);
  const own = tracker();
  const { installed, script } = yield* Effect.gen(function* () {
    return {
      installed: yield* localPrograms(
        pack,
        hosts,
        [
          {
            subject: "program:fabrika/changerequest",
            relation: "pusher",
            object: `branches:${repository}/fabrikalfa/**`,
          },
          ...(finishes
            ? [
                {
                  subject: "program:fabrika/deliver",
                  relation: "queuer",
                  object: `queue:${repository}`,
                } as const,
              ]
            : []),
          ...(may
            ? [
                {
                  subject: "program:fabrika/review",
                  relation: "checker",
                  object: `checks:${repository}`,
                } as const,
              ]
            : []),
        ],
        { tracker: own, reviewers },
      ),
      script: yield* Script.prepare(pack, "/packs/fabrika", "job"),
    };
  }).pipe(Effect.provideService(Tree, tree));
  const known = new Map<string, readonly [Program.Any, string]>();
  for (const [program, at] of [...installed.versions, ...script.versions])
    if (!known.has(Program.binding(program).name))
      known.set(Program.binding(program).name, [program, at]);
  const runner = yield* Node.openWith(
    {
      file,
      computer,
      programs: [...known.values()].map(([program]) => program),
      versions: new Map(known.values()),
      senders,
      admissions: [
        {
          tag: TicketAdmission,
          // The stand-in for `reserve` saves its own rows. The rows of a review go through the project's guard.
          admission: {
            admit: (entry, tx) =>
              entry.stream.startsWith("reservations/")
                ? Result.void
                : own.admission.admit(entry, tx),
          },
        },
      ],
    },
    (host) => {
      ledger = host.ledger;
      return Effect.map(installed.services(host), (services) =>
        services.pipe(Context.merge(holds(host, caller.actsFor)), Context.add(Tree, tree)),
      );
    },
  ).pipe(Effect.provideService(Tree, tree));
  const held = ledger ?? (yield* Effect.die("installer missing"));
  const rowsOf = (kind: string) =>
    Effect.map(read(held, "reviews/" + project), (rows) =>
      rows.filter(({ type }) => type === kind),
    );
  if (stop === "verdict" || stop === "looked")
    yield* rowsOf(stop).pipe(
      Effect.tap((rows) => (rows.length ? crash : Effect.sleep("1 millis"))),
      Effect.forever,
      Effect.forkScoped,
    );
  const door = SendDoor.bound(project, place, senders);
  const live = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provideService(SendDoor, door), Effect.provideService(Tree, tree));
  const target = Schema.fromJsonString(Target);
  const wait = (...names: string[]) =>
    Effect.repeat(Effect.sleep("20 millis"), { until: () => names.some(has) });
  /** Every message about a commit that a step of the job got from its script, oldest first. */
  const mail = Effect.gen(function* () {
    const streams = yield* Stream.runCollect(held.streams("inbox/flow/"));
    const rows = yield* Effect.forEach(streams, (stream) => read(held, stream));
    return rows
      .flat()
      .toSorted((a, b) => a.position - b.position)
      .flatMap(({ body }) => {
        const { to, message } = body as {
          to?: { id: string };
          message?: { _tag: string; data?: { commit?: string } };
        };
        const commit = message?.data?.commit;
        return to && message && commit && !message._tag.startsWith("@")
          ? [{ to: to.id, input: message._tag, commit }]
          : [];
      });
  });
  /** The job as a person sees it in the job list, again and again. A list that is asked for in the middle of a save comes later. */
  const listing = Effect.scoped(
    live(
      Effect.gen(function* () {
        const prompt = yield* runner.fabsh({ packs: new Map() }).prompt("/public");
        const { inspect } = yield* prompt.display;
        if (!inspect) return yield* Effect.die("missing inspection");
        const { jobs } = yield* inspect("land");
        if (jobs[0]) tell("list", jobs[0]);
        tell("asked", yield* mail);
      }),
    ),
  ).pipe(
    Effect.catchTag("SendFailed", () => Effect.void),
    Effect.andThen(Effect.sleep("1 second")),
    Effect.forever,
  );
  /** Keeps what the job has said so far in a file of its own. */
  const telling = Effect.suspend(() => {
    const at = Schema.decodeUnknownSync(target)(readFileSync(inside("target"), "utf8"));
    const [program, by] = known.get("/packs/fabrika/job")!;
    return publicationsOf(held, program, by)
      .events(at)
      .pipe(
        Effect.tap((rows) =>
          Effect.sync(() =>
            tell(
              "events",
              rows.flatMap(({ event }) =>
                event._tag === "event" || (finishes && event._tag === "ending") ? [event] : [],
              ),
            ),
          ),
        ),
        Effect.andThen(read(held, "reviews/" + project)),
        Effect.tap((rows) =>
          Effect.sync(() =>
            tell(
              "rows",
              rows.map(({ type }) => type),
            ),
          ),
        ),
        Effect.andThen(Effect.sleep("20 millis")),
        Effect.forever,
        Effect.forkScoped,
        Effect.andThen(finishes ? Effect.forkScoped(listing) : Effect.void),
      );
  });

  if (first) {
    const { computer: at, room, writer, sentAt } = entry.body;
    const recipient = Process.Id.make(entry.body.recipient);
    const origin = { project, computer: at, room, recipient, writer, sentAt };
    yield* live(
      own.recordPlan(
        { ...origin, request: request("plan"), senders: [caller] },
        {
          ticket: 1,
          expected: 1,
          plan: plan(""),
        },
      ),
    ).pipe(Effect.provideService(Ledger, held));
    const about = yield* held.transaction((tx) => {
      const { tickets } = Result.getOrThrow(history(tx, { project, computer: place }));
      return tickets.get(1)!.brief;
    });
    const to = yield* Effect.scoped(
      live(
        Effect.gen(function* () {
          const prompt = yield* runner
            .fabsh({
              packs: new Map([["fabrika", pack]]),
              script: () => Effect.succeed(script.declaration),
            })
            .prompt("/public");
          const imported = yield* prompt.line("from /packs/fabrika use job");
          if (imported._tag !== "local") return yield* Effect.die(imported);
          const reply = yield* prompt.line("job as land");
          if (reply._tag !== "accepted") return yield* Effect.die(reply);
          const sent = (yield* runner.find()).find(
            ({ decision }) => decision._tag === "accepted" && decision.entry === reply.entry,
          )!;
          const step = yield* eventually("the start", runner.step(sent.send));
          if (step.result._tag !== "started") return yield* Effect.die(step.result);
          writeFileSync(
            inside("target"),
            Schema.encodeSync(target)({
              name: step.result.to.name,
              id: step.result.to.id,
              owner: step.to.id,
            }),
          );
          return step.result.to;
        }),
      ),
    );
    yield* telling;
    const send = Effect.fnUntraced(function* (id: string, message: Schema.Json) {
      const { _tag } = yield* live(runner.submit(to, Program.DeliveryId.make(id), message));
      if (_tag !== "accepted") return yield* Effect.die(`${id}: ${_tag}`);
    });
    yield* send("take", {
      _tag: "take",
      data: Schema.encodeSync(Schema.Struct({ brief }))({ brief: about }),
    });
    yield* eventually(
      "the reservation",
      Effect.map(read(held, "reservations/" + project), (rows) => rows[0]),
    );
    const edit = editRows(
      (stream, id, type, body) => held.append(stream, EntryId.make(id), { type, body }),
      project,
    );
    /** One commit of a builder of this job, on `parent`, pushed by its writer and built. */
    const publish = Effect.fnUntraced(function* (n: number, parent: CommitId, message: string) {
      const asker = { job: to.id, turn: String(n) };
      const drawn = [{ message, edit: write("tea", asker.turn) }];
      const commits = yield* edits.accept(asker, parent, drawn);
      yield* edit(agents.forge, 1, parent, "open", to.id, edits.all().at(-1));
      yield* saveNewest(held, edits);
      yield* send(
        "publish" + n,
        n === 1
          ? { _tag: "propose", data: { ...asker, base: parent, commits } }
          : { _tag: "push", data: { ...asker, parent, commits } },
      );
      const commit = yield* eventually(
        "push " + n,
        Effect.map(read(held, "os/branch-outcomes"), (rows) => {
          const row = rows.filter(({ type }) => type === "answered")[n - 1];
          return row && CommitId.make((row.body as { answer: { commit: string } }).answer.commit);
        }),
      );
      tell("pushed" + n, commit);
      if (!finishes) yield* send("build" + n, { _tag: "build", data: { commit } });
      yield* send("check" + n, { _tag: "check", data: { commit } });
      if (two) yield* send("again" + n, { _tag: "again", data: { commit } });
      return commit;
    });
    const parent = yield* publish(1, CommitId.make(base), "Add tea");
    if (stop === "never") {
      yield* wait("next", "stop");
      if (has("next")) yield* publish(2, parent, "More tea");
    }
  }
  if (!first) yield* telling;
  yield* wait("stop");
});

if (import.meta.main) {
  const [root = "", place, base = "", life] = process.argv.slice(2);
  await Effect.runPromise(
    run(
      root,
      Schema.decodeUnknownSync(Schema.fromJsonString(Place))(place),
      base,
      Schema.decodeUnknownSync(Life)(life),
    ).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          writeFileSync(root + "/error", Cause.pretty(cause));
        }),
      ),
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
