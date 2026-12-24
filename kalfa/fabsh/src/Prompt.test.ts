import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect } from "effect";
import { expectTypeOf } from "vitest";

import { LineHost, openPrompt } from "./index.ts";
import { identifier, checks, from, gap } from "./Line.test-support.ts";

it("L10 type: the program requires its installed line host", () => {
  expectTypeOf<Effect.Services<ReturnType<typeof openPrompt>>>().toEqualTypeOf<
    LineHost | import("effect/Scope").Scope
  >();
});

it.effect.prop(
  "L10 a submission cannot supply identity or authority",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const prompt = yield* openPrompt("prompt");
      for (const extra of [
        { identity: name },
        { sender: name },
        { senders: [name] },
        { authorized: true },
      ]) {
        const input = { source: name, ...extra };
        expect(yield* prompt.submit(input)).toMatchObject({ _tag: "refused" });
      }
    }).pipe(
      Effect.provideService(
        LineHost,
        LineHost.of({
          prepare: () => Effect.die("unexpected selection"),
          admit: () => Effect.die("unexpected authority"),
        }),
      ),
      Effect.scoped,
    ),
  checks,
);

it.effect.prop(
  "L9 a pending preparation resumes under the same request id",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const seen: string[] = [];
      const p = yield* openPrompt("prompt").pipe(
        Effect.provideService(LineHost, {
          prepare: ({ id }) =>
            Effect.sync(() => {
              seen.push(id);
              return seen.length === 1
                ? { _tag: "pending" as const }
                : { _tag: "dispatch" as const, request: name };
            }),
          admit: (id) =>
            Effect.sync(() => {
              seen.push(id);
              return { _tag: "local" as const };
            }),
        }),
      );
      const submit = p.line(name, Program.DeliveryId.make(name));
      expect(yield* submit).toEqual({ _tag: "pending" });
      expect(yield* submit).toEqual({ _tag: "local" });
      expect(seen).toEqual([seen[0], seen[0], seen[0]]);
    }).pipe(Effect.scoped),
  checks,
);

it.effect.prop(
  "P0 a keyed post hands off the words once and checks again on retry",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const calls: { id: Program.DeliveryId; words: string | undefined }[] = [];
      const p = yield* openPrompt("prompt").pipe(
        Effect.provideService(LineHost, {
          post: (id, words) =>
            Effect.sync(() => {
              calls.push({ id, words });
              return { _tag: "local" } as const;
            }),
          prepare: (line) => Effect.die(line.source),
          admit: () => Effect.die("ordinary send"),
        }),
      );
      const key = Program.DeliveryId.make(name);
      const line = "  # " + name;
      expect(yield* p.line(line, key)).toEqual({ _tag: "local" });
      expect(yield* p.line(line + " ", key)).toMatchObject({ _tag: "refused" });
      expect(yield* p.line(line, key)).toEqual({ _tag: "local" });
      const [a, b] = calls;
      expect(a).toMatchObject({ words: " " + name });
      expect(b).toEqual({ ...a, words: undefined });
    }).pipe(Effect.scoped),
  checks,
);

it.effect.prop(
  "F17 a direct question is read again under its original request before display",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const ids: string[] = [];
      const prompt = yield* openPrompt("prompt").pipe(
        Effect.provideService(LineHost, {
          prepare: ({ id }) =>
            Effect.sync(() => {
              ids.push(id);
              return ids.length === 1
                ? ({
                    _tag: "confirmationRequired",
                    question: { id: "q", details: [name], line: "kill @job --yes" },
                  } as const)
                : ({ _tag: "confirmationRequired" } as const);
            }),
          admit: () => Effect.die("unexpected dispatch"),
        }),
      );
      const query = prompt.line("kill @job", Program.DeliveryId.make(name));
      expect(yield* query).toHaveProperty("question.id", "q");
      expect(yield* query).toEqual({ _tag: "confirmationRequired" });
      expect(ids).toEqual([ids[0], ids[0]]);
    }).pipe(Effect.scoped),
  checks,
);

