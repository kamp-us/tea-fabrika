import {
  answers,
  type checkPaths,
  type Fault,
  isName,
  type Line,
  LineHost,
  type Looked,
  openPrompt,
  type Range,
  read as parse,
  type Reply,
  rolesNeeded,
  Step,
  type Traced,
  usesOf,
} from "@kalfa/fabsh";
import type { HumanId } from "@kalfa/identity";
import {
  PauseRequest,
  JobRequest,
  type ControlOutcome,
  type ControlFailed,
  TreeRefused,
} from "@kalfa/kernel";
import { EntryId, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Console, Effect, Equal, Match, Result, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { SecureRandom } from "effect/crypto";

import { isProjects } from "./Access.ts";
import { noDevice, noJob } from "./AgentWords.ts";
import { plain, say } from "./Answer.ts";
import { cannotFill } from "./Bindings.ts";
import { loopBeside, type Reading } from "./BorrowedLines.ts";
import type { Binding as JobBinding } from "./Confirmation.ts";
import { unready } from "./ConnectionWords.ts";
import { unaccepted } from "./Defaults.ts";
import { oversize } from "./MessageSize.ts";
import { named } from "./Names.ts";
import type { Inspection, mount, PackRefused } from "./Pack.ts";
import type { PostClient } from "./Posts.ts";
import { chosen } from "./QuestionId.ts";
import { Read, type reader } from "./Read.ts";
import type { Query, Snapshot } from "./Requests.ts";
import type { Rooms } from "./RoomFlow.ts";
import type { JobQuery, Picked } from "./RoutingLedger.ts";
import { runsWith } from "./RunsWith.ts";
import type { scriptStart } from "./Script.ts";
import { promptStarts, type ReadStarts } from "./ScriptStarts.ts";
import { descriptions, Evidence, selection } from "./Selection.ts";
import { SendFailed } from "./Send.ts";
import type { Notice } from "./SendResult.ts";
import type { SendDoor, Tree } from "./Tree.ts";
import { strict } from "./TreeLedger.ts";
import type { Requests } from "./Waiting.ts";

const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
/** A script's declaration with the checked connections behind it. A native program has none. */
type Described = {
  readonly declaration: Program.Declaration;
  readonly paths?: Parameters<typeof checkPaths>[0];
};
type Contract = Described & { readonly version: string };
type Binding = Contract & { readonly to: To; readonly registration: string };
type Submission = Parameters<LineHost["Service"]["prepare"]>[0];

type Paging = "exportRoom" | "followJobs" | "membership" | "change" | "page" | "pages";

interface WaitingRestart {
  readonly id: EntryId;
  /** When its restarts ran out. */
  readonly at: number;
  readonly by: { readonly id: string; readonly name: string };
  /** The question in the log, the line that answers it, and what follows that line above the prompt. */
  readonly text: string;
  readonly line: string;
  readonly waits: string;
}

/** These bindings are installed by the signed-in host. Only public actors have a binding. */
export interface Fabsh {
  readonly remote?: {
    readonly questions?: (
      room: string,
    ) => ReturnType<
      Effect.Success<ReturnType<typeof import("./Files.ts").installFiles>>["questions"]
    >;
    readonly posts: Omit<PostClient<never>, Paging> & Partial<Pick<PostClient<never>, Paging>>;
    readonly confirmations?: (
      pin: Read,
    ) => Effect.Effect<
      readonly NonNullable<Extract<Reply, { _tag: "confirmationRequired" }>["question"]>[],
      SendFailed
    >;
    readonly notices?: (pin: Read) => Effect.Effect<readonly Notice[], SendFailed>;
    readonly inspect?: (query: Query) => Effect.Effect<Snapshot, SendFailed>;
    readonly starts?: ReadStarts;
    /** The restarts that wait for a member, and the answer to one: its own line, which the row above the prompt gives. */
    readonly restarts?: {
      readonly waiting: Effect.Effect<readonly WaitingRestart[], SendFailed>;
      /** The one line that answers this offer, or none when this prompt was never shown it. */
      readonly lineOf: (offer: EntryId) => string | undefined;
      readonly answer: (offer: EntryId) => Effect.Effect<Reply>;
    };
    readonly requests?: Requests;
    /** `summon agent ...`: the person's own agent, which starts in its own room and never in the one of this prompt. */
    readonly summon?: (node: Extract<Line, { readonly _tag: "summon" }>) => Effect.Effect<Reply>;
    prepare: (
      prompt: typeof Process.Id.Type,
      path: string,
      line: Submission,
      /** The room the prompt opened, or nothing while the project could not say. */
      pin: Read | undefined,
    ) => Effect.Effect<Effect.Success<ReturnType<LineHost["Service"]["prepare"]>>>;
    admit: (id: Program.DeliveryId, request: Schema.Json) => Effect.Effect<Reply>;
  };
  /** The launches that wait on this computer. They can be read and canceled with no connection. */
  readonly requests?: Requests;
  readonly home?: string;
  /** The first word of the line, when nobody brought it in. It never means a script. */
  readonly bare?: string;
  readonly profile?: readonly {
    readonly base: string;
    readonly room: string;
    readonly name: string;
    readonly origin?: Range;
  }[];
  readonly direct?: ReadonlyMap<string, Contract & { readonly room: string }>;
  readonly packs?: ReadonlyMap<string, ReturnType<typeof mount>>;
  /** A bare declaration serves a prompt line. A personal script also needs the checked paths. */
  readonly script?: (
    inspection: Inspection,
  ) => Effect.Effect<Program.Declaration | Required<Described>, PackRefused>;
  readonly actorNames?: (room: string) => readonly string[];
  readonly local?: (room: string, name: string) => Binding | undefined;
  readonly top?: (name: string) => Binding | undefined;
  readonly route?: (room: string, kind: "root" | "flow" | "room") => Effect.Effect<To | undefined>;
  readonly control?: (line: Submission, room: string) => Effect.Effect<Reply>;
  readonly confirm?: (to: To) => Effect.Effect<"ready" | "required">;
}

const Work = Schema.Struct({
  message: Schema.Json,
  range: Schema.Struct({ start: Schema.Int, end: Schema.Int }),
  room: Read,
  selections: Schema.Array(Evidence),
  endpoints: Schema.Array(
    Schema.Struct({ to: To, registration: Schema.NonEmptyString, version: Schema.NonEmptyString }),
  ),
  actor: Schema.optionalKey(
    Schema.Struct({ registration: Schema.NonEmptyString, version: Schema.NonEmptyString }),
  ),
});
export type Work = typeof Work.Type;
export const Request = Schema.Struct({
  ...Work.fields,
  source: Schema.optionalKey(Schema.String),
  to: To,
  shared: Schema.optionalKey(Schema.Literal(true)),
  /** The waiting question that a typed input answers. */
  question: Schema.optionalKey(Schema.NonEmptyString),
});
export type Request = typeof Request.Type;
const Routed = Schema.Struct({
  call: Schema.Struct({ send: ProcessLedger.Addressed.fields.send, checked: Request }),
});
const isProcessName = Schema.is(Process.Name);
const none = Effect.succeed(undefined);
const offline = "Offline · nothing sent";
/** All that a joined computer says of a line when the project gave no reason. */
export const theirs = "The project could not accept this line.";
/** A start typed at a prompt, of a program that nobody brought in. */
export const isBare = (
  { entry, choices }: Pick<Submission, "entry" | "choices">,
  node: Extract<Line, { readonly _tag: "start" }>,
) => entry === "prompt" && !choices.some((c) => c.name === node.program.text);
const faultOf = (
  code: string,
  range: Range,
  explanation = code === "NoProcess" ? noJob : "The computer cannot accept this line.",
): Fault => ({ code, range, related: [], explanation });
/** Each question a reply shows, with the line that answers it. */
const asked = (reply: Reply, source: string) =>
  (
    ("question" in reply && reply.question && [reply.question]) ||
    ("questions" in reply && reply.questions) ||
    []
  ).map(({ id, line, details }) =>
    [...details, line.startsWith("@") ? source + " --answer " + id : line].join("\n"),
  );
const refuse = (...fault: Parameters<typeof faultOf>): Reply => ({
  _tag: "refused",
  fault: faultOf(...fault),
});
/** Why a control typed in one of the project's own rooms was refused. Nothing to say elsewhere. */
export const theProjects = (
  { source, entry }: Pick<Submission, "source" | "entry">,
  { route }: Pick<Read, "route">,
) => {
  const node = parse(source, entry).nodes[0];
  return node?._tag === "control" && isProjects(route[1])
    ? `@${node.actor.text} belongs to the project. Nobody can ${node.action} it from a room.`
    : undefined;
};
/**
 * A process that a line needs and cannot count on: the start file has no line for it, another process has its name, it
 * does not run, or nobody here answers to the name. That last one is what a person typed, so it may be a name that no
 * process can have. An `unfit` one runs, and `says` is what the script needs of it.
 */
export const Lacking = Schema.Union([
  Schema.Struct({
    name: Process.Name,
    why: Schema.Literals(["no-line", "name-taken", "not-running"]),
  }),
  Schema.Struct({
    /** A role, so not always a name that a process can have. */
    name: Schema.String,
    why: Schema.Literal("unfit"),
    says: Schema.NonEmptyString,
  }),
  Schema.Struct({
    name: Schema.String.check(Schema.makeFilter(isName)),
    why: Schema.Literal("unknown-actor"),
    /** A script's role has the name, and nobody typed it. No process can have it, so only a binding helps. */
    fromScript: Schema.optionalKey(Schema.Literal(true)),
  }),
  // Not a process: the program with this name needs a service that the project does not have, and `role` is what it calls it.
  Schema.Struct({ name: Schema.String, why: Schema.Literal("no-host"), role: Schema.String }),
]);
const startLine = (name: string) =>
  `Add a summon line for @${name} in /etc/start.fab or supply it with a binding.`;
export const sentence = (lacking: typeof Lacking.Type) => {
  const { name } = lacking;
  switch (lacking.why) {
    case "no-line":
      return startLine(name);
    case "name-taken":
      return `A different process holds @${name}.`;
    case "not-running":
      return `@${name} is not running, so this cannot start. Its line is in /etc/start.fab.`;
    case "unfit":
      return lacking.says;
    case "unknown-actor":
      return lacking.fromScript
        ? `No @${name} here. Choose a process for it: with { ${name}: @name }.`
        : `No @${name} here. Check the name and try again.`;
    case "no-host":
      return `${name} needs ${JSON.stringify(lacking.role)}, and this project does not supply it.`;
  }
};
const faultFor = (lacking: typeof Lacking.Type, range: Range): Fault => ({
  ...faultOf(
    lacking.why,
    range,
    sentence(lacking) + (lacking.why === "no-host" ? " Nothing was started." : ""),
  ),
  expected: lacking.name,
  ...(lacking.why === "no-host" ? { actor: lacking.role } : {}),
  ...(lacking.why === "unknown-actor" && lacking.fromScript ? { actor: lacking.name } : {}),
});
/** The refusal a person reads, the same on the project and on a connected computer. `lackingOf` reads it back. */
export const lacks = (lacking: typeof Lacking.Type, range: Range) => ({
  _tag: "refused" as const,
  fault: faultFor(lacking, range),
});
export const lackingOf = ({ code, expected, actor, explanation }: Fault) =>
  Schema.decodeUnknownOption(Lacking)({
    name: expected,
    // The one missing binding that says a start line can help.
    why: code === "binding" && explanation === startLine(expected ?? "") ? "no-line" : code,
    says: explanation,
    ...(actor === undefined ? {} : { role: actor, fromScript: true }),
  });
const trouble = (
  cause: ControlFailed | TreeRefused | SendFailed | PackRefused,
  range: Range,
): Reply => (cause.reason === "unavailable" ? { _tag: "pending" } : refuse(cause.reason, range));
// A pending reply may have lost the receipt for a start the project already accepted.
const dispatched = ({ _tag }: Reply) => _tag === "accepted" || _tag === "pending";
/** A program's own code writes this value, with nothing of the call around it. */
const encode = (schema: Schema.Codec<unknown, unknown>, value: unknown) =>
  Schema.encodeUnknownEffect(Schema.toCodecJson(schema), strict)(value).pipe(runsWith());
type Programs = ReturnType<typeof selection>["programs"];
type StartedScript = NonNullable<ReturnType<typeof scriptStart>>;
const start = Effect.fnUntraced(function* (
  value: Step,
  programs: Programs,
): Effect.fn.Return<Schema.Json, Schema.SchemaError> {
  const fields = programs.get(value.program.name)!.declaration.args;
  const args: Record<string, Schema.Json> = {};
  for (const [name, item] of Object.entries(value.args)) {
    args[name] = Schema.is(Step)(item)
      ? yield* start(item, programs)
      : yield* encode(fields[name]!, item);
  }
  return { ...value, args };
});
type Node = NonNullable<Parameters<LineHost["Service"]["prepare"]>[1]>;
type Edge = Extract<Parameters<LineHost["Service"]["prepare"]>[1], { _tag: "edge" }>;
type Endpoints = ReadonlyMap<string, Binding>;
type Given = Extract<Node, { readonly _tag: "start" }>["args"][number];
type Text = Given["name"];
/**
 * The arguments of a call, with the process each `@name` among them means now. A name alone would let another agent
 * take its place.
 */
const addressed = (
  values: Readonly<Record<string, unknown>>,
  args: readonly Given[],
  actors: Endpoints,
): Record<string, unknown> => {
  const all = { ...values };
  for (const { name, value } of args) {
    const given = all[name.text];
    if (value._tag === "actor")
      all[name.text] = { name: value.text, to: actors.get(value.text)!.to };
    else if (value._tag === "step" && Schema.is(Step)(given))
      all[name.text] = { ...given, args: addressed(given.args, value.start.args, actors) };
  }
  return all;
};
const actorsOf = (args: readonly Given[]): readonly Text[] =>
  args.flatMap(({ value }) =>
    value._tag === "actor" ? [value] : value._tag === "step" ? actorsOf(value.start.args) : [],
  );
const from = (source: Edge["from"], actors: Endpoints) => ({
  actor: source.actor.text,
  id: actors.get(source.actor.text)!.to.id,
  event: source.event.text,
});
function target(value: Edge["to"], actors: Endpoints): Schema.Json {
  const map =
    "map" in value && value.map
      ? { map: value.map.map(({ field, value }) => ({ field: field.text, value: value.text })) }
      : {};
  return "actor" in value
    ? {
        _tag: value._tag,
        actor: value.actor.text,
        id: actors.get(value.actor.text)!.to.id,
        input: value.input.text,
        ...map,
      }
    : { _tag: value._tag, event: value.event.text, ...map };
}
const edge = ({ to, from: source, cap }: Edge, actors: Endpoints): Schema.Json => ({
  _tag: "edge",
  from: from(source, actors),
  to: target(to, actors),
  ...(cap
    ? {
        cap: {
          count: cap.count.text,
          otherwise: target(cap.otherwise, actors),
          ...(cap.refill ? { refill: from(cap.refill, actors) } : {}),
        },
      }
    : {}),
});

/**
 * The processes a typed `with` names, each by the id that holds the name now, as `endpoints` for admission to check. The roles and
 * what they need are checked as a script's own `with` is. Only a script's launch keeps the services it was given.
 */
const bound = Effect.fnUntraced(function* <E, R>(
  node: Node,
  programs: Programs,
  scripts: ReadonlyMap<string, StartedScript>,
  endpoints: Map<string, Binding>,
  lookup: (name: Text) => Effect.Effect<Binding, E, R>,
) {
  const line = node._tag === "summon" ? node.start : node;
  if (!("program" in line) || !line.bindings?.length) return;
  const no = (code: string, range: Range) => Effect.fail(faultOf(code, range));
  const { source, ...selected } = programs.get(line.program.text)!;
  const open = scripts.get(source.registration)?.contract.uses;
  if (!open) return yield* no("unsupported", line.range);
  for (const { value } of line.bindings) {
    endpoints.set(value.text, yield* lookup(value));
  }
  const { registration } = source;
  yield* Effect.fromResult(
    usesOf(endpoints, [{ start: line, selected: { ...selected, registration, uses: open } }]),
  );
  return line.bindings.map(({ field, value }) => ({
    role: field.text,
    to: endpoints.get(value.text)!.to,
  }));
});

const Control = Schema.TaggedStruct("control", {
  ask: Schema.Union([PauseRequest, JobRequest]),
  source: Schema.String,
  entry: Schema.Literals(["prompt", "exec"]),
  range: Work.fields.range,
});
interface Admission {
  readonly notices?: (pin: Read) => Effect.Effect<readonly Notice[], SendFailed, SendDoor>;
  readonly bind?:
    | ((
        issuer: typeof Process.Id.Type,
        input: JobBinding,
      ) => Effect.Effect<JobRequest | undefined, ControlFailed>)
    | undefined;
  readonly limit: number | undefined;
  readonly personal?:
    | ReturnType<typeof import("./PersonalScript.ts").personalScripts>["select"]
    | undefined;
  readonly control?:
    | ((
        issuer: typeof Process.Id.Type,
        line: string,
        mode: "prompt" | "exec",
        ask: PauseRequest | JobRequest,
      ) => Effect.Effect<ControlOutcome, ControlFailed>)
    | undefined;
  readonly posts: PostClient<SendDoor> | undefined;
  /** The person whose agents a bare name may mean. */
  readonly asker: HumanId;
  readonly rooms?: Rooms | undefined;
  readonly resolve?: (
    work: Work,
  ) => Effect.Effect<To | "required" | undefined, SendFailed, SendDoor>;
  /**
   * Read something for the sender of this work, once they may do it. `where` is the name and room of a running job, for a sender who may read
   * that room.
   */
  readonly look?: <A>(
    work: Work,
    read: (tx: Transaction, reading: Reading, where: Parameters<typeof loopBeside>[4]) => A,
  ) => Effect.Effect<A, SendFailed, SendDoor>;
  /** Read the question that waits at a typed input. */
  readonly waits: (
    id: Program.DeliveryId,
    request: Request,
  ) => Effect.Effect<Looked, SendFailed, SendDoor>;
  readonly inspect?: (query: Query) => Effect.Effect<Snapshot, SendFailed, SendDoor>;
  readonly starts?: ReadStarts<SendDoor>;
  readonly open: Effect.Effect<void, SendFailed, SendDoor>;
  readonly send: (
    issuer: typeof Process.Id.Type,
    id: Program.DeliveryId,
    request: Request,
  ) => Effect.Effect<Reply, SendFailed, SendDoor>;
}

export function fabsh(
  options: Fabsh,
  tree: Tree["Service"] & Pick<ReturnType<typeof reader>, "run">,
  admission: Admission,
) {
  const lookupName = named(options, admission.rooms, admission.asker);
  /** Whether the asker may read or use this room, so that they may hear of a process in it. */
  const seen = Effect.fnUntraced(function* (read: Read, room: string) {
    if (room === read.room) return true;
    for (const action of ["read", "use"] as const) {
      const may = yield* Effect.result(tree.check(room, action));
      if (Result.isSuccess(may)) return true;
      if (may.failure.reason === "unavailable") return yield* may.failure;
    }
    return false;
  });
  /** The process that holds a name in a room now. One that its asker may neither read nor use is no such name to them. */
  const actorAt = Effect.fnUntraced(function* (read: Read, name: string) {
    const binding = yield* lookupName(read.room, name);
    if (!binding) return;
    return (yield* seen(read, binding.to.room)) ? binding : undefined;
  });
  /** What a typed `@name` means: that process, else the one the start file has under the name. A start that waits in the room keeps its name. */
  const typedAt = Effect.fnUntraced(function* (read: Read, name: string) {
    const actor = yield* actorAt(read, name);
    if (actor || !admission.rooms || !isProcessName(name)) return actor;
    // The asker's own agent keeps its name, also while nobody can reach it.
    if (yield* admission.rooms.agent(admission.asker, name)) return;
    if (yield* admission.rooms.claimed(read.room, name)) return;
    const found = yield* admission.rooms.summonedAs(name, false);
    const process = found && "process" in found ? found.process : undefined;
    return process && (yield* seen(read, process.to.room)) ? process : undefined;
  });
  /** Whether the asker may read an installed program that serves these needs, so that a start line or a binding can be named to them. */
  const servable = Effect.fnUntraced(function* (needs: readonly Traced[]) {
    if (!needs.length) return true;
    for (const registration of admission.rooms!.serving(needs)) {
      // The project's own code adds a program without a path, and no room hides that one.
      if (!registration.startsWith("/")) return true;
      const folder = registration.slice(0, registration.lastIndexOf("/")) || "/";
      const read = yield* Effect.result(tree.open(folder));
      if (Result.isSuccess(read)) return true;
      if (read.failure.reason === "unavailable") return yield* read.failure;
    }
    return false;
  });
  /**
   * The start file's process for each role that this line leaves empty, or why the first one cannot be had. No name in the room matters here.
   * A role that only a step's operation needs is the project's own to answer when it has the service, as it is for a start file's line. Where
   * no program serves a role's steps, neither a start line nor a binding can help, so the refusal says what the `script` needs.
   */
  const filling = Effect.fnUntraced(function* (
    read: Read,
    script: string,
    contract: StartedScript["contract"],
    lent: readonly string[],
    range: Range,
  ) {
    const filled = new Map<string, Binding>();
    const open = contract.uses.filter(
      ({ role, choice }) => choice._tag === "outstanding" && !lent.includes(role),
    );
    for (const role of new Set(open.map((use) => use.role))) {
      const own = open.filter((use) => use.role === role);
      const needs = own.filter((use) => "need" in use);
      const answer =
        needs.length === own.length &&
        admission.rooms!.answersItself(needs.map(({ need }) => need));
      if (answer) {
        if (!answer.says) continue;
        return { filled, refusal: lacks({ name: role, why: "unfit", says: answer.says }, range) };
      }
      const nobody = lacks({ name: script, why: "no-host", role }, range);
      // No process can have such a name, so the start file has no line for it.
      if (!isProcessName(role)) {
        const unnamed = lacks({ name: role, why: "unknown-actor", fromScript: true }, range);
        // A role such as "own watch" cannot be typed in a binding either.
        return { filled, refusal: isName(role) && (yield* servable(needs)) ? unnamed : nobody };
      }
      const found = yield* admission.rooms!.summonedAs(role, true);
      if (!found) continue;
      const room = "process" in found ? found.process.to.room : found.room;
      const taken = "lacking" in found && found.lacking.why === "name-taken";
      // Only a person who may read the room of the process that has the name hears that it has it.
      const may = taken
        ? room !== undefined && Result.isSuccess(yield* Effect.result(tree.check(room, "read")))
        : room === undefined || (yield* seen(read, room));
      if (!may) return { filled, refusal: refuse("unknown-actor", range) };
      if ("lacking" in found) {
        const helps = found.lacking.why !== "no-line" || (yield* servable(needs));
        return { filled, refusal: helps ? lacks(found.lacking, range) : nobody };
      }
      const says = cannotFill(contract, role, role, found.process);
      if (says) return { filled, refusal: lacks({ name: role, why: "unfit", says }, range) };
      filled.set(role, found.process);
    }
    return { filled };
  });
  /**
   * The job that a pause or resume of this name means, as stop finds it: a step of the room, then a job that the start
   * file started here. The asker's own agent works in another room, so it never hides one of these.
   */
  const jobAt = Effect.fnUntraced(function* (read: Read, name: string) {
    const { rooms } = admission;
    const step = yield* rooms?.local(read.room, name) ?? Effect.undefined;
    return (
      step?.to ??
      (yield* rooms?.named(read.room, name) ?? Effect.undefined) ??
      (yield* actorAt(read, name))?.to
    );
  });
  /** `expected` is the room that a prompt on a joined laptop opened. The path has to lead there still. */
  const host = Effect.fnUntraced(function* (path: string, expected?: Read) {
    const proof = yield* Effect.context<SendDoor>();
    const issuer = Process.Id.make(SecureRandom.uuidV4Unsafe());
    const enter = Effect.result(
      admission.open.pipe(
        Effect.andThen(tree.open(path)),
        Effect.filterOrFail(
          ({ read }) => !expected || Equal.equals(read, expected),
          () => new TreeRefused({ reason: "ended" }),
        ),
        Effect.provideContext(proof),
      ),
    );
    let opened = yield* enter;
    const posts = options.remote?.posts ?? admission.posts;
    const pin =
      posts &&
      Effect.result(
        admission.open.pipe(Effect.andThen(posts.open(path)), Effect.provideContext(proof)),
      );
    let pinned = pin ? yield* pin : undefined;
    const replies = new Set<Program.DeliveryId>();
    const starts = promptStarts();
    const imports = new Map<string, { id: Program.DeliveryId; room: string | undefined }>();
    const attempted = new Set<Program.DeliveryId>();
    const display = Effect.gen(function* () {
      if (!posts || !pinned) return yield* new SendFailed({ reason: "unavailable" });
      if (pinned._tag === "Failure") return yield* pinned.failure;
      const pin = pinned.success;
      const inspect = (options.remote ?? admission).inspect;
      const privateView = options.remote?.questions?.(pin.room);
      const check = <A>(action: Effect.Effect<A, SendFailed, SendDoor>) =>
        admission.open.pipe(Effect.andThen(action));
      const { membership, change, page, followJobs } = posts;
      const unread = posts.unread?.(pin);
      return {
        pin,
        read: check(posts.read(pin.room)),
        ...(inspect
          ? {
              inspect: (job?: string) =>
                inspect({ read: pin, ...(job ? { job } : {}) }).pipe(Effect.provideContext(proof)),
            }
          : {}),
        ...(followJobs
          ? {
              followJobs: (query: Omit<JobQuery, "read">) =>
                check(followJobs({ ...query, read: pin })),
            }
          : {}),
        ...(privateView
          ? {
              questions: {
                read: privateView.read.pipe(Effect.provideContext(proof)),
                answer: (offer: string, action: "cancel" | "share") =>
                  privateView.answer(offer, action).pipe(Effect.provideContext(proof)),
              },
            }
          : {}),
        resolve: (target: string) =>
          target === "."
            ? Effect.succeed(pin)
            : target.startsWith("/")
              ? check(posts.open(target))
              : Effect.fail(new SendFailed({ reason: "invalid" })),
        ...(membership && change && page
          ? {
              membership: (read: Read) => check(membership(read)),
              ...(unread
                ? { unread: (...args: Parameters<typeof unread>) => check(unread(...args)) }
                : {}),
              change: (input: Parameters<typeof change>[0]) => check(change(input)),
              page: (input: Parameters<typeof page>[0]) => check(page(input)),
            }
          : {}),
        restarts: options.remote?.restarts?.waiting ?? Effect.succeed([]),
        confirmations: options.remote?.confirmations?.(pin) ?? Effect.succeed([]),
        notices: (options.remote ?? admission).notices?.(pin) ?? Effect.succeed([]),
        refresh: (observed: readonly string[]) =>
          Effect.gen(function* () {
            const actors = new Map<string, Program.Description>();
            const taken = new Set<string>();
            if (Result.isFailure(opened) || !Equal.equals(opened.success.read, pin))
              return { actors, taken, programs: new Map(), imports: new Map() };
            yield* tree.resume(pin);
            const choices = personal
              ? yield* personal.sources
              : new Map<string, string | undefined>();
            for (const [name, choice] of imports) choices.set(name, choice.room);
            const programs = yield* descriptions(options, tree, path, choices);
            for (const name of new Set([...observed, ...(options.actorNames?.(pin.room) ?? [])])) {
              if (!isName(name)) continue;
              const binding = yield* actorAt(pin, name);
              if (!binding || binding.registration.split("/").at(-1) !== binding.declaration.name)
                continue;
              taken.add(name);
              const description = Program.inspect(binding.declaration);
              if (Result.isSuccess(description)) actors.set(name, description.success);
            }
            yield* tree.resume(pin);
            return { ...programs, actors, taken };
          }).pipe(
            Effect.provideContext(proof),
            Effect.catchTags({
              SendFailed: () => Effect.succeed(undefined),
              TreeRefused: () => Effect.succeed(undefined),
            }),
          ),
        ...(options.remote?.starts || admission.starts
          ? {
              starts: {
                read: (closing: boolean) =>
                  starts.read(pin, closing).pipe(Effect.provideContext(proof)),
                shown: starts.shown,
              },
            }
          : {}),
        ...(requests
          ? {
              waiting: Effect.gen(function* () {
                for (const { send, checked } of yield* requests.sent(issuer))
                  starts.remember(options.remote?.starts, send, checked);
                return yield* requests.lines(path, pin, issuer);
              }),
            }
          : {}),
        issuer: posts.issuer,
        answered: (issuer: string, id: Program.DeliveryId) =>
          issuer === posts.issuer && replies.has(id),
      };
    });
    const post: NonNullable<LineHost["Service"]["post"]> = (id, words) =>
      Effect.gen(function* (): Effect.fn.Return<Reply, SendFailed, SendDoor> {
        const range = { start: 0, end: 0 };
        if (pin && pinned?._tag === "Failure" && pinned.failure.reason === "unavailable")
          pinned = yield* pin;
        if (!posts || !pinned) return refuse("unsupported", range);
        if (pinned._tag === "Failure") return yield* pinned.failure;
        yield* admission.open;
        replies.add(id);
        const answer = yield* posts.submit(pinned.success, id, words);
        if (answer._tag === "posted") return { ...answer, _tag: "accepted" };
        if (answer._tag === "pending") {
          replies.delete(id);
          return answer;
        }
        return refuse(answer._tag === "refused" ? answer.reason : answer._tag, range);
      }).pipe(
        Effect.provideContext(proof),
        Effect.catchTag("SendFailed", (cause) =>
          Effect.succeed(
            cause.connection?.reason === "temporary"
              ? {
                  _tag: "refused" as const,
                  fault: {
                    code: "offline",
                    explanation: offline,
                    range: { start: 0, end: 0 },
                    related: [],
                  },
                }
              : refuse(cause.reason, { start: 0, end: 0 }, cause.explanation),
          ),
        ),
      );
    const personal = admission.personal?.();
    const uncertain = new Set<Program.DeliveryId>();
    const waiting = new Map<Program.DeliveryId, Work>();
    const requests = options.requests ?? options.remote?.requests;
    const picked = new Map<Program.DeliveryId, readonly Picked[]>();
    const pick = (line: Submission, chosen: Iterable<typeof Evidence.Type>) =>
      picked.set(
        line.id,
        Array.from(chosen, ({ source: { registration, room, version } }) => ({
          registration,
          room,
          version,
        })),
      );
    /** The refusal of a value over the limit. A sender whose use of the room was refused hears that, and not the size. */
    const heavy = Effect.fnUntraced(function* (value: Schema.Json, range: Range) {
      const large = oversize(value, admission.limit);
      if (large === undefined) return;
      // A connected computer does not hold the project's rooms. What it knows is whether the project let it read this one.
      const use =
        options.remote && pinned
          ? Result.map(pinned, () => undefined)
          : yield* Effect.result(
              Effect.flatMap(Effect.fromResult(opened), ({ read }) => tree.check(read.room, "use")),
            );
      return Result.isFailure(use) && use.failure.reason !== "unavailable"
        ? trouble(use.failure, range)
        : refuse("too-large", range, large);
    });
    /** A line for the project goes with the room this prompt opened. A prompt opened offline opens its room first. */
    const onProject = Effect.fnUntraced(function* (
      remote: NonNullable<Fabsh["remote"]>,
      line: Submission,
      range: Range,
    ) {
      yield* admission.open.pipe(Effect.provideContext(proof));
      if (pin && pinned?._tag === "Failure" && pinned.failure.reason === "unavailable")
        pinned = yield* pin;
      if (pinned?._tag === "Failure" && pinned.failure.reason !== "unavailable")
        return refuse(pinned.failure.reason, range, theirs);
      return yield* remote.prepare(issuer, path, line, pinned && Result.getOrUndefined(pinned));
    });
    /** Hand one checked message on. A `shared` one goes to the room's flow, which may have to start or be asked about first. */
    const dispatch = Effect.fnUntraced(function* (
      line: Submission,
      work: Work,
      shared: boolean,
      receiver?: To,
      input = false,
    ) {
      let to = receiver;
      if (shared && admission.resolve) {
        const before = waiting.get(line.id);
        if (before && !Equal.equals(before, work)) return { _tag: "confirmationRequired" } as const;

        waiting.set(line.id, work);
        pick(line, work.selections);
        const selected = yield* admission.resolve(work).pipe(Effect.provideContext(proof));
        if (selected === "required") return { _tag: "confirmationRequired" } as const;
        to = selected;
        if (!to) return { _tag: "pending" } as const;
        waiting.delete(line.id);
      }
      if (!to) return refuse("no-receiver", work.range);
      const request = Request.make({
        ...work,
        source: line.source,
        to,
        ...(shared ? { shared: true as const } : {}),
        ...(input && line.question ? { question: line.question } : {}),
      });
      if (!shared && options.confirm && (yield* options.confirm({ ...to })) === "required")
        return { _tag: "confirmationRequired" } as const;
      return { _tag: "dispatch", request } as const;
    });
    // Jobs of a project room live on the project, so it looks up their names. This laptop's own history has none of them.
    const joined = !!options.remote && !/^\/users\/[^/]+\/computers\//u.test(path);
    // In a person's own folders a bare name stays on this computer, but for the rooms of their agents, which the project holds.
    const asksProject =
      joined && (!path.startsWith("/users/") || /^\/users\/[^/]+\/agents\//u.test(path));
    const prepare: LineHost["Service"]["prepare"] = (line, node) =>
      Effect.gen(function* () {
        if (node?._tag === "post") return refuse("invalid", node.range);
        if (line.question !== undefined && node?._tag === "input") {
          // The line answers the question it was shown with, so it is never an ordinary message.
          const { kind, question } = line;
          const restarts = options.remote?.restarts;
          if (kind === "restart" && restarts && Schema.is(EntryId)(question))
            if (answers({ kind, line: restarts.lineOf(question) }, parse(line.source, line.entry)))
              return yield* restarts.answer(question);
          // The project takes no answer from a joined computer yet.
          if (kind !== "script" || joined) return refuse("invalid", node.range);
        }
        const large = yield* heavy(line.source, node?.range ?? { start: 0, end: 0 });
        if (large) return large;
        // A host that answers controls itself keeps doing so.
        if (node?._tag === "cancel" && requests && !options.control)
          return yield* requests.cancel(node.request.text, node.range);
        // This word starts the person's own agent, whatever the prompt imported. The room's rights play no part in it.
        if (options.remote && node?._tag === "summon" && node.start.program.text === "agent")
          return yield* (
            options.remote.summon?.(node) ?? Effect.succeed(refuse("agent", node.range, noDevice))
          );
        if (
          personal &&
          node &&
          Match.value(node).pipe(
            Match.tag("imports", "start", "summon", "input", () => true),
            Match.orElse(() => false),
          )
        ) {
          const prepared = yield* personal
            .prepare(issuer, path, line, node)
            .pipe(Effect.provideContext(proof));
          if (!("line" in prepared)) return prepared;
          line = prepared.line;
        }
        if (
          joined &&
          options.remote &&
          (node?._tag === "input" || node?._tag === "edge" || node?._tag === "disconnect")
        ) {
          // A connection names no program, and where this prompt's imports came from stays on this laptop.
          const sent = node._tag === "input" ? line : { ...line, choices: [] };
          return yield* onProject(options.remote, sent, node.range);
        }
        if (joined && options.remote && node?._tag === "control") {
          if (!pinned || pinned._tag === "Failure") return refuse("denied", node.range);
          yield* admission.open.pipe(Effect.provideContext(proof));
          return yield* options.remote.prepare(issuer, path, line, pinned.success);
        }
        if (node?._tag === "control" && (node.action === "pause" || node.action === "resume")) {
          if (uncertain.has(line.id)) return { _tag: "confirmationRequired" } as const;
          uncertain.add(line.id);
        }
        const final =
          node?._tag === "control" && (node.action === "stop" || node.action === "kill");
        const program = node?._tag === "start" ? node.program.text : undefined;
        const source =
          node?._tag === "imports"
            ? node.room.text
            : line.choices.find((c) => c.name === program)?.room;
        if (
          node &&
          options.remote &&
          source?.startsWith("/") &&
          !/^\/users\/[^/]+\/computers\//u.test(source)
        ) {
          const selected = personal
            ? line.choices
            : line.choices.filter((c) =>
                node?._tag === "imports"
                  ? node.names.some((n) => n.text === c.name)
                  : c.name === program,
              );
          return yield* onProject(options.remote, { ...line, choices: selected }, node.range);
        }
        // The project looks a bare name up. Its plain refusal says no more than this computer's own would.
        // Nobody can confirm it either: the question would not say which program it means.
        if (asksProject && options.remote && node?._tag === "start" && isBare(line, node)) {
          const choices = personal ? line.choices : [];
          const answer = yield* onProject(options.remote, { ...line, choices }, node.range);
          return answer._tag === "confirmationRequired" ||
            (answer._tag === "refused" && answer.fault.explanation === theirs)
            ? refuse("denied", node.range)
            : answer;
        }
        if (opened._tag === "Failure" && opened.failure.reason === "unavailable")
          opened = yield* enter;
        if (opened._tag === "Failure")
          return trouble(opened.failure, node?.range ?? { start: 0, end: line.source.length });
        const { read } = opened.success;
        yield* tree.resume(read);
        if (!node) return { _tag: "local" } as const;
        const { select, checked, programs } = selection(options, tree, path, line);
        if (node._tag === "imports") {
          for (const name of node.names) yield* select(name.text, name.range);
          pick(line, programs.values());
          return { _tag: "local" } as const;
        }
        const lookup = (name: string) => typedAt(read, name);
        if (node._tag === "control" && (node.action === "pause" || node.action === "resume")) {
          if (!admission.control) return refuse("unsupported", node.range);
          const to = yield* jobAt(read, node.actor.text);
          uncertain.delete(line.id);
          if (!to) return refuse("unknown-actor", node.range, noJob);
          const request = yield* Schema.decodeUnknownEffect(
            Control,
            strict,
          )({
            _tag: "control",
            ask: { _tag: node.action, local: line.id, name: node.actor.text, to },
            source: line.source,
            entry: line.entry,
            range: node.range,
          });
          return { _tag: "dispatch", request } as const;
        }
        if (final && admission.bind) {
          if (uncertain.has(line.id)) return { _tag: "confirmationRequired" } as const;
          uncertain.add(line.id);
          const ask = yield* admission.bind(issuer, {
            _tag: "job",
            local: line.id,
            room: read.room,
            name: node.actor.text,
            action: node.action,
            choice: !node.yes
              ? { _tag: "ask" }
              : line.question
                ? { _tag: "answer", question: line.question }
                : { _tag: "fresh" },
          });
          uncertain.delete(line.id);
          if (!ask) return refuse("NoProcess", node.range);
          return {
            _tag: "dispatch",
            request: Control.make({
              ask,
              source: line.source,
              entry: line.entry,
              range: node.range,
            }),
          } as const;
        }
        if (node._tag === "word" || node._tag === "control" || node._tag === "cancel") {
          if (options.control) return yield* options.control(line, read.room);
          if (node._tag === "control" && (node.action === "kill" || node.action === "stop"))
            return { _tag: "confirmationRequired" } as const;
          return refuse("unsupported", node.range);
        }
        if (node._tag === "disconnect") {
          if (!admission.rooms) return refuse("unsupported", node.range);
          // The right that admission asks for every line to a room's flow.
          yield* tree.run(read.room);
          const found = yield* admission.rooms.disconnecting(read.room, node.edge);
          if (!found) return { _tag: "pending" } as const;
          if ("said" in found)
            return { _tag: "canceled", id: "disconnect:" + line.id, text: found.said } as const;
          if ("fault" in found) return refuse(found.fault, node.range, found.text);
          const message = { _tag: "disconnect", connection: found.connection };
          const none = { selections: [], endpoints: [] };
          const work = Work.make({ range: node.range, message, room: read, ...none });
          return yield* dispatch(line, work, true);
        }
        const endpoints = new Map<string, Binding>();
        /** The start file's processes by role, apart from the typed names: a room step may have the name of a role. */
        let filled: ReadonlyMap<string, Binding> = new Map();
        const alias = node._tag === "input" ? node.actor.text : undefined;
        const actor = alias === undefined ? undefined : yield* lookup(alias);
        if (alias && !actor && line.question)
          return refuse("NoProcess", node.range, say({ _tag: "ended", who: "@" + alias }));
        if (node._tag === "input" && !actor)
          return refuse("unknown-actor", node.actor.range, noJob);
        // Only a person who may start a job here hears which programs are there and what the project has for them.
        if (admission.rooms && node._tag === "start") yield* tree.run(read.room);
        const call = yield* checked(new Map(actor && alias ? [[alias, actor]] : []));
        const selections = Array.from(programs.values(), ({ source, read }) => ({ source, read }));
        const shared = !!admission.rooms && (call._tag === "start" || node._tag === "edge");
        const choices = new Map<string, Schema.JsonObject>();
        const scripts = new Map<string, StartedScript>();
        if (shared) {
          for (const { source, declaration, program } of programs.values()) {
            const found = admission.rooms!.matches(
              source.registration,
              source.version,
              declaration,
              program,
            );
            if (!found) return refuse("unknown-program", node.range);
            // The room asks the same again before it starts the job.
            const name = call._tag === "start" ? call.start.program.name : undefined;
            const role =
              name !== undefined && programs.get(name)?.source.registration === source.registration
                ? admission.rooms!.hostless(found)
                : undefined;
            if (name !== undefined && role !== undefined)
              return lacks({ name, why: "no-host", role }, node.range);
            if (found.script) {
              yield* found.script.fresh;
              choices.set(source.registration, found.script.choice);
              scripts.set(source.registration, found.script);
            }
          }
        }
        const called = node._tag === "summon" ? node.start : node;
        const args = "args" in called ? called.args : [];
        const known = Effect.fnUntraced(function* (name: Text) {
          const binding = yield* lookup(name.text);
          return (
            binding ??
            (yield* Effect.fail(faultFor({ name: name.text, why: "unknown-actor" }, name.range)))
          );
        });
        for (const name of actorsOf(args)) endpoints.set(name.text, yield* known(name));
        let message: Schema.Json;
        let to: To | undefined;
        /** Why a process behind one of the script's roles, chosen by this line's `with` or by the project, cannot do what the script asks of it. */
        let unfit: Parameters<NonNullable<typeof admission.look<Fault | undefined>>>[1] | undefined;
        if (call._tag === "input" && actor) {
          if (actor.registration.split("/").at(-1) !== actor.declaration.name)
            return refuse("declaration", node.range);
          to = actor.to;
          const payload = addressed(call.payload, args, endpoints);
          for (const [key, value] of Object.entries(payload)) {
            if (Schema.is(Step)(value)) payload[key] = yield* start(value, programs);
          }
          const data = yield* encode(actor.declaration.inputs[call.input]!, payload);
          message = { _tag: call.input, data };
        } else {
          if (call._tag === "start" || call._tag === "summon") {
            const started = yield* start(
              { ...call.start, args: addressed(call.start.args, args, endpoints) },
              programs,
            );
            const bindings = yield* bound(node, programs, scripts, endpoints, known);
            // The room asks the same check again before it starts the job. A line it would refuse is answered here.
            const script = scripts.get(programs.get(call.start.program.name)!.source.registration);
            const lent = bindings?.map(({ role, to }) => ({ ...to, role })) ?? [];
            if (script) {
              const { args } = call.start;
              const { contract } = script;
              const chosen = lent.map(({ role }) => role);
              const project = yield* filling(
                read,
                call.start.program.name,
                contract,
                chosen,
                node.range,
              );
              for (const [role, { to }] of project.filled) lent.push({ ...to, role });
              const { refusal } = project;
              if (refusal?._tag === "refused") {
                const { code, expected } = refusal.fault;
                if (code !== "no-line") return refusal;
                // A line needs its process whatever else the script says. The words are the same: they say what to add.
                if (rolesNeeded(contract.paths).has(expected ?? ""))
                  return { ...refusal, fault: { ...refusal.fault, code: "binding" } };
              }
              // Where the start file has no line for a role that only a step needs, the script's own check speaks first.
              yield* Effect.fromResult(script.check(args, lent, !refusal));
              if (refusal) return refusal;
              filled = project.filled;
              const line = node._tag === "summon" ? node.start : node;
              const typed = ("bindings" in line && line.bindings) || [];
              if (lent.length)
                unfit = (tx, reading, where) => {
                  const asked = (role: string, by: string, binding: Binding) =>
                    unaccepted(tx, contract.uses, args, role, by, binding);
                  for (const { field, value } of typed) {
                    const why = asked(field.text, value.text, endpoints.get(value.text)!);
                    if (why) return faultOf("binding", value.range, why);
                  }
                  for (const [role, binding] of filled) {
                    const says = asked(role, role, binding);
                    const name = Process.Name.make(role);
                    if (says) return lacks({ name, why: "unfit", says }, node.range).fault;
                  }
                  return loopBeside(tx, reading, contract, lent, where);
                };
            }
            const all = [
              ...(bindings ?? []),
              ...Array.from(filled, ([role, { to }]) => ({ role, to, project: true as const })),
            ];
            message = {
              ...call,
              start: all.length ? Object.assign({}, started, { bindings: all }) : started,
              selections: selections.map(({ source }) => {
                const choice = choices.get(source.registration);
                return choice ? { ...source, choice } : source;
              }),
            };
          } else if (node._tag === "edge") {
            for (const part of [node.from, node.to, node.cap?.refill, node.cap?.otherwise]) {
              if (!part || !("actor" in part) || endpoints.has(part.actor.text)) continue;
              const name = part.actor.text;
              // A source that is gone still has its declaration, so its sender hears why nothing will come from it. That comes
              // before the asker's own agent of the name, which can be no end of a connection.
              const gone =
                part === node.from
                  ? yield* admission.rooms?.last(read.room, name) ?? none
                  : undefined;
              const binding = gone ?? (yield* lookup(name));
              if (!binding) return refuse("unknown-actor", part.actor.range, noJob);
              endpoints.set(name, binding);
            }
            message = edge(node, endpoints);
            const unwired = yield* admission.rooms?.unwired(read.room, message) ?? none;
            if (unwired) return refuse(unwired.fault, node.range, unwired.text);
          } else return refuse("unsupported", node.range);
          if (!shared && options.route)
            to = yield* options.route(read.room, node._tag === "summon" ? "root" : "flow");
        }
        const over = yield* heavy(message, node.range);
        if (over) return over;
        const work = yield* Schema.decodeUnknownEffect(
          Work,
          strict,
        )({
          range: node.range,
          message,
          room: read,
          selections,
          endpoints: Array.from(
            [...endpoints.values(), ...filled.values()],
            ({ to, registration, version }) => ({ to, registration, version }),
          ),
          ...(actor ? { actor: { registration: actor.registration, version: actor.version } } : {}),
        });
        if (unfit && admission.look) {
          const fault = yield* admission.look(work, unfit).pipe(Effect.provideContext(proof));
          if (fault) return { _tag: "refused", fault } as const;
        }
        return yield* dispatch(line, work, shared, to, node._tag === "input");
      }).pipe(
        Effect.catch((cause) =>
          Effect.succeed(
            "code" in cause
              ? { _tag: "refused" as const, fault: cause }
              : cause._tag === "SchemaError"
                ? refuse("invalid", node?.range ?? { start: 0, end: line.source.length })
                : trouble(cause, node?.range ?? { start: 0, end: line.source.length }),
          ),
        ),
        // Whatever the project could not answer, on this computer or from a laptop.
        Effect.map((answer) =>
          node?._tag === "disconnect" && answer._tag === "pending"
            ? refuse("waiting", node.range, unready)
            : answer,
        ),
        Effect.tap((answer) =>
          Effect.sync(() => {
            if (!node || !("names" in node)) return;
            const retry = attempted.has(line.id);
            attempted.add(line.id);
            for (const { text } of node.names) {
              if (retry && imports.get(text)?.id !== line.id) continue;
              imports.set(text, {
                id: line.id,
                room: Match.value(answer).pipe(
                  Match.tag("local", () => node.room.text),
                  Match.orElse(() => undefined),
                ),
              });
            }
          }),
        ),
        Effect.tap((answer) =>
          Match.value(answer).pipe(
            Match.tag("pending", () => Effect.void),
            Match.orElse(() => Effect.sync(() => personal?.settle(line.id))),
          ),
        ),
      );
    const look: LineHost["Service"]["look"] = (line, node) =>
      Effect.gen(function* () {
        // A joined computer cannot read a script's question yet.
        if (joined) return { _tag: "away", why: plain } as const;
        const plan = yield* prepare({ ...line, kind: "script" }, node);
        if (plan._tag === "dispatch")
          return yield* admission.waits(
            line.id,
            yield* Schema.decodeUnknownEffect(Request, strict)(plan.request),
          );
        if (plan._tag !== "refused") return { _tag: "away", why: offline } as const;
        const { code, explanation: why } = plan.fault;
        return { _tag: ["NoProcess", "denied"].includes(code) ? "over" : "away", why } as const;
      }).pipe(
        Effect.catchTag("SchemaError", Effect.orDie),
        Effect.catch(() => Effect.succeed({ _tag: "away", why: offline } as const)),
        Effect.provideContext(proof),
      );
    const exportHistory = (format: "text" | "jsonl", includeMine = false) =>
      Effect.gen(function* () {
        if (!posts?.exportRoom || !pinned) return yield* new SendFailed({ reason: "unavailable" });
        if (pinned._tag === "Failure") return yield* pinned.failure;
        yield* admission.open;
        return yield* posts.exportRoom(pinned.success, { format, includeMine });
      }).pipe(Effect.provideContext(proof));
    const service = LineHost.of({
      prepare,
      post,
      look,
      admit: (id, raw) => {
        if (options.remote && Schema.is(Schema.Struct({ routed: Schema.Json }))(raw))
          return options.remote.admit(id, raw.routed).pipe(
            Effect.tap((reply) =>
              Effect.sync(() => {
                const routed = Schema.decodeUnknownOption(Routed)(raw.routed);
                if (!dispatched(reply) || routed._tag === "None") return;
                const { send, checked } = routed.value.call;
                starts.remember(options.remote?.starts, send, checked);
              }),
            ),
          );
        if (Schema.is(Control)(raw)) {
          const { ask, source, entry, range } = raw;
          if (!admission.control || ask.local !== id)
            return Effect.succeed(refuse("invalid", range));
          const why = Result.isSuccess(opened)
            ? theProjects({ source, entry }, opened.success.read)
            : undefined;
          return admission.control(issuer, source, entry, ask).pipe(
            Effect.map((reply): Reply =>
              reply._tag === "refused"
                ? refuse(reply.reason, range, reply.reason === "denied" ? why : undefined)
                : reply._tag === "accepted"
                  ? { ...reply, stream: "os/pauses" }
                  : reply,
            ),
            Effect.catchTag("ControlFailed", (cause) => Effect.succeed(trouble(cause, range))),
          );
        }
        return Schema.decodeUnknownEffect(
          Request,
          strict,
        )(raw).pipe(
          Effect.orDie,
          Effect.flatMap((request) =>
            admission.send(issuer, id, request).pipe(
              Effect.catchTag("SendFailed", (cause) =>
                Effect.succeed(trouble(cause, request.range)),
              ),
              Effect.tap((reply) =>
                Effect.sync(() => {
                  if (dispatched(reply))
                    starts.remember(admission.starts, { issuer, local: id }, request);
                }),
              ),
            ),
          ),
          Effect.provideContext(proof),
        );
      },
    });
    return {
      ...service,
      display,
      exportHistory,
      canExport: !!posts?.exportRoom,
      /** The exact programs an import or a waiting launch stood for. */
      picked: (id: Program.DeliveryId) => picked.get(id),
    };
  });
  const open = Effect.fnUntraced(function* (path: string, entry: "prompt" | "exec") {
    const service = yield* host(path);
    const prompt = yield* openPrompt(entry).pipe(Effect.provideService(LineHost, service));
    let active = true;
    let current = 0;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        active = false;
      }),
    );
    const exportHistory = (format: "text" | "jsonl", includeMine = false) => {
      let used = false;
      return Effect.gen(function* () {
        if (!active || used) return yield* new SendFailed({ reason: "denied" });
        used = true;
        const attempt = ++current;
        const file = yield* service.exportHistory(format, includeMine);
        if (!active || attempt !== current) return yield* new SendFailed({ reason: "denied" });
        return file;
      });
    };
    return { ...prompt, display: service.display, exportHistory, canExport: service.canExport };
  });
  const prompt = (room: string) => open(room, "prompt");
  const exec = (room: string, line: string) => {
    const [source = line, question] = chosen(line);
    // Only a script's question can be answered here, so the project takes this id as one or refuses it.
    const input = question ? { source, question, kind: "script" as const } : { source };
    return Effect.scoped(Effect.flatMap(open(room, "exec"), (p) => p.submit(input)));
  };
  const run = Command.make(
    "exec",
    { room: Flag.String("room"), line: Argument.String("line") },
    ({ room, line }) =>
      exec(room, line).pipe(
        Effect.flatMap((reply) =>
          reply._tag === "accepted" || reply._tag === "local" || reply._tag === "ended"
            ? Effect.void
            : reply._tag === "canceled"
              ? Console.log(reply.text)
              : reply._tag === "pending" && reply.request
                ? Effect.andThen(Console.log(reply.request.text), Effect.fail(reply))
                : Effect.andThen(
                    Effect.forEach(asked(reply, chosen(line)[0]!), (text) => Console.log(text)),
                    Effect.fail(reply),
                  ),
        ),
      ),
  );
  const command = Command.make("program").pipe(
    Command.withSubcommands([Command.make("fabsh").pipe(Command.withSubcommands([run]))]),
  );
  return { prompt, exec, command, host, jobAt };
}
