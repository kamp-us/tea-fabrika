import { ProjectId, readOrigin, type Sender } from "@kalfa/identity";
import * as MembershipLedger from "@kalfa/identity/ledger";
import { defaults, Ledger, type LedgerAdmission, LedgerMiddleware } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { admissions } from "@kalfa/program/view";
import { type Array, Context, Effect, Layer, Option, Result, Schema } from "effect";

import { Reader } from "./Access.ts";
import { CALLS, DEADLINES } from "./Bindings.ts";
import { DEFAULTS, startup } from "./Defaults.ts";
import { JobAdmission, jobRules } from "./JobAdmission.ts";

const Writer = Schema.TaggedUnion({ runner: {}, client: {} });
export { startup };
const ProjectStamp = Schema.TaggedStruct("project", {
  project: ProjectId,
  program: Schema.Literal("root"),
});
const isProject = Schema.decodeUnknownOption(ProjectStamp, { onExcessProperty: "error" });
// Only the project can bind a post reference to an authenticated occurrence.
export const isMention = Schema.is(
  Schema.TaggedStruct("mention", {
    data: Schema.Struct({
      project: ProjectId,
      room: Schema.String,
      post: ProcessLedger.Addressed.fields.send,
      content: Schema.String,
    }),
  }),
);
const isDown = Schema.is(Process.Down);
/** A message or a receipt that names one of the project's own programs as everybody behind it. */
const isFromProgram = Schema.is(Schema.Struct({ senders: Schema.Tuple([Reader.cases.program]) }));
const readWriter = Schema.decodeUnknownOption(Writer, { onExcessProperty: "error" });
/** The stamp of a project's own runner, which only `projectWriter` can write. It says who wrote a row, never that a start line asked for it. */
export const projectOf = ({ identity, writer }: Program.Metadata) =>
  Option.filter(isProject(identity), () => Option.exists(readWriter(writer), Writer.guards.runner));

export const writer = (
  { stream, body, metadata, type }: LedgerAdmission.Incoming,
  down: boolean,
): Result.Result<void, string> => {
  const internal =
    stream === startup || stream === startup + "/etc" || stream === startup + "/deploy";
  if (
    Option.isSome(projectOf(metadata)) &&
    (internal ||
      stream === "os/code" ||
      stream === DEFAULTS ||
      /^os\/(?:children|handoffs|lives|refusals|takes)$/u.test(stream) ||
      stream === DEADLINES ||
      stream.startsWith(CALLS) ||
      stream.startsWith("processes/") ||
      stream.startsWith("outputs/") ||
      stream.startsWith("supervisor/"))
  )
    return Result.void;
  // The project sends nothing itself. It writes what one of its programs sends: the message, its receipt, and the wait for a receipt.
  if (
    Option.isSome(projectOf(metadata)) &&
    ((stream.startsWith("inbox/") && !stream.startsWith("inbox/rooms/") && type === "addressed") ||
      (stream === "os/sends" && type === "decision") ||
      (stream === "os/pending" && type === "pending"))
  )
    return isFromProgram(body)
      ? Result.void
      : Result.fail("the project writes only what its own programs send");
  if (stream.startsWith("processes/") && type === "selected")
    return Result.fail("only the project runner may select a version");
  if (internal) return Result.fail("only the project runner may record startup");
  const inbox = stream.startsWith("inbox/");
  if (
    !inbox &&
    stream !== "os/code" &&
    stream !== DEFAULTS &&
    stream !== "os/sends" &&
    stream !== "os/files" &&
    stream !== "os/shares" &&
    !stream.startsWith("os/follows/") &&
    stream !== "os/steps" &&
    stream !== "os/controls" &&
    !/^os\/(?:confirmations|children|endings|lives|restarts|takes|bindings|remote-controls|outgoing-controls)$/u.test(
      stream,
    ) &&
    stream !== "os/pauses" &&
    stream !== "os/waiting" &&
    stream !== "os/refusals" &&
    stream !== "os/handoffs" &&
    stream !== "os/branch-writes" &&
    stream !== "os/branch-dispatches" &&
    stream !== "os/branch-outcomes" &&
    stream !== "os/turns" &&
    stream !== "os/budgets" &&
    stream !== "os/deliveries" &&
    !/^os\/(?:outgoing|dispatched|forward|completed|prepared|answers)$/u.test(stream) &&
    stream !== DEADLINES &&
    !stream.startsWith(CALLS) &&
    !stream.startsWith("os/rooms/") &&
    !stream.startsWith("os/post-") &&
    stream !== "os/room-membership" &&
    stream !== "os/pending" &&
    !stream.startsWith("processes/") &&
    !stream.startsWith("outputs/") &&
    !stream.startsWith("supervisor/")
  )
    return Result.void;
  if (Option.getOrUndefined(readOrigin(metadata.identity)) !== "stamped")
    return Result.fail("a stamped sender is required");
  const role = Option.getOrUndefined(readWriter(metadata.writer));
  if (!role) return Result.fail("a writer is required");
  if (inbox && isMention(body)) return Result.fail("a room mention requires a project receipt");
  if (stream.startsWith("inbox/rooms/") && type !== "addressed")
    return Result.fail("only checked flow input");
  return (inbox && type !== "addressed" && !down && !isDown(body)) || role._tag === "runner"
    ? Result.void
    : Result.fail("only the runner may write here");
};

