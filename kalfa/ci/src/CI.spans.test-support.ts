// What the span laws share (S1 in `CI.spans.test.ts` and S3 in `CI.spans-catchup.test.ts`): what an attribute value may be, and the keys each span of CI's
// calls and host steps may hold.
import { Schema } from "effect";

/** An attribute value that is one text or one finite number: no list and no body. A span number is a count or a time, so NaN or Infinity there is a bug too. */
export const isScalar = Schema.is(Schema.Union([Schema.String, Schema.Finite]));

/** What a span of CI's may hold, by its name: the keys it always has, and the ones it may have. */
export const SPAN_KEYS: Readonly<
  Record<string, { readonly always: ReadonlyArray<string>; readonly may: ReadonlyArray<string> }>
> = {
  "ci.request": {
    always: ["vcs.ref.head.revision", "kalfa.ci.request", "kalfa.ci.class"],
    may: ["cicd.pipeline.run.id"],
  },
  "ci.get": {
    always: [],
    may: ["cicd.pipeline.run.id", "cicd.pipeline.run.state", "cicd.pipeline.result"],
  },
  "ci.seat": {
    always: [
      "cicd.pipeline.run.id",
      "vcs.ref.head.revision",
      "kalfa.ci.class",
      "kalfa.ci.expected_revision",
    ],
    may: [],
  },
  "ci.holds": { always: ["vcs.ref.head.revision"], may: [] },
  "ci.start": { always: ["cicd.pipeline.run.id", "vcs.ref.head.revision"], may: [] },
  "ci.catchUp": {
    always: ["kalfa.ci.facts", "kalfa.ci.started", "kalfa.ci.listed"],
    may: ["kalfa.ci.since"],
  },
};
