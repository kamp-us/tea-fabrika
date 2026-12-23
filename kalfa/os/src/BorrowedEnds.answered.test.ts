// The same ends with a person between them: the line goes on only with what a person types as the answer to a question that waits.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect, Schema } from "effect";

import { answers } from "./Answer.test-support.ts";
import {
  type Holder,
  holders,
  kinds,
  type Other,
  texts,
  worlds,
} from "./BorrowedEnds.test-support.ts";
import { native, version } from "./Pack.test-support.ts";
import { published, stream } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";

const word = Schema.Struct({ update: Schema.Int });
/** Says each word it is told. */
const echo = (() => {
  const declaration = Program.make("echo", {
    args: {},
    inputs: { synced: word.annotate({ actions: [] }) },
    events: { synced: word },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: { synced: (data) => Program.emit(declaration, "synced", data) },
  });
  return native("echo", { declaration, implementation }, version(14));
})();
const scripts = {
  ...texts(". use echo", "synced", "synced"),
  asks: `from . use echo
use @x
use @y
inputs go r.synced
echo as r
@x: synced -> ? -> @r.synced
@x: ended -> gone
@r: synced -> @y.synced`,
  // It lets the prompt know them all.
  all: "from . use echo, one, two, borrows, asks\nuse @provider\nuse @x\nuse @y\ninputs go r.synced\necho as r\n@r: synced -> said",
};

type Which =
  | "the first end"
  | "the other end"
  | "what is behind the first end"
  | "the script that asks";
type Change = "nothing" | `${Which} is over ${"before it starts" | "while it waits"}`;
interface Row {
  readonly other: Other;
  readonly back: boolean;
  readonly change: Change;
}
/**
 * Left out, since nobody can write them: a line to or from a step inside a script; an end that has nothing behind it, with a change there; a
 * line back from an end that is the first end itself, or behind it; and a script that asks and is over before it starts.
 */
const rowsOf = (from: Holder): readonly Row[] => {
  const behind = from === "lent" || from === "deep";
  const bottom: readonly Other[] = [
    ...(behind ? (["what is behind it"] as const) : []),
    ...(from === "deep" ? (["the process at the bottom"] as const) : []),
  ];
  const which = [
    "the first end",
    "the other end",
    ...(behind ? (["what is behind the first end"] as const) : []),
  ] as const;
  return [
    ...kinds.flatMap((other) =>
      [false, true].map((back) => ({ other, back, change: "nothing" }) as const),
    ),
    ...(["itself", ...bottom] as const).map(
      (other) => ({ other, back: false, change: "nothing" }) as const,
    ),
    ...(["process", "deep", ...bottom] as const).flatMap((other) =>
      [
        "the script that asks is over while it waits" as const,
        ...which.flatMap(
          (one) => [`${one} is over before it starts`, `${one} is over while it waits`] as const,
        ),
      ].map((change) => ({ other, back: false, change }) as const),
    ),
  ];
};

