// What the C10 laws share (`CI.ending-recovery.test.ts` and `CI.ending-failures.test.ts`): the faults a Ledger append answers, an ending as the entry CI
// writes, and the scene each case plays, a CI layer over one memory ledger and one memory host whose append and read a law wraps, with a target, a later and a
// queued build and the calls that ask for, end and read them.
import { expect } from "@effect/vitest";
import { BadRow, type EntryId, RemoteLedger, StorageFailed, Unreachable } from "@kalfa/ledger";
import { Arbitrary, Array as Arr, Context, DateTime, Effect, Redacted } from "effect";

import { type BuildId, type Report } from "./Build.ts";
import { asBuildId, buildText, commitsFrom } from "./BuildHost.test-support.ts";
import { BuildHost, HostRunning } from "./BuildHost.ts";
import { copyOf, quiet, sharedWorld } from "./CI.catchup.test-support.ts";
import { recording, Watched } from "./CI.test-support.ts";
import { ask, calls, get, request, stored } from "./CI.world.test-support.ts";
import { Canceled, Ended, toEntry } from "./Fact.ts";
import { MemoryBuildHost } from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import { endings, endingSettings, endingTexture } from "./Slots.test-support.ts";

type Drawn = typeof endingTexture extends Arbitrary.Arbitrary<infer A> ? A : never;
export type Append = RemoteLedger["Service"]["append"];

const cause = Redacted.make("test fault");
export const disk = new StorageFailed({ cause });
export const offline = new Unreachable({ cause });
export const broken = new BadRow({ cause });

export const ending = (build: BuildId, report: Report | "cancel") =>
  toEntry(
    report === "cancel"
      ? Canceled.make({ build, canceler: "person" })
      : Ended.make({ build, jobs: report }),
  );

export const scene = (drawn: Drawn, slots: number) =>
  Effect.gen(function* () {
    const raw = { ...endingSettings(drawn), slots };
    const values = yield* startedValues(raw);
    const commit = Arr.getUnsafe(commitsFrom(drawn.commit, 1), 0);
    const shared = yield* sharedWorld(values, [commit]);
    const ledger = Context.get(shared, RemoteLedger);
    const inner = Context.get(shared, Watched).inner;
    const host = Context.get(shared, BuildHost);
    const controls = Context.get(shared, MemoryBuildHost);
    const logs = recording();
    const id = (part: string) => `${drawn.pool.slice(0, 20)}.${part}`;
    const target = asBuildId(buildText(id("target")));
    const later = asBuildId(buildText(id("later")));
    const queued = asBuildId(buildText(id("queued")));
    const [pass, fail] = [Arr.getUnsafe(endings(drawn), 0), Arr.getUnsafe(endings(drawn), 3)];
    const send = (build: BuildId, report: Report | "cancel") =>
      report === "cancel"
        ? Effect.flatMap(DateTime.now, (at) => host.cancel(new HostRunning({ build, at })))
        : controls.end(build, report);
    const askFor = (part: string) => request(ask(commit, Arr.getUnsafe(raw.classes, 0)), id(part));
    const open = (patch: Partial<RemoteLedger["Service"]>) => {
      const wrapped = Context.add(shared, RemoteLedger, RemoteLedger.of({ ...ledger, ...patch }));
      return copyOf(values, wrapped).pipe(
        Effect.map((ci) => Context.merge(wrapped, ci)),
        Effect.provide(logs.layer),
      );
    };
    const prepare = Effect.gen(function* () {
      yield* askFor("target");
      if (slots === 2) {
        yield* askFor("later");
      }
      yield* askFor("queued");
      expect((yield* get(queued))._tag).toBe("Waiting");
    });
    const hostWork = calls.pipe(
      Effect.map((all) =>
        all
          .filter(({ call }) => call !== "holds")
          .map(({ call, about }) =>
            call === "start" || call === "cancel" ? [call, about] : [call],
          ),
      ),
    );
    const warnings = () => logs.lines.filter(({ level }) => level === "Warn");
    const rows = (id: EntryId) =>
      stored.pipe(Effect.map((all) => all.filter((entry) => entry.id === id)));
    const waitRunning = (build: BuildId) =>
      quiet(Effect.map(get(build), (now) => now._tag === "Running"));

    return {
      ledger,
      inner,
      target,
      later,
      queued,
      pass,
      fail,
      send,
      open,
      prepare,
      hostWork,
      warnings,
      rows,
      waitRunning,
    };
  });
