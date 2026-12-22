import { expect } from "@effect/vitest";
import { type Entry, Ledger, Position, Revision, type Transaction } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Result, Schema } from "effect";

import { Script } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { type setup, stream, success } from "./ScriptOrder.test-support.ts";
import { read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { installation } from "./Versions.ts";

type Lab = Effect.Success<ReturnType<typeof setup>>;
export const picture = (reply: typeof Program.FollowReply.Type) => {
  if (!("steps" in reply)) throw new Error("follow ended: " + reply.reason);
  return reply;
};
export const reader = (
  f: Lab,
  alter: (tx: Transaction) => Transaction = (tx) => tx,
  issuer = f.root,
  missing = false,
  between: Effect.Effect<void, unknown> = Effect.void,
) => {
  const selected = installation(missing ? [] : f.plan.programs, f.plan.versions);
  const base = wrap(f.runner, alter);
  let first = true;
  const p = commands(
    Ledger.of({
      ...base,
      transaction: (step) =>
        base.transaction(step).pipe(
          Effect.tap(() => {
            if (!first) return Effect.void;
            first = false;
            return Effect.orDie(between);
          }),
        ),
    }),
    { project: f.project, place: f.computer },
    [f.guest],
    f.plan.programs,
    issuer,
    undefined,
    undefined,
    selected.executable,
  );
  expect(p.follow).toBeTypeOf("function");
  return Object.assign((request: typeof Program.FollowRequest.Type) => f.run(p.follow(request)), {
    observer: p.observer,
  });
};
export const requests = (to: Pick<Lab["to"], "id" | "name">, key = "view") => {
  const follow = { id: delivery(key), target: to.id };
  return {
    open: { _tag: "open", ...follow, name: to.name } as const,
    next: (after: Program.DeliveryId) => ({ _tag: "next", ...follow, after }) as const,
    leave: { _tag: "leave", ...follow } as const,
  };
};
export const delayed = Effect.fnUntraced(function* (
  f: Lab,
  key: string,
  name = Process.Name.make("later"),
) {
  const spec = Result.getOrThrow(f.plan.spec(name, "public", {}, []));
  const { id } = started(yield* f.registry.start(spec, { id: key }));
  return { name, id, room: "public", computer: f.computer };
});
export const released = (f: Lab, to: Lab["to"]) =>
  Effect.repeat(read(f.ledger, ProcessLedger.streamOf(to.name)), {
    until: (rows) => rows.some((r) => r.type === "released"),
  });

/** The Ledger as a reader found it when `cut` was its last position. */
export const at =
  (cut: number) =>
  (tx: Transaction): Transaction => {
    const cuts = (name: string) => /^(?:processes|journal|inbox)\//u.test(name);
    const all = (name: string) => {
      const found: Entry[] = [];
      for (let after = Revision.make(0); ;) {
        const page = tx.read(name, after);
        found.push(...page.entries);
        if (Option.isNone(page.next)) return found.filter((row) => row.position <= cut);
        after = page.next.value;
      }
    };
    return {
      ...tx,
      read: (name, after, options) =>
        cuts(name)
          ? { entries: all(name).slice(after), next: Option.none() }
          : tx.read(name, after, options),
      head: (name) => {
        if (!cuts(name)) return tx.head(name);
        const last = all(name).at(-1);
        return {
          revision: last?.revision ?? Revision.make(0),
          position: last?.position ?? Position.make(0),
        };
      },
    };
  };

/** Three ways a flow ends. Only a stop saves `closing`, and only its own final event is told before its release. */
export const endings = ["stopped", "ended alone", "its final event"] as const;

/** End one flow of the script, then read each saved position until its release from the plain records. */
export const ended = Effect.fnUntraced(function* (
  f: Lab,
  mode: (typeof endings)[number],
  to: Lab["to"] = f.to,
) {
  if (mode === "stopped") yield* f.registry.terminateChild(to.name, { id: "stop" });
  else if (mode === "its final event") {
    yield* f.publish(1, "last", "c", 1, "cancel");
    yield* f.submit("finish");
  } else {
    // The script can no longer find itself, so it ends without a final event.
    f.controls.missing = ProcessLedger.streamOf(to.name);
    yield* f.run(f.p.submit(to, delivery("alone"), { _tag: "@wake" }));
  }
  yield* released(f, to);
  f.controls.missing = "";
  const inner = f.children[3]!;
  const step = { ...inner, name: Script.childName(inner.id, 0) };
  // The order of a picture: a flow, then its steps, each before its own.
  const tree = [f.to, ...f.children, step];
  const lives = yield* Effect.forEach(tree, ({ name }) =>
    Effect.map(read(f.ledger, ProcessLedger.streamOf(name)), (rows) => {
      const position = (type: string) =>
        rows.find((row) => row.type === type)?.position ?? Number.POSITIVE_INFINITY;
      const exited = position("exited");
      const flow = name === f.to.name || name === inner.name;
      const done = flow ? position("released") : exited;
      const id = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(rows[0]!.body).id;
      return { id, closing: position("closing"), exited, told: done, done };
    }),
  );
  const own = lives[tree.findIndex(({ name }) => name === to.name)]!;
  const log = yield* read(f.ledger, stream(to));
  const answer = log.findLast((row) => Schema.is(success)(row.body))!.position;
  const applied = log.findLast((row) => row.type === "applied")!.position;
  if (mode === "its final event") {
    own.told = applied;
    own.done = own.exited;
  }
  const release = (yield* read(f.ledger, ProcessLedger.streamOf(to.name))).find(
    (row) => row.type === "released",
  )!.position;
  // A stop is asked in the facts, an own end in the journal. Between an answer and its applied
  // record there is nothing to follow yet.
  const [before, from] = mode === "stopped" ? [own.closing, own.closing] : [answer, applied];
  const cuts = Array.from({ length: release - from + 1 }, (_, i) => from + i);
  return { lives, own, before: before - 1, cuts };
});
