import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { createInterface } from "node:readline";

import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Change, Device } from "@kalfa/identity";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { ConnectWait } from "@kalfa/transport";
import {
  Console,
  Deferred,
  Effect,
  Equal,
  Exit,
  Fiber,
  Option,
  Schema,
  Scope,
  Stream,
} from "effect";

import { Approval } from "./AccessFile.ts";
import { roomAgents } from "./AgentLine.ts";
import { restart, terminal, trust } from "./ApprovalWords.ts";
import { limit } from "./Authority.ts";
import { Computer } from "./Computer.ts";
import { Woken } from "./Connection.ts";
import { settings } from "./HostSettings.ts";
import { interpreter } from "./InstalledBindings.ts";
import {
  credential,
  file,
  folder,
  init,
  input,
  load,
  prepare,
  profile,
  publish,
  recall,
} from "./MiniHome.ts";
import {
  Bindings,
  checkChain,
  join as register,
  membership,
  pin,
  removal,
  saved,
  Setup,
  sign,
  signed,
  submit,
} from "./MiniMember.ts";
import { passkeyCommand, passkeyLines, trustCommand } from "./MiniPasskey.ts";
import { dispatch, host, inspect, receiver, recipient } from "./MiniReceiver.ts";
import { restartCommand, restartLines } from "./MiniRestart.ts";
import { bin, setUp } from "./node.ts";
import { attachPersonal, localHome } from "./Personal.ts";
import { prepare as prepareProject, type ProjectPrograms, ProjectRefused } from "./Project.ts";
import { up as connect } from "./ProjectConnection.ts";
import {
  access,
  type ConnectionFailed,
  failed,
  ProjectFile,
  storage,
  strict,
} from "./ProjectFile.ts";
import * as words from "./ProjectLines.ts";
import type { ProjectCancel, ProjectProcess } from "./ProjectProcess.ts";
import {
  approved,
  configure,
  configured,
  missingBranches,
  type ProjectPlace,
  settingsRefused,
} from "./ProjectSetup.ts";
import { dial } from "./ProjectTLS.ts";
import { removing } from "./RemovalCommand.ts";
import { restartLine } from "./RestartPrompt.ts";
import { runRoom } from "./RoomCommand.ts";
import { type Line, prompts } from "./RoomPrompt.ts";
import { listen } from "./RoomSocket.ts";
import { mail, Owner } from "./RoutingLedger.ts";
import { type Decision, keyOf } from "./Send.ts";
import { SendDoor } from "./Tree.ts";
import { history, Installed, once } from "./Up.ts";

const { lines } = words;
const invalid = failed("file");
const say = (state: string, fields: Schema.Json = {}) =>
  Console.log(JSON.stringify({ state, ...(typeof fields === "object" ? fields : {}) }));
const receipt = (answer?: typeof Decision.Type) =>
  answer
    ? answer._tag === "accepted"
      ? say("accepted", { receipt: answer })
      : say("refused")
    : say("waiting");
