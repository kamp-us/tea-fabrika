import { join } from "node:path";

import type { Sender } from "@kalfa/identity";
import { Door, StartRefused, Target } from "@kalfa/kernel";
import { Ledger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Equal, Option, Redacted, Result, Schema } from "effect";

import type { Applied } from "./AccessSetup.ts";
import { Computer } from "./Computer.ts";
import { type Binding } from "./Gateway.ts";
import { settings } from "./HostSettings.ts";
import { pin, saved, Setup } from "./MiniMember.ts";
import { openWith, type ProjectHost, type Runner } from "./node.ts";
import { OpenFailed } from "./OpenFailed.ts";
import { type Prepared as Laptop } from "./Preparation.ts";
import { remember } from "./programs/Root.ts";
import { type Prepared, type ProjectRefused, withoutActions } from "./Project.ts";
import { access, storage, strict } from "./ProjectFile.ts";
import type { ProjectPlace } from "./ProjectSetup.ts";
import { localDoor, type routing } from "./Routing.ts";
import { type Call, type Owner } from "./RoutingLedger.ts";
import { evidence, keyOf, verify } from "./Send.ts";
import { rows } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

const place = Process.Place.make("personal");
const name = Process.Name.make("remember");
export const target = Target.make({
  room: "public",
  name,
  id: Program.DeliveryId.make("remember"),
});
type Recipient = typeof Setup.cases.recipient.Type;
export const recipient = Effect.fnUntraced(function* (record: Recipient, binding: Binding) {
  const { to } = record;
  if (
    !Equal.equals(binding, record.binding) ||
    to.name !== name ||
    to.room !== target.room ||
    to.computer !== place
  )
    return yield* access();
  return record;
});
export const personalDoor = (ledger: Ledger["Service"], p: Laptop, binding: Binding) =>
  Door.of({
    check: Effect.fnUntraced(function* (request) {
      const { project, sender } = binding;
      if (
        !Equal.equals(target, request) ||
        p.project !== project ||
        p.issuer !== binding.issuer ||
        p.grant !== binding.grant ||
        p.human !== sender.actsFor ||
        p.key !== sender.key
      )
        return yield* new StartRefused({ reason: "unauthenticated" });
      const gate = localDoor(project, place, [sender]);
      const check = yield* ledger
        .transaction((tx) =>
          Result.flatMap(gate(tx), (state) => state.gate.check(request.room, "use")),
        )
        .pipe(
          Effect.mapError(
            (cause) => new StartRefused({ reason: "unavailable", cause: Redacted.make(cause) }),
          ),
        );
      if (Result.isFailure(check)) return yield* new StartRefused({ reason: "denied" });
      return { project, sender };
    }),
  });
export const start = Effect.fnUntraced(function* (
  runner: Runner<readonly [typeof remember]>,
  ledger: Ledger["Service"],
) {
  const answer = yield* runner.start(target, { name, program: remember });
  if (answer._tag === "not_started" || !answer.id) return yield* access();
  // The saved registration answers, not `whereis`: its last step may still run again after a restart, and it takes mail all the same.
  const held = yield* ledger
    .transaction((tx) => ProcessLedger.registration(tx, name))
    .pipe(Effect.mapError(storage));
  if (
    Result.isFailure(held) ||
    held.success.holder?.id !== answer.id ||
    held.success.holder.program !== "remember" ||
    held.success.holder.place !== place ||
    held.success.holder.room !== target.room ||
    held.success.life.fate._tag !== "live" ||
    held.success.life.closing
  )
    return yield* access();
  return { name, room: target.room, computer: place, id: answer.id };
});
/** The host's own writer. It saves what this computer has to remember. */
const own = (ledger: Ledger["Service"], sender: Sender) =>
  Effect.map(stamped(Context.make(Ledger, ledger), [sender]), ({ runner }) => runner);
