// P18 slice 2, fabrika/ (ticket 979): the follow walk's brain writes lives, restarts and downs as the brain does
// (S9, S10, S11 and S11's scenarios). Moved out of WindowMachine.follow.laws.test.ts (ticket 3368), whose describe
// title this file keeps, so Vitest runs these beside S1 to S8 instead of after them.
import { describe, expect, it } from "@effect/vitest";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";

import { ExitReason } from "../processes/ExitReason.ts";
import { loose, NAMES, opts } from "./WindowMachine.test-support.ts";
import { BRAIN_BY, follow, follows } from "./WindowMachineFollow.test-support.ts";

const crashWords = ["step", "saved_letter", "interrupted"];

// Fold each name's emitted rows, not the brain's live/exit bookkeeping.
const pairedDownPhases = (names: ReturnType<typeof follow>["names"]) => {
  const phases: Array<typeof ExitReason.cases.crashed.fields.phase.Type> = [];

  for (const [name, facts] of names) {
    let pid: unknown;
    let restartedAt = 0;
    let exit: { readonly rev: number; readonly reason: ExitReason } | undefined;
    const downed = new Set<unknown>();

    for (const f of facts) {
      if (f.by !== BRAIN_BY) {
        continue;
      }

      const body = loose(f.body);
      Match.value(f).pipe(
        Match.tag("started", () => {
          pid = body.process;
          restartedAt = 0;
          exit = undefined;
        }),
        Match.tag("restarted", () => {
          if (body.process === pid) {
            restartedAt = f.rev;
          }
        }),
        Match.tag("exited", () => {
          if (body.process === pid) {
            exit = { rev: f.rev, reason: Schema.decodeUnknownSync(ExitReason)(body.reason) };
          }
        }),
        Match.tag("down", () => {
          const said = `${name}'s down of ${String(body.process)}`;
          expect(crashWords, `${said} gives a crash word`).toContain(body.reason);
          expect(body.process, `${said} names the newest trusted life`).toBe(pid);
          expect(exit, `${said} needs a prior trusted exit`).toBeDefined();
          const ended = exit!;
          expect(ended.rev, `${said} follows its exit`).toBeLessThan(f.rev);
          expect(restartedAt, `${said} needs a trusted restart`).toBeGreaterThan(0);
          expect(restartedAt, `${said} follows a restart before the exit`).toBeLessThan(ended.rev);
          expect(downed.has(pid), `${said} must be unique`).toBe(false);
          const phase = ExitReason.matchOrElse(
            ended.reason,
            { crashed: ({ phase }) => phase },
            () => null,
          );
          expect(phase, `${said} needs a crashed exit`).not.toBeNull();
          expect(body.reason, `${said} copies its crash phase`).toBe(phase);
          downed.add(pid);
          phases.push(phase!);
        }),
        Match.orElse(() => {}),
      );
    }
  }

  return phases;
};

const isDownFact = Match.type<{ readonly _tag: string }>().pipe(
  Match.tag("down", () => true),
  Match.orElse(() => false),
);

const choice = (brain: number, aux: number, pick = 0) => ({
  brain,
  aux,
  pick,
  move: 0,
  ms: 0,
  word: "pinned",
  cut: 0,
});
const placeNext = choice(2, 1);
const endNormally = choice(0, 0);
const crashStep = choice(0, 3);
const crashSaved = choice(0, 4);
const tryDown = choice(5, 2);
const restartedLife = [endNormally, placeNext];
const endedRestartedLife = [...restartedLife, crashSaved];

