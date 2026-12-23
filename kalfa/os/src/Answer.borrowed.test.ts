// What a question of a script shows, and what waits behind it, when the script works with a process that it did not start.
import { expect, it } from "@effect/vitest";
import { Process, Program } from "@kalfa/program";
import { Arbitrary, Effect, Schema } from "effect";

import { answers, asks, type Cost, costs } from "./Answer.test-support.ts";
import { native, version } from "./Pack.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const commit = Schema.Struct({ commit: Schema.String });
const notes = Schema.Struct({ notes: Schema.String });
const none = Schema.Struct({});
/** A program with a paid input, and one that only makes it say a word. */
const boardOf = (name: string, at: number, go: string) => {
  const declaration = Program.make(name, {
    args: {},
    inputs: {
      go: commit.annotate({ actions: ["turn"], description: go }),
      note: commit.annotate({ actions: ["note"], description: "Write to a file." }),
      say: notes.annotate({ actions: [] }),
      end: none.annotate({ actions: [] }),
    },
    events: { paid: commit, said: notes },
    outputs: {},
    startup: { actions: [] },
    needs: [],
  });
  const implementation = Program.implement(declaration, {
    inputs: {
      go: (data) => Program.emit(declaration, "paid", data),
      note: () => Effect.void,
      say: (data) => Program.emit(declaration, "said", data),
      end: () => Process.finish,
    },
  });
  return native(name, { declaration, implementation }, version(at));
};
const board = boardOf("board", 12, "Start a paid turn.");
/** Another program that takes and says the same. */
const second = boardOf("second", 13, "Start a turn on another machine.");
/** A script that others borrow. It has a paid step, and says what that one says. */
const box = `from . use board
inputs go deep.go
board as deep
@deep: paid -> paid
@deep: said -> said`;
/** Another script that hears the same process. */
const other = `from . use build, deliver
use @provider
inputs end last.end
deliver as theirs
build as last
@provider: paid -> @theirs.ready
@theirs: landed -> landed
@last: pushed -> pushed
@last: ended -> gone!
outputs gone {}`;
/** A step that a script can tell a word: nothing it does with it needs a person. */
const quiet = `
board as quiet
@quiet: said -> heard
@quiet: paid -> stuck`;
/** One that starts nothing with what it hears. */
const writes = (limit = "") => `from . use build, board
use @provider
inputs end last.end
build as last${quiet}
@provider: paid -> @quiet.say { notes: commit }${limit}
@last: pushed -> pushed
@last: ended -> gone!
outputs gone {}`;
const using = (text: string) =>
  text.replace(
    "use build, verify, deliver",
    "use build, verify, deliver, board, box, other, writes\nuse @provider",
  );
/** What an answer leads to goes to the borrowed process, and its word comes back. */
const sends = using(asks)
  .replace("@builder: pushed -> @deliver.ready", "@builder: pushed -> @provider.go")
  .concat("\n@provider: paid -> @deliver.ready\n@provider: ended -> alone");
/** What the borrowed process says goes to the input that waits. */
const hears = (line = "@provider: said -> @builder.fix { notes: notes }") =>
  using(asks).concat("\n" + line);
const pick = <const A extends readonly unknown[]>(all: A) =>
  Arbitrary.schema(Schema.Literals(all.map((_, i) => i))).pipe(
    Arbitrary.map((i) => all[i] as A[number]),
  );
const fix = '@t7 fix --notes "rename the flag"';
const hidden = "You can't answer this. It can do something you may not see.";
const ada20: Cost = { payer: "ada", amount: 20 };
const times = { ...depth, timeout: 120_000 };

