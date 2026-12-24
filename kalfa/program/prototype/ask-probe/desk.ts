// What the laws share: the real `read_ticket` and `assign_ticket`, a made-up provider with a fixed schedule, and one life of a process on a
// text journal in memory. FORM names the tree the laws run in: `today` (main), `policy-out` (patch 1) or `general-end` (patches 1 and 2).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { Clock, Context, Duration, Effect, Exit, Fiber, Random, Result, Schema } from "effect";
import { TestClock } from "effect/testing";

import * as Assign from "../../../../.kalfa/packs/fabrika/tickets/assign_ticket.fab.ts";
import * as Read from "../../../../.kalfa/packs/fabrika/tickets/read_ticket.fab.ts";
import { Program } from "../../src/index.ts";
import { Guard } from "../../src/internal/guard.ts";
import { logOf, memoryText } from "../../src/internal/journal.ts";
import type { Opened } from "../../src/Journal.ts";
import { live, placeIn } from "../../src/laws/support.test-support.ts";

export const FORM = process.env.FORM as "today" | "policy-out" | "general-end";
export const FORMS = ["today", "policy-out", "general-end"] as const;
const OUT = process.env.ASK_PROBE_OUT!;
mkdirSync(OUT, { recursive: true });
export const write = (name: string, value: unknown) =>
  writeFileSync(join(OUT, name + "." + FORM + ".json"), JSON.stringify(value, null, 1));
export const readFrom = (name: string, form: string): unknown =>
  JSON.parse(readFileSync(join(OUT, name + "." + form + ".json"), "utf8"));

export type Reply = "ok" | "busy" | "failed" | "denied" | "invalid" | "act-busy" | "hang";
/** What the provider answers at each try, from the try's number (from 1) and the time since the first life began. */
export type Schedule = (n: number, now: number) => Reply;

const Brief = Assign.assign.answer.cases.assigned.fields.brief;
const brief: typeof Brief.Type = {
  ticket: 1,
  revision: 1,
  author: { _tag: "human", id: "author" },
  title: "title",
  titleVersion: 1,
  body: "",
  bodyVersion: 1,
  criteria: [],
  status: "triage",
  assignmentVersion: 1,
  links: [],
};
const assignee = { _tag: "human", id: "member" } as const;
export const NAMES = ["read_ticket", "assign_ticket"] as const;
export type Name = (typeof NAMES)[number];
const good = {
  read_ticket: { _tag: "found", brief },
  assign_ticket: { _tag: "assigned", ticket: 1, revision: 2, assignee, brief },
} as const;
const message = {
  read_ticket: { _tag: "@wake", data: {} },
  assign_ticket: {
    _tag: "assign",
    data: { ticket: 1, expected: { assignmentVersion: 1 }, assignee },
  },
} as const;

interface Call {
  readonly at: number;
  readonly id: string;
  readonly input: string;
}
/** The world outside every process: what the provider heard, and what it did. It outlives each life. */
export const world = () => ({
  calls: new Array<Call>(),
  done: new Map<string, number>(),
  start: 0,
});
export type World = ReturnType<typeof world>;

const provider =
  (name: Name, seen: World, schedule: Schedule) =>
  (input: { readonly id: string }): Effect.Effect<any> =>
    Effect.gen(function* () {
      const now = (yield* Clock.currentTimeMillis) - seen.start;
      seen.calls.push({ at: now, id: input.id, input: JSON.stringify(input) });
      const reply = schedule(seen.calls.length, now);
      // It keeps its work under the delivery id, as the ticket host does, so a second try finds the first one's work.
      const act = () => seen.done.has(input.id) || seen.done.set(input.id, seen.calls.length);
      switch (reply) {
        case "ok":
          act();
          return good[name];
        case "act-busy":
          act();
          return { _tag: "failed", reason: "unavailable" };
        case "hang":
          act();
          return yield* Effect.never;
        case "busy":
          // `read_ticket` declares one form, `assign_ticket` both.
          return name === "assign_ticket"
            ? { _tag: "unavailable" }
            : { _tag: "failed", reason: "unavailable" };
        case "failed":
          return { _tag: "failed", reason: "unavailable" };
        default:
          return { _tag: "failed", reason: reply };
      }
    });

/** Where the policy sits. Today it is `Program.ask`, inside the program. In both forms it is the app's own wrapper around the provider. */
const askAgain: undefined | ((call: any, limit: Duration.Duration) => unknown) =
  FORM === "today"
    ? undefined
    : (await import(/* @vite-ignore */ "../../../../fabrikalfa/app/src/AskAgain.ts")).askAgain;

export interface Options {
  readonly limit?: Duration.Duration;
  /** Whether whoever asked may still ask, before each try after the first. */
  readonly retry?: () => Effect.Effect<boolean>;
  readonly handoff?: (work: { readonly key: string }) => Effect.Effect<boolean>;
  /** Leave the wrapper off, as a host that forgot it. */
  readonly raw?: boolean;
}

