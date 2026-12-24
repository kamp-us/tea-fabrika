import { createHash } from "node:crypto";

import { read as parse } from "@kalfa/fabsh";
import { Membership, ProjectId, Sender, Signed, SignIn } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, RemoteLedger, Revision, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Context, Effect, Equal, Option, Result, Schedule, Schema, Stream } from "effect";

import { agentRequests } from "./AgentDesk.ts";
import { Operation as Agents } from "./AgentWire.ts";
import { Operation as Passkeys } from "./ApprovalWire.ts";
import { controls } from "./Control.ts";
import type { ControlAuthority } from "./ControlAdmission.ts";
import { isBare, type Lacking, lackingOf, Request, type Fabsh } from "./Fabsh.ts";
import type { MentionStates } from "./MentionTurns.ts";
import { oversize } from "./MessageSize.ts";
import { memoryContent } from "./PostContent.ts";
import { postedIn } from "./PostLedger.ts";
import { projectPosts } from "./Posts.ts";
import { grantOf, Prepared } from "./Preparation.ts";
import { access, storage, strict } from "./ProjectFile.ts";
import { projectRemoval } from "./ProjectRemoval.ts";
import { projectShares } from "./ProjectShares.ts";
import { access as permissions } from "./Read.ts";
import { remoteControl } from "./RemoteControl.ts";
import type { Rooms } from "./RoomFlow.ts";
import {
  Binding,
  type Call,
  type Submission,
  Operation,
  RoomOperation,
  type Outcome,
  Owner,
  mail,
  fingerprint,
  validDecision,
} from "./RoutingLedger.ts";
import { commands, Decision, type SendFailed, failure, keyOf } from "./Send.ts";
import { Operation as Share } from "./Share.ts";
import { submitSigned } from "./SignedChange.ts";
import { SendDoor } from "./Tree.ts";
import { rows } from "./TreeLedger.ts";
import { stamped } from "./Writers.ts";

export { Binding, type Submission } from "./RoutingLedger.ts";

// A connected computer may run an older build, which does not know this reason and would drop the connection.
const told = ({ reason }: SendFailed) => (reason === "too-large" ? "invalid" : reason);