const local = Schema.decodeUnknownEffect(Program.DeliveryId);
/** Answers each line a person types, until they type `stop` or their end closes. */
const typed = Effect.fnUntraced(function* <E>(
  action: (line: string) => Effect.Effect<void, E, Scope.Scope>,
) {
  const lines = yield* Effect.acquireRelease(
    Effect.sync(() => createInterface({ input: process.stdin, terminal: false })),
    (reader) =>
      Effect.sync(() => {
        reader.close();
        process.stdin.pause();
      }),
  );
  yield* Stream.fromAsyncIterable(lines, storage).pipe(
    Stream.takeWhile((line) => line !== "stop"),
    Stream.runForEach((line) => action(line).pipe(Effect.catch(() => say("refused")))),
  );
});
const operator = Effect.fnUntraced(function* <E>(
  action: (line: string) => Effect.Effect<void, E, Scope.Scope>,
  leave: Effect.Effect<void> = Effect.void,
) {
  yield* typed(action);
  yield* leave;
  yield* say("stopped");
});
const bootstrap = Effect.fnUntraced(function* (importing: boolean) {
  const { intent, device, ledger, computer, project } = yield* profile();
  if (intent._tag !== "mini" || !Computer.guards.project(computer)) return yield* access();
  const request = yield* recall(ledger, "project");
  if (request.command !== device.key || request.project !== project) return yield* access();
  const invitation = yield* importing ? load("invitation") : recall(ledger, "invitation");
  const answer = yield* importing ? load("answer") : recall(ledger, "answer");
  const members = yield* importing ? load("members") : recall(ledger, "members");
  const chain = yield* checkChain(request, invitation, answer, members);
  for (const record of [invitation, answer, members]) yield* pin(ledger, record._tag, record);
  const sender = yield* submit(yield* membership(ledger), chain, device);
  const options = { hostname: intent.hostname, bind: intent.bind, port: intent.port };
  const setup = yield* configured(folder, ledger).pipe(Effect.provide(NodeServices.layer));
  return { sender, computer, first: members.computer, second: answer.computer, options, setup };
}, Effect.scoped);
/** Loads the project's programs, then makes its rooms and rights what the approved file says. Nothing has started yet. */
const prepared = Effect.fnUntraced(function* (
  { approved, place: saved, source }: NonNullable<Effect.Success<ReturnType<typeof configured>>>,
  sender: Effect.Success<ReturnType<typeof bootstrap>>["sender"],
  computer: typeof Computer.cases.project.Type,
  programs?: ProjectPrograms<ProjectPlace>,
) {
  if (!programs?.packs.length) return yield* new ProjectRefused({ reason: lines.noPrograms });
  const loaded = yield* prepareProject(programs, {
    restart: ProcessLedger.restartAfter((yield* settings).restartAfter),
    scripts: {
      interpreter: yield* interpreter,
      project: computer.project,
      computer: computer.place,
    },
  });
  for (const [program, why] of loaded.installation.unloaded)
    yield* say("unloaded", { program, reason: words.unloaded(why) });
  const place = { ...saved, project: computer.project, computer: computer.place };
  // Before the rooms: a fault in these settings changes nothing.
  const answers = yield* loaded.answers(place);
  // A prompt lists `help` and `deps` only when the project tree has them.
  const installed = [...loaded.changes, ...bin.changes];
  const access = yield* setUp({
    file,
    computer,
    sender,
    approved,
    installed,
    faulty: loaded.faulty,
  }).pipe(Effect.catchTag("SettingsError", (error) => Effect.fail(settingsRefused(error))));
  for (const room of access.changed) yield* say("room", { ...room });
  if (access.waiting.length) yield* say("waiting", { people: access.waiting });
  for (const row of access.idle) yield* say("idle", { ...row });
  if (access.changed.length && access.others) yield* say("untouched", { rooms: access.others });
  for (const program of access.outdated) yield* say("outdated", { program });
  for (const branch of yield* missingBranches(place).pipe(Effect.provide(NodeServices.layer)))
    yield* say("missing", {
      branch,
      say: lines.noBranch(branch, place.repository, approved.revision, place.git),
    });
  return { place, prepared: loaded, access, source, answers };
});
const serve = Effect.fnUntraced(function* (
  importing: boolean,
  programs?: ProjectPrograms<ProjectPlace>,
) {
  const { sender, computer, first, second, options, setup } = yield* bootstrap(importing);
  const start = setup && (yield* prepared(setup, sender, computer, programs));
  const { gateway, records: ledger, startup } = yield* host(computer, sender, folder, start);
  if (start && startup)
    for (const { actual, name, ...report } of yield* startup.deploySource(
      start.source,
      start.answers,
    ))
      yield* say("program", {
        ...(name ? { name } : {}),
        ...report,
        ...(actual ? { program: actual.program, version: actual.version, id: actual.id } : {}),
      });
  const members = yield* membership(ledger);
  const old = yield* saved(ledger, "bindings");
  const earlier = Option.isSome(old)
    ? {
        members,
        bindings: yield* Schema.decodeUnknownEffect(
          Bindings,
          strict,
        )(old.value).pipe(Effect.mapError(storage)),
      }
    : undefined;
  const bindings = yield* register(gateway, first, second, earlier);
  yield* pin(ledger, "bindings", bindings);
  const prior = yield* saved(ledger, "published");
  // An installed project keeps the name it saved: laptops hold it, and `published` refuses another.
  const { name } = Option.isSome(prior)
    ? yield* Schema.decodeUnknownEffect(ProjectFile)(prior.value).pipe(Effect.mapError(storage))
    : { name: "project" };
  const named = { ...options, name };
  const connection = yield* Option.isSome(prior) ? gateway.listen(named) : gateway.setup(named);
  yield* pin(ledger, "published", connection);
  yield* publish("connection", connection);
  yield* say("ready", { role: words.computer });
  if (limit(connection.ca, { ...connection, hostname: options.hostname }) === "none")
    yield* Console.log(trust.oldHome);
  yield* operator(
    Effect.fnUntraced(function* (line: string) {
      if (line === "pair a.json b.json") {
        const current = yield* register(gateway, first, second);
        const a = yield* recipient(yield* load("recipient", "a"), current.a);
        const b = yield* recipient(yield* load("recipient", "b"), current.b);
        yield* pin(ledger, "pair", { a, b });
        yield* publish("for-a", b);
        yield* publish("for-b", a);
        return yield* say("saved");
      }
      if (line === "apply remove.json") {
        const record = yield* load("remove");
        if (record.project !== computer.project) return yield* access();
        const author = (yield* signed(record.revoked)).key;
        yield* removal(members, author === first.author ? first : second, record.revoked);
        return yield* say("revoked");
      }
      const [op, role, id, ...extra] = line.split(" ");
      if (op !== "forward" || (role !== "a" && role !== "b") || extra.length)
        return yield* invalid();
      const send = { issuer: bindings[role].issuer, local: yield* local(id) };
      const entry = (yield* mail(ledger).pending("forward")).get(keyOf(send));
      return yield* entry ? receipt(entry.decision) : say("absent");
    }),
  );
});

