/**
 * Answers `push` and `check_push` from the project's own saved rows: which commits of a verified edit are not on the branch yet, and whether
 * what the change request writer said is true.
 *
 * What landed is never guessed from files. The writer saves the accepted ids of each request in order, and one row for each commit that
 * landed, so the first commit without such a row is where the next push begins.
 */
import type { RepositoryPath } from "@kalfa/codehost";
import * as changerequest from "@kalfa/fabrika/changerequest";
import { CommitId } from "@kalfa/fabrika/checks";
import * as check from "@kalfa/fabrika/work/check_push";
import { Edit } from "@kalfa/fabrika/work/edit";
import * as push from "@kalfa/fabrika/work/push";
import { child, EntryId, EntryName, type Transaction } from "@kalfa/ledger";
import {
  acceptedOn,
  answering,
  Pack,
  PackRefused,
  Publications,
  SendFailed,
  sentTo,
} from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
import { Process, Program, Tool } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, type Duration, Effect, Option, Result, Schedule, Schema } from "effect";

import type { buildPacks } from "./Packs.ts";
import { isWithin } from "./Reservations.ts";
import { entriesOf, strict, type TicketFailure, unavailable, type View } from "./TicketHistory.ts";
import type { tracker } from "./Tracker.ts";

type Submit = typeof push.submit.input.Type;
type Question = typeof check.records.input.Type;
type Report = check.Report;
type Look = check.Look;
type Id = typeof Process.Id.Type;

/** What the builder's rows say of one edit. `Edits.ts` writes them, and only these parts are read here. */
const EditRow = Schema.TaggedUnion({
  asked: {
    request: EntryId,
    job: Process.Id,
    ticket: Program.PositiveInt,
    /** Of the reservation the turn was paid under. */
    version: Program.PositiveInt,
  },
  taken: {},
  accepted: { request: EntryId, edit: Edit },
  stuck: {},
  verified: { request: EntryId, edit: EntryId },
});
const readEdit = Schema.decodeUnknownResult(EditRow);
const isSameEdit = Schema.toEquivalence(Edit);
const editsIn = (tx: View, project: string) =>
  Result.gen(function* () {
    const asked = new Map<string, typeof EditRow.cases.asked.Type>();
    const accepted = new Map<string, Edit>();
    /** The edit each check was of. */
    const verified = new Map<string, EntryId>();
    for (const { body } of yield* entriesOf(tx, "edits/" + project)) {
      const row = yield* Result.mapError(readEdit(body), unavailable);
      if (EditRow.guards.asked(row)) asked.set(row.request, row);
      else if (EditRow.guards.accepted(row)) accepted.set(row.request, row.edit);
      else if (EditRow.guards.verified(row)) verified.set(row.request, row.edit);
    }
    return { asked, accepted, verified };
  });

const Row = Schema.TaggedUnion({
  /** What `push` was told to send. It is saved before it is told, so a step that asks again hears the same. */
  given: {
    request: EntryId,
    /** The script that sends it on. */
    script: Process.Id,
    edit: EntryId,
    job: Schema.NonEmptyString,
    turn: Schema.NonEmptyString,
    kind: Schema.Literals(["propose", "push"]),
    /** The commit the first new one stands on. */
    on: CommitId,
    commits: Schema.Array(CommitId),
  },
  /** Why nothing of an edit was sent. It is saved before `push` is told too, so nobody waits for an edit that was told already. */
  stuck: { request: EntryId, why: push.Why },
  /** How it ended, once the records proved a report of it. */
  ended: {
    given: EntryId,
    /** The report that was proven. */
    request: EntryId,
    end: Schema.TaggedUnion({
      pushed: {
        change: Program.PositiveInt,
        patchSet: Program.PositiveInt,
        commit: CommitId,
      },
      refused: { why: Schema.String },
      moved: {},
    }),
  },
});
type Row = typeof Row.Type;
type Given = typeof Row.cases.given.Type;
type Stuck = typeof Row.cases.stuck.Type;
type Ended = typeof Row.cases.ended.Type;
const decode = Schema.decodeUnknownResult(Row, strict);
const stream = (project: string) => "pushes/" + project;
const pushesIn = (tx: View, project: string) =>
  Result.gen(function* () {
    const given: Given[] = [];
    const stuck = new Map<string, Stuck>();
    /** By the request it was given for: a push ends once. */
    const ended = new Map<string, Ended>();
    for (const { body } of yield* entriesOf(tx, stream(project))) {
      const row = yield* Result.mapError(decode(body), unavailable);
      if (Row.guards.given(row)) given.push(row);
      else if (Row.guards.stuck(row)) stuck.set(row.request, row);
      else ended.set(row.given, row);
    }
    return { given, stuck, ended };
  });