/** Opens the project computer's project in its folder, under this computer's settings, and the programs of its start file with it. */
export const host = Effect.fnUntraced(function* (
  computer: typeof Computer.cases.project.Type,
  sender: Sender,
  folder: string,
  start?: {
    readonly prepared: Prepared<ProjectPlace>;
    readonly place: ProjectPlace;
    readonly access: Applied;
  },
) {
  let ledger: Ledger["Service"] | undefined;
  let refused: ProjectRefused | undefined;
  let opening: ProjectHost["agents"];
  const agents = start?.prepared.agents;
  const { messageBytes, recoverAfter } = yield* settings;
  const { gateway, startup } = yield* openWith(
    {
      computer,
      file: join(folder, "history.db"),
      messageBytes,
      recover: recoverAfter,
      authorityHome: join(folder, "authorities"),
      senders: [sender],
      programs: agents ? [agents.program] : [],
      ...(agents ? { versions: new Map([[agents.program, agents.version]]) } : {}),
      ...(start
        ? {
            access: start.access,
            admissions: start.prepared.admissions,
            startup: { installation: start.prepared.installation, grants: withoutActions },
          }
        : {}),
    },
    (opened) => {
      ledger = opened.ledger;
      opening = opened.agents;
      if (!start) return Effect.succeed(Context.empty());
      return start.prepared.install(start.place, opened).pipe(
        Effect.catchTag("ProjectRefused", (error) => {
          refused = error;
          return new OpenFailed({ reason: "program" });
        }),
      );
    },
  ).pipe(Effect.mapError((error) => refused ?? error));
  if (!ledger || !gateway) return yield* storage();
  // The project says how it starts an agent only once it is open. Waiting for that inside its installer never ends.
  if (start && agents && opening)
    yield* gateway.installAgents(yield* agents.desk(start.place, { ...(yield* opening), ledger }));
  // The installer's own entries carry no writer, so they need the plain ledger.
  return { gateway, ledger, records: yield* own(ledger, sender), startup };
});
const mount = (binding: Binding) => ({
  binding,
  path: "/users/" + binding.sender.actsFor + "/computers/" + binding.issuer,
});
export const receiver = Effect.fnUntraced(function* (file: string, p: Laptop, binding: Binding) {
  let raw: Ledger["Service"] | undefined;
  const { messageBytes } = yield* settings;
  const computer = Computer.cases.personal.make({ project: p.project, place, owner: p.human });
  const runner = yield* openWith(
    { computer, file, messageBytes, senders: [binding.sender], programs: [remember] },
    (host) => {
      raw = host.ledger;
      return Effect.succeed(Context.empty());
    },
  );
  if (!raw) return yield* storage();
  const ledger = yield* own(raw, binding.sender);
  const to = yield* start(runner, ledger).pipe(
    Effect.provideService(Door, personalDoor(ledger, p, binding)),
  );
  const self = Setup.cases.recipient.make({ binding, to });
  yield* pin(ledger, "receiver", self);
  const prior = yield* saved(ledger, "peer");
  const peer = Option.isSome(prior)
    ? yield* Schema.decodeUnknownEffect(
        Setup.cases.recipient,
        strict,
      )(prior.value).pipe(Effect.mapError(access))
    : undefined;
  const calls = yield* runner.attach(binding, [to], peer ? [mount(peer.binding)] : []);
  const owner = peer ? yield* calls.mount(mount(peer.binding).path) : undefined;
  return { ledger, calls, self, peer, owner, shell: runner.fabsh };
});
export const dispatch = (
  calls: Pick<ReturnType<typeof routing>, "send">,
  owner: Owner,
  to: Call["to"],
  local: Program.DeliveryId,
  message: Schema.Json,
) => calls.send(owner, { local, to, message });
export const inspect = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  to: Call["to"],
  issuer: typeof Process.Id.Type,
  local: Program.DeliveryId,
) {
  const send = { issuer, local };
  const snapshot = yield* ledger
    .transaction((tx) => {
      const row = tx.get("os/sends", keyOf(send));
      if (Option.isNone(row)) return;
      const record = evidence(tx, row.value);
      const decision = record.saved.decision;
      if (decision._tag !== "accepted" || !Equal.equals(record.saved.to, to)) return;
      const inbox = Result.getOrThrow(rows(tx, InboxLedger.streamOf(to.name)));
      const admissions = inbox.filter((item) => {
        const data = Schema.decodeUnknownOption(ProcessLedger.Addressed, strict)(item.body);
        return (
          Option.isSome(data) &&
          Equal.equals(data.value.send, send) &&
          Equal.equals(data.value.to, to)
        );
      }).length;
      const step = ProcessLedger.readStepPosition(
        tx,
        to.name,
        to.id,
        Program.DeliveryId.make(decision.entry),
      );
      return { record, step, admissions };
    })
    .pipe(
      Effect.mapError(storage),
      Effect.catchDefect((cause) => Effect.fail(storage(cause))),
    );
  if (!snapshot) return;
  const { decision } = yield* verify(snapshot.record);
  return {
    state: "accepted",
    receipt: decision,
    actions: Option.isSome(yield* snapshot.step) ? 1 : 0,
    admissions: snapshot.admissions,
    issuer,
    target: to.id,
  };
});
