import { Context, type Duration, Effect, Schema } from "effect";
import * as Every from "../lib/Every.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Command, Program } from "../program/index.ts";
import { State, Step } from "../state/index.ts";
import * as Budget from "./Budget.ts";

export class Reminder extends Schema.Class<Reminder>("Reminder")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  /** When it is due, in milliseconds since 1970. */
  at: Schema.Int,
  phase: Schema.Literals(["waiting", "sending", "done", "failed"]),
}) {}

export class MailError extends Schema.TaggedError<MailError>()("MailError", { message: Schema.String }) {}

/** What Reminders asks its host. Two calls with one `key` must send one mail. */
export class Mailer extends Context.Service<
  Mailer,
  { readonly send: (mail: { readonly key: string; readonly text: string }) => Effect.Effect<void, MailError> }
>()("stranger/Mailer") {}

export class Planned extends Schema.TaggedClass<Planned>()("planned", { reminder: Reminder }) {}
export class Canceled extends Schema.TaggedClass<Canceled>()("canceled", { id: Schema.Int }) {}
export class Unknown extends Schema.TaggedClass<Unknown>()("unknown", { id: Schema.Int }) {}
export class Listed extends Schema.TaggedClass<Listed>()("listed", { reminders: Schema.Array(Reminder) }) {}
export class Reminded extends Schema.TaggedClass<Reminded>()("reminded", { id: Schema.Int, text: Schema.String }) {}
export class NotSent extends Schema.TaggedClass<NotSent>()("not-sent", { id: Schema.Int, message: Schema.String }) {}

/** Mails a text when its time comes. */
export const Reminders = Program.make("reminders", {
  inputs: {
    remind: { text: Schema.NonEmptyString, at: Schema.Int },
    cancel: { id: Schema.Int },
    list: {},
  },
  events: [Planned, Canceled, Unknown, Listed, Reminded, NotSent],
}).pipe(Program.include(Undo.Protocol));

export const reminders = State.family("reminders", { key: Schema.Int, schema: Reminder });
const ids = Sequence.make("reminder-ids");
/** Mails a day. A mail that fails has used its place too: the host may have sent it. */
const mails = Budget.make("mails", { perDay: 5 });
const undo = Undo.make("reminders");

const waiting = Effect.map(State.entries(reminders), (all) =>
  all
    .map(([, reminder]) => reminder)
    .filter((reminder) => reminder.phase === "waiting")
    .sort((a, b) => a.at - b.at || a.id - b.id),
);

const move = Effect.fnUntraced(function* (id: number, phase: Reminder["phase"]) {
  const reminder = yield* State.get(reminders(id));
  if (reminder !== undefined) yield* State.set(reminders(id), new Reminder({ ...reminder, phase }));
});

const mail = Command.make("mail", {
  payload: { id: Schema.Int, text: Schema.NonEmptyString },
  success: Schema.Void,
  error: MailError,
  run: ({ text }, request) => Mailer.use((mailer) => mailer.send({ key: request.id, text })),
  onSuccess: Effect.fnUntraced(function* (_, { id, text }) {
    yield* move(id, "done");
    return new Reminded({ id, text });
  }),
  onFailure: Effect.fnUntraced(function* ({ message }, { id }) {
    yield* move(id, "failed");
    return new NotSent({ id, message });
  }),
});

const sendDue = Effect.gen(function* () {
  const { at: now } = yield* Step.info;
  for (const reminder of yield* waiting) {
    if (reminder.at > now) break;
    yield* Budget.spend(mails, 1);
    yield* move(reminder.id, "sending");
    yield* Command.request(mail, { id: reminder.id, text: reminder.text });
  }
}).pipe(
  // What does not fit in today stays waiting, and goes out on a later day.
  Effect.catchTag("BudgetSpent", () => Effect.void),
  Effect.as([]),
);

export const RemindersImpl = (options: { readonly every: Duration.Input }) =>
  Program.implement(Reminders, {
    uses: [reminders, ids, mails, undo, mail, Every.make("due", options.every, sendDue)],
    handlers: {
      remind: Effect.fnUntraced(function* ({ at, text }) {
        const reminder = new Reminder({ id: yield* Sequence.next(ids), text, at, phase: "waiting" });
        yield* State.set(reminders(reminder.id), reminder);
        return new Planned({ reminder });
      }),
      cancel: Effect.fnUntraced(function* ({ id }) {
        const reminder = yield* State.get(reminders(id));
        if (reminder?.phase !== "waiting") return new Unknown({ id });
        yield* State.remove(reminders(id));
        return new Canceled({ id });
      }),
      list: () => Effect.map(waiting, (held) => new Listed({ reminders: held })),
      ...undo.handlers,
    },
  });