const save = <R extends Row>(tx: Transaction, project: string, row: R) =>
  Result.map(
    tx.append(
      stream(project),
      child(EntryName.make(row._tag), Row.guards.ended(row) ? row.given : row.request),
      { type: row._tag, body: Schema.encodeSync(Row)(row) },
    ),
    () => row,
  );

/** What `push` is told by a saved row. */
const outcomeOf = (row: Given | Stuck): push.Outcome => {
  if (row._tag === "stuck") return { _tag: "stuck", why: row.why };
  const { kind, job, turn, on, commits } = row;
  return kind === "propose"
    ? { _tag: "propose", job, turn, base: on, commits }
    : { _tag: "push", job, turn, parent: on, commits };
};
const readAsking = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Union([
      Schema.TaggedStruct("propose", { data: push.declaration.events.propose }),
      Schema.TaggedStruct("push", { data: push.declaration.events.push }),
    ]),
  ),
);
const sameOutcome = Schema.toEquivalence(push.submitted.success);
/** Whether a saved request says what `push` was told to send. */
const isOf = (given: Given, message: Schema.Json) =>
  Option.exists(readAsking(message), ({ _tag, data }) =>
    sameOutcome({ _tag, ...data } as push.Outcome, outcomeOf(given)),
  );

interface Installed {
  readonly name: string;
  readonly version: string;
}
interface Options {
  /** The one repository whose changes this app publishes. */
  readonly repository: RepositoryPath.RepositoryPath;
  /** Who holds a ticket now. */
  readonly tickets: Pick<ReturnType<typeof tracker>, "current">;
  /** How long a step waits before the next look. */
  readonly poll: Duration.Duration;
}
type Loaded = Installed & { readonly program: Program.Any };

/** What this script was told to send so far, what became of each, and what its writer saved. */
const pushesOf = (
  tx: Transaction,
  { project, writer, repository }: Pick<Options, "repository"> & Where & { writer: Loaded },
  script: Id,
) =>
  Result.gen(function* () {
    const { given: all, stuck, ended } = yield* pushesIn(tx, project);
    const given = all.filter((row) => row.script === script);
    const { sent } = sentTo(tx, writer);
    const mine = sent.filter(({ issuer }) => issuer === script);
    const publishes = yield* Result.mapError(
      Publications.publishes(tx, { project, repository }),
      unavailable,
    );
    const of = (send: (typeof mine)[number]) =>
      publishes.find(
        ({ name, id, request }) =>
          name === send.to.name && id === send.to.id && request === EntryId.make(send.id),
      );
    // Each send belongs to the first push with these words that has none yet, since both are saved in order.
    const open = [...mine];
    const pushes = given.map((row) => {
      const at = open.findIndex(({ to, id }) => {
        const saved = tx.get(InboxLedger.streamOf(to.name), EntryId.make(id));
        return Option.exists(saved, ({ body }) =>
          Option.exists(readMail(body), ({ message }) => isOf(row, message)),
        );
      });
      const [send] = at < 0 ? [] : open.splice(at, 1);
      return { row, send, publish: send && of(send), end: ended.get(row.request) };
    });
    const to = mine.at(-1)?.to;
    return {
      pushes,
      stuck,
      publishes,
      /** All that this script's writer saved, also for a request that somebody else sent it. */
      written: publishes.filter(({ name, id }) => name === to?.name && id === to.id),
    };
  });