const programOf = (name: Name) => {
  const { declaration, implementation } = name === "read_ticket" ? Read : Assign;
  const bound = Result.getOrThrow(
    Program.bind({ declaration, implementation } as never) as Result.Result<any, never>,
  );
  return name === "read_ticket" ? bound({ ticket: 1 }) : bound();
};

export const hostGuard = (options: Options) =>
  ({
    owner: { name: "asker", id: "asker" },
    parked: Effect.void,
    begin: () => Effect.succeed(true),
    unsaved: () => Effect.succeed("failed"),
    timer: () => Effect.die("no timer"),
    input: () => Effect.succeed(true),
    retry: options.retry ?? (() => Effect.succeed(true)),
    handoff: options.handoff ?? (() => Effect.succeed(true)),
  }) as unknown as NonNullable<Context.Service.Shape<typeof Guard>>;

export const delivery = (name: Name, id: string) =>
  Program.deliver(message[name], {
    id: Program.DeliveryId.make(id),
    metadata: { sender: "ada" },
  });

/** One life of the program on `place`. The clock goes on by itself, up to `stopAt`, where the life is cut from outside. */
export const run = (
  name: Name,
  place: Opened,
  seen: World,
  schedule: Schedule,
  ids: readonly string[],
  options: Options & { readonly stopAt?: number } = {},
) =>
  Effect.gen(function* () {
    const limit = options.limit ?? Duration.minutes(1);
    const raw = provider(name, seen, schedule);
    const call = askAgain && !options.raw ? askAgain(raw, limit) : raw;
    const key = name === "read_ticket" ? Read.ReadTicket : Assign.AssignTicket;
    const contract = name === "read_ticket" ? Read.read : Assign.assign;
    const wait = (Program as unknown as Record<string, any>).AskWait;
    const wired = (input: any) => programOf(name)(input);
    return yield* drive(
      live(
        wired as never,
        place,
        ids.map((id) => delivery(name, id)),
      ).pipe(
        Effect.provideService(key as never, { contract, call } as never),
        wait ? Effect.provideService(wait, limit) : (self) => self,
        Effect.provideService(Guard, hostGuard(options) as never),
        Random.withSeed("ask-probe"),
      ),
      options.stopAt,
    );
  });

/** Runs a life while the clock goes on by itself. Undefined, when it still waits after `stopAt`. */
export const drive = <A, E, R>(life: Effect.Effect<A, E, R>, stopAt = 400_000) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(life);
    const from = yield* Clock.currentTimeMillis;
    while (!fiber.pollUnsafe() && (yield* Clock.currentTimeMillis) - from < stopAt)
      yield* TestClock.adjust("250 millis");
    if (fiber.pollUnsafe()) return yield* Fiber.join(fiber);
    yield* Fiber.interrupt(fiber);
    return undefined;
  });

export const STREAM = "journal/asker";
const LOG = JSON.stringify([STREAM, "log"]);
export type Memory = ReturnType<typeof memoryText>;
export const open = (memory: Memory) => placeIn(memory, STREAM);
export const textOf = (memory: Memory) =>
  Effect.promise(async () => {
    const read = await memory.read(LOG, 0);
    return "entries" in read ? read.entries.map((row) => row.record as string) : [];
  });
/** A journal another version wrote, as it stood when that life was cut. */
export const refill = (rows: readonly string[]) =>
  Effect.promise(async () => {
    const memory = memoryText();
    await memory.append(LOG, rows as never);
    return memory;
  });

const Row = Schema.fromJsonString(
  Schema.Struct({
    record: Schema.Struct({ msg: Schema.optionalKey(Schema.Unknown) }),
  }),
);
/** The messages of the saved records: what each step decided, without the frame around it. */
export const saved = (rows: readonly string[]) =>
  rows.flatMap((row) => {
    const read = Schema.decodeUnknownOption(Row)(row);
    const msg = read._tag === "Some" ? (read.value.record.msg as any) : undefined;
    return msg ? [msg] : [];
  });
export const ended = (rows: readonly string[]) =>
  saved(rows)
    .filter((msg) => msg._tag === "step_ok")
    .map((msg) => msg.value);

/** Lose the process at the `k`th write of a life, before it reaches storage or just after. */
export const cutAt = (opened: Opened, k: number, after: boolean) => {
  const log = logOf(opened);
  const { journal } = log;
  const state = { writes: 0, cut: false };
  const place = log.over({
    fenced: true,
    read: (...args) => journal.read(...args),
    append: (...args) => journal.append(...args),
    close: () => journal.close(),
    appendFenced: async (key, records, expected) => {
      state.writes++;
      if (state.writes !== k) {
        if (state.cut) throw new Error("cut");
        return journal.appendFenced(key, records, expected);
      }
      state.cut = true;
      if (after) await journal.appendFenced(key, records, expected);
      throw new Error("cut");
    },
  });
  return { place, state };
};
export { Exit, memoryText };
