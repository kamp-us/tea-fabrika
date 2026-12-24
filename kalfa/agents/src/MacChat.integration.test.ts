// K8 the start check of a chat in a real container: the chat's own `Containerfile` over a harmless stand-in at the adapter's
// path, which leaves a mark and says where it runs. No Claude Code, no login and no model. Without `KALFA_CONTAINER_TOOL` the
// tool is a stand-in over Docker, so a pass there says nothing about Apple's. The reviewed image is in none of these laws.
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { make, Spec } from "@kalfa/container";
import { able, tool } from "@kalfa/container/test/image";
import { Duration, Effect, Schedule, Scope, Stream } from "effect";

import { ADAPTER, ASKER, REVIEW, WORK } from "./Chat.test-support.ts";
import {
  buildChanged,
  buildChatOver,
  buildTools,
  MARKS,
  removeImage,
} from "./ChatImage.test-support.ts";
import { check } from "./internal/chat.ts";
import { side } from "./Mac.process.test-support.ts";
import { words as service } from "./mac/words.ts";

const exec = promisify(execFile);
const law = it.live.runIf(able);
const tools = able ? await buildTools("kalfa-agents-chat-tools:1") : "";
const chat = able ? await buildChatOver("kalfa-agents-chat-test:1", tools) : "";
const session = { role: "builder", job: "a chat" };
const limit = { bytes: 10_000, time: Duration.seconds(20) };
/** What every start says: the folder, all of the environment, the user with its groups, its rights, and no argument. */
const MARK = `${WORK}|HOME=/session,LANG=C.UTF-8,PATH=/usr/local/bin:/usr/bin:/bin|1000:1000:1000|0000000000000000`;

const run = <A, E>(body: Effect.Effect<A, E, Scope.Scope | NodeServices.NodeServices>) =>
  body.pipe(Effect.scoped, Effect.provide(NodeServices.layer));
/** One folder of the project's side, whose one home goes with the law. */
const desk = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), "kalfa-chat-"))),
    (path) => Effect.promise(() => rm(path, { recursive: true })),
  );
  const containers = yield* make({ tool });
  const homes = new Map<string, Spec>();
  yield* Effect.addFinalizer(() =>
    Effect.forEach(homes.values(), (spec) => Effect.orDie(containers.remove(spec))),
  );
  /**
   * One process of the project's side, with a script, or with a chat in this image. The chat's settings name the image itself,
   * or the reviewed one. In that case every container of it is made from this image, as if that were the reviewed build.
   */
  const start = Effect.fnUntraced(function* (image: string, chat?: "by its name" | "as reviewed") {
    const now = yield* side(dir, {
      image,
      tool,
      ...(chat ? { chat: { image: chat === "as reviewed" ? REVIEW : image } } : {}),
      over: (real) => {
        const as = (spec: Spec) => (spec.image === REVIEW ? { ...spec, image } : spec);
        return {
          ...real,
          make: (spec) => real.make(as(spec)),
          open: (spec) => real.open(as(spec)),
        };
      },
    });
    const { name, digest } = now.homeName(session);
    const labels = { "kalfa.session": digest, "kalfa.project": "p1" };
    homes.set(name, Spec.make({ name, labels, image, size: "1G", cpus: 1, memory: "512M" }));
    return { ...now, name };
  });
  const inspected = (name: string) =>
    Effect.promise(() =>
      exec(tool, ["inspect", name]).then(
        ({ stdout }) => /"state"\s*:\s*"(\w+)"/.exec(stdout)?.[1],
        () => undefined,
      ),
    );
  /** What is on the volume, read past the agents: the marks of every start there. */
  const marks = Effect.suspend(() =>
    Effect.forEach(homes.values(), (spec) =>
      Effect.gen(function* () {
        const guest = yield* containers.open(spec);
        const said = yield* guest.read(
          ["/usr/bin/bash", "-c", `cat ${MARKS} 2>/dev/null; true`],
          limit,
        );
        return new TextDecoder().decode(said).split("\n").filter(Boolean);
      }),
    ),
  ).pipe(
    Effect.scoped,
    Effect.map((all) => all.flat()),
  );
  /** One prompt that is refused with the person's one line, and leaves nothing running. */
  const refused = Effect.fnUntraced(function* (now: Effect.Success<ReturnType<typeof start>>) {
    yield* now.send(session, "run touch /session/ran");
    yield* Effect.repeat(
      Effect.sync(() => now.refusals.length),
      { until: (count) => count > 0, schedule: Schedule.spaced("100 millis") },
    ).pipe(Effect.timeout("60 seconds"));
    // The line comes before the stop.
    yield* Effect.repeat(inspected(now.name), {
      until: (state) => state !== "running",
      schedule: Schedule.spaced("500 millis"),
    }).pipe(Effect.timeout("30 seconds"));
    expect(now.refusals).toEqual([ASKER]);
    expect(now.starts).toEqual([]);
  });
  return { containers, homes, start, inspected, marks, refused };
});

