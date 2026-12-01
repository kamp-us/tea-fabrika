import { expect } from "@effect/vitest";
import { Arbitrary, Cause, Clock, Effect, Exit, Layer, Option, Redacted, Schema, type Tracer } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { between, json, spanText } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { liveSettings, reply } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import * as Settings from "./Settings.ts";

export const CheckRuns = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", {
  query: { check_name: Schema.String },
  success: Schema.Struct({
    check_runs: Schema.Array(Schema.Struct({ id: Schema.Int, status: Schema.Literal("queued") })),
  }),
});

export const snapshot = (n: number) => ({ check_runs: [{ id: n, status: "queued" }] });

export const watchFixture = (n: number) => {
  const markers = [`filled-repo-${n}`, `query-check-${n}`, `wire-name-${n}`] as const;
  const [repo, check_name, name] = markers;
  const input = { params: { owner: "o", repo, ref: "main" }, query: { check_name } };
  const wires = [
    { check_runs: [{ id: n, status: "queued" as const, name }] },
    { check_runs: [{ id: n, status: "queued" as const, name: `${name}-new` }] },
    { check_runs: [{ id: n + 1, status: "queued" as const, name }] },
    { check_runs: [{ status: "queued" as const, name, id: n + 1 }] },
  ] as const;

  return { input, markers, wires };
};

export const ids = between(1, 10_000);

export const cadence = Arbitrary.all({
  // Both settings differ from 30 s and from each other. The hold exceeds either interval.
  first: between(1, 9),
  second: between(10, 19),
  extraMillis: between(1, 999),
});

export const watchLive = (seconds: number, sent: Array<number>, holdSecond: Effect.Effect<void>) =>
  GitHubLive.layer({
    login: new GitHub.Login.Token({ token: Redacted.make("") }),
    settings: {
      ...liveSettings({ apiUrl: "https://watch.invalid" }),
      pollInterval: Schema.decodeSync(Settings.PollInterval)(`${seconds} seconds`),
    },
  }).pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) =>
          Effect.gen(function* () {
            expect(url.href).toBe("https://watch.invalid/zen");
            expect(request.headers.authorization).toBeUndefined();
            const read = sent.push(yield* Clock.currentTimeMillis);
            if (read === 2) {
              yield* holdSecond;
            }

            return HttpClientResponse.fromWeb(request, reply(`answer ${read}`, 200, { "content-type": "text/plain" }));
          }),
        ),
      ),
    ),
  );

export const badAnswer = (n: number) => json({ check_runs: [{ id: false, status: "queued", name: `wire-name-${n}` }] });

export const rendered = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit)
    ? Cause.prettyErrors(exit.cause, { includeCauseInStack: true })
        .flatMap((error) => [String(error), error.stack ?? ""])
        .join("\n")
    : "";

export const checkWatchSpans = (
  spans: ReadonlyArray<Tracer.Span>,
  operation: GitHub.AnyRoute,
  reads: ReadonlyArray<{ readonly status?: number | undefined; readonly failed?: boolean }>,
  failed: boolean,
  markers: ReadonlyArray<string>,
) => {
  expect(spans.map((span) => span.name)).toEqual(["github.watch", ...reads.map(() => "github.call")]);
  const [root, ...children] = spans;

  expect(root?.status._tag).toBe("Ended");
  expect(root?.status._tag === "Ended" && Exit.isFailure(root.status.exit)).toBe(failed);
  for (const [index, child] of children.entries()) {
    expect(Option.getOrUndefined(child.parent)?.spanId).toBe(root?.spanId);
    expect(child.status._tag).toBe("Ended");
    expect(child.status._tag === "Ended" && Exit.isFailure(child.status.exit)).toBe(reads[index]?.failed ?? false);
    expect(child.attributes.get("http.response.status_code")).toBe(reads[index]?.status);
  }

  for (const span of spans) {
    expect(span.attributes.get("http.request.method")).toBe("GET");
    expect(span.attributes.get("kalfa.github.operation")).toBe(operation.route);
    const text = `${spanText(span)}\n${span.status._tag === "Ended" ? rendered(span.status.exit) : ""}`;
    for (const marker of markers) {
      expect(text).not.toContain(marker);
    }
  }
};
