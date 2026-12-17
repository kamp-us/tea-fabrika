/**
 * The app's brain Worker: its Durable Object classes, the private control entrypoint and the default
 * `fetch`, each a thin handoff into libfabrika's Cloudflare runtime.
 */
import { makeDurableObjectBridge, makeWorkerBridge } from "@alchemy.run/cloudflare/Bridge";
import type { SettingsStart } from "@kampus/libfabrika";
import { type Incoming } from "@kampus/libfabrika";
import type { Child, ChildStop } from "@kampus/libfabrika/processes/Children";
import type { ExitReason } from "@kampus/libfabrika/processes/ExitReason";
import type { From } from "@kampus/libfabrika/processes/Mailbox";
import type { Unwatch, Watch } from "@kampus/libfabrika/processes/Monitors";
import type { Start } from "@kampus/libfabrika/processes/Process";
import type { Published } from "@kampus/libfabrika/runtime/News";
import { fetch } from "@kampus/libfabrika/workers";
import type { ProjectBinding } from "@kampus/libfabrika/workers/bindings";
import { control } from "@kampus/libfabrika/workers/control";
import * as DispatcherLive from "@kampus/libfabrika/workers/DispatcherLive";
import {
  ProjectService,
  signingReply,
  commitReply,
  settingsWire,
} from "@kampus/libfabrika/workers/runtime";
import { DurableObject, WorkerEntrypoint, env } from "cloudflare:workers";
import { Effect, Redacted, Schema } from "effect";
import { assets, programs } from "virtual:fabrika-built";

import type { ConnectionId } from "./door.ts";
import { Objects } from "./objects.ts";
import { projectRuntime, type Env } from "./runtime.ts";

/**
 * Durable Object for the Project: each RPC method runs the matching `ProjectService` call, and
 * `settingsStart` and `settingsRead` run on the runtime's settings calls.
 *
 * **Details**
 *
 * It implements `ProjectBinding`, the type every caller's stub has, so a call the binding names and
 * this class does not forward is a type error here, never a rejected call at run time.
 *
 * @category objects
 */
export class Project extends DurableObject<Env> implements ProjectBinding {
  readonly owner = projectRuntime(this.ctx, this.env);
  readonly runtime = settingsWire(this.owner.contextEffect);

  settingsStart(input: SettingsStart.Input) {
    return Effect.runPromise(this.owner.settingsStart(input));
  }

  settingsRead(start: string) {
    return Effect.runPromise(this.owner.settingsRead(start));
  }