const laptop = Effect.fnUntraced(function* (initial: boolean, scope: Scope.Scope) {
  const { ledger, issuer, computer, device, project, human } = yield* profile();
  if (!Computer.guards.personal(computer)) return yield* access();
  const local = yield* attachPersonal(ledger, issuer, computer, folder);
  const p = yield* local.saved;
  const answer = yield* recall(ledger, "answer");
  const invitation = yield* recall(ledger, "invitation");
  const author = (yield* signed(invitation.created)).key;
  const mine = human === "a" ? (yield* recall(ledger, "members")).computer : answer.computer;
  if (
    !Equal.equals(p, mine) ||
    p.human !== human ||
    p.project !== project ||
    p.author !== device.key
  )
    return yield* access();
  // A previous verified start can recover locally before the mini wakes.
  // Match the whole saved binding before using it as a runner identity.
  const previous = (yield* history(ledger)).saved?.binding;
  const installed = yield* saved(ledger, "receiver");
  if (Option.isSome(installed)) {
    const own = yield* Schema.decodeUnknownEffect(
      Setup.cases.recipient,
      strict,
    )(installed.value).pipe(Effect.mapError(storage));
    if (
      !previous ||
      !Equal.equals(own.binding, previous) ||
      previous.project !== project ||
      previous.issuer !== p.issuer ||
      previous.grant !== p.grant ||
      previous.sender.key !== p.key ||
      previous.sender.actsFor !== p.human
    )
      return yield* access();
    yield* recipient(own, previous);
  }
  const config = yield* settings;
  const text = initial ? yield* input("connection") : undefined;
  const link =
    !initial && previous && Option.isSome(installed)
      ? undefined
      : yield* once(local, text, dial(config.connectWait)).pipe(
          Effect.provide(ConnectWait.layer(config.connectWait)),
          Scope.provide(scope),
        );
  const verified = link?.binding ?? previous;
  if (!verified) return yield* access();
  return {
    p,
    verified,
    link,
    other: human === "a" ? answer.computer.author : author,
    expected: human === "a" ? answer.computer : undefined,
  };
}, Effect.scoped);
const up = Effect.fnUntraced(function* (initial: boolean) {
  const scope = yield* Scope.fork(yield* Effect.scope);
  const wakes = new Set<(room?: string) => void>();
  const awake = Effect.provideService(Woken, (room) => {
    for (const wake of wakes) wake(room);
  });
  const { p, verified, link, other, expected } = yield* laptop(initial, scope).pipe(awake);
  const { ledger, calls, self, peer: prior, owner, shell } = yield* receiver(file, p, verified);
  const { binding, to } = self;
  const peerRole = p.human === "a" ? "b" : "a";
  const check = Effect.fnUntraced(function* (record: typeof Setup.cases.recipient.Type) {
    const peer = record.binding;
    if (
      peer.project !== binding.project ||
      peer.root !== binding.root ||
      peer.sender.actsFor !== peerRole ||
      peer.issuer === binding.issuer ||
      peer.sender.key === p.key ||
      (expected &&
        (expected.key !== peer.sender.key ||
          expected.issuer !== peer.issuer ||
          expected.grant !== peer.grant))
    )
      return yield* access();
    const grant = yield* signed(peer.grant);
    if (
      grant.key !== other ||
      grant.body !==
        Change.text(
          Change.Granted.make({ project: p.project, key: peer.sender.key, kind: "computer" }),
        )
    )
      return yield* access();
    return yield* recipient(record, peer);
  });
  let peer = prior ? yield* check(prior) : undefined;
  let sync: Effect.Effect<void, ConnectionFailed> | undefined;
  const attached = yield* Deferred.make<"ready" | "offline">();
  let blocked = false;
  let project: Line = { _tag: "away" };
  const work = (first: boolean) =>
    calls
      .run(undefined, () => Effect.void)
      .pipe(
        Effect.provideService(Installed, {
          ...(first && link
            ? {
                first: {
                  ...link,
                  serve: link.serve.pipe(Effect.ensuring(Scope.close(scope, Exit.void))),
                },
              }
            : {}),
          waiting: () => {
            Deferred.doneUnsafe(attached, Effect.succeed("offline"));
          },
          connected: (value, live) => {
            project = live ? { _tag: "live", link: live } : { _tag: "away" };
            if (live) for (const wake of wakes) wake();
            // A person's own sync may hear a refusal first. Keep it, even if they leave at once.
            sync = value?.pipe(
              Effect.tapError(({ reason }) =>
                Effect.sync(() => {
                  if (reason === "access") blocked = true;
                }),
              ),
            );
            if (!value) return;
            // The project has accepted this sign-in, so an earlier end no longer counts.
            blocked = false;
            Deferred.doneUnsafe(attached, Effect.succeed("ready"));
          },
        }),
        Effect.tapError((error) =>
          Effect.sync(() => {
            blocked = true;
            project = { _tag: "ended", error };
          }),
        ),
        awake,
        Effect.forkScoped,
      );
  let worker: Fiber.Fiber<void, ConnectionFailed> | undefined = yield* work(true);
  const state = yield* Effect.raceFirst(
    Deferred.await(attached),
    Fiber.join(worker).pipe(Effect.andThen(Effect.fail(access()))),
  );
  const name = (yield* history(ledger)).saved?.file.name;
  if (!name) return yield* storage();
  const restarts = yield* restartLines(ledger, p);
  const agents = roomAgents({
    project: p.project,
    author: p.author,
    device: credential(ledger, p.human, false, "os/device"),
    ask: restarts.exchange,
  });
  yield* listen(
    folder,
    prompts({
      restarts: restarts.rooms,
      agents,
      line: () => project,
      wakes,
      scope: yield* Effect.scope,
      name,
      retry: (yield* settings).initial,
      door: calls.door,
      remote: calls.join,
      shell,
    }),
  );
  yield* say(state, { role: p.human, issuer: p.issuer, target: to.id });
  const authorize = Effect.provideService(SendDoor, calls.door);
  const passkey = yield* passkeyLines(ledger, p);
  yield* operator(
    Effect.fnUntraced(function* (line: string) {
      // An open question about trust takes the next line, whatever that would do otherwise.
      if (passkey.asking()) return yield* Effect.asVoid(passkey.take(line));
      if (line === "offline" && worker) {
        yield* Fiber.interrupt(worker);
        yield* Scope.close(scope, Exit.void);
        worker = undefined;
        return yield* say("offline");
      }
      if (line === "online" && !worker) {
        yield* say("online");
        worker = yield* work(false);
        return;
      }
      if (line === "sync") {
        if (!sync) return yield* access();
        yield* sync;
        return yield* say("synced");
      }
      if (line === "export") {
        yield* publish(p.human, self);
        return yield* say("saved");
      }
      if (line === "peer for-" + p.human + ".json") {
        const record = yield* check(yield* load("recipient", "for-" + p.human));
        yield* pin(ledger, "peer", record);
        peer = record;
        return yield* say("saved");
      }
      if (line === "revoke-self") {
        const device = yield* credential(ledger, p.human, false, "os/device");
        if (device.key !== p.author) return yield* access();
        const revoked = yield* sign(Change.Revoked.make({ project: p.project, key: p.key })).pipe(
          Effect.provideService(Device, device),
        );
        yield* publish("remove", Setup.cases.remove.make({ project: p.project, revoked }));
        return yield* say("saved");
      }
      const removal = yield* removing(line, {
        exchange: (op) =>
          project._tag === "live"
            ? project.link.exchange(op)
            : failed(blocked ? "access" : "temporary")(),
        device: credential(ledger, p.human, false, "os/device"),
        prepared: p,
      });
      if (removal) return yield* say(removal.state, { say: removal.say });
      if (yield* restarts.take(line)) return;
      // A page's code is one word too, so every other line of one word comes first.
      if (yield* passkey.take(line)) return;
      const [op, id, name, ...extra] = line.split(" ");
      if (extra.length) return yield* invalid();
      if (op === "inspect" && name !== undefined) {
        const issuer =
          id === p.human ? p.issuer : id === peerRole ? peer?.binding.issuer : undefined;
        if (!issuer) return yield* invalid();
        const result = yield* inspect(ledger, to, issuer, yield* local(name));
        return yield* Console.log(JSON.stringify(result ?? { state: "absent" }));
      }
      const request = yield* local(id);
      if (op === "inspect" && name === undefined) {
        const own = yield* inspect(ledger, to, p.issuer, request);
        const remote = peer ? yield* inspect(ledger, to, peer.binding.issuer, request) : undefined;
        if (own && remote) return yield* invalid();
        return yield* Console.log(JSON.stringify(own ?? remote ?? { state: "absent" }));
      }
      if (op === "status" && name === undefined) {
        const result = yield* calls.status(request).pipe(authorize);
        return yield* result._tag === "stopped"
          ? say("refused")
          : receipt(result._tag === "decided" ? result.decision : undefined);
      }
      if (op !== "edit" && op !== "send") return yield* invalid();
      const message = yield* Schema.decodeUnknownEffect(Process.Name)(name);
      if (op === "send") {
        if (!peer || blocked) return yield* access();
        // Only a refusal stops a send. On a link that stopped answering, save it and let it wait.
        // The receiver may hear the refusal while this sync still queues, so look after it.
        if (sync) yield* Effect.ignore(sync);
        if (blocked) return yield* access();
      }
      const dest = op === "edit" ? self : peer;
      if (!dest) return yield* access();
      const destination = op === "send" && owner ? owner : Owner.cases.personal.make(dest.binding);
      const result = yield* dispatch(calls, destination, dest.to, request, message).pipe(authorize);
      return yield* receipt(result._tag === "decided" ? result.decision : undefined);
    }),
    passkey.leave,
  );
});

