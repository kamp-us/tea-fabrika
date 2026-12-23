import { ChangeRequest, Check, CodeHost, Read } from "@kalfa/codehost";
import * as Local from "@kalfa/codehost/local";
import { assign, AssignTicket } from "@kalfa/fabrika/tickets/assign_ticket";
// The decided `prepare_change` script on a real project file, with the pack installed as the app installs it. `desk` has a stand-in host for
// each step, which writes down every call it gets. `world` has the project's own ticket record and reservations, a code host over Git and
// SQLite files and the real planner host, and there only the agent is a stand-in. Each project here can be closed and opened again. Time is the test clock's.
import { read, ReadTicket } from "@kalfa/fabrika/tickets/read_ticket";
import * as work from "@kalfa/fabrika/work/plan_work";
import * as reader from "@kalfa/fabrika/work/read_change_request";
import { Reserve, reserve } from "@kalfa/fabrika/work/reserve";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import * as Ref from "@kalfa/git/Ref";
import { Repository } from "@kalfa/git/Repository";
import { EntryId, Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { AcceptedEdits, BranchHosts, ChangeHosts, QueueHosts, SendDoor, Tree } from "@kalfa/os";
import * as Node from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Latch,
  Layer,
  Match,
  Option,
  Result,
  Schema,
} from "effect";

import { become, queueAs } from "./ChangeReads.test-support.ts";
import { installChangeReads } from "./ChangeReads.ts";
import { editsOf, gitSettings, repository, write } from "./Changes.test-support.ts";
import { installChanges } from "./Changes.ts";
import { database, mounted, place, project, read as rowsOf, Target } from "./CI.test-support.ts";
import { deliveryHost } from "./Delivery.test-support.ts";
import { scene as folder } from "./LocalHosts.test-support.ts";
import type { buildPacks } from "./Packs.ts";
import { joined, planning } from "./PlanningHost.test-support.ts";
import { type Installed, type Life, stage, until } from "./ScriptStage.test-support.ts";
import { history, idOf } from "./TicketHistory.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";

const ROOM = "/packs/fabrika/work/";
const SCRIPT = ROOM + "prepare_change";
const TICKETS = "/packs/fabrika/tickets/";
/** The first job of the `ChangeReads` laws, which a law puts beside the real programs. */
const FIRST = "/packs/fabrika/first";
const PLANNER = ROOM + "plan_work";
const READER = ROOM + "read_change_request";
type Pack = Effect.Success<ReturnType<typeof buildPacks>>;
type Brief = (typeof work.check.input.Type)["brief"];
type Plan = Extract<typeof work.check.answer.Type, { _tag: "ready" }>["plan"];
const toJson = Schema.decodeUnknownSync(Schema.Json);

/** Starts the script as a person does. */
const prepares = (life: Life, ticket: number) =>
  life.start(SCRIPT, `prepare_change --ticket ${ticket} --by @scribe as start`, "start");

// ---- stand-in hosts for every step

const PERSON = { _tag: "human", id: "a" } as const;
const NOOR = { _tag: "human", id: "noor" } as const;
const FOUND: Brief = Schema.decodeUnknownSync(work.declaration.events.ready.fields.brief)({
  ticket: 12,
  revision: 1,
  author: PERSON,
  title: "Help link",
  titleVersion: 1,
  body: "",
  bodyVersion: 1,
  criteria: [],
  status: "triage",
  assignmentVersion: 1,
  links: [],
});
/** The ticket after a host gave it an assignee: one revision on, so that each later step shows which brief it got. */
const ASSIGNED: Brief = { ...FOUND, revision: 2, assignmentVersion: 2, assignee: NOOR };
const planOf = (version: string): Plan => ({
  source: "ticket/12/plan/" + version,
  version,
  inputs: "i1",
  result: "r1",
  parts: [{ text: "# Plan" }],
  corrections: [],
  project,
  ticket: FOUND.ticket,
  accepted: 1,
  request: { issuer: "p", local: "q" },
});
export const COMMIT = "3f2a9c1".padEnd(40, "0");
const QUESTION = {
  question: "Where does Help go?",
  choices: [
    { name: "support", means: "Our own page at /support." },
    { name: "outside", means: "The chat provider's page." },
  ],
} as const;