  target(name: string, code: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.target(name, code)));
  }

  clientConnect() {
    return this.runtime.runPromise(ProjectService.use((p) => p.connect()));
  }

  challenge(client: ConnectionId) {
    return this.runtime.runPromise(ProjectService.use((p) => p.challenge(client)));
  }

  initialize(
    client: ConnectionId,
    input: Schema.Json | undefined,
    trusted: { url: string; tab: string; name: string; session?: string },
  ) {
    return this.runtime.runPromise(ProjectService.use((p) => p.initialize(client, input, trusted)));
  }

  route(client: ConnectionId, method: string, params: Schema.Json | undefined, reader?: string) {
    return this.runtime.runPromise(
      ProjectService.use((p) => p.route(client, method, params, reader)),
    );
  }

  knock(client: ConnectionId, input: { label: string }) {
    return this.runtime.runPromise(ProjectService.use((p) => p.knock(client, input)));
  }

  grant(input: unknown) {
    return this.runtime.runPromise(ProjectService.use((p) => p.grant(input)));
  }

  disconnect(client: ConnectionId) {
    return this.runtime.runPromise(ProjectService.use((p) => p.disconnect(client)));
  }

  register(client: string, gateway: string, session: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.register(client, gateway, session)));
  }

  join(row: Parameters<ContextProject["join"]>[0]) {
    return this.runtime.runPromise(ProjectService.use((p) => p.join(row)));
  }

  leave(client: string, session: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.leave(client, session)));
  }

  online(key: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.online(key)));
  }

  info() {
    return this.runtime.runPromise(ProjectService.use((p) => p.info));
  }

  start(request: Start, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.start(request, from)));
  }

  exit(pid: string, reason: ExitReason, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.exit(pid, reason, from)));
  }

  read(stream: string, after: number, reader: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.read(stream, after, reader)));
  }

  wait(stream: string, after: number, reader: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.wait(stream, after, reader)));
  }

  append(stream: string, id: string, line: unknown) {
    return this.runtime.runPromise(ProjectService.use((p) => p.append(stream, id, line)));
  }

  sign(pid: string, id: string, parent: string, kind: string) {
    return this.runtime.runPromise(
      ProjectService.use((p) => signingReply(p.sign(pid, id, parent, kind))),
    );
  }

  commit(pid: string, input: Parameters<ContextProject["commit"]>[1]) {
    return this.runtime.runPromise(ProjectService.use((p) => commitReply(p.commit(pid, input))));
  }

  own(
    pid: string,
    id: string,
    stream: string,
    event: unknown,
    trace?: { traceId: string; spanId: string },
  ) {
    return this.runtime.runPromise(ProjectService.use((p) => p.own(pid, id, stream, event, trace)));
  }

  mail(...args: Parameters<ContextProject["mail"]>) {
    return this.runtime.runPromise(ProjectService.use((p) => p.mail(...args)));
  }

  hands(...args: Parameters<ContextProject["hands"]>) {
    return this.runtime.runPromise(ProjectService.use((p) => p.hands(...args)));
  }

  inbox(pid: string, input: Incoming) {
    return this.runtime.runPromise(ProjectService.use((p) => p.inbox(pid, input)));
  }

  publish(client: string, update: Published) {
    return this.runtime.runPromise(ProjectService.use((p) => p.publish(client, update)));
  }

  code(hash: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.code(hash)));
  }

  codeInstall(input: Parameters<ContextProject["codeInstall"]>[0]) {
    return this.runtime.runPromise(ProjectService.use((p) => p.codeInstall(input)));
  }

  codeFailed(input: Parameters<ContextProject["codeFailed"]>[0]) {
    return this.runtime.runPromise(ProjectService.use((p) => p.codeFailed(input)));
  }

  brain(event: Parameters<ContextProject["brain"]>[0]) {
    return this.runtime.runPromise(ProjectService.use((p) => p.brain(event)));
  }

  processObject(pid: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processObject(pid)));
  }

  processStart(request: Start, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processStart(request, from)));
  }

  processChild(child: Child, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processChild(child, from)));
  }

  processStop(stop: ChildStop, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processStop(stop, from)));
  }

  /** A program's watch by name, in the Project's write turn; a refusal is reply data. */
  programMonitor(watch: Watch, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.programMonitor(watch, from)));
  }

  /** Ends a program's own watch under its ref, in the Project's write turn. */
  programDemonitor(unwatch: Unwatch, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.programDemonitor(unwatch, from)));
  }

  processExit(pid: string, reason: ExitReason, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processExit(pid, reason, from)));
  }

  processStatus(name: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processStatus(name)));
  }

  processResolve(pid: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processResolve(pid)));
  }

  processDead(pid: string, dead: Parameters<ContextProject["processDead"]>[1], from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processDead(pid, dead, from)));
  }

  processIsLive(pid: string) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processIsLive(pid)));
  }

  processAck(pid: string, pos: number, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processAck(pid, pos, from)));
  }

  processMonitor(ref: string, pid: string, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processMonitor(ref, pid, from)));
  }

  processDemonitor(ref: string, from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processDemonitor(ref, from)));
  }

  processDown(pid: string, policy: Parameters<ContextProject["processDown"]>[1], from: From) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processDown(pid, policy, from)));
  }

  processReceive(pid: string, after: number) {
    return this.runtime.runPromise(ProjectService.use((p) => p.processReceive(pid, after)));
  }
}

type ContextProject = (typeof ProjectService)["Service"];

const deployment = Schema.decodeUnknownSync(
  Schema.Struct({
    ALCHEMY_STACK_NAME: Schema.NonEmptyString,
    ALCHEMY_STAGE: Schema.NonEmptyString,
  }),
)(env);

const meta = {
  entrypoint: Objects as unknown as Effect.Effect<Record<string, unknown>>,
  stack: { name: deployment.ALCHEMY_STACK_NAME, stage: deployment.ALCHEMY_STAGE },
};

const Bridge = makeDurableObjectBridge(DurableObject, meta);

/**
 * Durable Object for the Record, bridged to Alchemy's object of that name.
 *
 * @category objects
 */
export class RecordPart extends Bridge("RecordPart") {}

/**
 * Durable Object for one connection at the door, bridged to Alchemy's object of that name.
 *
 * @category objects
 */
export class Connection extends Bridge("Connection") {}

/**
 * Durable Object for one registered name's processes, bridged to Alchemy's object of that name.
 *
 * @category objects
 */
export class Process extends Bridge("Process") {}

/**
 * Worker entrypoint that receives the program isolates' tail events, bridged to Alchemy's Worker.
 *
 * @category objects
 */
export class IsolateTail extends makeWorkerBridge(WorkerEntrypoint, meta) {}

/**
 * Worker entrypoint for the private local control socket: each request runs `control` with the
 * token from its props.
 *
 * @category objects
 */
export class Control extends WorkerEntrypoint<Env, { token: string }> {
  fetch(request: Request) {
    return Effect.runPromise(
      control(request, this.env, Redacted.make(this.ctx.props.token), programs).pipe(
        Effect.provide(DispatcherLive.layer),
      ),
    );
  }
}

export default {
  fetch(request: Request, env: Env) {
    return Effect.runPromise(
      fetch(request, env, undefined, assets).pipe(
        Effect.catchCause(() =>
          Effect.succeed(new Response("Settings unavailable", { status: 503 })),
        ),
      ),
    );
  },
};