/** Gives the project computer its start file and its settings, as they were approved. */
const configureProject = Effect.fnUntraced(function* (approval: Approval) {
  const { intent, ledger } = yield* profile().pipe(
    Effect.mapError(
      ({ reason }) =>
        new ProjectRefused({ reason: reason === "access" ? lines.noComputer : lines.noHistory }),
    ),
  );
  if (intent._tag !== "mini") return yield* new ProjectRefused({ reason: lines.noComputer });
  return yield* configure(homedir(), folder, ledger, approval, Console.log).pipe(
    Effect.provide(NodeServices.layer),
  );
});
/** Runs a process of the app's own beside the project, on the approved files alone. */
const serveBeside = Effect.fnUntraced(function* (process: ProjectProcess) {
  const { run, stopped } = yield* process.open(yield* approved(folder));
  yield* approved(folder);
  // Only once `run` has ended, so it tells what is left.
  const left = Effect.flatMap(stopped, (words) =>
    say("stopped", words === undefined ? {} : { say: words }),
  );
  yield* Effect.raceFirst(
    run({ ready: say("ready", { role: process.role }), line: say }),
    typed(invalid),
  ).pipe(Effect.onInterrupt(() => left));
  yield* left;
});
/** The processes an app runs beside the project, and what a person can end of theirs, by the words a person types for them. */
interface Beside {
  readonly serves: Readonly<Record<string, ProjectProcess>>;
  readonly cancels: Readonly<Record<string, ProjectCancel>>;
}
const ofKey = <A>(all: Readonly<Record<string, A>>, key: string | undefined) =>
  key !== undefined && Object.hasOwn(all, key) ? all[key] : undefined;
