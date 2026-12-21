import { type Sender } from "@kalfa/identity";
import type { ControlRequest } from "@kalfa/kernel";
import { EntryId, Ledger } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import type { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Context, Effect, Equal, Result, type Schema } from "effect";

import { controls } from "./Control.ts";
import type { ControlAuthority, ControlRules } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { id } from "./Send.test-support.ts";
import { fixture } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

export const decisions = "os/controls";
export const signals = "signals/program";
export const evidence = {
  scope: "named",
  policy: "policy-1",
  effects: "effects-1",
  proof: "approval-1",
} as const;
export const denied = { _tag: "refused", reason: "denied" };
export const line = (request: ControlRequest) => request.action + " @" + request.to.name + " --yes";

export function approvals() {
  let confirmed: ControlRequest | undefined;
  let chain: readonly Sender[] = [];
  let checks = 0;
  let policy: ControlAuthority["policy"] = () => ({});
  const authority: ControlAuthority = {
    verify: ({ senders, request }, tx) => {
      checks++;
      if (!Equal.equals(confirmed, request) || !Equal.equals(chain, senders) || "append" in tx)
        return Result.fail("denied");
      return Result.succeed(evidence);
    },
    policy: (...args) => policy(...args),
  };
  return {
    authority,
    get checks() {
      return checks;
    },
    approve(request: ControlRequest, senders: readonly Sender[]) {
      confirmed = structuredClone(request);
      chain = structuredClone(senders);
    },
    set(rules: ControlRules | ControlAuthority["policy"]) {
      policy = typeof rules === "function" ? rules : () => rules;
    },
  };
}

export const lab = Effect.fnUntraced(function* (
  draw: { id: number; word: number; order: boolean },
  programs: readonly Program.Any[] = [],
) {
  let check: ProcessLedger.MayStop = () => Result.fail("closed");
  const f = yield* fixture(draw, programs, (...args) => check(...args));
  const { ledger, guest, project, computer: place } = f;
  const book = approvals();
  const name = Process.Name.make("t" + draw.id);
  const root = id();
  const install = Effect.fnUntraced(function* (
    senders: Array.NonEmptyReadonlyArray<Sender> = [guest],
    source = ledger,
    issuer = root,
    home = { project, place },
    authority: ControlAuthority = book.authority,
  ) {
    const { runner, client } = yield* stamped(Context.make(Ledger, source), senders);
    const bound = yield* controls(home, senders, authority);
    check = bound.mayStop;
    const submit = bound.forRunner(runner, issuer);
    const act = (request: ControlRequest, mode: "exec" | "prompt" = "prompt") =>
      submit(line(request), mode, request);
    return { runner, client, submit, act };
  });
  const system = yield* install();
  const fact = (body: Schema.Json & { _tag: string }) =>
    system.runner.append("processes/" + name, EntryId.make(crypto.randomUUID()), {
      type: body._tag,
      body,
    });
  let serial = 0;
  const request = (
    to: ControlRequest["to"],
    action: ControlRequest["action"] = "stop",
  ): ControlRequest => ({
    action,
    to,
    confirmation: "confirm-" + draw.word + "-" + ++serial,
    local: delivery("control-" + serial),
  });
  const start = Effect.fnUntraced(function* (room = "public") {
    const registration = id();
    const life = {
      id: registration,
      process: name,
      place,
      journal: name + "#" + registration,
      program: "job",
    };
    const pid = Process.Pid.make(crypto.randomUUID());
    yield* fact({
      ...life,
      _tag: "starting",
      role: "flow",
      room,
      shutdown: 1,
      request: JSON.stringify(["app", registration]),
    });
    yield* fact({ ...life, _tag: "started", pid });
    return { id: registration, pid, room, name, computer: place };
  });
  return { ...f, ...system, root, book, request, install, factOf: fact, start, job: name };
});
