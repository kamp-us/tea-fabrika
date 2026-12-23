import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, Effect, Layer, Option, Ref, Schema } from "effect";

import * as Check from "../Check.ts";
import type { PostCheckSubject } from "../CodeHostTest.test-support.ts";
import { asked, NEVER_WAIT, POLL, raw } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { CombinedStatus, CreateCheckRun, ListNamedCheckRuns, UpdateCheckRun } from "./Routes.ts";

type Subject = PostCheckSubject<HeldChecks>;
type Seed = Parameters<Subject["host"]>[0];
type Trouble = Parameters<Subject["trouble"]>[0];

const Payload = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  head_sha: Schema.optionalKey(Schema.String),
  status: Schema.Literals(["queued", "completed"]),
  conclusion: Schema.optionalKey(Schema.Literals(["success", "failure", "neutral"])),
  output: Schema.optionalKey(Schema.Struct({ title: Schema.String, summary: Schema.String })),
});
const readPayload = Schema.decodeUnknownSync(Payload);

type Run = {
  readonly id: number;
  readonly name: Check.CheckName;
  readonly head_sha: string;
  readonly status: "queued" | "completed";
  readonly conclusion: "success" | "failure" | "neutral" | null;
  readonly started_at: null;
  readonly completed_at: string | null;
  readonly details_url: null;
  readonly output: { readonly title: string | null; readonly summary: string | null };
};

type Held = {
  readonly seed: Seed;
  readonly runs: ReadonlyArray<{ readonly repository: string; readonly run: Run }>;
  readonly nextId: number;
  readonly trouble: Trouble;
};

class HeldChecks extends Context.Service<HeldChecks, Ref.Ref<Held>>()(
  "@kalfa/codehost/github/test/HeldChecks",
) {}

const response = (request: GitHub.Request, status: number, body: unknown): GitHubTest.Answer =>
  raw(request.route, status, JSON.stringify(body));

const resultFor = (trouble: Trouble, request: GitHub.Request) =>
  Option.match(trouble, {
    onNone: () => undefined,
    onSome: (fault) =>
      fault._tag === "HostUnavailable"
        ? raw(request.route, 403, "{}", { "retry-after": "100" })
        : response(request, fault._tag === "HostRefused" ? 403 : 502, {}),
  });

const reply = (held: Held, request: GitHub.Request): readonly [GitHubTest.Answer, Held] => {
  const repository = asked(request);
  if (request.method === "GET") {
    const commit = request.params["ref"];
    if (!held.seed.some((at) => at.repository === repository && at.commit === commit))
      return [response(request, 404, {}), held];
    if (request.route === CombinedStatus.route)
      return [response(request, 200, { sha: commit, statuses: [] }), held];
    if (request.route !== ListNamedCheckRuns.route)
      throw new Error(`Unexpected check read: ${request.route}`);
    const name = request.query["check_name"];
    const check_runs = held.runs
      .filter((each) => each.repository === repository && each.run.head_sha === commit)
      .map(({ run }) => run)
      .filter((run) => name === undefined || run.name === name);
    return [response(request, 200, { check_runs, total_count: check_runs.length }), held];
  }

  if (request.route !== CreateCheckRun.route && request.route !== UpdateCheckRun.route)
    throw new Error(`Unexpected check write: ${request.route}`);
  const payload = readPayload(request.body);
  const creates = request.route === CreateCheckRun.route;
  const previous = held.runs.find(
    (each) =>
      each.repository === repository && String(each.run.id) === request.params["check_run_id"],
  )?.run;
  if (request.route === UpdateCheckRun.route && previous === undefined)
    return [response(request, 404, {}), held];
  const name = creates ? payload.name : previous?.name;
  const head = creates ? payload.head_sha : previous?.head_sha;
  if (
    name === undefined ||
    head === undefined ||
    !held.seed.some((at) => at.repository === repository && at.commit === head)
  )
    return [response(request, 422, {}), held];

  const run: Run = {
    id: previous?.id ?? held.nextId,
    name: Check.CheckName.make(name),
    head_sha: head,
    status: payload.status,
    conclusion: payload.conclusion ?? null,
    started_at: null,
    completed_at: payload.status === "completed" ? "2024-01-01T10:00:00Z" : null,
    details_url: null,
    // GitHub keeps what an update leaves out.
    output: payload.output ?? previous?.output ?? { title: null, summary: null },
  };
  const broken = resultFor(held.trouble, request);
  const fault = Option.getOrUndefined(held.trouble);
  const applies = fault === undefined || (fault._tag === "Unclear" && fault.applies);
  return [
    broken ?? response(request, creates ? 201 : 200, run),
    applies
      ? {
          ...held,
          nextId: creates ? held.nextId + 1 : held.nextId,
          runs: [...held.runs.filter((each) => each.run !== previous), { repository, run }],
        }
      : held,
  ];
};

const github = Layer.effect(
  GitHub.GitHub,
  Effect.map(HeldChecks, (cell) =>
    GitHub.GitHub.of({
      poll: POLL,
      send: (request) =>
        Ref.modify(cell, (held) => reply(held, request)).pipe(
          Effect.flatMap((answer) =>
            GitHub.GitHub.use((fake) => fake.send(request)).pipe(
              Effect.provide(GitHubTest.layer([answer], NEVER_WAIT)),
            ),
          ),
        ),
    }),
  ),
);

/** The text GitHub holds for each run, as it was sent. */
export const heldOutputs = HeldChecks.use((cell) =>
  Effect.map(Ref.get(cell), ({ runs }) => runs.map(({ run }) => run.output)),
);

const fromRun = ({ name, conclusion }: Run) =>
  new Check.Check({
    name,
    state:
      conclusion === "success"
        ? "Passed"
        : conclusion === "failure"
          ? "Failed"
          : conclusion === "neutral"
            ? "None"
            : "Pending",
  });

export const postCheckSubject: Subject = {
  childSpans: (path) => {
    const lookup = ListNamedCheckRuns.route;
    const lookupAttributes = { "http.request.method": "GET", "kalfa.github.operation": lookup };
    const children = [
      { name: "github.pages", parent: 0, attributes: lookupAttributes },
      {
        name: "github.call",
        parent: 1,
        attributes: { ...lookupAttributes, "kalfa.github.page": 1 },
      },
    ];
    if (path === "missing") return children;
    const route = path === "create" ? CreateCheckRun : UpdateCheckRun;
    return [
      ...children,
      {
        name: "github.call",
        parent: 0,
        attributes: { "http.request.method": route.method, "kalfa.github.operation": route.route },
      },
    ];
  },
  host: (seed, settings) =>
    CodeHostGitHub.layer(settings).pipe(
      Layer.provide(github),
      Layer.provideMerge(
        Layer.effect(
          HeldChecks,
          Ref.make<Held>({ seed, runs: [], nextId: 1, trouble: Option.none() }),
        ),
      ),
    ),
  stored: (repository, commit) =>
    HeldChecks.use((cell) =>
      Effect.map(Ref.get(cell), ({ runs }) =>
        runs
          .filter((each) => each.repository === repository && each.run.head_sha === commit)
          .map(({ run }) => fromRun(run)),
      ),
    ),
  trouble: (trouble) =>
    HeldChecks.use((cell) => Ref.update(cell, (held) => ({ ...held, trouble }))),
};
