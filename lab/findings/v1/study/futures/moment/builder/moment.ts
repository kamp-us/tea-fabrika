// A handle for the moment of a decision on a shared whiteboard, and a resolver.
// The selector parts follow the W3C Web Annotation Data Model (TextQuoteSelector with exact, prefix, suffix,
// and a position selector). Everything marked BEYOND goes past that model.

export type Revision = { readonly rev: number; readonly paragraphs: ReadonlyArray<string> };
export type LogEntry = {
  readonly rev: number;
  readonly by: string;
  readonly kind: "suggestion" | "accepted" | "moved" | "answered";
  readonly quote: string;
  readonly note: string;
};
export type Input = {
  readonly revisions: ReadonlyArray<Revision>;
  readonly log: ReadonlyArray<LogEntry>;
  readonly questions: ReadonlyArray<string>;
  readonly then: ReadonlyArray<string>;
};

export type Handle = {
  // W3C-like: a quote selector. Here one paragraph is the unit, so prefix and suffix are the neighbor paragraphs.
  readonly exact: string;
  readonly prefix: string | null;
  readonly suffix: string | null;
  // W3C-like: a position selector. Here the paragraph's place in the list.
  readonly position: number;
  // W3C-like: a state. The revision the selectors were made against.
  readonly rev: number;
  // BEYOND: what happened at that moment, who did it, and which log step it was.
  readonly kind: LogEntry["kind"];
  readonly by: string;
  readonly step: number;
};

export type Strategy = "position" | "quote" | "quote+context";
export type Answer =
  | { readonly say: "here"; readonly at: number }
  | { readonly say: "absent" }
  | { readonly say: "cannot tell"; readonly candidates: ReadonlyArray<number> };

const revisionAt = (revisions: ReadonlyArray<Revision>, rev: number): Revision => {
  const found = revisions.find((r) => r.rev === rev);
  if (found === undefined) throw new Error(`no revision ${rev}`);
  return found;
};

const places = (revision: Revision, text: string): Array<number> =>
  revision.paragraphs.flatMap((p, i) => (p === text ? [i] : []));

/** One handle for each log entry. The selectors are taken at the entry's revision, or the one before if the
 * words are already gone there (an answered question is replaced in the same revision). */
export const makeHandles = (input: Input): Array<Handle> =>
  input.log.map((entry, step) => {
    const now = revisionAt(input.revisions, entry.rev);
    const source =
      places(now, entry.quote).length > 0 ? now : revisionAt(input.revisions, entry.rev - 1);
    // For a suggestion beside an old line the last match is the new one; for all others there is one match.
    const position = places(source, entry.quote).at(-1) ?? -1;
    return {
      exact: entry.quote,
      prefix: source.paragraphs[position - 1] ?? null,
      suffix: source.paragraphs[position + 1] ?? null,
      position,
      rev: entry.rev,
      kind: entry.kind,
      by: entry.by,
      step,
    };
  });

export const resolve = (handle: Handle, revision: Revision, strategy: Strategy): Answer => {
  if (strategy === "position") {
    return handle.position < revision.paragraphs.length
      ? { say: "here", at: handle.position }
      : { say: "absent" };
  }
  const found = places(revision, handle.exact);
  const first = found[0];
  if (first === undefined) return { say: "absent" };
  if (strategy === "quote" || found.length === 1) return { say: "here", at: first };
  const narrowed = found.filter(
    (i) =>
      (revision.paragraphs[i - 1] ?? null) === handle.prefix &&
      (revision.paragraphs[i + 1] ?? null) === handle.suffix,
  );
  const only = narrowed[0];
  return narrowed.length === 1 && only !== undefined
    ? { say: "here", at: only }
    : { say: "cannot tell", candidates: found };
};

/** The three later changes, built from the words in the input's `then`. */
export const laterRevisions = (input: Input): Array<Revision> => {
  const storage = "Storage: keep one file for each note.";
  const six = revisionAt(input.revisions, 6).paragraphs;
  const seven = [...six.filter((p) => p !== storage), storage];
  const eight = [...seven, "Appendix", storage];
  const nine = eight.filter((p) => p !== storage);
  return [
    { rev: 7, paragraphs: seven },
    { rev: 8, paragraphs: eight },
    { rev: 9, paragraphs: nine },
  ];
};

/** The truth, kept apart from the resolver: where the paragraph the handle is about really is. A copy under
 * "Appendix" is a copy, not the paragraph. `null` means it is not on the board. */
export const truth = (handle: Handle, revision: Revision): number | null => {
  const originals = places(revision, handle.exact).filter(
    (i) => revision.paragraphs[i - 1] !== "Appendix",
  );
  return originals[0] ?? null;
};

export type Outcome = "right" | "wrong and confident" | "honest miss";
export const judge = (answer: Answer, real: number | null): Outcome => {
  if (answer.say === "cannot tell") return "honest miss";
  if (answer.say === "absent") return real === null ? "right" : "wrong and confident";
  return answer.at === real ? "right" : "wrong and confident";
};

/** A strategy that picks the first of two matches without saying so is wrong and confident, even when lucky. */
export const judgeAt = (handle: Handle, revision: Revision, strategy: Strategy): Outcome => {
  const answer = resolve(handle, revision, strategy);
  if (strategy === "quote" && answer.say === "here" && places(revision, handle.exact).length > 1) {
    return "wrong and confident";
  }
  return judge(answer, truth(handle, revision));
};

export type Counts = Record<Outcome, number>;
export const count = (
  handles: ReadonlyArray<Handle>,
  revisions: ReadonlyArray<Revision>,
  strategy: Strategy,
): Counts => {
  const counts: Counts = { right: 0, "wrong and confident": 0, "honest miss": 0 };
  for (const handle of handles)
    for (const revision of revisions) counts[judgeAt(handle, revision, strategy)] += 1;
  return counts;
};

/** BEYOND: the three questions are answered from the handles' kind, by and rev, not from any text selector. */
export const answers = (handles: ReadonlyArray<Handle>, atRev: number) => {
  const upTo = handles.filter((h) => h.rev <= atRev);
  const accepted = (quote: string) => upTo.find((h) => h.kind === "accepted" && h.exact === quote);
  const storage = upTo.find((h) => h.kind === "accepted" && h.exact.startsWith("Storage:"));
  const undo = "Undo: keep the last 50 edits.";
  const open = upTo
    .filter((h) => h.kind === "suggestion" && accepted(h.exact) === undefined)
    .map(
      (h) =>
        `${h.exact} (suggested by ${h.by} at revision ${h.rev}, step ${h.step}, accepted by no one)`,
    );
  return {
    storageAccepted:
      storage === undefined
        ? "cannot tell"
        : `revision ${storage.rev}, by ${storage.by}, step ${storage.step}`,
    undoState: accepted(undo) === undefined ? "suggestion" : "accepted",
    open,
  };
};