type Bound = Effect.Success<ReturnType<Node.PayingHost["bind"]>>;
/** Gives a late answer to a saved request back through the project, as an app's host does. */
const late = (
  host: Node.PayingHost,
  version: ProgramVersion,
  path: string,
  id: Program.DeliveryId,
  { _tag, brief }: { readonly _tag: "read" | "prepare"; readonly brief: Brief },
  token: { readonly id: Parameters<Bound["answer"]>[0] },
  answer: { readonly _tag: string; readonly data: unknown },
) =>
  host.bind(path, version, id, toJson({ _tag, data: { brief } })).pipe(
    Effect.flatMap((original) => original.answer(token.id, toJson(answer))),
    Effect.orDie,
  );

export type Step = "ticket" | "reserve" | "assign" | "look" | "check" | "prepare" | "answer";
/** What the hosts say, a passing answer for each step first. */
export interface Says {
  readonly ticket: "found" | "missing";
  readonly slot: "held" | "busy" | "failed";
  readonly owner: "assigned" | "kept" | "failed";
  readonly change:
    | "absent"
    | "open"
    | "queued"
    | "merged"
    | "closed"
    /** It will never be able to say. */
    | "denied"
    | "invalid";
  /** What the free check finds. `unsure`: it says that nobody can tell, which is no way to a paid turn. */
  readonly plan: "none" | "fits" | "unsure";
  /** How the paid turn ends. `again`: not at all, while the plan is asked for a second time. */
  readonly turn: "ready" | "asks" | "cut" | "again";
}
/** A host that cannot answer: it says so, or it says nothing at all. A reader says why it waits. */
export type Quiet = "says so" | "is silent" | reader.Why;

