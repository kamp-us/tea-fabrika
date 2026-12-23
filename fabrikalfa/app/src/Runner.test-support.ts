// What the laws of one installed program share: its real project runner in a person's hands. It starts the program and sends to it, reads
// what it published, holds it, and takes its sender's access away.
import { Change, Membership, Sender, Signed } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, type Ledger, LedgerMiddleware, RemoteLedger } from "@kalfa/ledger";
import { SendDoor, Tree } from "@kalfa/os";
import type { Runner } from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Schema } from "effect";

import { type mounted, place, project, read, Target } from "./CI.test-support.ts";
import type { buildPacks } from "./Packs.ts";

type People = Effect.Success<ReturnType<typeof mounted>>;
interface Given {
  readonly runner: Pick<
    Runner<readonly Program.Any[]>,
    "fabsh" | "find" | "step" | "submit" | "control"
  >;
  readonly ledger: Ledger["Service"];
  readonly pack: Pack;
  /** The program's name in `/packs/fabrika`. */
  readonly name: string;
  readonly program: Program.Any;
  readonly version: string;
  readonly sender: People["caller"];
  readonly alternate: People["alternate"];
  readonly device: People["device"];
}

/** A `probe` program, which notes the name of every service it can reach when it starts. It declares these needs, and is given no more. */
export const probe = (needs: Program.Declaration["needs"]) => {
  const found: string[][] = [];
  const declaration = Program.make("probe", {
    args: {},
    inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
    events: {},
    outputs: {},
    startup: { actions: [] },
    // A type cannot check the contracts of a list it does not know.
    needs: needs as [],
  });
  const implementation = Program.implement(declaration, {
    init: () =>
      Effect.contextWith((context: Context.Context<never>) =>
        Effect.sync(() => {
          found.push([...context.mapUnsafe.keys()]);
        }),
      ),
    inputs: { go: () => Effect.void },
  });
  const version = ProgramVersion.make("a".repeat(64));
  return {
    file: {
      path: "probe.fab.ts",
      version,
      load: Effect.succeed({ declaration, implementation, version }),
    },
    /** What each start found, once there are `count` of them. */
    found: (count: number) =>
      Effect.repeat(Effect.sleep("5 millis"), { until: () => found.length >= count }).pipe(
        Effect.timeout("8 seconds"),
        Effect.as(found),
      ),
  };
};
/** Other programs a runner holds beside the installed one. */
export interface Beside {
  readonly programs: readonly Program.Any[];
  readonly versions: ReadonlyMap<Program.Any, string>;
}

type Pack = Effect.Success<ReturnType<typeof buildPacks>>;
/** One more program of the pack, for a runner to hold beside the installed one. */
export const besideFrom = Effect.fnUntraced(function* (pack: Pack, name: string) {
  const { program, version } = yield* pack.resolve(yield* pack.inspect("/packs/fabrika", name));
  return { programs: [program], versions: new Map([[program, version]]) } satisfies Beside;
});

/** The facts of a process's life, written by a law in place of the runner that would. */
export function livesOn(ledger: Given["ledger"], senders: readonly [Sender, ...Sender[]]) {
  /** Saves one fact of a process, as the runner itself does. */
  const state = Effect.fnUntraced(function* (
    process: typeof Process.Name.Type,
    key: string,
    body: Schema.Json & { readonly _tag: string },
  ) {
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed(senders)),
    );
    yield* ledger.append(
      ProcessLedger.streamOf(process),
      EntryId.make(key),
      stamp({ type: body._tag, body, metadata: { writer: { _tag: "runner" } } }),
    );
  });
  /** Closes a process for good, by the fact the runner writes when it stops one. */
  const close = ({ name, id }: typeof Target.Type, type: "closing" | "released" = "closing") =>
    state(name, type + ":" + id, { _tag: type, process: name, id });
  /** The newest start of a process. */
  const lifeOf = Effect.fnUntraced(function* ({ name, id }: typeof Target.Type) {
    const life = (yield* read(ledger, ProcessLedger.streamOf(name)))
      .map((row) => row.body)
      .filter(Schema.is(ProcessLedger.Started))
      .findLast((row) => row.id === id);
    return life ?? (yield* Effect.die("missing process life"));
  });
  /** One of its restarts went wrong and none is left: no pid is live, and it still holds its name. */
  const fall = Effect.fnUntraced(function* (target: typeof Target.Type) {
    const { pid } = yield* lifeOf(target);
    const reason = { _tag: "defect", class: "Stop" };
    const exited = { _tag: "exited", pid, down: true, reason };
    yield* state(target.name, "exited:" + pid, exited);
    yield* state(target.name, "ended:" + pid, { _tag: "ended", pid });
  });
  /** The same process under a new pid, as an approved restart starts it. */
  const rise = Effect.fnUntraced(function* (target: typeof Target.Type) {
    const life = yield* lifeOf(target);
    const pid = Process.Pid.make(crypto.randomUUID());
    yield* state(target.name, "started:" + pid, {
      ...Schema.decodeUnknownSync(Schema.JsonObject)(life),
      _tag: "started",
      pid,
    });
  });
  /** Ends a process for good, by the fact the runner writes when it kills one. */
  const kill = Effect.fnUntraced(function* (target: typeof Target.Type) {
    const { pid } = yield* lifeOf(target);
    yield* state(target.name, "exited:" + pid, { _tag: "exited", pid, reason: { _tag: "killed" } });
  });
  /** One more life for a process that has no restart left, by the fact a member's approval saves. */
  const approve = Effect.fnUntraced(function* (target: typeof Target.Type) {
    const { pid } = yield* lifeOf(target);
    const next = Process.Pid.make(crypto.randomUUID());
    const approval = { id: target.id, request: "approved:" + pid, next };
    yield* state(target.name, "owed:" + pid, { _tag: "owed", pid, approval });
    return next;
  });
  return { close, fall, rise, approve, kill };
}