const readMail = Schema.decodeUnknownOption(ProcessLedger.Addressed);

/** The rows cannot be read now, or not at all. A read that failed says nothing, so it is made again. */
type Fault = Effect.Error<ReturnType<Transacting>> | TicketFailure;
const isSendFailed = Schema.is(SendFailed);
/** It is not the saved request, or this question has another answer already. No later look can change that. */
const isFinal = (error: unknown) =>
  isSendFailed(error) && (error.reason === "invalid" || error.reason === "conflict");
type Transacting = ProjectHost["ledger"]["transaction"];
interface Where {
  readonly project: Parameters<typeof Publications.publishes>[1]["project"];
}
interface Asker {
  /** The step that asks. */
  readonly step: Id;
  readonly process: typeof Process.Name.Type;
  readonly script: Id;
}

/**
 * Which commits of a verified edit go out, and how. Nothing while an earlier push has no end. The ids of the edits that came to this step first
 * and were told nothing yet, when there are any: they go before this one, but for those that are `over`.
 */
const submitted = (
  tx: Transaction,
  options: Options & Where & { readonly writer: Loaded },
  { edit, check, id }: Submit,
  { step, process, script }: Asker,
  over: readonly string[],
) =>
  Result.gen(function* () {
    const { project, tickets } = options;
    const request = EntryId.make(id);
    const { pushes, stuck: told, written } = yield* pushesOf(tx, options, script);
    const saved = (of: string) => told.get(of) ?? pushes.find(({ row }) => row.request === of)?.row;
    const again = saved(request);
    if (again) return outcomeOf(again);
    const stuck = (why: Stuck["why"]) =>
      Result.map(save(tx, project, Row.cases.stuck.make({ request, why })), outcomeOf);
    const { asked, accepted, verified } = yield* editsIn(tx, project);
    const turn = asked.get(edit.request);
    const kept = accepted.get(edit.request);
    const slot =
      turn && (yield* tickets.current(tx, { project, ticket: turn.ticket, work: "land" }));
    // The event says that the edit was checked. Only the row of that check proves it.
    if (
      !turn ||
      !kept ||
      !isSameEdit(kept, edit) ||
      verified.get(check) !== edit.request ||
      !slot ||
      !Option.exists(
        slot,
        ({ holder, version }) => holder === turn.job && version === turn.version,
      ) ||
      !(yield* isWithin(tx, turn.job, step))
    )
      return yield* stuck("edit");
    // One at a time, so the writer never has two requests at once. What a writer refused by itself has no row of its own, only our `ended`.
    if (
      pushes.some(({ end, send }) => !end && !send?.refused) ||
      written.some(({ answer }) => !answer)
    )
      return;
    const older: Submit["id"][] = [];
    for (const { id, body } of yield* entriesOf(tx, InboxLedger.streamOf(process))) {
      if (id === request) break;
      const isSubmit = Option.exists(readMail(body), ({ message }) =>
        Option.isSome(readSubmit(message)),
      );
      if (isSubmit && !saved(id) && !over.includes(id)) older.push(Program.DeliveryId.make(id));
    }
    if (older.length) return { _tag: "after" as const, older };
    if (
      written.some(({ answer }) => answer?._tag === "moved") ||
      pushes.some(({ end }) => end?.end._tag === "moved")
    )
      return yield* stuck("moved");
    const landed = written.flatMap(({ commits }) =>
      commits.flatMap(({ accepted, commit }) => (commit ? [{ accepted, commit }] : [])),
    );
    const { commits: line } = edit;
    // By id: two commits of one line can leave the same files.
    const from =
      line.findLastIndex(({ commit }) => landed.some(({ accepted }) => accepted === commit)) + 1;
    const rest = line.slice(from).map(({ commit }) => commit);
    const opened = written.some(({ answer }) => answer?._tag === "pushed");
    if (opened && rest.length === 0) return yield* stuck("empty");
    const given = Row.cases.given.make({
      request,
      script,
      edit: EntryId.make(edit.request),
      job: edit.job,
      turn: edit.turn,
      kind: opened ? "push" : "propose",
      on: landed.at(-1)?.commit ?? edit.parent,
      commits: rest,
    });
    return outcomeOf(yield* save(tx, project, given));
  });