export const desk = Effect.fnUntraced(function* (file: string, pack: Pack, says: Says) {
  /** Every call, in order, with the revision of the brief that came with it. */
  const calls: string[] = [];
  /** Every piece of work that a host did for good. Asking again for the same one gives the saved answer. */
  const done: string[] = [];
  const saved = new Map<string, unknown>();
  let quiet: { readonly step: Step; readonly how: Quiet } | undefined;
  let stop:
    | {
        readonly at: number;
        readonly answered: boolean;
        readonly reached: Deferred.Deferred<void>;
      }
    | undefined;
  const isQuiet = (step: Step) => quiet?.step === step;
  const spoken = (step: Step) =>
    Effect.repeat(Effect.sleep("1 second"), { until: () => !isQuiet(step) });
  /** One call of a host: written down, done once for each request, and answered unless the project stops here. */
  const asked = <A>(step: Step, id: string, about: string, make: () => A) =>
    Effect.gen(function* () {
      const label = `${step} ${about}`;
      calls.push(label);
      const at = calls.length;
      if (isQuiet(step)) yield* spoken(step);
      const key = step + ":" + id;
      if (!saved.has(key)) {
        saved.set(key, make());
        done.push(label);
      }
      if (stop?.at === at) {
        yield* Deferred.succeed(stop.reached, undefined);
        if (!stop.answered) return yield* Effect.never;
      }
      // SAFETY: only this call's own answer is kept under this key.
      return saved.get(key) as A;
    });
  /** The same for a host that can say it has no answer now. */
  const orNotNow = <A, B>(
    step: Step,
    id: string,
    about: string,
    make: () => A,
    notNow: B,
  ): Effect.Effect<A | B> =>
    Effect.suspend((): Effect.Effect<A | B> => {
      if (!isQuiet(step) || quiet?.how !== "says so") return asked(step, id, about, make);
      calls.push(`${step} ${about}`);
      return Effect.succeed(notNow);
    });
  const at = ({ revision }: Brief) => "r" + revision;

  const services: Installed["services"] = (host, versionOf) =>
    Effect.gen(function* () {
      const scope = yield* Effect.scope;
      const reading = ReadTicket.of({
        contract: read,
        call: ({ args, id }) =>
          orNotNow(
            "ticket",
            id,
            String(args.ticket),
            () =>
              says.ticket === "found"
                ? ({ _tag: "found", brief: FOUND } as const)
                : ({ _tag: "missing", why: "No local ticket" } as const),
            { _tag: "failed", reason: "unavailable" } as const,
          ),
      });
      const reserving = Reserve.of({
        contract: reserve,
        call: ({ args, brief, id }) =>
          orNotNow(
            "reserve",
            id,
            `${args.work} ${at(brief)}`,
            () =>
              Match.value(says.slot).pipe(
                Match.when("held", () => ({ _tag: "held", brief }) as const),
                Match.when("busy", () => ({ _tag: "busy", why: "Work already reserved" }) as const),
                Match.when("failed", () => ({ _tag: "failed", why: "Request refused" }) as const),
                Match.exhaustive,
              ),
            { _tag: "unavailable" } as const,
          ),
      });
      const assigning = AssignTicket.of({
        contract: assign,
        call: ({ change, id }) =>
          change._tag === "assign"
            ? Effect.die("the script names nobody")
            : orNotNow(
                "assign",
                id,
                at(change.brief),
                () =>
                  ({
                    _tag: "landing",
                    answer: Match.value(says.owner).pipe(
                      Match.when(
                        "assigned",
                        () => ({ _tag: "assigned", brief: ASSIGNED }) as const,
                      ),
                      Match.when("kept", () => ({ _tag: "kept", brief: change.brief }) as const),
                      Match.when(
                        "failed",
                        () => ({ _tag: "failed", why: "Request refused" }) as const,
                      ),
                      Match.exhaustive,
                    ),
                  }) as const,
                { _tag: "unavailable" } as const,
              ),
      });
      const following = reader.Follow.of({
        contract: reader.follow,
        call: ({ id, brief, seen, token }) =>
          Effect.gen(function* () {
            const found: reader.Look =
              says.change === "absent"
                ? { _tag: "absent" }
                : says.change === "denied" || says.change === "invalid"
                  ? { _tag: "refused", reason: says.change }
                  : { _tag: says.change, change: 3, patchSet: 1, commit: COMMIT, others: [] };
            const { how } = quiet?.step === "look" ? quiet : {};
            const wait = typeof how === "object" ? how : undefined;
            if (wait) calls.push("look " + at(brief));
            else yield* asked("look", id, at(brief), () => found);
            yield* Effect.gen(function* () {
              // It tells why it waits once, and then only what is new.
              if (wait && !seen) {
                const look: reader.Look = { _tag: "waiting", why: [wait] };
                return yield* late(
                  host,
                  versionOf(READER),
                  READER,
                  id,
                  { _tag: "read", brief },
                  token,
                  {
                    _tag: "@followed",
                    data: Tool.succeed(token, { id, look }),
                  },
                );
              }
              yield* spoken("look");
              yield* late(host, versionOf(READER), READER, id, { _tag: "read", brief }, token, {
                _tag: "@followed",
                data: Tool.succeed(token, { id, look: found }),
              });
            }).pipe(Effect.forkIn(scope));
          }),
      });
      const checking = work.Check.of({
        contract: work.check,
        call: ({ args, brief, id }) =>
          orNotNow(
            "check",
            id,
            `${at(brief)} by ${args.by.name}`,
            () =>
              Match.value(says.plan).pipe(
                Match.when("none", () => ({ _tag: "absent" }) as const),
                Match.when(
                  "fits",
                  () => ({ _tag: "ready", brief, plan: planOf("saved") }) as const,
                ),
                Match.when("unsure", () => ({ _tag: "wait", reason: "unverified" }) as const),
                Match.exhaustive,
              ),
            { _tag: "unavailable" } as const,
          ),
      });
      const preparing = work.Prepare.of({
        contract: work.prepare,
        call: ({ args, brief, id, token }) =>
          Effect.gen(function* () {
            const about = `${at(brief)} by ${args.by.name}`;
            const outcome = yield* asked("prepare", id, about, () =>
              Match.value(says.turn).pipe(
                Match.when("ready", () => ({ _tag: "ready", brief, plan: planOf("new") }) as const),
                Match.when("asks", () => ({ _tag: "asks", ...QUESTION }) as const),
                Match.when("cut", () => ({ _tag: "blocked", why: "cut" }) as const),
                Match.when("again", () => undefined),
                Match.exhaustive,
              ),
            );
            if (!outcome) return;
            yield* late(host, versionOf(PLANNER), PLANNER, id, { _tag: "prepare", brief }, token, {
              _tag: "@prepared",
              data: Tool.succeed(token, { request: id, outcome }),
            }).pipe(Effect.forkIn(scope));
          }),
      });
      const answering = work.Answer.of({
        contract: work.answer,
        call: ({ choice, id }) =>
          orNotNow(
            "answer",
            id,
            choice,
            () => ({ _tag: "ready", brief: ASSIGNED, plan: planOf(choice), choice }) as const,
            { _tag: "unavailable" } as const,
          ),
      });
      return Context.make(ReadTicket, reading).pipe(
        Context.add(Reserve, reserving),
        Context.add(AssignTicket, assigning),
        Context.add(reader.Follow, following),
        Context.add(work.Check, checking),
        Context.add(work.Prepare, preparing),
        Context.add(work.Answer, answering),
      );
    });
  const { open, prepared } = yield* stage(file, pack, [SCRIPT], () =>
    Effect.succeed({ programs: new Map(), services }),
  );
  return {
    /** The typed script as the runner has it. */
    script: prepared.get(SCRIPT)!,
    open,
    calls,
    done,
    start: (life: Life) => prepares(life, FOUND.ticket),
    /** From now on this step's host cannot answer, until it is told to again. */
    hush: (step: Step, how: Quiet) => void (quiet = { step, how }),
    speak: () => void (quiet = undefined),
    /** Marks the n-th call, which is answered or not, and gives the wait for it. Whoever waits closes the project then. */
    stopAt: Effect.fnUntraced(function* (at: number, answered: boolean) {
      const reached = yield* Deferred.make<void>();
      stop = { at, answered, reached };
      return until(
        "call " + at,
        Effect.map(Deferred.isDone(reached), (is) => is || undefined),
      );
    }),
    /** Waits until this host is asked, after the calls that were there before. */
    heard: (step: Step, before = 0) =>
      until(
        step,
        Effect.sync(
          () => calls.slice(before).some((call) => call.startsWith(step + " ")) || undefined,
        ),
      ),
    /** Asks the planner of a running script a second time whether there is a plan. The script itself has no line that does. */
    askAgain: Effect.fnUntraced(function* (life: Life, job: typeof Target.Type) {
      const planner = yield* life.stepOf(job, 3);
      yield* life.send(planner, "again", { _tag: "check", data: { brief: toJson(ASSIGNED) } });
    }),
    /** Types the answer, once the planner asked its question. */
    choose: Effect.fnUntraced(function* (life: Life, job: typeof Target.Type, choice: string) {
      const planner = yield* life.stepOf(yield* life.stepOf(job, 3), 0);
      yield* until(
        "the question",
        Effect.map(life.said(PLANNER, planner), (all) =>
          all.find((event) => event._tag !== "ended" && event.name === "asks"),
        ),
      );
      yield* life.type(`@start answer --choice ${choice}`, "choice");
    }),
  };
});