export const projectHost = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  computer: {
    project: ProjectId;
    place: typeof Process.Place.Type;
    messageBytes?: number;
    pageRows?: number;
  },
  root: typeof Process.Id.Type,
  programs: readonly Program.Any[],
  installed?: {
    readonly authority?: ControlAuthority;
    readonly rooms: Rooms;
    readonly options: Fabsh;
    readonly host?: Schema.Json;
    readonly states?: MentionStates;
  },
  content = memoryContent(),
) {
  const members = yield* Membership.make.pipe(
    Effect.provide(Identity.layer),
    Effect.provideService(RemoteLedger, ledger),
  );
  const project = computer.project;
  const view = Effect.gen(function* () {
    const current = yield* members.view.pipe(Effect.mapError(storage));
    if (Option.isNone(current) || current.value.id !== project) return yield* access();
    return current.value;
  });
  const registry = "os/computers";
  const history = (stream: string) =>
    Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.mapError(storage));
  const read = Schema.decodeUnknownEffect(Prepared, strict);

  // Rebuild this record on the original project host, never from a caller's claims.
  const described = Effect.fnUntraced(function* (p: Prepared) {
    const grant = yield* grantOf(p);
    const changes = yield* history(Identity.STREAM);
    const index = changes.findIndex((row) => row.id === Identity.entryId(grant));
    const row = changes[index];
    const kept = yield* Schema.decodeUnknownEffect(Schema.Struct({ signed: Signed.Signed }))(
      row?.body,
    ).pipe(Effect.mapError(storage));
    if (Schema.encodeSync(Signed.Json)(kept.signed) !== p.grant) return yield* access();
    const prefix = createHash("sha256")
      .update(JSON.stringify(changes.slice(0, index + 1).map((x) => x.body)))
      .digest("hex");
    return Binding.make({
      project,
      root,
      prefix,
      issuer: p.issuer,
      grant: p.grant,
      sender: Sender.cases.computer.make({ key: p.key, actsFor: p.human }),
    });
  });
  const binding = Effect.fnUntraced(function* (p: Prepared) {
    const sender = (yield* view).sender(p.key);
    if (
      p.project !== project ||
      Option.isNone(sender) ||
      !Sender.guards.computer(sender.value) ||
      sender.value.actsFor !== p.human
    )
      return yield* access();
    return yield* described(p);
  });
  const register = Effect.fnUntraced(function* (input: Prepared) {
    const p = yield* read(input).pipe(Effect.mapError(access));
    const grant = yield* grantOf(p);
    const author = (yield* view).key(grant.key);
    if (
      p.project !== project ||
      Option.isNone(author) ||
      author.value.kind !== "human" ||
      author.value.state._tag !== "in" ||
      author.value.human !== p.human ||
      p.issuer === root
    )
      return yield* access();
    // A computer's issuer names nothing else on the project: no process that runs or ran, a step and a room's flow among them.
    const processes = yield* Stream.runCollect(ledger.streams("processes/")).pipe(
      Effect.mapError(storage),
    );
    const start = EntryId.make("starting:" + p.issuer);
    // One read of the computers and of the starts. A later process draws a new id of its own, so it cannot take this one.
    const { existing, started } = yield* ledger
      .transaction((tx) =>
        Result.map(rows(tx, registry), (saved) => ({
          existing: saved,
          started: processes.some((stream) => Option.isSome(tx.get(stream, start))),
        })),
      )
      .pipe(Effect.flatMap(Effect.fromResult), Effect.mapError(storage));
    for (const row of existing) {
      const saved = yield* read(row.body).pipe(Effect.mapError(storage));
      if (saved.key === p.key || saved.issuer === p.issuer) {
        if (!Equal.equals(p, saved)) return yield* access();
        return yield* binding(p);
      }
    }
    if (started) return yield* access();
    yield* members.submit(grant).pipe(Effect.mapError(access));
    const ready = yield* binding(p);
    const { runner } = yield* stamped(
      Context.make(Ledger, ledger),
      [ready.sender],
      installed?.host,
    ).pipe(Effect.scoped);
    yield* runner
      .append(
        registry,
        EntryId.make(p.key),
        { type: "prepared", body: p },
        { expectedRevision: Revision.make(existing.length) },
      )
      .pipe(Effect.mapError(storage));
    return ready;
  });
  /** The row a computer was registered with, whether or not it is still in. Its `author` is the device that signed. */
  const prepared = Effect.fnUntraced(function* (key: Prepared["key"]) {
    const row = (yield* history(registry)).find((entry) => entry.id === EntryId.make(key));
    if (!row) return yield* access();
    return yield* read(row.body).pipe(Effect.mapError(storage));
  });
  const current = (key: Prepared["key"]) => Effect.flatMap(prepared(key), binding);
  const authenticate = Effect.fnUntraced(function* (
    proof: SignIn.Proof,
    challenge: SignIn.Challenge,
  ) {
    const sender = SignIn.check(yield* view, proof, challenge);
    if (Result.isFailure(sender) || !Sender.guards.computer(sender.success)) return yield* access();
    return yield* current(sender.success.key);
  });
  const submit = Effect.fnUntraced(function* (verified: Binding, request: Submission) {
    const { sender, issuer } = verified;
    const { agent, to, local, message } = request;
    if (agent && agent.actsFor !== sender.actsFor)
      return { _tag: "failed", reason: "unauthenticated" } as const;
    const chain = agent ? ([agent, sender] as const) : ([sender] as const);
    if (
      installed &&
      !(yield* installed.rooms.publicActor(to).pipe(Effect.orElseSucceed(() => false)))
    )
      return { _tag: "failed", reason: "denied" } as const;
    const { runner } = yield* stamped(Context.make(Ledger, ledger), chain, installed?.host);
    return yield* commands(runner, computer, chain, programs, issuer, undefined, installed?.rooms)
      .submit(to, local, message)
      .pipe(
        Effect.provideService(SendDoor, SendDoor.bound(project, computer.place, chain)),
        Effect.catchTag("SendFailed", (error) =>
          Effect.succeed({ _tag: "failed", reason: told(error) } as const),
        ),
      );
  }, Effect.scoped);
  const here = Owner.cases.project.make({ project, root });
  const raw = Context.make(Ledger, ledger);
  const saved = mail(ledger);
  const shares = projectShares(ledger, computer.place, content, installed?.host);
  const links = new Map<string, number>();
  const link = (key: string, by: number) =>
    Effect.sync(() => {
      links.set(key, (links.get(key) ?? 0) + by);
    });
  /** Says a computer is connected for as long as the scope lives. It is never saved. */
  const attend = ({ sender: { key } }: Binding) =>
    Effect.acquireRelease(link(key, 1), () => link(key, -1));
  const removals = projectRemoval(
    ledger,
    project,
    (key) => (links.get(key) ?? 0) > 0,
    (binding, signed) => submitSigned(ledger, binding, signed),
    prepared,
  );
  const agents = agentRequests(ledger, project, prepared);
  const storageFailure = (cause: unknown) => failure("unavailable", cause);
  const check = Effect.fnUntraced(function* (owner: Owner) {
    if (owner.project !== project || owner.root !== root) return yield* failure("denied");
    if (Owner.guards.personal(owner)) {
      const binding = yield* current(owner.sender.key).pipe(
        Effect.mapError((e) =>
          failure(e.reason === "storage" ? "unavailable" : "unauthenticated", e),
        ),
      );
      if (!Equal.equals(owner, Owner.cases.personal.make(binding)))
        return yield* failure("unauthenticated");
    }
  });
  const known = Effect.fnUntraced(function* (call: Call) {
    yield* check(call.origin);
    yield* check(call.owner);
  });
  // Removing a computer is one entry in this Ledger. A check in the transaction that writes puts the two in one order.
  const permitted = (tx: Transaction, chain: Call["senders"], room: string, read = true) => {
    const state = permissions(tx, project, chain);
    const can = (action: "use" | "read") =>
      Result.isSuccess(state) && Result.isSuccess(state.success.gate.check(room, action));
    return can("use") && (!read || can("read"));
  };
  const receives = (tx: Transaction, { owner, to }: Call) =>
    !Owner.guards.personal(owner) || permitted(tx, [owner.sender], to.room, false);
  const allowed = (tx: Transaction, call: Call) =>
    permitted(tx, call.senders, call.to.room) && receives(tx, call)
      ? Result.void
      : Result.fail(failure("denied"));
  const present = (tx: Transaction, { senders }: Call) =>
    Result.mapBoth(permissions(tx, project, senders), {
      onSuccess: () => undefined,
      onFailure: (cause) =>
        failure(cause.reason === "unavailable" ? "unavailable" : "unauthenticated", cause),
    });
  const inside = (step: typeof receives) => (call: Call) =>
    ledger.transaction((tx) => step(tx, call)).pipe(Effect.mapError(storageFailure));
  const mayReceive = inside(receives);
  const maySend = inside((tx, call) => permitted(tx, call.senders, call.to.room));
  const mayDeliver = inside((tx, call) => Result.isSuccess(allowed(tx, call)));
  const authorized = Effect.fnUntraced(function* (call: Call) {
    yield* known(call);
    if (!(yield* mayDeliver(call))) return yield* failure("denied");
  });
  const stampedMail = Effect.fnUntraced(function* (call: Call) {
    const { runner } = yield* Effect.scoped(stamped(raw, call.senders, installed?.host));
    return mail(runner);
  });
  /** Whether this names, in full, a computer that registered here and is out. Its key never comes back in. */
  const removed = Effect.fnUntraced(
    function* (owner: Owner) {
      if (!Owner.guards.personal(owner)) return false;
      const p = yield* prepared(owner.sender.key);
      const key = (yield* view).key(p.key);
      if (Option.isNone(key) || key.value.state._tag === "in") return false;
      return Equal.equals(owner, Owner.cases.personal.make(yield* described(p)));
    },
    Effect.catchIf(
      ({ reason }) => reason === "access",
      () => Effect.succeed(false),
    ),
    Effect.mapError(storageFailure),
  );
  // Nobody can take a call to a removed computer any more, so it ends here and its sender goes on. An answer that
  // reached the project before the removal still counts.
  const ended = Effect.fnUntraced(function* (call: Call, error: SendFailed) {
    if (!(yield* removed(call.owner))) return yield* error;
    yield* check(call.origin);
    if (!(yield* maySend(call))) return yield* error;
    const item = (yield* saved.pending("forward")).get(keyOf(call.send));
    if (item && !Equal.equals(item.call, call)) return yield* failure("conflict");
    return item?.decision ?? Decision.cases.refused.make({ reason: "denied" });
  });
  const deliver = Effect.fnUntraced(function* (call: Call) {
    yield* known(call);
    if (!Owner.guards.personal(call.owner) || Equal.equals(call.origin, call.owner))
      return yield* failure("denied");
    const large = oversize(call.message, computer.messageBytes) !== undefined;
    if (large && !(yield* saved.pending("forward")).has(keyOf(call.send))) {
      if (!(yield* mayDeliver(call))) return yield* failure("denied");
      return Decision.cases.refused.make({ reason: "invalid" });
    }
    yield* (yield* stampedMail(call)).put("forward", { call }, allowed);
    const item = (yield* saved.pending("forward")).get(keyOf(call.send));
    if (!item || !Equal.equals(item.call, call)) return yield* failure("unavailable");
    return item.decision ?? ({ _tag: "pending" } as const);
  });
  const forward = (call: Call) =>
    deliver(call).pipe(
      Effect.catchIf(
        ({ reason }) => reason === "denied" || reason === "unauthenticated",
        (error) => ended(call, error),
      ),
    );
  const exchange = Effect.fnUntraced(
    function* (binding: Binding, input: Operation): Effect.fn.Return<Outcome, SendFailed> {
      const op = yield* Schema.decodeUnknownEffect(
        Operation,
        strict,
      )(input).pipe(Effect.mapError((cause) => failure("invalid", cause)));
      const origin = Owner.cases.personal.make(binding);
      const { sender, issuer } = binding;
      if (op._tag === "submit") return yield* submit(binding, op.request);
      yield* check(origin);
      // A host with a page answers these before they get here (`Passkey.ts`).
      if (Schema.is(Passkeys)(op)) return { _tag: "noPage" };
      if (Schema.is(Share)(op)) return yield* shares.exchange(binding, op);
      if (op._tag === "computers") return yield* removals.list(binding);
      if (op._tag === "removeComputer") return yield* removals.remove(binding, op);
      if (Schema.is(Agents)(op)) return yield* agents.exchange(binding, op);
      if (op._tag === "receive") {
        const calls: Call[] = [];
        const forwarded = yield* saved.pending("forward");
        for (const item of forwarded.values()) {
          if (item.decision || !Equal.equals(item.call.owner, origin)) continue;
          const allowed = yield* Effect.result(authorized(item.call));
          if (Result.isSuccess(allowed)) calls.push(item.call);
          else if (allowed.failure.reason === "unavailable") return yield* allowed.failure;
        }
        // A project restart can leave a dispatch without a forward. Recover
        // it on the owner's next pull even if nobody polls the project.
        for (const [key, item] of yield* saved.pending("outgoing")) {
          if (
            item.decision ||
            forwarded.has(key) ||
            !Equal.equals(item.call.origin, here) ||
            !Equal.equals(item.call.owner, origin)
          )
            continue;
          const result = yield* Effect.result(
            Effect.gen(function* () {
              const decision = yield* forward(item.call);
              if (decision._tag === "pending") calls.push(item.call);
              // The forward saved nothing for a refusal, so the project keeps the answer to its own call here.
              else
                yield* (yield* stampedMail(item.call)).put(
                  "answers",
                  { call: item.call, decision },
                  allowed,
                );
            }),
          );
          if (Result.isFailure(result) && result.failure.reason === "unavailable")
            return yield* result.failure;
        }
        return { _tag: "deliver", calls };
      }
      if (op._tag === "complete") {
        if (!Equal.equals(op.call.owner, origin) || !validDecision(op.call, op.decision))
          return yield* failure("denied");
        const { call, decision } = op;
        const kept = yield* Effect.result(
          Effect.gen(function* () {
            yield* known(call);
            yield* (yield* stampedMail(call)).put("completed", { call, decision }, allowed);
          }),
        );
        if (Result.isFailure(kept)) {
          const { reason } = kept.failure;
          const forwarded = (yield* saved.pending("forward")).get(keyOf(call.send))?.call;
          // The sender left after this computer took the call. That is no fault of the computer that answers, so it
          // goes on, and nothing is saved. A sender who may send again gets the call delivered and answered again.
          if (
            (reason !== "denied" && reason !== "unauthenticated") ||
            !Equal.equals(forwarded, call) ||
            !(yield* mayReceive(call))
          )
            return yield* kept.failure;
        }
        return decision;
      }
      const agent = op._tag === "route" ? op.request.agent : op.agent;
      if (agent && agent.actsFor !== sender.actsFor) return yield* failure("unauthenticated");
      const chain = agent ? ([agent, sender] as const) : ([sender] as const);
      const { runner } = yield* Effect.scoped(stamped(raw, chain, installed?.host));
      const door = SendDoor.bound(project, computer.place, chain);
      if (Schema.is(RoomOperation)(op)) {
        return yield* projectPosts(
          runner,
          computer.place,
          origin,
          chain,
          content,
          installed?.options,
          installed?.rooms,
          computer.messageBytes,
          computer.pageRows,
          installed?.states,
        )
          .exchange(op)
          .pipe(Effect.provideService(SendDoor, door));
      }
      const command = (root: typeof Process.Id.Type) =>
        commands(
          runner,
          computer,
          chain,
          installed?.rooms.programs ?? programs,
          root,
          raw,
          installed?.rooms,
        );
      if (op._tag === "prepareControl" || op._tag === "decideControl" || op._tag === "readControl")
        return yield* remoteControl(
          runner,
          computer,
          root,
          issuer,
          chain,
          op,
          (read, name) =>
            command(root)
              .named(installed?.options ?? {}, read, name)
              .pipe(Effect.provideService(SendDoor, door)),
          installed?.authority,
        );
      if (op._tag === "readNotices" || op._tag === "readResult") {
        const bound = yield* controls(computer, chain, installed?.authority);
        const privateReads = commands(
          runner,
          computer,
          chain,
          installed?.rooms.programs ?? programs,
          issuer,
          raw,
          installed?.rooms,
          installed?.rooms.executable,
          undefined,
          bound,
        );
        if (op._tag === "readNotices") {
          const items = yield* privateReads
            .notices(op.pin, true)
            .pipe(Effect.provideService(SendDoor, door));
          return { _tag: "notices", items };
        }
        if (op.send.issuer !== issuer) return yield* failure("denied");
        const result = yield* privateReads
          .result(op.send)
          .pipe(Effect.provideService(SendDoor, door));
        return { _tag: "sendResult", ...(result ? { result } : {}) };
      }
      if (op._tag === "inspect") {
        const { read, job } = op;
        const snapshot = yield* command(root)
          .inspect({ read, ...(job ? { job } : {}) })
          .pipe(Effect.provideService(SendDoor, door));
        return { _tag: "requests", snapshot };
      }
      if (op._tag === "starts") {
        const { read, keys } = op;
        const reports = yield* command(root)
          .starts(read, keys)
          .pipe(Effect.provideService(SendDoor, door));
        return { _tag: "starts", read, reports };
      }
      if (op._tag === "prepare") {
        if (!installed) return yield* failure("denied");
        const { line, path, pin, prompt } = op;
        const { nodes, faults } = parse(line.source, line.entry);
        const node = nodes[0];
        if (
          faults.length ||
          nodes.length !== 1 ||
          !node ||
          (node._tag !== "imports" &&
            node._tag !== "start" &&
            node._tag !== "input" &&
            node._tag !== "edge" &&
            node._tag !== "disconnect")
        )
          return yield* failure("invalid");
        // An import and a start name a program. An input, a connection and `disconnect` name jobs, which only this project looks up.
        const jobs = ["input", "edge", "disconnect"].includes(node._tag);
        const names =
          node._tag === "imports"
            ? node.names.map((n) => n.text)
            : node._tag === "start"
              ? [node.program.text]
              : [];
        // A bare name is looked up here, for a person's own prompt alone. A name with a source needs its full path.
        const bare =
          node._tag === "start" && !op.agent && isBare(line, node) ? node.program.text : undefined;
        if (
          !line.choices.every((c) => !jobs || c.room.startsWith("/")) ||
          !names.every(
            (name) =>
              name === bare || line.choices.some((c) => c.name === name && c.room.startsWith("/")),
          )
        )
          return yield* failure("invalid");
        const manager = yield* command(issuer)
          .prepare(bare ? { ...installed.options, bare } : installed.options, path, pin)
          .pipe(Effect.provideService(SendDoor, door));
        const result = yield* manager.prepare(line, node);
        if (result._tag === "refused") {
          const { code, explanation, hint, range } = result.fault;
          // The path no longer leads to the room the prompt opened, so nothing else about the line is said.
          if (code === "ended")
            return op.waits ? { _tag: "launchRefused", reason: "ended" } : yield* failure("denied");
          const { start, end } = range;
          const why = { code, explanation, range: { start, end }, ...(hint ? { hint } : {}) };
          if (jobs) return { _tag: "lineRefused", ...why };
          const lacking = lackingOf(result.fault);
          /** Whether the computer that asks can read this reason. */
          const known = ({ name, why }: typeof Lacking.Type) =>
            why === "unknown-actor"
              ? op.names
              : why === "no-host"
                ? op.hosts
                : // An older one ends the connection over a name that no process can have.
                  why === "unfit" && !Schema.is(Process.Name)(name)
                  ? op.services && op.hosts
                  : op.services || why === "no-line" || why === "name-taken";
          if (op.reasons && Option.isSome(lacking) && known(lacking.value)) {
            const { name, why } = lacking.value;
            // A computer refuses an answer with a field it does not know, so an older one does not hear that a script has the name.
            return {
              _tag: "launchRefused",
              lacking: why === "unknown-actor" && !op.hosts ? { name, why } : lacking.value,
            };
          }
          if (op.waits)
            return {
              _tag: "launchRefused",
              reason: ["denied", "unauthenticated"].includes(result.fault.code)
                ? "denied"
                : "invalid",
            };
          return yield* failure("invalid");
        }
        if (op.waits) {
          const selections = manager.picked(line.id);
          if (selections && (result._tag === "local" || result._tag === "pending"))
            return { _tag: result._tag, selections };
          // The room's flow is not the one this launch was prepared for.
          if (result._tag === "confirmationRequired")
            return { _tag: "launchRefused", reason: "changed" };
        }
        if (result._tag !== "dispatch") {
          if (result._tag === "local" || result._tag === "confirmationRequired") return result;
          if (jobs && result._tag === "canceled") return { _tag: "lineTold", text: result.text };
          return result._tag === "pending" ? { _tag: "pending" } : yield* failure("invalid");
        }
        const { source, ...checked } = yield* Schema.decodeUnknownEffect(
          Request,
          strict,
        )(result.request).pipe(Effect.mapError(storageFailure));
        // An input goes to the one job it names. Every other line goes to the room.
        if (source !== line.source || (node._tag === "input" ? !checked.actor : !checked.shared))
          return yield* failure("denied");
        const send = {
          issuer: Process.Id.make(crypto.randomUUID()),
          local: line.id,
        };
        const call: Call = {
          origin,
          owner: here,
          send,
          senders: chain,
          to: checked.to,
          message: checked.message,
          checked,
          ...(op.keep ? { sourceHash: fingerprint(source) } : {}),
        };
        const prepared = yield* mail(runner).put("prepared", { call, prompt }, present);
        return { _tag: "prepared", call: prepared };
      }
      let call: Call;
      if (op._tag === "commit") {
        const original = (yield* saved.all("prepared")).get(keyOf(op.send));
        if (
          !original ||
          !Equal.equals(original.call.origin, origin) ||
          !Equal.equals(original.call.send, op.send) ||
          !Equal.equals(original.call.senders, chain) ||
          (op.source === undefined ? undefined : fingerprint(op.source)) !==
            original.call.sourceHash ||
          op.fingerprint !== fingerprint(original.call)
        )
          return yield* failure("denied");
        call =
          op.source !== undefined && original.call.checked
            ? { ...original.call, checked: { ...original.call.checked, source: op.source } }
            : original.call;
      } else {
        const { local, to, message } = op.request;
        call = { origin, owner: op.owner, send: { issuer, local }, senders: chain, to, message };
        if (Owner.guards.personal(op.owner)) return yield* forward(call);
        yield* check(op.owner);
      }
      const exposed = !!call.checked || !installed || (yield* installed.rooms.publicActor(call.to));
      return yield* command(call.send.issuer)
        .admit(call.to, call.send.local, call.message, call.checked, exposed)
        .pipe(Effect.provideService(SendDoor, door));
    },
    Effect.catchTag("SendFailed", (error) =>
      Effect.succeed({ _tag: "failed", reason: told(error) } as const),
    ),
  );
  /**
   * The rooms to wake this computer for: each with a new post since the last look, while its person may read
   * the room and has joined it, or asked for the answer that the post is. A missed one is found by the prompt's own slow look.
   */
  const wakes = (binding: Binding) => {
    const origin = Owner.cases.personal.make(binding);
    const senders = [binding.sender] as const;
    const posts = projectPosts(ledger, computer.place, origin, senders, content);
    const door = SendDoor.bound(project, computer.place, senders);
    const stream = "os/post-decisions";
    let after: Revision | undefined;
    const next = Effect.gen(function* () {
      after ??= yield* ledger.transaction((tx) => tx.head(stream).revision);
      yield* ledger.wait(stream, after);
      const entries = yield* Stream.runCollect(ledger.read(stream, after));
      after = entries.at(-1)?.revision ?? after;
      return postedIn(entries);
    }).pipe(
      // Trouble here must not end a connection that also carries posts and mail.
      Effect.catchDefect((cause) => Effect.fail(storage(cause))),
      Effect.retry(Schedule.spaced("10 seconds")),
      Effect.orDie,
    );
    return Stream.fromEffectRepeat(next).pipe(
      Stream.flattenIterable,
      Stream.filterEffect(([room, added]) =>
        check(origin).pipe(
          Effect.andThen(posts.joined(room, added)),
          Effect.provideService(SendDoor, door),
          Effect.orElseSucceed(() => false),
          Effect.catchDefect(() => Effect.succeed(false)),
        ),
      ),
      Stream.map(([room]) => room),
    );
  };
  return {
    wakes,
    bindShares: shares.bindShares,
    installShares: shares.installShares,
    watchShares: shares.watch,
    installAgents: agents.install,
    root,
    project,
    place: computer.place,
    // Asked for only when a member approves: the page of a project whose root is down asks its rooms for nothing else.
    executable:
      installed &&
      ((start: Parameters<Rooms["executable"]>[0]) => installed.rooms.executable(start)),
    ledger,
    build: installed?.host,
    register,
    prepared,
    current,
    authenticate,
    attend,
    submit,
    exchange,
    forward,
  };
});
export type ProjectHost = Effect.Success<ReturnType<typeof projectHost>>;