// Plants: end the walk at a borrowed process; or hear its word in the script of the question alone.
it.effect.prop(
  "Q5 the question also names what its answer reaches through a borrowed process, wherever its word is heard, and asks again when a listener comes or goes",
  { ...draws, provider: pick(["board", "box", "service"]) },
  ({ provider, ...draw }) =>
    Effect.gen(function* () {
      const book = costs(ada20);
      const absent: { program?: string } = {};
      const program = provider === "box" ? "box" : "board";
      const f = yield* answers(draw, {
        absent,
        files: { land: sends, box, other, writes: writes() },
        extra: [board],
        authority: book.authority,
        lend: {
          provider: { program, ...(provider === "service" ? { room: "there" } : {}) },
        },
      });
      const { ada, to } = f;
      const paid = provider === "box" ? "deep" : "provider";
      const own = [
        "ada pays · $20",
        "builder may push a commit.",
        paid + " may start a paid turn.",
        "deliver may queue this commit for merge.",
      ];
      yield* f.report(to, 1, "failed", "c4");
      const alone = yield* ada.question(fix);
      expect(alone.details.slice(3)).toEqual(own);
      const again = Effect.fnUntraced(function* (before: { id: string }, details: string[]) {
        const reply = yield* ada.answer(fix, before.id);
        const shown = yield* ada.question(fix);
        expect(reply).toEqual({ _tag: "confirmationRequired", question: shown });
        expect(shown.id).not.toBe(before.id);
        expect(shown.details.slice(3).toSorted()).toEqual(details.toSorted());
        return shown;
      });
      const given = " with { provider: @my_provider }";
      yield* f.begin("other", "beside", { given });
      yield* f.quiet;
      const both = yield* again(alone, [...own, "theirs may queue this commit for merge."]);
      absent.program = "/packs/sample/other";
      expect((yield* ada.question(fix)).details.slice(3)).toEqual([
        "The version of beside this job uses is not installed, so @t7 fix cannot be answered.",
      ]);
      delete absent.program;
      // Two listeners have a step of that name, so each is named by the way to it.
      yield* f.begin("other", "third", { given });
      yield* f.quiet;
      const twice = ["@beside", "@third"].map(
        (job) => job + " theirs may queue this commit for merge.",
      );
      let last = yield* again(both, [...own, ...twice]);
      const { line, end } = yield* f.beside("board");
      if (provider !== "service") {
        // The room of that process hears it too.
        yield* line("board as wired");
        yield* line("@my_provider: paid -> @wired.note");
        last = yield* again(last, [...last.details.slice(3), "wired may write to a file."]);
        yield* end("wired");
        last = yield* again(last, [...own, ...twice]);
      }
      yield* end("third");
      yield* end("beside");
      last = yield* again(last, own);
      // One more that hears the word and starts nothing with it changes no word, and is asked about all the same.
      yield* f.begin("writes", "writer", { given });
      yield* f.quiet;
      last = yield* again(last, own);
      // It needs a price and a version like any other step.
      book.set(undefined);
      expect((yield* ada.question(fix)).details.slice(3)).toEqual([
        "The payer and cost are not available yet, so @t7 fix cannot be answered.",
      ]);
      book.set(ada20);
      absent.program = "/packs/sample/board";
      expect((yield* ada.question(fix)).details.slice(3)).toEqual([
        `The version of ${paid} this job uses is not installed, so @t7 fix cannot be answered.`,
      ]);
      delete absent.program;
      if (provider !== "box") {
        // A process that is over takes nothing more, and says nothing more.
        const lent = f.lent("provider");
        const message = { _tag: "end", data: {} };
        expect((yield* ada.submit(lent, "over", message))._tag).toBe("accepted");
        yield* f.settle(f.released(lent), Boolean, "the end of the provider");
        yield* f.quiet;
        last = yield* again(last, ["builder may push a commit."]);
      }
      expect((yield* ada.answer(fix, last.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
    }).pipe(Effect.scoped),
  times,
);

// Plants: do not ask for the room of who listens; or show what a word never starts, since its sender may not use the listener's room.
it.effect.prop(
  "Q10 another script that hears the borrowed process counts only where the person who answers may use its room, and blocks the answer when they may not read that",
  { ...draws, starts: Arbitrary.schema(Schema.Boolean), last: Arbitrary.schema(Schema.Boolean) },
  ({ starts, last, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: {
          land: sends,
          box,
          other,
          writes: writes(" max 2 then -> @quiet.say { notes: commit }"),
        },
        extra: [board],
        authority: costs(ada20).authority,
        lend: { provider: { program: "board", room: "there" } },
      });
      const { ada, noor, to } = f;
      for (const relation of ["reader", "user"]) yield* f.grant("there", relation);
      yield* f.add("public", "vault", "vault", "own");
      yield* f.setup("vault");
      yield* f.report(to, 1, "failed", "c4");
      const before = yield* noor.question(fix);
      expect(before.details).toContain("provider may start a paid turn.");
      const given = " with { provider: @my_provider }";
      yield* f.begin(starts ? "other" : "writes", "far", { given, room: "vault" });
      yield* f.quiet;
      const theirs = starts
        ? "theirs may queue this commit for merge."
        : "After provider paid: up to 2 more tries without asking.";
      expect((yield* ada.question(fix)).details).toContain(theirs);
      // Without use there her answer starts nothing there, so it reads as if that script were not there.
      expect((yield* noor.question(fix)).details).toEqual(before.details);
      yield* f.grant("vault", "user");
      const blocked = yield* noor.question(fix);
      expect(blocked.details).toEqual([hidden]);
      expect((yield* noor.answer(fix, blocked.id))._tag).toBe("confirmationRequired");
      yield* f.grant("vault", "reader");
      expect((yield* noor.question(fix)).details).toContain(theirs);
      if (last) yield* f.grant("vault", "user", f.them, "Delete");
      const shown = yield* noor.question(fix);
      expect(shown.details.includes(theirs)).toBe(!last);
      expect((yield* noor.answer(fix, shown.id))._tag).toBe("accepted");
    }).pipe(Effect.scoped),
  times,
);

/** One whose line only another borrowed process fills again. */
const refills = `from . use build, board
use @provider
use @second
inputs end last.end
build as last${quiet}
@provider: paid -> @quiet.say { notes: commit } max 2 per @second: said then -> @quiet.say { notes: commit }
@second: said -> @quiet.say { notes: notes }
@last: pushed -> pushed
@last: ended -> gone!
outputs gone {}`;
// Plant: read the room of the line alone, and not the one of the step whose word fills it.
it.effect.prop(
  "Q10 a line that a borrowed process fills again shows its word only to a person who may read that process, also when the line is another script's",
  {
    ...draws,
    reads: Arbitrary.schema(Schema.Boolean),
    own: Arbitrary.schema(Schema.Boolean),
  },
  ({ reads, own, ...draw }) =>
    Effect.gen(function* () {
      const cap = " max 2 per @second: said then -> stuck";
      const land = own
        ? using(asks)
            .replace("use @provider", "use @second")
            .replace("-> @deliver.ready", "-> @deliver.ready" + cap) +
          quiet.replace("-> stuck", "-> spent") +
          "\n@second: said -> @quiet.say { notes: notes }"
        : sends.replace(", writes", ", writes, refills");
      const f = yield* answers(draw, {
        files: { land, box, other, writes: writes(), refills },
        extra: [board],
        authority: costs(ada20).authority,
        lend: { provider: { program: "board" }, second: { program: "board", room: "there" } },
      });
      const { noor, to } = f;
      yield* f.grant("there", "user");
      if (reads) yield* f.grant("there", "reader");
      if (!own)
        yield* f.begin("refills", "far", {
          given: " with { provider: @my_provider, second: @my_second }",
        });
      yield* f.quiet;
      yield* f.report(to, 1, "failed", "c4");
      const { details } = yield* noor.question(fix);
      const heard = own ? "builder pushed" : "provider paid";
      if (!reads) expect(details).toEqual([hidden]);
      else
        expect(details.at(-1)).toBe(
          `After ${heard}: up to 2 more tries without asking, and 2 again after each @second: said.`,
        );
    }).pipe(Effect.scoped),
  times,
);

// Plants: take it as the answer; or put the script's own person in front.
it.effect.prop(
  "Q3 a word of a borrowed process that comes to a waiting input is held behind the answer with its own senders, and never is the answer",
  { ...draws, service: Arbitrary.schema(Schema.Boolean) },
  ({ service, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: { land: hears(), box, other, writes: writes() },
        extra: [board],
        lend: { provider: { program: "board", ...(service ? { room: "there" } : {}) } },
      });
      const { ada, noor, to } = f;
      if (service) for (const relation of ["reader", "user"]) yield* f.grant("there", relation);
      yield* f.report(to, 1, "failed", "c4");
      const { id } = yield* ada.question(fix);
      for (const [by, text] of [
        [noor, "first"],
        [ada, "second"],
      ] as const) {
        const message = { _tag: "say", data: { notes: text } };
        expect((yield* by.submit(f.lent("provider"), text, message))._tag).toBe("accepted");
        yield* f.quiet;
      }
      const { held = [], questions } = yield* f.latest(to);
      expect(questions).toHaveLength(1);
      expect(held.map(({ metadata }) => (metadata as { origin?: unknown }).origin)).toEqual([
        { by: "line", words: "provider said" },
        { by: "line", words: "provider said" },
      ]);
      expect(yield* f.inbox(to)).toEqual([]);
      expect((yield* ada.answer(fix, id))._tag).toBe("confirmationRequired");
      const shown = yield* ada.question(fix);
      expect(shown.details.at(-1)).toBe(
        "Then builder also gets 2 held messages: provider said, provider said.",
      );
      expect((yield* noor.answer(fix, shown.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(yield* f.inbox(to)).toEqual([
        [f.member, "rename the flag"],
        [f.member, "first"],
        [f.owner, "second"],
      ]);
      expect(yield* f.rows).toHaveLength(1);
    }).pipe(Effect.scoped),
  times,
);

// Plants: go on without the provider; or send what is held as the script's own person.
it.effect.prop(
  "Q3 what a borrowed process said before it was lost, or before its sender lost the right, never goes out behind an answer that cannot carry it",
  draws,
  Effect.fnUntraced(function* (draw) {
    for (const lost of ["provider", "right"]) {
      const f = yield* answers(draw, {
        home: true,
        files: { land: hears(), box, other, writes: writes() },
        extra: [board],
        lend: { provider: { program: "board" } },
      });
      const { ada, noor, to } = f;
      for (const relation of ["reader", "user"]) yield* f.grant("person", relation);
      yield* f.report(to, 1, "failed", "c4");
      const say = { _tag: "say", data: { notes: "early" } };
      expect((yield* noor.submit(f.lent("provider"), "early", say))._tag).toBe("accepted");
      yield* f.quiet;
      expect((yield* f.latest(to)).held).toHaveLength(1);
      const { id } = yield* ada.question(fix);
      if (lost === "provider") {
        const end = { _tag: "end", data: {} };
        const { name } = yield* f.child(to, 0);
        expect((yield* ada.submit(f.lent("provider"), "end", end))._tag).toBe("accepted");
        yield* f.settle(f.released(to), Boolean, "the end of the script");
        expect(yield* ada.answer(fix, id)).toMatchObject({
          fault: { explanation: "@t7 ended. Your notes weren't sent." },
        });
        yield* f.quiet;
        expect(yield* f.mail(name)).toEqual([]);
        expect(yield* f.rows).toEqual([]);
        expect((yield* noor.told).filter((text) => !text.endsWith(" was answered."))).toEqual([]);
        continue;
      }
      yield* f.grant("person", "user", f.them, "Delete");
      const shown = yield* ada.question(fix);
      expect((yield* ada.answer(fix, shown.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(yield* f.inbox(to)).toEqual([[f.owner, "rename the flag"]]);
      expect((yield* f.latest(to)).held ?? []).toEqual([]);
      expect(yield* f.released(to)).toBe(false);
    }
  }, Effect.scoped),
  times,
);

/** A script that others borrow, with a question of its own. */
const inner = `from . use build, verify
inputs fix b.fix
       report c.report
build as b
verify as c
@b: pushed -> pushed
@c: failed -> ? -> @b.fix
@c: changes -> changed
@c: landed -> seen`;
// Plant: save what a script sends to another's process without its mark.
it.effect.prop(
  "Q3 a script's line to a borrowed script that waits at that input is held there, and the person who answers that one is told of it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: {
          land: using(asks)
            .replace("box, other, writes", "inner")
            .replace(
              "@checks: changes -> changed",
              "@checks: changes -> @provider.fix { notes: notes }",
            ),
          inner,
        },
        extra: [board],
        lend: { provider: { program: "inner" } },
      });
      const { ada, noor, to } = f;
      const lent = f.lent("provider");
      yield* f.report(lent, 1, "failed", "c4");
      yield* f.report(to, 1, "changes", "c5", "early", noor);
      yield* f.quiet;
      const state = yield* f.latest(lent);
      expect(state.questions).toHaveLength(1);
      expect(state.held).toHaveLength(1);
      expect(yield* f.inbox(lent)).toEqual([]);
      const line = '@my_provider fix --notes "use the new one"';
      const shown = yield* ada.question(line);
      expect(shown.details.at(-1)).toBe("Then b also gets 1 held message: checks changes.");
      expect((yield* ada.answer(line, shown.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(yield* f.inbox(lent)).toEqual([
        [f.owner, "use the new one"],
        [f.member, "early"],
      ]);
      // Nobody typed that line, so nobody waits to hear of it.
      expect((yield* noor.told).filter((text) => !text.endsWith(" was answered."))).toEqual([]);
    }).pipe(Effect.scoped),
  times,
);

// Plant: look for who asked among the script's own steps alone.
it.effect.prop(
  "Q2 a question that a borrowed process asks names it as the asker, by its name in the script",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* answers(draw, {
        files: {
          land: hears("@provider: said -> ? -> @builder.fix"),
          box,
          other,
          writes: writes(),
        },
        extra: [board],
        lend: { provider: { program: "board", room: "there" } },
      });
      const { ada, noor, to } = f;
      const say = { _tag: "say", data: { notes: "early" } };
      expect((yield* ada.submit(f.lent("provider"), "early", say))._tag).toBe("accepted");
      yield* f.quiet;
      expect((yield* noor.question(fix)).details).toEqual([hidden]);
      const shown = yield* ada.question(fix);
      expect(shown.details[1]).toBe(`Job ${to.id.slice(0, 8)} · asked by provider, said`);
      expect((yield* ada.answer(fix, shown.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(yield* f.inbox(to)).toEqual([[f.owner, "rename the flag"]]);
    }).pipe(Effect.scoped),
  times,
);

// Plants: leave out the lines on a role that had no program when the script was loaded; or read those of the job's own programs alone, so that no
// question is left while one of them is away.
it.effect.prop(
  "Q2 a question on a line of a role that had no program when the script was loaded is shown with who asked, stays while the program behind that role is away and when the host opens again, and is answered once",
  { ...draws, capped: Arbitrary.schema(Schema.Boolean), away: Arbitrary.schema(Schema.Boolean) },
  ({ capped, away, ...draw }) =>
    Effect.gen(function* () {
      const absent: { program?: string } = {};
      const first =
        "@provider: said -> @builder.fix { notes: notes } max 1 then -> ? -> @builder.fix";
      const f = yield* answers(draw, {
        absent,
        files: {
          land: hears(capped ? first : "@provider: said -> ? -> @builder.fix"),
          box,
          other,
          writes: writes(),
        },
        extra: [board],
        lend: { provider: { program: "board" } },
      });
      const { ada, to } = f;
      const say = Effect.fnUntraced(function* (text: string) {
        const message = { _tag: "say", data: { notes: text } };
        expect((yield* ada.submit(f.lent("provider"), text, message))._tag).toBe("accepted");
        yield* f.quiet;
      });
      if (capped) yield* say("goes on");
      yield* say("asks");
      const sent = capped ? [[f.owner, "goes on"]] : [];
      const shown = yield* ada.question(fix);
      expect(shown.details[1]).toBe(`Job ${to.id.slice(0, 8)} · asked by provider, said`);
      if (away) absent.program = "/packs/sample/board";
      expect(yield* ada.question(fix)).toEqual(shown);
      yield* f.reopen;
      expect(yield* ada.question(fix)).toEqual(shown);
      delete absent.program;
      expect(yield* ada.question(fix)).toEqual(shown);
      expect(yield* f.inbox(to)).toEqual(sent);
      expect((yield* ada.answer(fix, shown.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(yield* f.inbox(to)).toEqual([...sent, [f.owner, "rename the flag"]]);
      expect(yield* f.latest(to)).toMatchObject({ questions: [] });
      expect((yield* ada.answer(fix, shown.id))._tag).toBe("refused");
    }).pipe(Effect.scoped),
  times,
);

// Plants: name what a borrowed process can do by the program that the script was loaded with; or read no question of a job while a program it was
// given is away.
it.effect.prop(
  "Q5 a question of a job that was given another program than its project names says what that one does, waits while that one is away, and its answer goes on through it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const absent: { program?: string } = {};
      const f = yield* answers(draw, {
        absent,
        files: {
          land: sends.replace("board, box", "board, second, box"),
          box,
          other,
          writes: writes(),
        },
        extra: [board, second],
        authority: costs(ada20).authority,
        lend: { provider: { program: "board" }, other: { program: "second" } },
      });
      const { ada } = f;
      const own = yield* f.begin("land", "t8", { given: " with { provider: @my_other }" });
      const line = '@t8 fix --notes "rename the flag"';
      yield* f.report(own, 1, "failed", "c4");
      const asked = yield* ada.question(line);
      expect(asked.details.slice(3)).toEqual([
        "ada pays · $20",
        "builder may push a commit.",
        "provider may start a turn on another machine.",
        "deliver may queue this commit for merge.",
      ]);
      // While that program is away the question stays, says so, and nothing is sent.
      const rows = f.ledger.transaction((tx) => tx.head("os/sends").position);
      yield* f.quiet;
      const before = yield* rows;
      absent.program = "/packs/sample/second";
      const why =
        "The version of provider this job uses is not installed, so @t8 fix cannot be answered.";
      const away = yield* ada.question(line);
      expect(away.details.slice(3)).toEqual([why]);
      for (const id of [asked.id, away.id])
        expect((yield* ada.answer(line, id))._tag).toBe("confirmationRequired");
      yield* f.quiet;
      expect([yield* rows, f.calls, (yield* f.rows).length]).toEqual([before, [], 0]);
      delete absent.program;
      expect((yield* ada.answer(line, asked.id))._tag).toBe("accepted");
      yield* f.quiet;
      expect(f.calls).toEqual(["rename the flag"]);
      expect(yield* f.latest(own)).toMatchObject({ questions: [] });
      // The job on the program that its project names asks for itself.
      yield* f.report(f.to, 1, "failed", "c4");
      expect((yield* ada.question(fix)).details).toContain("provider may start a paid turn.");
    }).pipe(Effect.scoped),
  times,
);
