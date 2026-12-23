// The laws of what fills an agent's session, with real git on real folders: each home gets its own commit, and a stop at any step costs nothing.
import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect } from "effect";
import * as Digest from "effect/crypto/Digest";

import { really, TWO, world } from "./EditsReal.test-support.ts";

const LONG = 300_000;

// Plant: find the commit by the job's name and the agent alone.
it.live(
  "E12 each home holds the commit its own session was asked for with, also when a job of the same name has the same agent in another room, after a new summon or in another role, and a session nobody asked for is not filled",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const origin = on.originOf("same");
        const { work } = origin;
        const start = Process.Id.make("00000000-0000-4000-8000-0000000000cc");
        const sessions = [
          [origin, on.base],
          [{ ...origin, work: { ...work, room: "other" } }, on.elsewhere],
          [{ ...origin, start }, on.elsewhere],
          [{ ...origin, start, work: { ...work, role: "reviewer" } }, on.base],
        ] as const;
        for (const [session, commit] of sessions) yield* on.saveSession(session, commit);
        for (const [session] of sessions) yield* on.fill(session);
        for (const [session, commit] of sessions) {
          const holds = yield* on.inside(
            session,
            "git rev-parse HEAD; ls else.txt 2>/dev/null || :",
          );
          expect(holds, JSON.stringify(session)).toBe(
            commit + "\n" + (commit === on.elsewhere ? "else.txt\n" : ""),
          );
          expect(yield* on.inside(session, "git status --porcelain")).toBe("");
        }
        const nobody = { ...origin, work: { ...work, role: "planner" } };
        expect(yield* Effect.flip(on.fill(nobody))).toMatchObject({ _tag: "NoSession" });
      }),
    ),
  LONG,
);

it.live(
  "E13 a session that only answers mentions gets an empty folder and nothing of our repository",
  () =>
    really(
      Effect.gen(function* () {
        const on = yield* world;
        const origin = on.originOf("mention");
        yield* on.files
          .mentioned("00000000-0000-4000-8000-000000000061", origin)
          .pipe(Effect.provideService(Ledger, on.ledger), Effect.provide(Digest.layerWebCrypto));
        // A start that was cut fills it again.
        for (let i = 0; i < 2; i++) yield* on.fill(origin);
        expect(yield* on.inside(origin, 'ls -A; ls -A "$HOME"')).toBe("scratch\ntree\n");
      }),
    ),
  LONG,
);

/** All that a turn starts from: the commit, each file with its mode, the settings, and that nothing is changed or older. */
const FILLED = `
git rev-parse HEAD
git symbolic-ref HEAD
git rev-list --count HEAD
git status --porcelain --ignored
git config --list --local | sort
find . -path ./.git -prune -o -printf '%P %m %l\\n' | sort
find . -type f -path './.git/*' ! -name index ! -name '*.pack' ! -name '*.idx' ! -name '*.rev' | sort
cat "$HOME/.gitconfig"
`;
// Plants: make the folder with `mkdir` alone; refuse to write the file with the name over one that is there.
it.live(
  "E7 stopped before or after any step that fills a session and started again, the builder starts from the same worktree and one turn is paid for",
  () =>
    really(
      Effect.gen(function* () {
        /** One write that is stopped at its `at`th call, and what the builder then found. */
        const seen = (at?: number, when: "before" | "after" = "after") =>
          Effect.gen(function* () {
            const on = yield* world;
            const { step, owner } = yield* on.job(20);
            on.turn.turn = `{ ${FILLED} } > ../filled; ${TWO}`;
            const life = Effect.gen(function* () {
              const ask = yield* on.open();
              return yield* yield* ask({ kind: "write", id: "w1", by: step, data: on.data });
            }).pipe(Effect.scoped);
            if (at === undefined) on.goOn();
            else {
              const hit = yield* on.stopAt(at + 1, when);
              yield* Effect.raceFirst(Effect.asVoid(life), hit);
              expect(on.paid).toEqual([]);
              on.goOn();
            }
            expect(yield* life).toMatchObject({ _tag: "edited" });
            expect(on.paid).toHaveLength(1);
            expect((yield* on.rows).map(({ _tag }) => _tag)).toEqual([
              "asked",
              "taken",
              "accepted",
            ]);
            expect(on.answers).toHaveLength(1);
            return { calls: [...on.calls], filled: yield* on.inside(owner.id, "cat ../filled") };
          }).pipe(Effect.scoped);
        const whole = yield* seen();
        const fills = whole.calls.flatMap((call, at) => (call === "fill" ? [at] : []));
        expect(fills).toHaveLength(4);
        for (const at of fills)
          for (const when of ["before", "after"] as const)
            expect((yield* seen(at, when)).filled, `${when} ${at}`).toBe(whole.filled);
      }),
    ),
  LONG,
);
