import { Schema } from "effect";

// What the `now` tile draws (now.tsx), design D's tryout: plain data, so a shot script and later a
// program can make it with no React around.

export const Signer = Schema.Struct({
  kind: Schema.Literals(["user", "agent", "code"]),
  id: Schema.String,
});
export type Signer = typeof Signer.Type;

/** Where a row points: a ticket here, or a ticket or pull request in another repo, by its words. */
const Where = Schema.Struct({ ticket: Schema.NullOr(Schema.Finite), label: Schema.String, title: Schema.String });

export const NowRow = Schema.TaggedUnion({
  /** An ask waits on the person. The ask itself shows in one place only: the ticket. */
  turn: { key: Schema.String, what: Schema.String, by: Signer, where: Where, since: Schema.Finite },
  /** Something started and has said nothing since. `said` is the last word it gave. */
  started: {
    key: Schema.String,
    what: Schema.String,
    by: Signer,
    where: Where,
    since: Schema.Finite,
    said: Schema.String,
  },
  /** It stopped, and why is lost: "may have gone through", "reason lost". Never done, never refused. */
  unknown: {
    key: Schema.String,
    what: Schema.String,
    by: Signer,
    where: Where,
    since: Schema.Finite,
    lost: Schema.String,
  },
});
export type NowRow = typeof NowRow.Type;

const Running = Schema.Struct({
  key: Schema.String,
  what: Schema.String,
  by: Signer,
  where: Schema.String,
  since: Schema.Finite,
});
const Fact = Schema.Struct({ what: Schema.String, by: Signer, build: Schema.String, at: Schema.Finite });

export const NowShown = Schema.Struct({
  now: Schema.Finite,
  needs: Schema.Array(NowRow),
  running: Schema.Array(Running),
  last: Schema.NullOr(Fact),
  selected: Schema.NullOr(Schema.String),
});
export type NowShown = typeof NowShown.Type;

/** What the window sends: the person opened a row, so its ticket goes down the pipe. */
export type NowMsg = { readonly type: "open"; readonly key: string; readonly ticket: number | null };