// Plants: skip the check; start in the session's folder.
law(
  "K8 a chat starts in its image by one line, at the first start and at a reopening",
  () =>
    run(
      Effect.gen(function* () {
        const { start, marks } = yield* desk;
        const reference = yield* Effect.scoped(
          Effect.gen(function* () {
            const now = yield* start(chat, "as reviewed");
            const reference = yield* now.send(session, "first");
            expect(yield* now.outcome(reference), now.refusals.join()).toBe("ended");
            return reference;
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const now = yield* start(chat, "as reviewed");
            yield* now.reopen(session, reference);
            expect(yield* now.prompt(session, "second")).toBe("ended");
            expect(now.refusals).toEqual([]);
          }),
        );
        expect(yield* marks).toEqual([MARK, MARK]);
      }),
    ),
  120_000,
);

law(
  "K8 another build of the same files is another image, and nothing is made for it",
  () =>
    run(
      Effect.gen(function* () {
        const { start, refused, inspected } = yield* desk;
        const tag = "kalfa-agents-chat-again:1";
        yield* Effect.addFinalizer(() => Effect.ignore(Effect.tryPromise(() => removeImage(tag))));
        const again = yield* Effect.promise(() => buildChanged(tag, chat, "LABEL built=again"));
        expect(again.split("@")[1]).not.toBe(chat.split("@")[1]);
        const now = yield* start(again, "by its name");
        yield* refused(now);
        expect(yield* inspected(now.name), "no container was made").toBeUndefined();
      }),
    ),
  120_000,
);

/** What is wrong with each image, in its own words. */
const WRONG = [
  ["one file that was changed", "RUN sed -i s/deny/Deny/ /etc/claude-code/managed-settings.json"],
  ["one file gone", "RUN rm /etc/claude-code/managed-mcp.json"],
  [
    "one file more",
    "RUN mkdir /etc/claude-code/managed-settings.d && echo '{}' > /etc/claude-code/managed-settings.d/x.json",
  ],
  ["a start file that the person owns", "RUN chown 1000 /opt/kalfa-chat/claude"],
  [
    "another list of the adapter's parts",
    "RUN echo >> /opt/claude-agent-acp/0.109.1/package-lock.json",
  ],
] as const;
for (const [n, [what, step]] of WRONG.entries())
  law(
    `K8 a chat image with ${what} is refused, also where its digest is the one that was approved`,
    () =>
      run(
        Effect.gen(function* () {
          const { start, refused, marks } = yield* desk;
          const tag = `kalfa-agents-chat-wrong-${n}:1`;
          yield* Effect.addFinalizer(() =>
            Effect.ignore(Effect.tryPromise(() => removeImage(tag))),
          );
          const image = yield* Effect.promise(() => buildChanged(tag, chat, step));
          yield* Effect.scoped(Effect.flatMap(start(image, "as reviewed"), refused));
          expect(yield* marks).toEqual([]);
        }),
      ),
    120_000,
  );

law(
  "K8 the image with tools starts no chat, at the first start and at a reopening, and a script starts there as before",
  () =>
    run(
      Effect.gen(function* () {
        const { start, refused, marks } = yield* desk;
        yield* Effect.scoped(Effect.flatMap(start(tools, "as reviewed"), refused));
        expect(yield* marks).toEqual([]);
        // Another job in the same image, by a harness of the project's own.
        const other = yield* desk;
        const reference = yield* Effect.scoped(
          Effect.gen(function* () {
            const now = yield* other.start(tools);
            const reference = yield* now.send(session, "run touch /session/ran");
            expect(yield* now.outcome(reference)).toBe("ended");
            expect(yield* now.home(session)).toBeDefined();
            expect(now.starts).toEqual([now.homeName(session).folder]);
            return reference;
          }),
        );
        // The same job is Claude's own command from now on.
        const now = yield* other.start(tools, "as reviewed");
        expect((yield* Effect.exit(now.reopen(session, reference)))._tag).toBe("Failure");
        expect(now.refusals).toEqual([ASKER]);
        expect(yield* other.inspected(now.name)).toBe("stopped");
        expect(now.starts).toEqual([]);
      }),
    ),
  180_000,
);