// ---- the project's own records and a real code host

/** What the first job's change is by the time the second job starts. `none`: the first job was stopped before it asked for one. */
export type Left = "none" | "open" | "queued" | "merged" | "closed";

export const world = Effect.fnUntraced(function* (
  pack: Pack,
  /** The branch that the first job's script writes to, or none when the app names it. Then the saved row of the first push says which. */
  named: string | undefined,
  /** What the planner's agent answers. */
  says: string,
) {
  const s = yield* folder;
  let branch = named;
  // The clock here runs ahead of the machine, so a limit on a Git command would be over before the command is.
  const settings = { ...gitSettings, limits: { ...gitSettings.limits, time: "12 hours" } };
  const git = Context.get(
    yield* Layer.build(Git.layer({ path: s.place.git, settings })),
    Repository,
  );
  const db = Sqlite.fromNodeSqlite(yield* database(s.place.changes));
  const code = yield* deliveryHost(git, db);
  yield* code.setRule(".github/**");
  const { local } = code;
  const writer = Context.get(local, CodeHost.CommitWriter);
  const opener = Context.get(local, CodeHost.OpenWriter);
  /** While one of these is closed a push has no end. `look`: nothing of it is saved. `push`: nothing of it is at the code host. `opened`: all of it is, but no answer came. */
  const gates = {
    look: yield* Latch.make(true),
    push: yield* Latch.make(true),
    opened: yield* Latch.make(true),
  };
  /** What the first job had built and checked before it asks for its change. */
  const edits = editsOf(git);
  const branches = BranchHosts.local(
    repository,
    git,
    Effect.succeed(
      CodeHost.CommitWriter.of({ write: (push) => gates.push.whenOpen(writer.write(push)) }),
    ),
  );
  /** The branch that the project's file says a change goes to, from the next time it opens. */
  let target = "main";
  const hosts = Context.make(QueueHosts, code.hosts).pipe(
    Context.add(AcceptedEdits, edits.service),
    Context.add(BranchHosts, {
      ...branches,
      head: (...at) => gates.look.whenOpen(branches.head(...at)),
    }),
    Context.add(
      ChangeHosts,
      ChangeHosts.local(repository, git, {
        host: Context.get(local, CodeHost.CodeHost),
        patchSets: Context.get(local, Local.PatchSets),
        opener: Effect.succeed(
          CodeHost.OpenWriter.of({
            write: (ask) => Effect.tap(opener.write(ask), gates.opened.await),
          }),
        ),
      }),
    ),
  );
  // The ticket hosts and the rule on what may be saved belong together. No installed host answers `reserve` or `assign_ticket` yet (4320).
  const tickets = tracker();
  const file = s.root + "/project.db";
  const install = Effect.fnUntraced(function* ({
    caller,
    device,
  }: Effect.Success<ReturnType<typeof mounted>>) {
    if (!device) return yield* Effect.die("no device");
    let opened: Node.PayingHost | undefined;
    const agent = yield* joined(file, caller, device);
    const planner = yield* planning(pack, {
      tracker: tickets,
      caller,
      agent,
      says,
      opened: () => opened!,
    }).install.pipe(Effect.provideService(Repository, git));
    const poll = Duration.seconds(1);
    /** The project's file is read again each time it opens, so this is too. */
    const changing = Effect.suspend(() =>
      installChanges(pack, {
        repository,
        target: Ref.BranchName.make(target),
        poll,
        relationships: [
          {
            subject: "program:fabrika/changerequest",
            relation: "pusher",
            object: `branches:${repository}/fabrikalfa/**`,
          },
        ],
      }),
    ).pipe(Effect.provideContext(hosts), Effect.provideService(Tree, yield* Tree));
    const changes = yield* changing;
    const reads = yield* installChangeReads(pack, { repository, poll });
    const programs = new Map<Program.Any, string>([
      [changes.program, changes.version],
      [reads.program, reads.version],
      [planner.program, planner.version],
    ]);
    const services: Installed["services"] = (host, versionOf) =>
      Effect.gen(function* () {
        opened = host;
        /** The saved request of the step that asks, as the project itself checks and names it. */
        const origin = Effect.fnUntraced(function* (path: string, id: Program.DeliveryId) {
          const step = yield* ProcessLedger.currentDelivery;
          if (!step) return yield* Effect.die("no delivery");
          const row = yield* host.ledger.transaction((tx) =>
            Option.getOrThrow(tx.get(InboxLedger.streamOf(step.name), EntryId.make(id))),
          );
          const { send, to, message } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(row.body);
          const writer = versionOf(path);
          const { recipient, senders } = yield* host.bind(path, writer, id, message);
          const request = { issuer: send.issuer, local: EntryId.make(send.local) };
          const scope = {
            project,
            computer: place,
            room: to.room,
            recipient,
            writer,
            sentAt: row.arrivedAt,
            request,
          };
          const operation = path.slice(path.lastIndexOf("/") + 1);
          return {
            bound: { ...scope, senders },
            asked: {
              id: Program.DeliveryId.make(idOf(request)),
              metadata: {
                identity: { _tag: "stamped", senders },
                tickets: { ...scope, operation },
              },
            },
            /** The outermost script the step belongs to, as this request saw the ticket. */
            jobFor: ({ ticket, revision }: Brief) =>
              Effect.map(host.jobOf([path, writer, id, message]), (job) => ({
                id: job,
                step: step.name,
                project,
                ticket,
                revision,
              })),
            live: Context.make(Ledger, host.ledger).pipe(
              Context.add(SendDoor, SendDoor.bound(project, place, senders)),
            ),
          } as const;
        });
        return Context.make(ReadTicket, {
          contract: read,
          call: ({ args, id }) =>
            Effect.gen(function* () {
              const { bound, asked, live } = yield* origin(TICKETS + "read_ticket", id);
              const { reading } = yield* tickets
                .bind({ ...bound, _tag: "read_ticket", args })
                .pipe(Effect.provideContext(live));
              return yield* reading.call({ args, ...asked });
            }).pipe(Effect.orDie),
        }).pipe(
          Context.add(Reserve, {
            contract: reserve,
            call: ({ args, brief, id }) =>
              Effect.gen(function* () {
                const { bound, asked, jobFor, live } = yield* origin(ROOM + "reserve", id);
                const { reserving } = yield* tickets
                  .bind({ ...bound, _tag: "reserve", args, brief, job: yield* jobFor(brief) })
                  .pipe(Effect.provideContext(live));
                return yield* reserving.call({ args, brief, ...asked });
              }).pipe(Effect.orDie),
          }),
          Context.add(AssignTicket, {
            contract: assign,
            call: ({ change, id }) =>
              Effect.gen(function* () {
                const { bound, asked, jobFor, live } = yield* origin(TICKETS + "assign_ticket", id);
                const job = change._tag === "if_empty" ? { job: yield* jobFor(change.brief) } : {};
                const { assigning } = yield* tickets
                  .bind({ ...bound, _tag: "assign_ticket", change, ...job })
                  .pipe(Effect.provideContext(live));
                return yield* assigning.call({ change, ...asked });
              }).pipe(Effect.orDie),
          }),
          Context.merge(yield* planner.services(host)),
          Context.merge(
            Context.merge(yield* (yield* changing).services(host), yield* reads.services(host)),
          ),
        );
      }).pipe(Effect.orDie);
    return {
      programs,
      admissions: [{ tag: TicketAdmission, admission: tickets.admission }],
      services,
    };
  }, Effect.provideContext(hosts));
  const { open, caller } = yield* stage(file, pack, [SCRIPT, FIRST], install);
  const ticketOf = (life: Life) =>
    life.ledger.transaction(
      (tx) => Result.getOrThrow(history(tx, { project, computer: place })).tickets.get(1)!.brief,
    );

  /** Files ticket 1 as the person who starts everything here, and gives it to somebody else. */
  const files = Effect.fnUntraced(function* (life: Life) {
    const issuer = Process.Id.make("00000000-0000-4000-8000-0000000000aa");
    const senders = [caller] as const;
    const scope = {
      project,
      computer: place,
      room: "public",
      recipient: issuer,
      writer: ProgramVersion.make("f".repeat(64)),
      sentAt: 1,
      request: { issuer, local: EntryId.make("file") },
    };
    const args = { title: "Help link", body: "", criteria: ["Help opens a page."] };
    const { filing } = yield* tickets
      .bind({ ...scope, senders, _tag: "file_ticket", args })
      .pipe(
        Effect.provideService(Ledger, life.ledger),
        Effect.provideService(SendDoor, SendDoor.bound(project, place, senders)),
      );
    yield* filing.call({
      args,
      id: Program.DeliveryId.make(idOf(scope.request)),
      metadata: {
        identity: { _tag: "stamped", senders },
        tickets: { ...scope, operation: "file_ticket" },
      },
    });
    const giver = yield* life.start(TICKETS + "assign_ticket", "assign_ticket as giver", "giver");
    yield* life.send(giver, "give", {
      _tag: "assign",
      data: { ticket: 1, expected: { assignmentVersion: 1 }, assignee: NOOR },
    });
    yield* until(
      "the assignee",
      Effect.map(ticketOf(life), ({ assignee }) => assignee),
    );
  });
  /** Starts a job of its own script, which holds the ticket unless it is told not to. */
  const begins = Effect.fnUntraced(function* (life: Life, name = "first_job", holds = true) {
    const job = yield* life.start(FIRST, "first as " + name, name);
    const take = Effect.gen(function* () {
      const about = yield* ticketOf(life);
      const before = (yield* rowsOf(life.ledger, "reservations/" + project)).length;
      yield* life.send(job, name + "-take", { _tag: "take", data: { brief: toJson(about) } });
      yield* until(
        "the reservation",
        Effect.map(rowsOf(life.ledger, "reservations/" + project), (rows) => rows[before]),
      );
    });
    if (holds) yield* take;
    return { job, take, writer: yield* life.stepOf(job, 1) };
  });
  /** An accepted edit of this job and turn on `on`, as a request names it. With no text there are no commits. */
  const built = Effect.fnUntraced(function* (
    job: string,
    turn: string,
    on: CommitId,
    text?: string,
  ) {
    const asker = { job, turn };
    const tea = [{ message: "Add " + text, edit: write("tea", text ?? "") }];
    return { ...asker, commits: text ? yield* edits.accept(asker, on, tea) : [] };
  });
  const stops = Effect.fnUntraced(function* (
    life: Life,
    { name }: typeof Target.Type,
    called = "first_job",
  ) {
    yield* life.type(`kill @${called} --yes`, "kill-" + called);
    yield* until(
      "the end of " + called,
      Effect.map(rowsOf(life.ledger, ProcessLedger.streamOf(name)), (rows) =>
        rows.find(({ type }) => type === "released"),
      ),
    );
  });
  /** The first job: it holds the ticket, asks for a change unless there is none to be, and is stopped. */
  const works = Effect.fnUntraced(function* (
    life: Life,
    left: Left,
    /** The row of its push that it is stopped after. `decision` is saved last before the code host is asked, and the writer reads files before it. */
    after: "decision" | "settled" | "answered" = "answered",
  ) {
    const { job } = yield* begins(life);
    if (left !== "none") {
      const data = { base: s.base, ...(yield* built(job.id, "1", s.base, "1")) };
      yield* life.send(job, "propose", { _tag: "propose", data });
      yield* until(
        "the push",
        Effect.map(
          rowsOf(life.ledger, after === "decision" ? "os/branch-writes" : "os/branch-outcomes"),
          (rows) => rows.find(({ type }) => type === after),
        ),
      );
      branch ??= (yield* outcomes(life)).find(({ _tag }) => _tag === "asked")?.["branch"] as string;
    }
    yield* stops(life, job);
  });
  /** What the project saved of every publish, oldest first. */
  const outcomes = (life: Life) =>
    Effect.map(rowsOf(life.ledger, "os/branch-outcomes"), (rows) =>
      rows.map(({ body }) => body as Schema.JsonObject),
    );
  const commit = Effect.sync(() => s.bare("rev-parse", branch!));
  /** What a person or the queue did to the change since. */
  const moves = Effect.fnUntraced(function* (left: Left) {
    if (left === "none" || left === "open") return;
    const filter = new ChangeRequest.Filter({
      source: new ChangeRequest.SourceBranch({
        repository: Option.some(repository),
        name: Ref.BranchName.make(branch!),
      }),
    });
    const [change] = yield* Context.get(local, CodeHost.CodeHost).get(
      Read.Read.changeRequests(repository, filter),
    );
    if (left === "closed") return yield* become(db, change!.id, { _tag: "Closed" });
    const c1 = CommitId.make(yield* commit);
    yield* Check.postCheck(repository, c1, {
      name: Check.CheckName.make("ci"),
      state: "Passed",
    }).pipe(Effect.provideContext(local));
    yield* queueAs(local, "queue", change!.id, c1);
    if (left === "merged" && !(yield* code.merge)) return yield* Effect.die("no merge");
  });
  return {
    open,
    file: files,
    works,
    begins,
    built,
    stops,
    outcomes,
    moves,
    /** Saves one more row of a publish while the project is closed. */
    saves: Effect.fnUntraced(function* (type: string, body: Schema.JsonObject) {
      const ledger = yield* Ledger.pipe(
        Effect.provide(Sqlite.layer(Sqlite.fromNodeSqlite(yield* database(file)))),
      );
      yield* ledger.append("os/branch-outcomes", EntryId.make(type), { type, body });
    }, Effect.scoped),
    /** Changes the target in the project's file, as a person does while the project is down. */
    aims: (at: string) => {
      target = at;
    },
    base: s.base,
    bare: s.bare,
    gates,
    /** Every row that the project's file has of paid turns. */
    turns: (life: Life) => rowsOf(life.ledger, "os/turns"),
    /** The commit the first job pushed. */
    commit,
    ticketOf,
    start: (life: Life) => prepares(life, 1),
    /** Why the reader of the running script waits now, or nothing before its first look. */
    waits: Effect.fnUntraced(function* (life: Life, job: typeof Target.Type) {
      const { name } = yield* life.stepOf(job, 2);
      const rows = yield* rowsOf(life.ledger, InboxLedger.streamOf(name));
      return rows.flatMap(({ body }) =>
        Option.toArray(
          Option.map(isWaiting(body), ({ message }) => message.data.result.value.look.why),
        ),
      );
    }),
  };
});
const isWaiting = Schema.decodeUnknownOption(
  Schema.Struct({
    message: Schema.TaggedStruct("@followed", {
      data: Schema.Struct({
        result: Schema.Struct({
          value: Schema.Struct({
            look: Schema.TaggedStruct("waiting", { why: Schema.Array(Schema.Json) }),
          }),
        }),
      }),
    }),
  }),
);