it.effect.prop(
  "F3 equivalent spellings and retries keep the original question",
  { name: identifier, gap, action: from("stop", "kill") },
  ({ name, gap, action }) =>
    Effect.gen(function* () {
      const offered = action + " @" + name;
      const seen: (string | undefined)[] = [];
      const p = yield* openPrompt("prompt").pipe(
        Effect.provideService(LineHost, {
          prepare: ({ source, question }) =>
            Effect.sync(() => {
              if (source === offered)
                return {
                  _tag: "confirmationRequired",
                  question: { id: name, line: offered + " --yes", details: ["ends"] },
                } as const;
              seen.push(question);
              return { _tag: "pending" } as const;
            }),
          admit: () => Effect.die("unexpected dispatch"),
        }),
      );
      yield* p.line(offered);
      const answer = p.line(
        gap + action + gap + "@" + name + gap + "--yes" + gap,
        Program.DeliveryId.make(name),
      );
      yield* answer;
      yield* answer;
      yield* p.line((action === "stop" ? "kill" : "stop") + " @" + name + " --yes");
      expect(seen).toEqual([name, name, undefined]);
    }).pipe(Effect.scoped),
  checks,
);

it.effect.prop(
  "S15 a remembered question goes with every `--yes`, only `line` says that it was asked, and a retry keeps both",
  { name: identifier, gap, action: from("stop", "kill") },
  ({ name, gap, action }) =>
    Effect.gen(function* () {
      const offered = action + " @" + name;
      const source = gap + action + gap + "@" + name + gap + "--yes" + gap;
      let seen: unknown[] = [];
      const p = yield* openPrompt("prompt").pipe(
        Effect.provideService(LineHost, {
          prepare: (line) =>
            Effect.sync(() => {
              if (line.source === offered)
                return {
                  _tag: "confirmationRequired",
                  question: { id: name, line: offered + " --yes", details: ["ends"] },
                } as const;
              seen.push([line.question, line.kind]);
              return { _tag: "pending" } as const;
            }),
          admit: () => Effect.die("unexpected dispatch"),
        }),
      );
      const none = [undefined, undefined];
      const guess = [name, undefined];
      const answer = [name, "job"];
      const confirmed = { source, question: name, kind: "job" } as const;
      const key = (first: string) => Program.DeliveryId.make(name + first);
      const both = Effect.fnUntraced(function* (id: Program.DeliveryId) {
        yield* p.submit({ source }, id);
        yield* p.line(source, id);
      });
      // No question came yet.
      yield* p.submit({ source }, key("early"));
      yield* p.line(source, key("typed"));
      expect(seen).toEqual([none, none]);
      yield* p.line(offered);
      seen = [];
      yield* p.submit({ source }, key("late"));
      yield* p.line(source, key("read"));
      yield* p.submit(confirmed, key("meant"));
      yield* p.submit(confirmed, key("meant"));
      expect(seen).toEqual([guess, answer, answer, answer]);
      seen = [];
      for (const first of ["early", "typed", "late", "read", "meant"]) yield* both(key(first));
      expect(seen).toEqual([none, none, guess, answer, answer].flatMap((pair) => [pair, pair]));
    }).pipe(Effect.scoped),
  checks,
);

it.effect.prop(
  "CF6 a typed input sent again under its key only looks at the question it showed, and no question comes without a kind",
  { name: identifier },
  ({ name }) =>
    Effect.gen(function* () {
      const seen: unknown[] = [];
      const line = "@" + name + " fix";
      const question = { id: "q", details: [name], line } as const;
      const prompt = yield* openPrompt("prompt").pipe(
        Effect.provideService(LineHost, {
          prepare: ({ question: id, kind }) =>
            Effect.sync(() => {
              seen.push({ id, kind });
              return { _tag: "confirmationRequired", question } as const;
            }),
          look: ({ question: id }) =>
            Effect.sync(() => {
              seen.push({ look: id });
              return { _tag: "over", why: "over" } as const;
            }),
          admit: () => Effect.die("unexpected dispatch"),
        }),
      );
      const send = prompt.line(line, Program.DeliveryId.make(name));
      expect(yield* send).toHaveProperty("question.id", "q");
      expect(yield* send).toMatchObject({ _tag: "refused", fault: { explanation: "over" } });
      expect(yield* prompt.look({ source: line })).toEqual({ _tag: "over", why: "over" });
      yield* prompt.submit({ source: line, question: "q", kind: "script" });
      expect(seen).toEqual([
        { id: undefined, kind: undefined },
        { look: "q" },
        { look: undefined },
        { id: "q", kind: "script" },
      ]);
    }).pipe(Effect.scoped),
  checks,
);
