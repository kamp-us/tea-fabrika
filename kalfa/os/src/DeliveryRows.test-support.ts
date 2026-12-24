// The rows of a delivery, written by hand as the runner saves them, and what a person is asked and told of a job that has some.
import { expect } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { EntryId, type Ledger } from "@kalfa/ledger";
import { Effect, Schema } from "effect";

import { actions, job, line } from "./Confirmation.test-support.ts";
import { controls } from "./Control.ts";
import type { ControlAuthority } from "./index.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { id, read } from "./Send.test-support.ts";

export type Action = (typeof actions)[number];
export const deliveries = "os/deliveries";
/** A commit whose name is these characters again and again. */
export const commitOf = (part: string) => CommitId.make(part.repeat(40).slice(0, 40));
export const c6 = commitOf("c6");

type Lab = Effect.Success<ReturnType<typeof lab>>;
type To = Effect.Success<ReturnType<Lab["fake"]>>["to"];
export type End =
  | {
      readonly _tag: "replaced";
      readonly commit: string;
      readonly change: number;
      readonly patchSet: number;
    }
  | { readonly _tag: "own"; readonly commit: string }
  | { readonly _tag: "withdrawn"; readonly account: string | null }
  | { readonly _tag: "failed"; readonly why: "conflict" | "checks" }
  | { readonly _tag: "stopped" | "over" };

/** Another commit took the place of the asked one. */
export const replaced: End = {
  _tag: "replaced",
  commit: commitOf("c7"),
  change: 14,
  patchSet: 2,
};

let serial = 0;
/** One delivery of a process: a way to save each of its rows, and the id of its own request at the code host. */
export const delivery = (
  { runner, project }: { readonly runner: Ledger["Service"]; readonly project: string },
  { name, id: process }: Pick<To, "name" | "id">,
  { change = 14, commit = c6 as string } = {},
) => {
  const n = ++serial;
  const own = "own-" + n;
  const at = { project, repository: "org/repo", name, id: process, request: "ask-" + n };
  const save = (type: string, body: Schema.JsonObject = {}, ...nth: readonly number[]) =>
    runner
      .append(deliveries, EntryId.make([type, ...nth, n].join("-")), {
        type,
        body: { _tag: type, ...at, ...body },
      })
      .pipe(
        Effect.orDie,
        Effect.map(({ revision }) => String(revision)),
      );
  return {
    own,
    at,
    found: save("found", { change }),
    asked: (nth = 1) =>
      save(
        "asked",
        {
          try: nth,
          change,
          commit,
          ask: own,
          program: "/packs/fabrika/deliver",
          version: "v",
          senders: [],
        },
        nth,
      ),
    answered: (nth: number, said: string, earlier: boolean) =>
      save("answered", { try: nth, said, earlier }, nth),
    /** `old`: as it was saved before the row named its commit. */
    saw: (nth: number, entry: string, old = false) =>
      save("saw", { nth, entry, ...(old ? {} : { commit }) }, nth),
    leaving: (end: End, out: readonly string[]) => save("leaving", { end, out }),
    left: save("left"),
    landed: (merged: string) => save("landed", { commit, merged }),
  };
};

const Question = Schema.Struct({
  outside: Schema.Array(Schema.Struct({ _tag: Schema.String, id: Schema.String }).pipe(open)),
});
function open<const F extends Schema.Struct.Fields>(struct: Schema.Struct<F>) {
  return Schema.StructWithRest(struct, [Schema.Record(Schema.String, Schema.Json)]);
}
const outsideOf = Schema.decodeUnknownSync(Question);

/** A room with jobs, and a person who asks before a stop or a kill, says yes, and reads what is left. */
export const desk = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  outside?: ControlAuthority["outside"],
) {
  const f = yield* lab(draw);
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  const by = Effect.fnUntraced(function* (person: typeof f.guest) {
    const driver = yield* controls({ project: f.project, place: f.computer }, [person], {
      ...f.book.authority,
      ...(outside ? { outside } : {}),
    });
    return { driver, send: driver.forRunner(f.runner, f.root) };
  });
  const { driver, send } = yield* by(f.guest);
  let jobs = 0;
  const queueIn = (body: unknown) =>
    outsideOf(body, { onExcessProperty: "ignore" }).outside.filter(({ _tag }) => _tag === "queue");
  return {
    ...f,
    nameOf,
    by,
    driver,
    send,
    job: (room = "public") => f.fake(nameOf("job-" + draw.id + "-" + ++jobs), room),
    /** Asks what a stop or a kill would do. Answers the question's lines, and the queue facts it saved. */
    ask: Effect.fnUntraced(function* (to: To, action: Action = "stop") {
      const ask = job(to, action, id(), { _tag: "ask" });
      const reply = yield* send(line(ask), "prompt", ask);
      if (reply._tag !== "confirmationRequired" || !reply.question)
        return yield* Effect.die("no question: " + JSON.stringify(reply));
      const saved = (yield* read(f.ledger, "os/confirmations")).at(-1);
      return { details: reply.question.details, facts: queueIn(saved?.body) };
    }),
    yes: Effect.fnUntraced(function* (to: To, action: Action = "stop") {
      const yes = job(to, action, id());
      return { ask: yes, reply: yield* send(line(yes), "prompt", yes) };
    }),
    /** What the project says now of the job that this ended. */
    after: (ask: ReturnType<typeof job>, who = send) =>
      Effect.map(who(line(ask), "prompt", ask), (reply) => {
        expect(reply._tag).toMatch(/^end/u);
        return "risks" in reply ? (reply.risks ?? []) : [];
      }),
  };
});