type Pushes = Result.Result.Success<ReturnType<typeof pushesOf>>;
type Publish = Pushes["publishes"][number];
/** A push of this script with its record, or only the record of somebody else's. */
type Side =
  | Pushes["pushes"][number]
  | { readonly row?: never; readonly send?: never; readonly publish: Publish | undefined };
/** What a log may say of a report. The reason in one is any text, so it stays out. */
const idsOf = (report: Report) =>
  report._tag === "refused" ? { _tag: report._tag, request: report.request } : report;
/** What a log may say of a push: ids, and no words of anybody. */
const factsOf = ({ row, send, publish }: Side) => ({
  edit: row?.edit,
  turn: row?.turn,
  request: send?.id,
  recorded: publish && {
    edit: publish.edit,
    job: publish.job,
    turn: publish.turn,
    answer: publish.answer,
  },
});
type Found =
  | { readonly look: Look }
  /** `records` is the other side of it, for the project's own log. */
  | { readonly look: { readonly _tag: "contradicted" }; readonly records: unknown };
const say = (look: Look): Found => ({ look });

/** Whether a record is about the push that a report names, whatever else it says. */
const isAbout = (
  { change, patchSet, commit }: Extract<Report, { _tag: "pushed" }>,
  { answer, commits }: Publish,
) =>
  commits.some((one) => one.commit === commit) ||
  (answer?._tag === "pushed" &&
    (answer.commit === commit || (answer.change === change && answer.patchSet === patchSet)));

const readReport = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Union([
      Schema.TaggedStruct("pushed", { data: check.declaration.inputs.pushed }),
      Schema.TaggedStruct("refused", { data: check.declaration.inputs.refused }),
      Schema.TaggedStruct("moved", { data: check.declaration.inputs.moved }),
    ]),
  ),
);
const sameReport = Schema.toEquivalence(check.records.input.fields.report);
/** Whether a saved message, event or answer says what a report says. What else it says does not count. */
const isReport = (saved: unknown, report: Report) =>
  Option.exists(readReport(saved), ({ _tag, data }) =>
    sameReport({ _tag, ...data } as Report, report),
  );

/**
 * Every event that the writer of this script's last request saved. It refuses some requests by itself, and the host can end one before it
 * saves an `asked` row. Then these are the only record of that end.
 */
const eventsOf = (tx: Transaction, writer: Loaded, script: Id) =>
  Effect.map(
    sentTo(tx, writer).sent.findLast(({ issuer }) => issuer === script)?.to.journal ??
      Effect.succeedNone,
    Option.match({ onNone: () => [], onSome: ({ events }) => events.map(({ event }) => event) }),
  );

/** What the records say of one report. A saved event never goes away, so `said` may be read just before. */
const reported = (
  tx: Transaction,
  options: Options & Where & { readonly writer: Loaded },
  { id, report }: Question,
  { script }: Asker,
  said: Effect.Success<ReturnType<typeof eventsOf>>,
) =>
  Result.gen(function* () {
    const { project, repository } = options;
    const request = EntryId.make(id);
    const { pushes, publishes } = yield* pushesOf(tx, options, script);
    const again = pushes.find(({ end }) => end?.request === request)?.end;
    if (again) return say(lookOf(again));
    const newest = pushes.at(-1);
    /** Whether an end, or the host's answer to our newest request, is what this report says. */
    const isSaid = (saved: { readonly _tag: string } | undefined) =>
      !!saved &&
      isReport(
        { _tag: saved._tag, data: { ...saved, repository, request: newest?.send?.id } },
        report,
      );
    /** Saves the end of the newest push, before anybody is told. */
    const end = (row: Given, end: Ended["end"]) =>
      Result.map(
        save(tx, project, Row.cases.ended.make({ given: row.request, request, end })),
        (saved) => say(lookOf(saved)),
      );
    if (report._tag !== "pushed") {
      // No fix makes it true, and nobody can wait for it: a report comes after its request is saved.
      if (!newest || newest.end || newest.send?.id !== report.request) return say({ _tag: "over" });
      const { row, publish } = newest;
      const answer = publish?.answer;
      if (answer && !isSaid(answer)) return other(newest);
      const isSaying = (event: (typeof said)[number]) =>
        "data" in event && isReport({ _tag: event.name, data: event.data }, report);
      if (!answer && !said.some(isSaying)) return say({ _tag: "unproven" });
      return yield* end(
        row,
        report._tag === "refused" ? { _tag: "refused", why: report.why } : { _tag: "moved" },
      );
    }
    const { change, patchSet, commit } = report;
    if (pushes.some(({ end }) => isSaid(end?.end))) return say({ _tag: "over" });
    // Its publish has the job, the turn and the commits that `given` has, and this script sent it. So it is the push of that one edit.
    if (newest && !newest.end && isSaid(newest.publish?.answer))
      return yield* end(newest.row, { _tag: "pushed", change, patchSet, commit });
    const about = publishes.filter((publish) => isAbout(report, publish));
    // Our own that still runs has its answer to come.
    if (about.every((publish) => publish === newest?.publish && !publish.answer))
      return say({ _tag: "unproven" });
    return other(
      pushes.find(({ publish }) => publish && about.includes(publish)) ?? { publish: about[0] },
    );
  });