export function handsOn({
  runner,
  ledger,
  pack,
  name,
  program,
  version,
  sender,
  alternate,
  device,
}: Given) {
  const senders = [sender] as const;
  const door = SendDoor.bound(project, place, senders);
  /** The program's published events, once there are `count` of them. */
  const events = Effect.fnUntraced(function* (target: typeof Target.Type, count: number) {
    const started = (yield* read(ledger, ProcessLedger.streamOf(target.name)))
      .map((row) => row.body)
      .filter(Schema.is(ProcessLedger.Started))
      .find((row) => row.id === target.id);
    if (!started) return yield* Effect.die("missing process journal");
    const stream = "journal/" + started.journal;
    for (;;) {
      const revision = yield* ledger.transaction((tx) => tx.head(stream).revision);
      const { found } = yield* ledger.transaction((tx) => ({
        found: ProcessLedger.publications(tx, { ...target, program, version }),
      }));
      const rows = Option.getOrUndefined(yield* found)?.events ?? [];
      if (rows.length >= count)
        return rows.map(({ event, metadata }) => ({ event, identity: metadata.identity }));
      yield* ledger.wait(stream, revision).pipe(
        Effect.timeoutOrElse({
          duration: "8 seconds",
          orElse: () => Effect.die(`${rows.length} of ${count} events came`),
        }),
      );
    }
  });
  /** Starts one process of this program, or of another the pack holds, by a line typed in a room, such as `ci as after`. */
  const start = Effect.fnUntraced(
    function* (text: string, room = "/public", used = name) {
      const prompt = yield* runner.fabsh({ packs: new Map([["fabrika", pack]]) }).prompt(room);
      const imported = yield* prompt.line("from /packs/fabrika use " + used);
      if (imported._tag !== "local") return yield* Effect.die(imported);
      const line = yield* prompt.line(text);
      if (line._tag !== "accepted") return yield* Effect.die(line);
      const accepted = (yield* runner.find()).find(
        (row) => row.decision._tag === "accepted" && row.decision.entry === line.entry,
      )!;
      const step = yield* Effect.repeat(runner.step(accepted.send), { until: (value) => !!value });
      if (step?.result._tag !== "started") return yield* Effect.die("no started decision");
      const { to } = step.result;
      return { to, target: Target.make({ name: to.name, id: to.id, owner: step.to.id }) };
    },
    Effect.provideService(SendDoor, door),
  );
  /** Types one line in a room as this runner's sender does, and gives what the prompt answers. */
  const type = Effect.fnUntraced(
    function* (text: string, room = "/public") {
      const prompt = yield* runner.fabsh({ packs: new Map([["fabrika", pack]]) }).prompt(room);
      return yield* prompt.line(text);
    },
    Effect.provideService(SendDoor, door),
  );
  const submit = (to: Parameters<typeof runner.submit>[0], id: string, message: Schema.Json) =>
    runner
      .submit(to, Program.DeliveryId.make(id), message)
      .pipe(Effect.provideService(SendDoor, door));
  /** Pauses or resumes the process a `start` gave this alias. */
  const control = (
    action: "pause" | "resume",
    alias: string,
    to: Parameters<typeof runner.submit>[0],
  ) =>
    runner.control(`${action} @${alias}`, "prompt", {
      _tag: action,
      name: Process.Name.make(alias),
      to,
      local: Program.DeliveryId.make(crypto.randomUUID()),
    });
  /** Changes the project's rooms or who may use them, as this runner's sender. */
  const append = Effect.fnUntraced(function* (stream: string, type: string, body: Schema.Json) {
    const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
      Effect.provide(Identity.stamp),
      Effect.provideService(Identity.Senders, Effect.succeed(senders)),
    );
    yield* ledger.append(
      stream,
      EntryId.make(crypto.randomUUID()),
      stamp({ type, body, metadata: { tree: { project, sentAt: 1 } } }),
    );
  });
  const change = (body: Schema.Json) => append(Tree.stream, "changed", body);
  /** A room whose use a law can take away. Every member may always use `/public` itself. */
  const team = {
    add: change({
      _tag: "added",
      parent: "public",
      entry: { name: "team", kind: "room", id: "team" },
      access: "inherited",
    }),
    /** From now on nobody may use the room, though all stay members. */
    close: change({ _tag: "restricted", room: "team" }),
    /** Every member may use the closed room again. */
    reopen: Effect.forEach(["reader", "user", "owner"], (relation) =>
      append(Permissions.STREAM, relation === "owner" ? "First" : "Write", {
        object: "room:team",
        relation,
        subject: "human:" + sender.actsFor,
      }),
    ),
  };
  /** Takes the alternate sender's key away for good. The caller stays a member. */
  const revoke = Effect.gen(function* () {
    if (!device || !Sender.guards.command(alternate)) return yield* Effect.die("no device");
    const members = yield* Membership.make.pipe(
      Effect.provide(Identity.layer),
      Effect.provideService(RemoteLedger, ledger),
    );
    const change = Change.Revoked.make({ project, key: alternate.key });
    yield* members.submit(yield* Signed.make(change, device));
  });
  const { close, fall, rise } = livesOn(ledger, senders);
  return { door, events, start, type, submit, control, close, fall, rise, team, revoke };
}
