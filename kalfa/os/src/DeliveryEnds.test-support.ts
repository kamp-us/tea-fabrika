// What the laws of a delivery whose job is over share: a job that asked for its change to be queued, the person who ends it, and one round of
// the loop that finishes what it left.
import { expect } from "@effect/vitest";
import { ChangeRequest } from "@kalfa/codehost";
import type { CommitId } from "@kalfa/git/CommitId";
import { Ledger } from "@kalfa/ledger";
import { Arbitrary, Effect, Option, Schema } from "effect";

import { job, line } from "./Confirmation.test-support.ts";
import { controls } from "./Control.ts";
import type { world } from "./Deliveries.test-support.ts";
import { settleEnded } from "./DeliveryEnds.ts";
import type { Action } from "./DeliveryRows.test-support.ts";
import { QueueHosts } from "./index.ts";
import { id } from "./Send.test-support.ts";

export type World = Effect.Success<ReturnType<typeof world>>;
export type Site = Effect.Success<ReturnType<World["site"]>>;
export type Binding = ReturnType<World["bindingOf"]>;
export type Plan = Parameters<World["meet"]>[0];

export const upTo = (maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum })));
export const allowed = Effect.fnUntraced(function* (w: World) {
  const at = yield* w.site({ ["file-" + id()]: "mine\n" });
  yield* w.approve(at.change, at.c1);
  return at;
});
/** One round of the loop, over fresh hosts, as a computer that just started runs it. */
export const round = (w: World) =>
  Effect.suspend(() =>
    settleEnded.pipe(
      Effect.provideService(Ledger, w.log),
      Effect.provideService(QueueHosts, w.hosts()),
    ),
  );
/** The rows of one delivery, by their kind. */
export const rowsOf = (w: World, { request }: Binding) =>
  Effect.map(w.rows, (all) =>
    all
      .filter(({ body }) => Schema.is(Schema.Struct({ request: Schema.Literal(request) }))(body))
      .map(({ type }) => type),
  );
export const isMerged = (w: World, commit: CommitId) =>
  Effect.gen(function* () {
    return yield* w.git.isAncestor(commit, (yield* w.headOf(w.main))!);
  }).pipe(Effect.orDie);
/** A push to the change's branch, as a person does it. */
export const pushOn = Effect.fnUntraced(function* (w: World, at: Site) {
  const next = yield* w.commit([at.c1], { ["next-" + at.n]: "next\n" });
  yield* w.push(at.source, next);
  return next;
});

/** A person ends the job of a delivery. Answers what the project says of its change from then on. */
export const over = Effect.fnUntraced(function* (
  w: World,
  { job: { name, id: process } }: Site,
  action: Action,
) {
  const send = (yield* controls({ project: w.project, place: w.computer }, [
    w.senders[0],
  ])).forRunner(w.runner, w.issuer);
  const ask = job({ name, id: process, room: w.room, computer: w.computer }, action, id());
  const say = Effect.map(send(line(ask), "prompt", ask), (reply) => {
    expect(reply._tag).toMatch(/^end/u);
    const all = "risks" in reply ? (reply.risks ?? []) : [];
    return all.filter((text) => /change \d/iu.test(text)).join(" / ");
  });
  yield* say;
  return Effect.orDie(say);
});
export const mayMerge = "It may still merge.";
export const its = ({ change, c1 }: Site) => `${change.number} (${c1.slice(0, 7)})`;
export const isOut = (at: Site) => `Change ${its(at)} is out of the queue. It did not merge.`;
export const mergedAs = (at: Site, commit: CommitId | undefined, first = "") =>
  `Change ${its(at)} merged${first} as ${commit?.slice(0, 7)}.`;

export const asks = ["answered", "its answer is lost", "it arrives late"] as const;
/** A delivery that asked for its change to be queued, and what became of that request. */
export const asked = Effect.fnUntraced(function* (w: World, how: (typeof asks)[number]) {
  const at = yield* allowed(w);
  const b = w.bindingOf(at);
  w.meet(how === "answered" ? {} : { lose: how === "it arrives late" ? "never" : "landed" });
  yield* w.look(b);
  w.meet({});
  return { at, b };
});

/** What a person is asked about the change before a stop or a kill. `failed`: the project cannot say what it would do. */
export const questionOf = Effect.fnUntraced(function* (
  w: World,
  { job: { name, id: process } }: Site,
  action: Action,
) {
  const send = (yield* controls({ project: w.project, place: w.computer }, [
    w.senders[0],
  ])).forRunner(w.runner, w.issuer);
  const to = { name, id: process, room: w.room, computer: w.computer };
  const ask = job(to, action, id(), { _tag: "ask" });
  const reply = yield* Effect.result(send(line(ask), "prompt", ask));
  if (reply._tag === "Failure" || reply.success._tag !== "confirmationRequired") return "failed";
  const all = reply.success.question?.details ?? [];
  return all.filter((text) => /change \d|it may still merge/iu.test(text)).join(" ");
});

/** A change that is closed. The local host cannot close one yet, so its answer is changed. */
export const closed: NonNullable<Plan["over"]> = (hosts) => ({
  place: (change) =>
    Effect.map(
      hosts.place(change),
      Option.map((place) => {
        if (!Schema.is(ChangeRequest.Open)(place.change)) return place;
        const { _tag, ...fields } = place.change;
        return { ...place, change: new ChangeRequest.Closed(fields) };
      }),
    ),
});