const other = (records: Side): Found => ({
  look: { _tag: "contradicted" },
  records: factsOf(records),
});
const lookOf = ({ end }: Ended): Look =>
  end._tag === "pushed"
    ? { _tag: "pushed", commit: end.commit }
    : { _tag: "stuck", why: end._tag === "refused" ? end.why : "moved" };

const SentEdit = Schema.TaggedStruct("submit", { data: push.declaration.inputs.submit });
const readSubmit = Schema.decodeUnknownOption(Schema.toCodecJson(SentEdit));
const sameSubmit = Schema.toEquivalence(SentEdit);

/** Runs both programs on the project's own rows. */
export const installPushes = Effect.fn("fabrikalfa.pushes.install")(function* (
  pack: Effect.Success<ReturnType<typeof buildPacks>>,
  given: Options,
) {
  const load = Effect.fnUntraced(function* (room: string, name: string) {
    const selected = yield* pack.inspect(room, name);
    return { place: selected.read, loaded: yield* pack.resolve(selected) };
  });
  const { place, loaded: pushing } = yield* load("/packs/fabrika/work", "push");
  const { loaded: checking } = yield* load("/packs/fabrika/work", "check_push");
  const { loaded: writer } = yield* load("/packs/fabrika", "changerequest");
  if (
    !Pack.matches(pushing, push) ||
    !Pack.matches(checking, check) ||
    !Pack.matches(writer, changerequest)
  )
    return yield* new PackRefused({ reason: "mismatch" });
  const { project, computer } = place;
  const { poll } = given;
  const options = { ...given, project, writer };

  const services = Effect.fnUntraced(function* ({
    ledger,
    bind,
  }: Pick<ProjectHost, "ledger" | "bind">) {
    const scope = yield* Effect.scope;
    const on = <A, F>(step: (tx: Transaction) => Result.Result<A, F>) =>
      ledger
        .transaction((tx) => ({ found: step(tx) }))
        .pipe(Effect.flatMap(({ found }) => Effect.fromResult(found)));
    /** Works one program's requests to their answers, each on a fiber of its own. `work` gives no reply while there is none yet. */
    const serve = <I extends Submit | Question>(
      { name, version }: Installed,
      isSent: (message: Schema.Json, input: I) => boolean,
      work: (input: I, asker: Asker) => Effect.Effect<object | undefined, Fault | SendFailed>,
    ) => {
      const waiting = new Set<string>();
      const read = answering(ledger, { project, place: computer }, { name, version });
      /** Whether the request is over. False means look again. */
      const once = Effect.fnUntraced(function* (input: I) {
        const { id, token } = input;
        const asker = yield* read(id);
        const step = yield* ProcessLedger.Recipient;
        if (asker._tag === "Gone" || !step) {
          yield* Effect.logWarning("a push stops, its process has ended or changed");
          return true;
        }
        // Nobody can be told now, and nothing was saved yet.
        if (asker._tag !== "Live") return false;
        const { message, process } = asker;
        if (!isSent(message, input)) {
          yield* Effect.logWarning("a push stops, it is not the saved request");
          return true;
        }
        const script = yield* on((tx) =>
          Result.map(
            Result.mapError(ProcessLedger.registration(tx, process, step), unavailable),
            ({ original }) => original?.parent?.id,
          ),
        );
        const reply = script && (yield* work(input, { step, process, script }));
        if (!reply) return false;
        const original = yield* bind(name, version, id, message);
        return yield* original.answer(
          token.id,
          yield* Schema.decodeUnknownEffect(Schema.Json)(reply),
        );
      });
      return Effect.fnUntraced(function* (input: I) {
        const key = input.token.id;
        if (waiting.has(key)) return;
        waiting.add(key);
        yield* once(input).pipe(
          Effect.catch((error) =>
            Effect.logWarning("push pending", error._tag).pipe(Effect.as(isFinal(error))),
          ),
          // A defect, such as a row that does not read, must not end the work without a word.
          Effect.catchDefect(() =>
            Effect.logWarning("push pending", "defect").pipe(Effect.as(false)),
          ),
          Effect.repeat({ while: (over) => !over, schedule: Schedule.spaced(poll) }),
          Effect.ensuring(Effect.sync(() => waiting.delete(key))),
          Effect.forkIn(scope),
        );
      });
    };
    const open = acceptedOn(ledger, pushing);
    const read = answering(ledger, { project, place: computer }, pushing);
    /**
     * Whether an edit holds no newer one back: its step set it aside, or the one who sent it may not be told now. To wait for that may have no
     * end. A sender who gets access back later is told then. By that time a newer edit may have pushed the same commits, and the answer is `stuck`.
     */
    const isOver = Effect.fnUntraced(
      function* (id: Submit["id"]) {
        const all = yield* open((message) => Option.isSome(readSubmit(message)));
        if (!all.some((one) => one.id === id)) return true;
        return (yield* read(id))._tag !== "Live";
      },
      Effect.catchIf(isFinal, () => Effect.succeed(true)),
    );
    const submitting = serve<Submit>(
      pushing,
      (message, { edit, check }) =>
        Option.exists(readSubmit(message), (sent) =>
          sameSubmit(sent, { _tag: "submit", data: { edit, check } }),
        ),
      Effect.fnUntraced(function* (input: Submit, asker: Asker) {
        const look = (over: readonly string[]) =>
          on((tx) => submitted(tx, options, input, asker, over));
        let outcome = yield* look([]);
        if (outcome?._tag === "after")
          outcome = yield* look(yield* Effect.filter(outcome.older, isOver));
        if (!outcome || outcome._tag === "after") return;
        return { _tag: "@submitted", data: Tool.succeed(input.token, outcome) };
      }),
    );
    const looking = serve<Question>(
      checking,
      (message, { report }) => isReport(message, report),
      Effect.fnUntraced(function* (input: Question, asker: Asker) {
        // The host always has a row of what landed, so only the other two ends need the writer's own word.
        const said =
          input.report._tag === "pushed"
            ? []
            : yield* yield* on((tx) => Result.succeed(eventsOf(tx, writer, asker.script)));
        const found = yield* on((tx) => reported(tx, options, input, asker, said));
        const { look } = found;
        // Until the first answer the step shows that it waits for proof already.
        if (check.isSameLook(input.seen ?? { _tag: "unproven" }, look)) return;
        if ("records" in found)
          yield* Effect.logWarning("a push report does not agree with the project's records", {
            report: idsOf(input.report),
            records: found.records,
          });
        return { _tag: "@reported", data: Tool.succeed(input.token, { id: input.id, look }) };
      }),
    );
    return Context.make(push.Submit, { contract: push.submit, call: submitting }).pipe(
      Context.add(check.Records, { contract: check.records, call: looking }),
    );
  });
  return { programs: [pushing, checking] as const, services };
});