class Build extends LedgerMiddleware.Service<Build>()("@kalfa/os/Build", { slot: "build" }) {}
class Stamp extends LedgerMiddleware.Service<Stamp>()("@kalfa/os/Writer", { slot: "writer" }) {}

export function rules(
  programs: readonly Program.Any[],
  mayStop: ProcessLedger.MayStop = () => Result.fail("denied"),
  resolve?: (holder: ProcessLedger.Starting) => Program.Any | undefined,
) {
  const { jobAdmission, verifiedExit, install } = jobRules(mayStop);
  const base = admissions(programs, { writer, ...(resolve ? { resolve } : {}) });
  return {
    install,
    list: [...base.list, JobAdmission, ProcessLedger.ExitAdmission] as const,
    layer: Layer.mergeAll(base.layer, jobAdmission, ProcessLedger.exitAdmission(verifiedExit)),
  };
}

/** Both paths use the same private provider. Only the host holds the stamped ledgers. */
export const provider = Effect.fnUntraced(function* (
  programs: ReadonlyArray<Program.Any>,
  senders: Array.NonEmptyReadonlyArray<Sender>,
) {
  const admitted = rules(programs);
  const raw = yield* Layer.build(
    Memory.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer)),
  );
  return yield* stamped(raw, senders);
});

export const identityOf = (senders: Array.NonEmptyReadonlyArray<Sender>) =>
  MembershipLedger.Stamp.use((stamp) => stamp.fill).pipe(
    Effect.provide(MembershipLedger.stamp),
    Effect.provideService(MembershipLedger.Senders, Effect.succeed(senders)),
  );

export const stamped = Effect.fnUntraced(function* (
  raw: Context.Context<Ledger>,
  senders: Array.NonEmptyReadonlyArray<Sender>,
  host?: Schema.Json,
) {
  // Bind the chain before either path is available. A caller's Effect context cannot supply Senders.
  const fill = yield* identityOf(senders);
  const identity = Layer.succeed(MembershipLedger.Stamp, { fill: Effect.succeed(fill) });
  const bind = Effect.fnUntraced(function* (role: typeof Writer.Type) {
    const stamp = LedgerMiddleware.layer(
      Stamp,
      Effect.succeed(() => Option.some(role)),
    );
    const build = LedgerMiddleware.layer(
      Build,
      Effect.map(
        ProcessLedger.writerBuild,
        (value) => () =>
          Option.fromUndefinedOr(role._tag === "runner" ? (value ?? host) : undefined),
      ),
    );
    const path = LedgerMiddleware.wrap(Stamp, MembershipLedger.Stamp, Build).pipe(
      Layer.provide(Layer.mergeAll(stamp, identity, build)),
    );
    return Context.get(yield* Layer.build(path).pipe(Effect.provideContext(raw)), Ledger);
  });
  return {
    runner: yield* bind(Writer.cases.runner.make({})),
    client: yield* bind(Writer.cases.client.make({})),
  };
});

export const projectWriter = Effect.fnUntraced(function* (
  raw: Ledger["Service"],
  project: ProjectId,
  host: Schema.Json,
) {
  const identity = ProjectStamp.make({ project, program: "root" });
  const path = LedgerMiddleware.wrap(Stamp, MembershipLedger.Stamp, Build).pipe(
    Layer.provide(
      Layer.mergeAll(
        LedgerMiddleware.layer(
          Build,
          Effect.map(ProcessLedger.writerBuild, (value) => () => Option.some(value ?? host)),
        ),
        LedgerMiddleware.layer(
          Stamp,
          Effect.succeed(() => Option.some(Writer.cases.runner.make({}))),
        ),
        Layer.succeed(MembershipLedger.Stamp, {
          fill: Effect.succeed(() => Option.some(identity)),
        }),
      ),
    ),
  );
  return Context.get(yield* Layer.build(path).pipe(Effect.provideService(Ledger, raw)), Ledger);
});
