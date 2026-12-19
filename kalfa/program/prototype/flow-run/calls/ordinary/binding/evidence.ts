import { Schema as S } from "effect";

// Shared checked values in the experiment. An actor name and a field named
// receipt are not independent evidence of provenance or of an outside change.
const text = S.NonEmptyString;
const ticket = S.Int.check(S.isGreaterThan(0));
const common = { id: text, ticket };
export const update = S.Union([
  S.Struct({ ...common, kind: S.Literal("assign"), member: text }),
  S.Struct({ ...common, kind: S.Literal("ask"), question: text, prompt: text }),
  S.Struct({ ...common, kind: S.Literal("close") }),
  S.Struct({ ...common, kind: S.Literal("reopen") }),
]);
const strict = { onExcessProperty: "error" } as const;
export type Update = typeof update.Type;
export const readUpdate = S.decodeUnknownSync(update, strict);
export const answer = S.Struct({ ticket, question: text, member: text, notes: text });
export const readAnswer = S.decodeUnknownSync(answer, strict);
const synced = {
  event: S.Literal("synced"),
  payload: S.Struct({ update, receipt: S.Struct({ id: text }) }),
};
const failed = {
  event: S.Literal("failed"),
  payload: S.Struct({ update, why: text }),
};
const candidate = { event: S.Literal("answer"), payload: answer };
export const providerEvent = S.Union([S.Struct(synced), S.Struct(failed), S.Struct(candidate)]);
const occurrence = { id: text, sequence: S.Int.check(S.isGreaterThan(0)) };
export const readOccurrence = S.decodeUnknownSync(
  S.Union([
    S.Struct({ ...occurrence, ...synced }),
    S.Struct({ ...occurrence, ...failed }),
    S.Struct({ ...occurrence, ...candidate }),
  ]),
  strict,
);

export const observation = S.Struct({
  ticket,
  status: S.Literals(["open", "closed"]),
  member: S.NullOr(text),
  questions: S.Array(S.Struct({ question: text, prompt: text })),
});
const readObservation = S.decodeUnknownSync(observation, strict);

export type Evidence =
  | { readonly kind: "observed"; readonly record: { readonly id: string; readonly observed: true } }
  | { readonly kind: "different"; readonly update: Update }
  | { readonly kind: "unknown"; readonly update: Update };

// This sample reader establishes only whether a checked observation agrees
// at read time. It cannot show which writer caused the external state.
export function compare(update: Update, read: (ticket: number) => unknown): Evidence {
  let view: typeof observation.Type;
  try {
    view = readObservation(read(update.ticket));
  } catch {
    return { kind: "unknown", update };
  }
  if (view.ticket !== update.ticket) return { kind: "unknown", update };
  const matches = (): boolean => {
    switch (update.kind) {
      case "assign":
        return view.member === update.member;
      case "ask":
        return view.questions.some(
          (q) => q.question === update.question && q.prompt === update.prompt,
        );
      case "close":
        return view.status === "closed";
      case "reopen":
        return view.status === "open";
    }
    const impossible: never = update;
    return impossible;
  };
  if (!matches()) return { kind: "different", update };
  return { kind: "observed", record: { id: update.id, observed: true } };
}

// Fail the TypeScript check if an unresolved outcome ever gains a record
// that a caller could pass straight to the log.
type Unresolved = Exclude<Evidence, { kind: "observed" }>;
type MustBeNever<T extends never> = T;
export type NoRecordForUnresolved = MustBeNever<Extract<Unresolved, { record: unknown }>>;