type Lab = Effect.Success<ReturnType<typeof answers>>;
type To = Lab["to"];
interface End {
  readonly to: To;
  readonly name: string;
  readonly behind?: End;
}
const table = Effect.fnUntraced(function* (
  draw: Parameters<typeof answers>[0],
  from: Holder,
  rows: readonly Row[],
) {
  const f = yield* answers(draw, {
    start: "all",
    files: scripts,
    extra: [echo],
    lend: Object.fromEntries(["provider", "x", "y"].map((role) => [role, { program: "echo" }])),
  });
  const { ada, noor } = f;
  let count = 0;
  const name = (what: string) => {
    const n = count++;
    const letters = "abcdefghijklmnopqrstuvwxyz";
    return what + letters[Math.floor(n / 26)] + letters[n % 26];
  };
  const make = (kind: Holder): Effect.Effect<End, unknown, never> =>
    Effect.gen(function* () {
      const as = name(kind);
      if (kind !== "lent" && kind !== "deep")
        return { to: yield* f.begin(kind === "process" ? "echo" : kind, as), name: as };
      const behind = yield* make(kind === "lent" ? "process" : "lent");
      const given = ` with { provider: @${behind.name} }`;
      const to = yield* f.begin("borrows", as, { given });
      yield* f.child(to, 0);
      return { to, name: as, behind };
    }) as never;
  const heard = (to: To, update: number) =>
    Effect.map(
      read(f.ledger, stream(to)),
      (all) =>
        published(all).filter(({ body }) => {
          const text = JSON.stringify(body);
          return text.includes(`"name":"synced"`) && text.includes(`"update":${update}}`);
        }).length,
    );
  const stop = Effect.fnUntraced(function* (end: End) {
    expect((yield* ada.exec(`stop @${end.name} --yes`))._tag).toBe("ending");
    yield* f.settle(f.released(end.to), Boolean, "the end of " + end.name);
    yield* f.quiet;
  });
  let said = 0;
  const tell = Effect.fnUntraced(function* (to: To, update: number) {
    const message = { _tag: "synced", data: { update } };
    expect((yield* noor.submit(to, "tell" + said++, message))._tag).toBe("accepted");
  });
  const still = yield* make("process");
  const room = yield* f.beside("echo");
  for (const [nth, row] of rows.entries()) {
    const at = JSON.stringify(row);
    const first = yield* make(from);
    const { other: kind } = row;
    const other =
      kind === "itself"
        ? first
        : kind === "what is behind it"
          ? first.behind!
          : kind === "the process at the bottom"
            ? first.behind!.behind!
            : yield* make(kind);
    if (row.back) yield* room.line(`@${other.name}: synced -> @${first.name}.synced`);
    const over = new Set<End>();
    const change = Effect.fnUntraced(function* (when: string, asks?: End) {
      const which: Partial<Record<string, End | undefined>> = {
        [`the first end is over ${when}`]: first,
        [`the other end is over ${when}`]: other,
        [`what is behind the first end is over ${when}`]: first.behind,
        [`the script that asks is over ${when}`]: asks,
      };
      const end = which[row.change];
      if (!end) return;
      yield* stop(end);
      over.add(end);
    });
    yield* change("before it starts");
    const as = name("asks");
    const given = ` with { x: @${first.name}, y: @${other.name} }`;
    const word = draw.word + 1000 + 10 * nth;
    // A person stands between the two ends, so no way back makes a loop.
    if (over.has(first) || over.has(other)) {
      const prompt = yield* ada.prompt;
      yield* prompt.line("from /packs/sample use asks");
      expect(yield* prompt.line(`asks${given} as ${as}`), at).toMatchObject({ _tag: "refused" });
    } else {
      const asks: End = { to: yield* f.begin("asks", as, { given }), name: as };
      yield* f.child(asks.to, 0);
      yield* f.quiet;
      yield* tell(first.to, word);
      yield* f.quiet;
      // Until somebody answers, the word goes nowhere.
      if (kind !== "itself") expect(yield* heard(other.to, word), at).toBe(0);
      const line = `@${as} go --update ${word + 1}`;
      const { id } = yield* ada.question(line);
      yield* change("while it waits", asks);
      const lives = !over.has(asks) && !over.has(other);
      const early = yield* ada.answer(line, id);
      // An end that is over changes what the answer does, so its person may be asked again. The second answer stands.
      const again = over.size > 0 && early._tag === "confirmationRequired" && early.question;
      const reply = again ? yield* ada.answer(line, again.id) : early;
      expect(reply._tag, at + JSON.stringify(reply)).toBe(lives ? "accepted" : "refused");
      yield* f.quiet;
      expect(yield* heard(other.to, word + 1), at).toBe(lives ? 1 : 0);
      // An answer is taken once.
      expect(yield* ada.answer(line, id), at).not.toMatchObject({ _tag: "accepted" });
    }
    // The room takes the next line, which has nothing to do with these.
    const next = yield* make("process");
    yield* room.line(`@${still.name}: synced -> @${next.name}.synced`);
    yield* tell(still.to, word + 2);
    yield* f.quiet;
    expect(yield* heard(next.to, word + 2), at).toBe(1);
  }
});

for (const [seed, from] of kinds.entries())
  for (const { which, draw, rows } of worlds(rowsOf(from), 10 + seed))
    it.effect(
      `C16 a question for a word of ${holders[from]} is asked and takes its answer once, which goes to each other end that is there, also back to the first (${which})`,
      () => table(draw, from, rows).pipe(Effect.scoped),
      120_000,
    );