describe("P18 slice 2: a tile monitors its process and follows the restart", () => {
  it("S9 property: the walk's brain writes a name's lives as the brain does: each brain restarted comes right after the brain's own started of the same process and names as after the brain's previous life of that name; another writer's started never counts, and a name's first brain life writes no restarted", () => {
    const seen = { plain: 0, forged: 0, first: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        const world = follow(list, () => {});

        for (const [name, facts] of world.names) {
          let last: string | null = null; // the newest brain life of this name
          let before: string | null = null; // `last` as it was before the newest brain started
          let forgedSince = false; // another writer's started since the brain's newest started
          let forgedBefore = false; // `forgedSince` as it was at the newest brain started

          for (const [i, f] of facts.entries()) {
            const body = loose(f.body);
            const next = facts[i + 1];

            if (f.by !== BRAIN_BY) {
              forgedSince ||= f._tag === "started";
            } else if (f._tag === "started") {
              before = last;
              last = String(body.process);
              forgedBefore = forgedSince;
              forgedSince = false;
              seen.first += before === null && forgedBefore ? 1 : 0;
              expect(
                before === null && next?.by === BRAIN_BY && next._tag === "restarted",
                `${name}'s first life ${last} wrote a restarted`,
              ).toBe(false);
            } else if (f._tag === "restarted") {
              const prev = facts[i - 1];
              expect(
                prev?.by === BRAIN_BY &&
                  prev._tag === "started" &&
                  loose(prev.body).process === body.process,
                `${name}'s restart of ${String(body.process)} follows the brain's own started of it`,
              ).toBe(true);
              expect(
                before,
                `${name}'s restart of ${String(body.process)} has a brain life before it`,
              ).not.toBeNull();
              const after = Predicate.hasProperty(f.body, "after") ? f.body.after : undefined;
              expect(after, `${name}'s restart of ${String(body.process)} is after ${before}`).toBe(
                before,
              );
              seen.plain += forgedBefore ? 0 : 1;
              seen.forged += forgedBefore ? 1 : 0;
            }
          }
        }
      }),
      opts,
    );

    expect(seen.plain, "brain restarts with no forged start behind them").toBeGreaterThan(0);
    expect(
      seen.forged,
      "brain restarts with another writer's start since the previous life",
    ).toBeGreaterThan(0);
    expect(seen.first, "first brain lives with another writer's start before them").toBeGreaterThan(
      0,
    );
  });

  it("S10 property: the walk's brain writes each restart's reason as the supervisor does: restart when the life before it did not crash, and when it crashed either restart or that crash's phase, never any other word", () => {
    const seen = { notCrashed: 0, askedAfterCrash: 0, step: 0, saved_letter: 0, interrupted: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        const world = follow(list, () => {});

        for (const [name, facts] of world.names) {
          const exits = new Map<string, ExitReason>(); // each brain life's exit, by pid

          for (const f of facts) {
            const body = loose(f.body);

            if (f.by !== BRAIN_BY) {
              continue;
            }

            if (f._tag === "exited") {
              exits.set(String(body.process), Schema.decodeUnknownSync(ExitReason)(body.reason));
            } else if (f._tag === "restarted") {
              const after = String(
                Predicate.hasProperty(f.body, "after") ? f.body.after : undefined,
              );
              const exit = exits.get(after);
              const said = `${name}'s restart of ${String(body.process)} after ${after}`;
              expect(exit, `${said} has that life's exit before it`).toBeDefined();
              const reason = body.reason;
              // The crash's phase, or null when the life before did not crash.
              const crashed = ExitReason.match(exit!, {
                normal: () => null,
                shutdown: () => null,
                kill: () => null,
                crashed: ({ phase }) => phase,
              });
              expect(
                crashed === null ? ["restart"] : ["restart", crashed],
                `${said} gives its reason`,
              ).toContain(reason);

              if (crashed === null) {
                seen.notCrashed++;
              } else if (reason === "restart") {
                seen.askedAfterCrash++;
              } else {
                seen[crashed]++;
              }
            }
          }
        }
      }),
      opts,
    );

    expect(seen.notCrashed, "restarts after a normal, shutdown or kill exit").toBeGreaterThan(0);
    expect(seen.askedAfterCrash, "restarts a person asked for after a crash").toBeGreaterThan(0);
    expect(seen.step, "restarts after a step crash, with its phase").toBeGreaterThan(0);
    expect(
      seen.saved_letter,
      "restarts after a saved_letter crash, with its phase",
    ).toBeGreaterThan(0);
    expect(seen.interrupted, "restarts after an interrupted crash, with its phase").toBeGreaterThan(
      0,
    );
  });

  it("S11 property: each brain down uniquely follows the newest life's trusted restart and crashed exit, and copies its phase", () => {
    const seen = { step: 0, saved_letter: 0, interrupted: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        for (const phase of pairedDownPhases(follow(list, () => {}).names)) {
          seen[phase]++;
        }
      }),
      opts,
    );

    expect(seen.step, "brain downs with the step phase").toBeGreaterThan(0);
    expect(seen.saved_letter, "brain downs with the saved_letter phase").toBeGreaterThan(0);
    expect(seen.interrupted, "brain downs with the interrupted phase").toBeGreaterThan(0);
  });

  it.each([
    { label: "a live life", tape: [tryDown] },
    { label: "a never-started name", tape: [choice(5, 2, 2)] },
    { label: "a first-life crash", tape: [crashStep, tryDown] },
    { label: "a normal exit", tape: [...restartedLife, endNormally, tryDown] },
    { label: "a live successor", tape: [...endedRestartedLife, placeNext, tryDown] },
    {
      label: "a normally ended successor",
      tape: [...endedRestartedLife, placeNext, endNormally, tryDown],
    },
  ])("scenario: S11 emits no down for $label", ({ tape }) => {
    const { names } = follow(tape, () => {});
    const downs = [...names.values()].flat().filter((f) => f.by === BRAIN_BY && isDownFact(f));
    expect(downs, "ineligible life appended a down").toHaveLength(0);
  });

  it("scenario: S11 pairs a restarted crash once despite foreign rows, and keeps the selected successor restart", () => {
    const { names } = follow(
      [...endedRestartedLife, choice(5, 0), choice(5, 1), tryDown, tryDown, placeNext],
      () => {},
    );
    const rows = names.get(NAMES[0])!;
    const placed = rows.filter(
      (f) =>
        f.by === BRAIN_BY &&
        Match.value(f).pipe(
          Match.tag("restarted", () => true),
          Match.orElse(() => false),
        ),
    );
    const downs = rows.filter((f) => f.by === BRAIN_BY && isDownFact(f));
    expect(downs, "repeated moves append just one down").toHaveLength(1);
    expect(pairedDownPhases(names)).toEqual(["saved_letter"]);
    expect(placed).toHaveLength(2);
    expect(placed[1]!.rev).toBeGreaterThan(downs[0]!.rev);
    expect(placed[1]!.body, "placement keeps the selected crash-phase restart").toMatchObject({
      after: loose(downs[0]!.body).process,
      reason: "saved_letter",
    });
  });
});
