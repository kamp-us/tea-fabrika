import { Program, State, Tool } from "@kalfa/program";
import { Context, Effect, Option, Schema } from "effect";

import { observation, providerEvent, update, type Update } from "./evidence.ts";

const Apply = Schema.TaggedStruct("apply", { update });
const Reply = Schema.TaggedStruct("reply", {
  ticket: Schema.Int.check(Schema.isGreaterThan(0)),
  question: Schema.NonEmptyString,
  notes: Schema.NonEmptyString,
});
export const Inputs = Schema.Union([Apply, Reply]);

// The tool checks one existing change. It neither starts a program nor writes a ticket.
const Change = Schema.Struct({
  revision: Schema.Int.check(Schema.isGreaterThan(0)),
  change: update,
});
export class Source extends Context.Service<
  Source,
  {
    readonly change: (id: string, key: Tool.Key) => Effect.Effect<typeof Change.Type | null>;
  }
>()("LedgerIssuesSource") {}
const ReadChange = Tool.make("read-change", {
  parameters: Schema.NonEmptyString,
  success: Schema.NullOr(Change),
  execute: (id, key) => Effect.flatMap(Source, (source) => source.change(id, key)),
});

const Entry = Schema.Struct({ latest: Change, view: observation });
const Tickets = State.make("tickets", { schema: Schema.Array(Entry), defaultValue: () => [] });
const Result = State.make("result", {
  schema: Schema.NullOr(providerEvent),
  defaultValue: () => null,
});
const Output = Schema.Struct({
  view: Schema.Array(observation),
  event: Schema.NullOr(providerEvent),
});
const sameUpdate = Schema.toEquivalence(update);
const readMember = Schema.decodeUnknownOption(Schema.NonEmptyString);

function show(change: Update, previous?: typeof observation.Type): typeof observation.Type {
  const view = previous ?? { ticket: change.ticket, status: "open", member: null, questions: [] };
  switch (change.kind) {
    case "assign":
      return { ...view, member: change.member };
    case "ask":
      return {
        ...view,
        questions: [...view.questions, { question: change.question, prompt: change.prompt }],
      };
    case "close":
      return { ...view, status: "closed" };
    case "reopen":
      return { ...view, status: "open" };
  }
}

export const ledgerIssues = Program.make("ledger_issues").pipe(
  Program.inputs(Inputs, function* (message) {
    const tickets = yield* Tickets;
    if (message._tag === "reply") {
      const { ticket, question, notes } = message;
      const member = readMember((yield* Program.Step).metadata.member);
      const seen = tickets.find((item) => item.view.ticket === ticket);
      // A candidate only. The open question and current permissions are checked at acceptance.
      yield* Result.set(
        Option.isSome(member) && seen?.view.questions.some((q) => q.question === question)
          ? { event: "answer", payload: { ticket, question, notes, member: member.value } }
          : null,
      );
      return;
    }
    const { update } = message;
    const fail = (why: string) => Result.set({ event: "failed", payload: { update, why } });
    const saved = yield* ReadChange(update.id);
    if (!saved) return yield* fail("missing source change");
    if (!sameUpdate(saved.change, update)) return yield* fail("different source change");
    const previous = tickets.find((entry) => entry.view.ticket === update.ticket);
    const last = previous?.latest.revision ?? 0;
    if (saved.revision < last) return yield* fail("superseded");
    if (saved.revision > last + 1) return yield* fail("missing change");
    if (previous && saved.revision === last) {
      if (!sameUpdate(previous.latest.change, update)) return yield* fail("conflicting revision");
    } else {
      const view = show(saved.change, previous?.view);
      yield* Tickets.set([...tickets.filter((item) => item !== previous), { latest: saved, view }]);
    }
    yield* Result.set({ event: "synced", payload: { update, receipt: { id: saved.change.id } } });
  }),
  Program.outputs(Output, function* () {
    return { view: (yield* Tickets).map((entry) => entry.view), event: yield* Result };
  }),
);