// Plants: refuse without a stop; stop every container of the project; stop for the pin alone.
for (const [why, selected, words] of [
  ["refuses the image", () => tools, ASKER],
  ["finds no chat image in the service", () => REVIEW, service.image],
] as const)
  law(
    `K8 a program that an earlier process left running is stopped when the next one ${why}, another job's goes on, and nothing is made`,
    () =>
      run(
        Effect.gen(function* () {
          const { containers, homes, start, inspected } = yield* desk;
          const beside = { ...session, job: "another chat" };
          const [reference, { name, digest }, other] = yield* Effect.scoped(
            Effect.gen(function* () {
              const old = yield* start(tools);
              const reference = yield* old.send(session, "run touch /session/ran");
              expect(yield* old.outcome(reference)).toBe("ended");
              expect(yield* old.prompt(beside, "run touch /session/ran")).toBe("ended");
              const other = old.homeName(beside);
              const labels = { "kalfa.session": other.digest, "kalfa.project": "p1" };
              const spec = { name: other.name, labels, image: tools };
              homes.set(other.name, Spec.make({ ...spec, size: "1G", cpus: 1, memory: "512M" }));
              return [reference, old.homeName(session), other.name] as const;
            }),
          );
          // As a process that ended with no last word leaves them: each container runs, and a program in it.
          const inside = (one: string, script: string) =>
            Effect.promise(() =>
              exec(tool, ["exec", "--user", "0", one, "/usr/bin/bash", "-c", script]),
            );
          const running = "cat /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' ' '";
          for (const one of [name, other]) {
            yield* Effect.promise(() => exec(tool, ["start", one]));
            yield* inside(one, "(/usr/bin/sleep 98765 </dev/null >/dev/null 2>&1 &)");
            expect((yield* inside(one, running)).stdout).toContain("sleep 98765");
          }
          const found = yield* containers.find({ "kalfa.session": digest });
          const now = yield* start(selected(), "by its name");
          expect((yield* Effect.exit(now.reopen(session, reference)))._tag).toBe("Failure");
          expect(now.refusals).toEqual([words]);
          expect(yield* inspected(name)).toBe("stopped");
          expect(yield* containers.find({ "kalfa.session": digest }), "the same one").toEqual(
            found,
          );
          expect((yield* inside(other, running)).stdout).toContain("sleep 98765");
          expect(now.starts).toEqual([]);
        }),
      ),
    120_000,
  );

law(
  "K8 a container that restarts between the check and the start starts nothing",
  () =>
    run(
      Effect.gen(function* () {
        const { containers, homes, marks } = yield* desk;
        const name = `kalfa-chat-check-${process.pid}`;
        const spec = Spec.make({
          name,
          labels: { "kalfa.test": name },
          image: chat,
          size: "1G",
          cpus: 1,
          memory: "512M",
        });
        homes.set(name, spec);
        yield* containers.make(spec);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const look = yield* check(REVIEW);
            const ready = yield* look(yield* containers.open(spec));
            // Behind our back.
            for (const word of ["stop", "start"])
              yield* Effect.promise(() => exec(tool, [word, name]));
            const { input } = yield* ready.start;
            const said = Stream.fromReadableStream({ evaluate: () => input, onError: String });
            expect(yield* Stream.runCount(said).pipe(Effect.timeout("20 seconds"))).toBe(0);
          }),
        );
        expect(yield* marks).toEqual([]);
        // The same without the restart, so the silence above was the restart's.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const look = yield* check(REVIEW);
            const ready = yield* look(yield* containers.open(spec));
            const { input, output } = yield* ready.start;
            const ask = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) + "\n";
            yield* Effect.promise(() => output.getWriter().write(new TextEncoder().encode(ask)));
            const [said] = yield* Stream.fromReadableStream({
              evaluate: () => input,
              onError: String,
            }).pipe(Stream.decodeText, Stream.take(1), Stream.runCollect);
            expect(said).toContain("protocolVersion");
          }),
        );
        expect(yield* marks).toEqual([MARK]);
      }),
    ),
  120_000,
);

law(
  "K8 the stand-in is where the adapter is, so a mark would be there if it ran",
  () =>
    run(
      Effect.gen(function* () {
        const { stdout } = yield* Effect.promise(() =>
          exec(tool, ["run", "--rm", tools.split("@")[0]!, "/usr/bin/head", "-1", ADAPTER]),
        );
        expect(stdout.trim()).toBe("#!/usr/bin/perl");
      }),
    ),
  60_000,
);
