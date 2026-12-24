/** One host for a signed-in command caller and the installed room's id. */
import type { ProjectId, Sender } from "@kalfa/identity";
import { Door, start, StartRefused, Target } from "@kalfa/kernel";
import { RemoteLedger } from "@kalfa/ledger";
import { Journal, Process } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import * as Access from "./Door.ts";
import { interpreter } from "./InstalledBindings.ts";
import { mismatch } from "./Pack.ts";
import { remember, root } from "./programs/Root.ts";
import { prepareWithInterpreter } from "./Script.ts";
import { childName } from "./ScriptRunner.ts";
import { provider } from "./Writers.ts";

export { model } from "./Access.ts";

const Room = Schema.String.check(Schema.isPattern(/^[^\s#:/\\]+$/u));
const Request = Schema.Struct({ name: Target.fields.name, id: Target.fields.id });
const invalid = (cause: Schema.SchemaError) =>
  new StartRefused({ reason: "invalid", cause: Redacted.make(cause) });

interface Installation {
  readonly project: ProjectId;
  readonly room: string;
  readonly caller: Sender | undefined;
}

const roots = new WeakMap<object, typeof Process.Id.Type>();

export class Host extends Context.Service<
  Host,
  {
    readonly start: (
      input: unknown,
    ) => Effect.Effect<typeof Process.StartAnswer.Type, StartRefused>;
    readonly show: (input: unknown) => Effect.Effect<typeof Process.Name.Type, StartRefused>;
    readonly whereis: Process["Service"]["whereis"];
  }
>()("@kalfa/os/Host") {
  /** Install one private Ledger for the signed-in command and its children. */
  static readonly installed = (installation: Installation & { readonly caller: Sender }) => {
    const caller = { ...installation.caller };
    const installed = { ...installation, caller };
    return Layer.unwrap(
      Effect.gen(function* () {
        const { runner } = yield* provider([root, remember], [caller]);
        const ledger = Layer.succeed(RemoteLedger, runner);
        const registry = Layer.merge(
          ProcessLedger.layer({ place: Process.Place.make("os") }),
          SupervisorLedger.layer,
        ).pipe(Layer.provide(ledger));
        return Host.layer(installed, registry).pipe(Layer.provide(ledger));
      }),
    );
  };

  /** Supply a registry and journal backing directly for tests. */
  static readonly layer = (
    { project, room, caller }: Installation,
    processes: Layer.Layer<Process> | undefined = undefined,
  ) => {
    // Capture the same command identity as the door before any request can wait on a check.
    const principal = [project, room, caller?.key, caller?.actsFor];
    return Layer.effect(
      Host,
      Effect.gen(function* () {
        const door = yield* Door;
        const journal = yield* Journal;
        const registry = yield* Process;
        // Rebuilding the command host over the same computer must preserve the root's calls.
        const computer = processes === undefined ? yield* RemoteLedger : registry;
        const owner = roots.get(computer) ?? Process.Id.make(SecureRandom.uuidV4Unsafe());
        roots.set(computer, owner);
        const target = Effect.fnUntraced(function* (input: unknown) {
          const resolved = yield* Schema.decodeUnknownEffect(Room)(room).pipe(
            Effect.mapError(invalid),
          );
          const request = yield* Schema.decodeUnknownEffect(Request)(input, {
            onExcessProperty: "error",
          }).pipe(Effect.mapError(invalid));
          return { room: resolved, ...request };
        });
        // A raw stream reopens its program's journal. An independent start must never resume a previous caller's input.
        const fresh = Journal.of({
          open: (name) => journal.open(`os/${crypto.randomUUID()}/${name}`),
        });
        const provide = Layer.merge(Layer.succeed(Door, door), Layer.succeed(Journal, fresh));
        return Host.of({
          whereis: registry.whereis,
          start: Effect.fn("os.start")(function* (input) {
            const checked = yield* target(input);
            if (checked.name === "root") return yield* new StartRefused({ reason: "invalid" });
            // The registry sees root as the caller. Only an exact retry may reuse its answer.
            const bound = Process.of({
              ...registry,
              startChild: (child, call) => {
                if (child.name !== checked.name || !Object.is(child.program, remember))
                  return Effect.die(new Error("root asked for a different child"));
                return registry
                  .startChild(
                    { ...child, room: checked.room },
                    {
                      ...call,
                      root: owner,
                      id: JSON.stringify([...principal, checked.name, call.id]),
                    },
                  )
                  .pipe(Effect.provideService(Journal, journal));
              },
            });
            const [answer] = yield* start(checked, root).pipe(
              Effect.provideService(Process, bound),
              Effect.provide(provide),
              Effect.catchDefect((cause) =>
                Schema.is(JournalLedger.ProgramUnavailable)(cause)
                  ? Effect.fail(
                      new StartRefused({ reason: "unavailable", cause: Redacted.make(cause) }),
                    )
                  : Effect.die(cause),
              ),
            );
            if (answer === undefined) return yield* new StartRefused({ reason: "unavailable" });
            return answer;
          }),
          show: Effect.fn("os.show")(function* (input) {
            const checked = yield* target(input);
            const [shown] = yield* start(checked, remember).pipe(Effect.provide(provide));
            if (shown === undefined) return yield* new StartRefused({ reason: "unavailable" });
            return shown;
          }),
        });
      }),
    ).pipe(
      Layer.provide(
        Layer.mergeAll(
          Access.layer(project, caller),
          JournalLedger.layer(),
          processes ?? ProcessLedger.layer({ place: Process.Place.make("local") }),
        ),
      ),
    );
  };
}

export { Access, Door, TreeRefused } from "@kalfa/kernel";
export { Listing, Read } from "./Read.ts";
export { Tree, SendDoor } from "./Tree.ts";
export { treeAdmissions } from "./TreeAdmission.ts";
export { TreeChange } from "./TreeLedger.ts";
export { Answers } from "./Defaults.ts";
export { Pack, PackRefused, type Inspection } from "./Pack.ts";

export { waiting as waitingOnPause } from "./Pause.ts";
export { roomStarter } from "./RoomFlow.ts";
export { acceptedOn, answering, Asker, askers, SendFailed, sentTo, standingOf } from "./Send.ts";
export type { Fabsh } from "./Fabsh.ts";
export type { ControlRules } from "./Access.ts";
export type { ControlAuthority } from "./ControlAdmission.ts";
export const Script = {
  prepare: (...args: Parameters<ReturnType<typeof prepareWithInterpreter>>) =>
    Effect.flatMap(Effect.mapError(interpreter, mismatch), (binding) =>
      prepareWithInterpreter(binding)(...args),
    ),
  childName,
};
export { BranchSettings, ciPaths } from "./BranchSettings.ts";
export { BranchHosts, CleanupHosts } from "./BranchHosts.ts";
export { BranchWrites, BranchRefused } from "./BranchWrites.ts";
export { type AcceptedEdit, AcceptedEdits } from "./AcceptedEdits.ts";
export { ChangeHosts, type PatchSet } from "./ChangeHosts.ts";
export { MayCheck, mayCheck } from "./CheckRight.ts";
export { judgeSets } from "./OutsideSets.ts";
export { Publications } from "./Publications.ts";
export { QueueHosts } from "./QueueHosts.ts";
export { Deliveries, type Look } from "./Deliveries.ts";
export { AgentRooms } from "./AgentRoom.ts";
export { PaidTurns, type TurnHosts, TurnRefused } from "./PaidTurns.ts";
export { Ask as TurnAsk, Report as TurnReport } from "./TurnRows.ts";
export { TurnSettings } from "./TurnSettings.ts";
