import { Duration, Effect, Schema } from "effect";
import * as Every from "../lib/Every.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Command, Program } from "../program/index.ts";
import { Note } from "../programs/Notes.ts";
import { State, Step } from "../state/index.ts";
import * as Budget from "./Budget.ts";
import { MailError, Mailer } from "./Reminders.ts";

export class Reminder extends Schema.Class<Reminder>("Reminder")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  /** When it is due, in milliseconds since 1970. */
  at: Schema.Int,
  phase: Schema.Literals(["waiting", "sending", "done", "failed"]),
  /** New in version 2. The highest goes out first. */
  priority: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
}) {}

export class Scheduled extends Schema.TaggedClass<Scheduled>()("scheduled", { reminder: Reminder }) {}
export class Canceled extends Schema.TaggedClass<Canceled>()("canceled", { id: Schema.Int }) {}
export class Unknown extends Schema.TaggedClass<Unknown>()("unknown", { id: Schema.Int }) {}
export class Listed extends Schema.TaggedClass<Listed>()("listed", { reminders: Schema.Array(Reminder) }) {}
export class Reminded extends Schema.TaggedClass<Reminded>()("reminded", { id: Schema.Int, text: Schema.String }) {}
export class NotSent extends Schema.TaggedClass<NotSent>()("not-sent", { id: Schema.Int, message: Schema.String }) {}

/** Version 2 of Reminders: `priority`, the state `agenda` (was `reminders`), the event `scheduled` (was `planned`). */
export const Reminders = Program.make("reminders", {
  inputs: {
    remind: { text: Schema.NonEmptyString, at: Schema.Int, priority: Schema.optionalKey(Schema.Int) },
    /** A note was saved in Notes. The name of the field is what Notes says in its event `saved`. */
    noted: { note: Note },
    cancel: { id: Schema.Int },
    list: {},
  },
  events: [Scheduled, Canceled, Unknown, Listed, Reminded, NotSent],
  renamedEvents: { planned: "scheduled" },
}).pipe(Program.include(Undo.Protocol));

export const agenda = State.family("agenda", { key: Schema.Int, schema: Reminder });
const ids = Sequence.make("reminder-ids");
/** Mails a day. A mail that fails has used its place too: the host may have sent it. */
const mails = Budget.make("mails", { perDay: 5 });
const undo = Undo.make("reminders");

const waiting = Effect.map(State.entries(agenda), (all) =>
  all
    .map(([, reminder]) => reminder)
    .filter((reminder) => reminder.phase === "waiting")
    .sort((a, b) => b.priority - a.priority || a.at - b.at || a.id - b.id),
);

const move = Effect.fnUntraced(function* (id: number, phase: Reminder["phase"]) {
  const reminder = yield* State.get(agenda(id));
  if (reminder !== undefined) yield* State.set(agenda(id), new Reminder({ ...reminder, phase }));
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
    if (reminder.at > now) continue;
    yield* Budget.spend(mails, 1);
    yield* move(reminder.id, "sending");
    yield* Command.request(mail, { id: reminder.id, text: reminder.text });
  }
}).pipe(
  // What does not fit in today stays waiting, and goes out on a later day.
  Effect.catchTag("BudgetSpent", () => Effect.void),
  Effect.as([]),
);

const plan = Effect.fnUntraced(function* (wanted: { readonly text: string; readonly at: number; readonly priority: number }) {
  const reminder = new Reminder({ id: yield* Sequence.next(ids), phase: "waiting", ...wanted });
  yield* State.set(agenda(reminder.id), reminder);
  return new Scheduled({ reminder });
});

/** `every`: how often it looks for what is due. `noteAfter`: how long after a note arrives its reminder is due. */
export const RemindersImpl = (options: { readonly every: Duration.Input; readonly noteAfter: Duration.Input }) =>
  Program.implement(Reminders, {
    renamed: { reminders: "agenda" },
    uses: [agenda, ids, mails, undo, mail, Every.make("due", options.every, sendDue)],
    handlers: {
      remind: ({ at, priority = 0, text }) => plan({ text, at, priority }),
      noted: Effect.fnUntraced(function* ({ note }) {
        const { at: now } = yield* Step.info;
        return yield* plan({ text: note.text, at: now + Duration.toMillis(options.noteAfter), priority: 0 });
      }),
      cancel: Effect.fnUntraced(function* ({ id }) {
        const reminder = yield* State.get(agenda(id));
        if (reminder?.phase !== "waiting") return new Unknown({ id });
        yield* State.remove(agenda(id));
        return new Canceled({ id });
      }),
      list: () => Effect.map(waiting, (held) => new Listed({ reminders: held })),
      ...undo.handlers,
    },
  });
