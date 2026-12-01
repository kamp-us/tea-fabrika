// P18 slice 2, next/ (ticket 979): a tile monitors its process and follows the restart. The harness is WindowMachine.test-support.ts and its neighbors.
import { describe, expect, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Schema from "effect/Schema";
import * as fc from "fast-check";
import { ExitReason } from "../processes/ExitReason.ts";
import { clientInbox, Down, signalId } from "../processes/Process.ts";
import { PAGE } from "../transport/Wire.ts";
import {
  answerMsg,
  ctx,
  isWrite,
  loose,
  machine,
  mounted,
  NAMES,
  opts,
  recordIn,
  type Row,
  socketDial,
  step,
  Tag,
  TILES,
  writes,
} from "./WindowMachine.test-support.ts";
import { type WindowModel } from "./WindowMachine.ts";
import {
  answeredFlight,
  BRAIN_BY,
  clientTo,
  decides,
  EXITS,
  follow,
  follows,
  holds,
  ignoredAs,
  INBOX,
  inboxIn,
  inboxPage,
  msgKey,
  OTHER_TAB,
  pageBook,
  processAt,
  reachIn,
  type ReachView,
  readsOn,
  streamIn,
  takenOn,
  tilePage,
} from "./WindowMachineFollow.test-support.ts";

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
          const phase = ExitReason.matchOrElse(ended.reason, { crashed: ({ phase }) => phase }, () => null);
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

const choice = (brain: number, aux: number, pick = 0) => ({ brain, aux, pick, move: 0, ms: 0, word: "pinned", cut: 0 });
const placeNext = choice(2, 1);
const endNormally = choice(0, 0);
const crashStep = choice(0, 3);
const crashSaved = choice(0, 4);
const tryDown = choice(5, 2);
const restartedLife = [endNormally, placeNext];
const endedRestartedLife = [...restartedLife, crashSaved];

describe("P18 slice 2: a tile monitors its process and follows the restart", () => {
  it("S1 property: each pid a tile resolves is monitored, then opened, in the same step on that dial; every monitor's ref is new in the Model's life, across dials and saved cuts; opening and open hold that ref", () => {
    const seen = { resolved: 0, redial: 0, cut: 0, held: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        const refs = new Set<string>();
        let onlines = 0;

        const w = follow(
          list,
          ({ prev, next, cmds }) => {
            onlines += prev.link._tag !== "online" && next.link._tag === "online" ? 1 : 0;

            for (const c of writes(cmds, "monitor")) {
              const ref = String(c.call["ref"]);
              expect(refs.has(ref), `ref ${ref} was written before`).toBe(false);
              refs.add(ref);
            }

            for (const t of next.tiles) {
              const was = reachIn(prev, t.id);
              const now: ReachView = t.reach;
              seen.held += holds(now) ? 1 : 0;
              expect(
                !holds(now) || (Predicate.isString(now.ref) && refs.has(now.ref)),
                `${t.id} ${now._tag} holds no ref a monitor wrote`,
              ).toBe(true);
              expect(holds(was) && holds(now) && was.pid === now.pid ? now.ref : null, `${t.id}'s ref changed`).toBe(
                holds(was) && holds(now) && was.pid === now.pid ? was.ref : null,
              );

              if (was._tag === "resolving" && now._tag === "opening") {
                seen.resolved++;
                seen.redial += onlines > 1 ? 1 : 0;

                const order = Arr.filter(
                  Arr.filter(cmds, isWrite),
                  (c) => (c.call._tag === "monitor" || c.call._tag === "open") && c.call["pid"] === now.pid,
                );

                expect(
                  Arr.map(order, (c) => [c.call._tag, c.dial]),
                  `${t.id} resolved ${now.pid}`,
                ).toEqual([
                  ["monitor", socketDial(next)],
                  ["open", socketDial(next)],
                ]);
                expect(now.ref, `${t.id} opens under the ref it monitored with`).toBe(order[0]!.call["ref"]);
              }
            }
          },
          true,
        );

        seen.cut += w.cuts;
      }),
      opts,
    );
    expect(seen.held, "tiles held a watch").toBeGreaterThan(0);
    expect(seen.resolved, "tiles resolved a pid").toBeGreaterThan(0);
    expect(seen.redial, "tiles resolved again on a later dial").toBeGreaterThan(0);
    expect(seen.cut, "walks were saved and loaded midway").toBeGreaterThan(0);
  });

  it("S2 property: a letter is a DOWN only when the brain wrote it under a signal id, it decodes as Down for the window's tab, and it names a tile's current ref and pid; it moves that one tile to resolving with one read of processes/<name> after 0, and any other letter changes no tile", () => {
    const seen: Record<string, number> = { taken: 0, noproc: 0, writer: 0, plain: 0, shape: 0, tab: 0, stale: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        follow(list, (e) => {
          const page = inboxPage(e);

          if (page === null) {
            return;
          }

          const takes = Arr.flatMap(page, (letter) => {
            const taken = takenOn(e.prev, letter);
            const as = taken === null ? ignoredAs(e.prev, letter) : "taken";
            seen[as] = (seen[as] ?? 0) + 1;
            seen.noproc! += taken?.down.reason._tag === "noproc" ? 1 : 0;

            return taken === null ? [] : [taken];
          });

          const moved = new Set(Arr.map(takes, (t) => t.tile.id));

          for (const t of e.next.tiles) {
            const reads = Arr.filter(writes(e.cmds, "read"), (c) => streamIn(c.call) === `processes/${t.name}`);
            expect(moved.has(t.id) ? null : t.reach, `a letter that is no DOWN for ${t.id} moved it`).toEqual(
              moved.has(t.id) ? null : reachIn(e.prev, t.id),
            );
            expect(
              Arr.map(reads, (c) => c.call["after"]),
              `${t.id}'s reads of its name on its inbox page`,
            ).toEqual(moved.has(t.id) ? [0] : []);
            const now = reachIn(e.next, t.id);
            expect(moved.has(t.id) ? [now._tag, now.id] : null, `${t.id} after its DOWN`).toEqual(
              moved.has(t.id) ? ["resolving", reads[0]?.id] : null,
            );
          }
        });
      }),
      opts,
    );

    for (const [as, n] of Rec.toEntries(seen)) {
      expect(n, `letters seen as ${as}`).toBeGreaterThan(0);
    }
  });

  it("S3 property: after a DOWN the tile decides from every page of its name: a live successor is monitored and opened with a fresh ref and the dead pid is never opened again; no live life but an exit gives ended with that exit's reason and one wait on processes/<name> after the last rev read, whose answer reads the name again; no life gives missing", () => {
    const seen = { followed: 0, ended: 0, noproc: 0, woke: 0, missing: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        const dead = new Set<string>();
        const downed = new Map<string, string>(); // tile id → the reason tag of the DOWN it took
        const book = pageBook();
        follow(list, (e) => {
          for (const taken of Arr.flatMap(inboxPage(e) ?? [], (l) => Arr.fromNullishOr(takenOn(e.prev, l)))) {
            dead.add(taken.down.process);
            downed.set(taken.tile.id, taken.down.reason._tag);
          }

          for (const c of [...writes(e.cmds, "open"), ...writes(e.cmds, "monitor")]) {
            expect(
              dead.has(String(c.call["pid"])),
              `${String(c.call["pid"])} is down and was ${c.call._tag}ed again`,
            ).toBe(false);
          }

          const read = tilePage(e);
          const pages = read === null ? null : book.read(read.tile.id, read.page);

          if (read !== null && pages !== null && read.page.length < PAGE) {
            const outcome = decides(e, read.tile, pages);
            const after = downed.get(read.tile.id);
            seen.missing += outcome === "missing" ? 1 : 0;
            seen.followed += after !== undefined && outcome === "live" ? 1 : 0;
            seen.ended += after !== undefined && outcome === "ended" ? 1 : 0;
            seen.noproc += after === "noproc" && outcome === "ended" ? 1 : 0;
            downed.delete(read.tile.id);
          }

          const answer = msgKey(e.m);

          const waiting = Option.getOrUndefined(
            Arr.findFirst(e.prev.tiles, (t) => {
              const r = reachIn(e.prev, t.id);

              return r._tag === "ended" && r.id === answer.id;
            }),
          );

          if (
            (answer.tag === "wait_ok" || answer.tag === "wait_err") &&
            waiting !== undefined &&
            answeredFlight(e.prev, e.m) !== undefined
          ) {
            seen.woke++;
            const reads = Arr.filter(writes(e.cmds, "read"), (c) => streamIn(c.call) === `processes/${waiting.name}`);
            expect(
              Arr.map(reads, (c) => c.call["after"]),
              `${waiting.name}'s wait answer reads it again`,
            ).toEqual([0]);
            expect(reachIn(e.next, waiting.id)).toMatchObject({ _tag: "resolving", id: reads[0]!.id });
          }

          book.after(e, read === null || pages === null ? null : { tile: read.tile.id, pages });
        });
      }),
      opts,
    );
    expect(seen.missing, "tiles with no life were missing").toBeGreaterThan(0);
    expect(seen.followed, "tiles followed a successor after a DOWN").toBeGreaterThan(0);
    expect(seen.ended, "tiles ended after a DOWN").toBeGreaterThan(0);
    expect(seen.noproc, "tiles ended after a noproc DOWN, with the exit's own reason").toBeGreaterThan(0);
    expect(seen.woke, "ended tiles' waits were answered").toBeGreaterThan(0);
  });

  it("S4 property: going online writes one wait on client:<tab>/inbox after the cursor; a wait answer writes one read; a read answer moves the cursor to its highest rev and waits again; the cursor never goes back; leaving a dial or an error makes the inbox idle with its cursor kept, and while online the resend timer arms it again; at most one inbox call is in flight", () => {
    const seen = { online: 0, woke: 0, pages: 0, moved: 0, errors: 0, offline: 0, armed: 0 };

    const armed = (s: WindowModel): boolean =>
      Arr.some(machine.subs ?? [], (sub) => {
        // SAFETY: `s` is a model this same `machine` made, the model each of its subs' `deps` reads.
        const deps: unknown = sub.deps(s as never);
        const msg = loose(loose(deps).msg);

        return sub._tag === "timer" && msg._tag === "resend" && msg.dial === socketDial(s);
      });

    fc.assert(
      fc.property(follows, (list) => {
        follow(list, (e) => {
          const { prev, m, next, cmds } = e;
          const was = inboxIn(prev);
          const now = inboxIn(next);
          const answer = msgKey(m);
          const current = answeredFlight(prev, m) !== undefined;

          const calls = Arr.map(
            Arr.filter(Arr.filter(cmds, isWrite), (c) => streamIn(c.call) === INBOX),
            (c) => [c.call._tag, c.call["after"], c.id],
          );

          expect(now.after, `${m._tag} moved the inbox cursor back`).toBeGreaterThanOrEqual(was.after);
          expect(
            Arr.filter(next.flight, (f) => streamIn(f.call) === INBOX).length,
            "two inbox calls in flight",
          ).toBeLessThanOrEqual(1);
          const page = inboxPage(e);

          // An error answer to the inbox's own call, or its write that never reached the door.
          const lost =
            (current && (answer.tag === "wait_err" || answer.tag === "read_err") && answer.id === was.id) ||
            (m._tag === "write_err" &&
              m.cmd.id === was.id &&
              Arr.some(prev.flight, (f) => f.id === m.cmd.id && f.dial === m.cmd.dial && streamIn(f.call) === INBOX));

          const top = Math.max(was.after, ...Arr.map(page ?? [], (l) => Number(loose(l).rev)));

          const [want, label]: readonly [unknown, string] =
            prev.link._tag !== "online" && next.link._tag === "online"
              ? [
                  {
                    calls: [["wait", was.after, calls[0]?.[2]]],
                    now: { _tag: "waiting", after: was.after, id: calls[0]?.[2] },
                  },
                  "online",
                ]
              : answer.tag === "wait_ok" && current && was._tag === "waiting" && was.id === answer.id
                ? [
                    {
                      calls: [["read", was.after, calls[0]?.[2]]],
                      now: { _tag: "reading", after: was.after, id: calls[0]?.[2] },
                    },
                    "woke",
                  ]
                : page !== null
                  ? [
                      {
                        calls: [["wait", top, calls[0]?.[2]]],
                        now: { _tag: "waiting", after: top, id: calls[0]?.[2] },
                      },
                      "pages",
                    ]
                  : lost
                    ? [{ calls: [], now: { _tag: "idle", after: was.after } }, "errors"]
                    : prev.link._tag === "online" && next.link._tag !== "online"
                      ? [{ calls: [], now: { _tag: "idle", after: was.after } }, "offline"]
                      : m._tag === "resend" &&
                          m.dial === socketDial(prev) &&
                          prev.link._tag === "online" &&
                          was._tag === "idle"
                        ? [
                            {
                              calls: [["wait", was.after, calls[0]?.[2]]],
                              now: { _tag: "waiting", after: was.after, id: calls[0]?.[2] },
                            },
                            "armed",
                          ]
                        : [{ calls: [], now: was }, "other"];

          if (label !== "other") {
            // SAFETY: every label but "other" is one of the counters in `seen`, and "other" is skipped above.
            seen[label as keyof typeof seen]++;
          }

          seen.moved += label === "pages" && top > was.after ? 1 : 0;
          expect({ calls, now }, `the inbox after ${m._tag} (${label})`).toEqual(want);
          expect(
            next.link._tag === "online" && now._tag === "idle" && !armed(next),
            "an idle inbox is not armed while online",
          ).toBe(false);
        });
      }),
      opts,
    );

    for (const [k, n] of Rec.toEntries(seen)) {
      expect(n, `inbox steps seen as ${k}`).toBeGreaterThan(0);
    }
  });

  it("S5 property: a tile read answer of exactly 256 entries reads the next page after its last rev before the tile decides, and the decision equals the fold over every page", () => {
    const seen = { paged: 0, decided: 0, pairedDown: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        const book = pageBook();
        follow(list, (e) => {
          const read = tilePage(e);

          if (read === null) {
            book.after(e, null);

            return;
          }

          // S11 validates the brain's pairs; count them only on an accepted name page here.
          seen.pairedDown += Arr.filter(
            read.page,
            (raw) => Predicate.isTagged(raw, "down") && loose(raw).by === BRAIN_BY,
          ).length;
          const pages = book.read(read.tile.id, read.page);

          if (read.page.length === PAGE) {
            seen.paged++;
            readsOn(e, read.tile, read.page);
          } else {
            decides(e, read.tile, pages);
            seen.decided += pages.length > PAGE ? 1 : 0;
          }

          book.after(e, { tile: read.tile.id, pages });
        });
      }),
      opts,
    );
    expect(seen.paged, "names were read past one page").toBeGreaterThan(0);
    expect(seen.decided, "tiles decided after more than one page").toBeGreaterThan(0);
    expect(seen.pairedDown, "tiles read paired downs on a name page").toBeGreaterThan(0);
  });

  it("S6 property: one down row per DOWN taken and one monitor row per monitor answer, each with the tile's name and pid, the down row with its reason's tag and its letter's rev; an ignored letter writes no row, and a row holds nothing else", () => {
    const seen = { down: 0, watching: 0, refused: 0, ignored: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        const named = new Map<string, string>(); // monitor ref → the tile name it was written for
        follow(list, (e) => {
          const rows = Arr.filter(Arr.map(e.cmds, recordIn), (r): r is Row => r !== null);
          const page = inboxPage(e) ?? [];
          const takes = Arr.flatMap(page, (l) => Arr.fromNullishOr(takenOn(e.prev, l)));
          seen.down += takes.length;
          seen.ignored += page.length - takes.length;
          expect(
            Arr.filter(rows, (r) => r._tag === "down"),
            `${e.m._tag}'s down rows`,
          ).toEqual(
            Arr.map(takes, (t) => ({
              _tag: "down",
              name: t.tile.name,
              pid: t.down.process,
              reason: t.down.reason._tag,
              rev: t.rev,
            })),
          );
          const answer = msgKey(e.m);
          const flight = answeredFlight(e.prev, e.m);

          const monitored =
            (answer.tag === "monitor_ok" || answer.tag === "monitor_err") && flight?.call._tag === "monitor"
              ? flight
              : null;

          const result = answer.tag === "monitor_ok" ? "watching" : "refused";
          seen.watching += monitored !== null && result === "watching" ? 1 : 0;
          seen.refused += monitored !== null && result === "refused" ? 1 : 0;
          expect(
            Arr.filter(rows, (r) => r._tag === "monitor"),
            `${e.m._tag}'s monitor rows`,
          ).toEqual(
            monitored === null
              ? []
              : [
                  {
                    _tag: "monitor",
                    name: named.get(String(monitored.call._tag === "monitor" ? monitored.call.ref : undefined)),
                    pid: monitored.call._tag === "monitor" ? monitored.call.pid : undefined,
                    result,
                  },
                ],
          );

          for (const c of writes(e.cmds, "monitor")) {
            named.set(
              String(c.call["ref"]),
              Option.getOrUndefined(Arr.findFirst(e.next.tiles, (t) => reachIn(e.next, t.id).ref === c.call["ref"]))
                ?.name ?? "?",
            );
          }
        });
      }),
      opts,
    );
    expect(seen.down, "DOWNs were taken").toBeGreaterThan(0);
    expect(seen.watching, "monitors were answered").toBeGreaterThan(0);
    expect(seen.refused, "monitors were refused").toBeGreaterThan(0);
    expect(seen.ignored, "letters were left alone").toBeGreaterThan(0);
  });

  it("S7 property: a saved Model loaded into another tab carries that tab, an inbox cursor of 0 and an empty polite region with its id kept, its next inbox wait names that tab's inbox, and a DOWN there for a tile's watch sends the tile back to read its name; loaded into its own tab only its region empties", () => {
    const seen = { moved: 0, waited: 0, downed: 0, burst: 0 };
    const save = Schema.fromJsonString(machine.model);
    const there = clientInbox(OTHER_TAB);
    fc.assert(
      fc.property(follows, fc.nat(), (list, cut) => {
        const reached: Array<WindowModel> = [];
        follow(list, (e) => reached.push(e.next));
        // Online cuts first, so the inbox's next wait comes from the resend timer on the cut's dial.
        const online = Arr.filter(reached, (s) => s.link._tag === "online");
        const pool = online.length > 0 && cut % 4 !== 0 ? online : reached;
        const saved = pool[cut % pool.length]!;
        const load = () => Schema.decodeSync(save)(Schema.encodeSync(save)(saved));

        const [home] = machine.init(load(), ctx);
        seen.burst += saved.said.messages.length > 0 ? 1 : 0;
        expect(home, "a Model loaded into its own tab changed more than its region").toEqual(mounted(saved));

        const [away] = machine.init(load(), { tiles: TILES, tab: OTHER_TAB });
        seen.moved++;
        expect(away.tab, "the loaded Model's tab").toBe(OTHER_TAB);
        expect(inboxIn(away), "the loaded Model's inbox").toEqual({ _tag: "idle", after: 0 });
        expect(away.said, "the moved Model's region").toEqual({ id: saved.said.id, messages: [] });
        expect(
          { ...away, tab: saved.tab, inbox: saved.inbox, said: saved.said },
          "a move changed more than the tab, the inbox and the region",
        ).toEqual(saved);

        const dial = socketDial(away);

        if (away.link._tag !== "online" || dial === null) {
          return;
        }

        const [waiting, armed] = step(away, { ...Tag.cases.resend.make({}), dial });
        const waits = Arr.filter(writes(armed, "wait"), (c) => streamIn(c.call) === there);
        expect(
          Arr.map(writes(armed, "wait"), (c) => [streamIn(c.call), c.call["after"]]),
          "the moved Model's next inbox wait",
        ).toEqual([[there, 0]]);
        seen.waited++;

        const watch = Option.getOrUndefined(Arr.findFirst(waiting.tiles, (t) => holds(t.reach)));
        const r: ReachView | undefined = watch?.reach;

        if (watch === undefined || r === undefined || r.ref === undefined || r.pid === undefined) {
          return;
        }

        const rev = 1 + (cut % 50);
        const wait = waits[0]!;

        const [reading, read] = step(
          waiting,
          answerMsg({ ...Tag.cases.wait_ok.make({}), id: wait.id, dial, value: { rev }, ms: 0 }),
        );

        const inboxRead = Arr.filter(writes(read, "read"), (c) => streamIn(c.call) === there);
        expect(
          Arr.map(inboxRead, (c) => c.call["after"]),
          "the woken wait reads the moved Model's inbox",
        ).toEqual([0]);
        const to = clientTo(processAt(9_999), OTHER_TAB);

        const letter = {
          _tag: "send",
          by: BRAIN_BY,
          id: signalId(to, r.ref, 1),
          rev,
          arrivedAt: rev,
          body: { m: Down.make({ ref: r.ref, process: r.pid, reason: EXITS[3]!, to }) },
        };

        const [after, cmds] = step(
          reading,
          answerMsg({ ...Tag.cases.read_ok.make({}), id: inboxRead[0]!.id, dial, value: [letter], ms: 0 }),
        );

        const again = Arr.filter(writes(cmds, "read"), (c) => streamIn(c.call) === `processes/${watch.name}`);
        expect(
          Arr.map(again, (c) => c.call["after"]),
          `${watch.name}'s DOWN in the moved Model's inbox reads its name again`,
        ).toEqual([0]);
        expect(reachIn(after, watch.id), `${watch.name} after its DOWN`).toMatchObject({
          _tag: "resolving",
          id: again[0]!.id,
        });
        seen.downed++;
      }),
      opts,
    );
    expect(seen.moved, "Models were moved to another tab").toBeGreaterThan(0);
    expect(seen.waited, "moved Models waited on their new inbox").toBeGreaterThan(0);
    expect(seen.downed, "moved Models took a DOWN in their new inbox").toBeGreaterThan(0);
    expect(seen.burst, "saved Models held a burst").toBeGreaterThan(0);
  });

  it("S8 property: the polite region's status messages are written by the steps their events happen in and joined into one burst: each end and each refusal appends one message under the next id, in order; a resend tick with messages empties the list and keeps the id, and one with none changes nothing; a tile tells each process's end once and a successor's end again; a loaded Model's region is empty with its id kept; any other step leaves the region as it was", () => {
    const seen = { ended: 0, again: 0, refused: 0, burst: 0, cleared: 0, idle: 0, quiet: 0, resaid: 0, cut: 0 };
    fc.assert(
      fc.property(follows, (list) => {
        const told = new Set<string>(); // `${tile} ${pid}`: each end a status message told
        const ends = new Map<string, number>(); // tile → how many ends it told
        const hushed = new Set<string>(); // the messages of every burst a tick ended
        let cuts = 0;
        follow(
          list,
          ({ prev, m, next, world }) => {
            const was = prev.said;

            const ended = Arr.flatMap(next.tiles, (t) => {
              const r = t.reach;
              const before = reachIn(prev, t.id);
              const turned = r._tag === "ended" && !(before._tag === "ended" && before.pid === r.pid);
              seen.quiet += turned && told.has(`${t.id} ${r.pid}`) ? 1 : 0;

              return turned && !told.has(`${t.id} ${r.pid}`) ? [{ tile: t.id, pid: r.pid, reason: r.reason }] : [];
            });

            // A refused answer to a letter in flight, whose press a tile of this window made.
            const flight = answeredFlight(prev, m)?.call;
            const letter = flight?._tag === "send" ? flight.letter : null;

            const slot = Option.getOrUndefined(
              Arr.findFirst(prev.client.pending, (p) => p._tag === "ready" && p.letter === letter),
            );

            const owner = slot === undefined ? undefined : prev.from[slot.n]?.tile;

            const refused =
              m._tag === "send_ok" &&
              m.value._tag === "refused" &&
              slot !== undefined &&
              Arr.some(prev.tiles, (t) => t.id === owner)
                ? [{ _tag: "refused", tile: owner, m: slot.m, reason: m.value.reason }]
                : [];

            const messages = [...Arr.map(ended, ({ tile, reason }) => ({ _tag: "ended", tile, reason })), ...refused];
            const tick = m._tag === "resend";
            seen.cleared += tick && was.messages.length > 0 ? 1 : 0;
            seen.idle += tick && was.messages.length === 0 ? 1 : 0;

            if (tick) {
              for (const message of was.messages) {
                hushed.add(JSON.stringify(message));
              }
            }

            const start = tick ? { id: was.id, messages: [] } : was;

            const stepped = {
              id: start.id + messages.length,
              messages: [...start.messages, ...messages],
            };

            const cut = world.cuts > cuts;
            cuts = world.cuts;
            seen.cut += cut && stepped.messages.length > 0 ? 1 : 0;
            expect(next.said, `the region after ${m._tag}${cut ? " and a saved cut" : ""}`).toEqual(
              cut ? { id: stepped.id, messages: [] } : stepped,
            );
            seen.burst += messages.length > 0 && start.messages.length > 0 ? 1 : 0;
            seen.refused += refused.length;
            seen.resaid += Arr.filter(messages, (x) => hushed.has(JSON.stringify(x))).length;

            for (const e of ended) {
              seen.ended++;
              seen.again += (ends.get(e.tile) ?? 0) > 0 ? 1 : 0;
              ends.set(e.tile, (ends.get(e.tile) ?? 0) + 1);
              told.add(`${e.tile} ${e.pid}`);
            }
          },
          true,
        );
      }),
      opts,
    );

    for (const [k, n] of Rec.toEntries(seen)) {
      expect(n, `region steps seen as ${k}`).toBeGreaterThan(0);
    }
  });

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
                prev?.by === BRAIN_BY && prev._tag === "started" && loose(prev.body).process === body.process,
                `${name}'s restart of ${String(body.process)} follows the brain's own started of it`,
              ).toBe(true);
              expect(before, `${name}'s restart of ${String(body.process)} has a brain life before it`).not.toBeNull();
              const after = Predicate.hasProperty(f.body, "after") ? f.body.after : undefined;
              expect(after, `${name}'s restart of ${String(body.process)} is after ${before}`).toBe(before);
              seen.plain += forgedBefore ? 0 : 1;
              seen.forged += forgedBefore ? 1 : 0;
            }
          }
        }
      }),
      opts,
    );

    expect(seen.plain, "brain restarts with no forged start behind them").toBeGreaterThan(0);
    expect(seen.forged, "brain restarts with another writer's start since the previous life").toBeGreaterThan(0);
    expect(seen.first, "first brain lives with another writer's start before them").toBeGreaterThan(0);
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
              const after = String(Predicate.hasProperty(f.body, "after") ? f.body.after : undefined);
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
              expect(crashed === null ? ["restart"] : ["restart", crashed], `${said} gives its reason`).toContain(
                reason,
              );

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
    expect(seen.saved_letter, "restarts after a saved_letter crash, with its phase").toBeGreaterThan(0);
    expect(seen.interrupted, "restarts after an interrupted crash, with its phase").toBeGreaterThan(0);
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
    { label: "a normally ended successor", tape: [...endedRestartedLife, placeNext, endNormally, tryDown] },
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