/** What the app's own words ask for, or none when the line is not about them. */
const beside = ({ serves, cancels }: Beside, [first, verb, key, ...rest]: readonly string[]) => {
  const asks = verb === "cancel" || (verb === "serve" && key && !key.endsWith(".json"));
  const all = [Object.keys(serves), Object.keys(cancels)] as const;
  if (first !== words.computer || !asks || !all.flat().length) return undefined;
  const process = verb === "serve" && !rest.length ? ofKey(serves, key) : undefined;
  if (process) return serveBeside(process);
  const [id, ...more] = rest;
  const cancel = verb === "cancel" && !more.length ? ofKey(cancels, key) : undefined;
  if (cancel && id)
    return Effect.gen(function* () {
      const { state, ...line } = yield* cancel(yield* approved(folder), id);
      yield* say(state, line);
    });
  return new ProjectRefused({ reason: words.besideUsage(...all) });
};
const readApproval = Schema.decodeUnknownOption(Approval);
/**
 * Runs one command. `serves` are the app's own processes beside the project, by the word after `project serve`, and `cancels` what a person ends by
 * an id, by the word after `project cancel`.
 */
export const runMini = (
  args: readonly string[],
  programs?: ProjectPrograms<ProjectPlace>,
  serves: Beside["serves"] = {},
  cancels: Beside["cancels"] = {},
) => {
  const personal = !existsSync(folder) && existsSync(localHome());
  if (args[0] === "up" && personal) return connect(args.slice(1));
  const page = args[0] === "trust" ? trust : terminal;
  if (((args[0] === "passkey" && args.length === 1) || page === trust) && personal) {
    // This home holds only its computer's own key. The person's key is on the laptop they set up first.
    console.log(page.noDevice);
    process.exitCode = 1;
    return;
  }
  if (args[0] === "program" && args[1] === "restart" && personal) {
    console.log(restart.notHere);
    process.exitCode = 1;
    return;
  }
  if (args[0] === "program" && args[1] === "fabsh") return runRoom(args.slice(1), folder);
  process.umask(0o077);
  const program = Effect.gen(function* () {
    const line = args.join(" ");
    if (line.startsWith(words.configure)) {
      const [revision, digest] = args.slice(-2);
      const approval = readApproval({ revision, digest });
      if (
        Option.isNone(approval) ||
        line !== [words.configure, ...Object.values(words.files), revision, digest].join(" ")
      )
        return yield* new ProjectRefused({ reason: lines.usage });
      return yield* say("saved", { repository: yield* configureProject(approval.value) });
    }
    if (args.some((arg) => /\s/u.test(arg))) return yield* invalid();
    const [command, action, host, bind, port] = args;
    if (line === "up" || line === "up connection.json") return yield* up(!!action);
    if (
      line === "project serve" ||
      line === "project serve invitation.json answer.json members.json"
    )
      return yield* serve(!!host, programs);
    const own = beside({ serves, cancels }, args);
    if (own) return yield* own.pipe(Effect.provide(NodeServices.layer));
    const service = restartLine(line);
    if (service) return yield* restartCommand(service);
    if (line === "passkey" || line === "passkey check") return yield* passkeyCommand(!!action);
    if (line === "trust" || line === "trust stop") return yield* trustCommand(!!action);
    if (command === "project" && action === "init" && host && bind && port && args.length === 5)
      yield* init(host, bind, Number(port));
    else if (line === "project invite project.json candidate.json") yield* prepare("invite");
    else if (line === "project candidate project.json") yield* prepare("candidate");
    else if (line === "project accept invitation.json") yield* prepare("accept");
    else if (line === "project finish answer.json") yield* prepare("finish");
    else return yield* invalid();
    yield* say("saved");
  }).pipe(
    Effect.scoped,
    Effect.tapError((error) =>
      say("refused", Schema.is(ProjectRefused)(error) ? { reason: error.reason } : {}),
    ),
  );
  NodeRuntime.runMain(program, { disableErrorReporting: true });
};
