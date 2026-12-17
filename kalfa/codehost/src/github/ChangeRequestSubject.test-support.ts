import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, Effect, Layer, Option, Ref, Schema } from "effect";

import * as Author from "../Author.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import type { ChangeRequestSeed, ChangeRequestSubject } from "../ChangeRequestTest.test-support.ts";
import { changeId } from "../CodeHost.test-support.ts";
import type { Trouble } from "../CodeHostTest.test-support.ts";
import { onChangeRequest, type HeldComment } from "../Comment.test-support.ts";
import * as Comment from "../Comment.ts";
import {
  asked,
  NEVER_WAIT,
  OnePull,
  onePull,
  POLL,
  pullPages,
  raw,
  toPull,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { ClosePull, PostComment, PostPull } from "./Routes.ts";

interface Held extends ChangeRequestSeed {
  readonly comments: ReadonlyArray<HeldComment>;
  readonly trouble: Readonly<Partial<Record<"open" | "close", Trouble>>>;
}

class Pulls extends Context.Service<Pulls, Ref.Ref<Held>>()("@kalfa/codehost/github/test/Pulls") {}

type Answer = readonly [GitHubTest.Answer, Held];

const json = (route: GitHub.RouteName, status: number, value: unknown) =>
  raw(route, status, JSON.stringify(value));

const writeTrouble = (route: GitHub.RouteName, trouble: Trouble | undefined) =>
  trouble === undefined
    ? undefined
    : trouble._tag === "Unclear"
      ? json(route, 500, { message: "Internal Server Error" })
      : json(route, trouble._tag === "HostUnavailable" ? 429 : 403, { message: "Refused" });

const mutates = (trouble: Trouble | undefined) =>
  trouble === undefined || (trouble._tag === "Unclear" && trouble.applies);

const readOpen = Schema.decodeUnknownSync(
  Schema.Struct({
    head: Schema.String,
    head_repo: Schema.optionalKey(Schema.String),
    base: Schema.String,
    title: Schema.String,
    body: Schema.String,
    draft: Schema.Boolean,
  }),
);
const readNote = Schema.decodeUnknownSync(Schema.Struct({ body: Schema.String }));

const open = (now: Held, request: GitHub.Request): Answer => {
  const body = readOpen(request.body);
  const [first, remote] = body.head.split(":");
  const base = now.branches.find(
    (ref) => ref.repository === asked(request) && ref.name === body.base,
  );
  const head = now.branches.find((ref) =>
    remote === undefined
      ? ref.repository === (body.head_repo ?? asked(request)) && ref.name === first
      : ref.repository.split("/")[0] === first && ref.name === remote,
  );
  const invalid = (entry: object) =>
    json(request.route, 422, { message: "Validation Failed", errors: [entry] });
  if (head === undefined || base === undefined) {
    return [
      invalid({
        resource: "PullRequest",
        field: head === undefined ? "head" : "base",
        code: "missing",
      }),
      now,
    ];
  }
  const list = now.changeRequests.filter((each) => each.id.repository === asked(request));
  if (
    list.some(
      (each) =>
        (each._tag === "Open" || each._tag === "Draft") &&
        each.target === base.name &&
        each.source.name === head.name &&
        Option.contains(each.source.repository, head.repository),
    )
  ) {
    const owner = head.repository.split("/")[0];
    return [
      invalid({
        resource: "PullRequest",
        code: "custom",
        message: `A pull request already exists for ${owner}:${head.name}.`,
      }),
      now,
    ];
  }
  const number =
    Math.max(
      0,
      ...list.map((each) => each.id.number),
      ...now.issues
        .filter((each) => each.repository === base.repository)
        .map((each) => each.number),
    ) + 1;
  const fields = {
    id: changeId(base.repository, number),
    source: new ChangeRequest.SourceBranch({
      repository: Option.some(head.repository),
      name: head.name,
    }),
    target: base.name,
    newest: head.commit,
    title: body.title,
    description: body.body,
    author: new Author.Account({ account: now.author }),
  };
  const pull = body.draft ? new ChangeRequest.Draft(fields) : new ChangeRequest.Open(fields);
  const trouble = now.trouble.open;
  return [
    writeTrouble(request.route, trouble) ?? json(request.route, 201, toPull(pull)),
    mutates(trouble) ? { ...now, changeRequests: [...now.changeRequests, pull] } : now,
  ];
};

const reply = (now: Held, request: GitHub.Request): Answer => {
  if (request.auth._tag !== "Login")
    return [json(request.route, 401, { message: "Bad credentials" }), now];
  const pulls = now.changeRequests.filter((each) => each.id.repository === asked(request));
  const number = Number(request.params["pull_number"] ?? request.params["issue_number"]);
  const found = pulls.find((each) => each.id.number === number);
  const notFound = json(request.route, 404, { message: "Not Found" });
  const trouble = now.trouble.close;

  switch (request.route) {
    case "GET /repos/{owner}/{repo}/pulls":
      return [pullPages([pulls.map(toPull)]), now];
    case OnePull.route:
      return [found === undefined ? notFound : onePull(toPull(found)), now];
    case PostPull.route:
      return open(now, request);
    case ClosePull.route: {
      if (found === undefined) return [notFound, now];
      const closed = new ChangeRequest.Closed({ ...found, _tag: "Closed" });
      // To model an unclear composite write that applied both steps, confirm PATCH and lose the note reply.
      const broken =
        trouble?._tag === "Unclear" && trouble.applies
          ? undefined
          : writeTrouble(request.route, trouble);
      return [
        broken ?? json(request.route, 200, toPull(closed)),
        broken === undefined
          ? {
              ...now,
              changeRequests: now.changeRequests.map((each) => (each === found ? closed : each)),
            }
          : now,
      ];
    }
    case PostComment.route: {
      if (found === undefined) return [notFound, now];
      const { body } = readNote(request.body);
      const id = Comment.CommentId.make(now.comments.length + 1);
      const comment = { id, on: onChangeRequest(found.id.repository, number), text: body };
      return [
        writeTrouble(request.route, trouble) ??
          GitHubTest.answer(
            PostComment,
            () => ({ id: Number(id), html_url: "https://example.test/comment" }),
            {
              status: 201,
            },
          ),
        mutates(trouble) ? { ...now, comments: [...now.comments, comment] } : now,
      ];
    }
    default:
      throw new Error(`the pull fixture does not answer ${request.route}`);
  }
};

const github = Layer.effect(
  GitHub.GitHub,
  Pulls.use((cell) =>
    Effect.succeed(
      GitHub.GitHub.of({
        poll: POLL,
        send: (request) =>
          Ref.modify(cell, (now) => reply(now, request)).pipe(
            Effect.flatMap((answer) =>
              GitHub.GitHub.use((fake) => fake.send(request)).pipe(
                Effect.provide(GitHubTest.layer([answer], NEVER_WAIT)),
              ),
            ),
          ),
      }),
    ),
  ),
);

export const changeRequestSubject: ChangeRequestSubject<Pulls> = {
  host: (seed, settings) =>
    CodeHostGitHub.layer(settings).pipe(
      Layer.provide(github),
      Layer.provideMerge(
        Layer.effect(Pulls, Ref.make<Held>({ ...seed, comments: [], trouble: {} })),
      ),
    ),
  branch: (repository, name) =>
    Pulls.use((cell) =>
      Ref.get(cell).pipe(
        Effect.map((now) =>
          Option.fromUndefinedOr(
            now.branches.find((each) => each.repository === repository && each.name === name)
              ?.commit,
          ),
        ),
      ),
    ),
  comments: Pulls.use((cell) => Ref.get(cell).pipe(Effect.map((now) => now.comments))),
  trouble: (name, trouble) =>
    Pulls.use((cell) =>
      Ref.update(cell, (now) => {
        const next = { ...now.trouble };
        if (Option.isSome(trouble)) next[name] = trouble.value;
        else delete next[name];
        return { ...now, trouble: next };
      }),
    ),
};
