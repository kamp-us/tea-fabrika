// leadlink.ts: what a lead link needs before it is signed. Today's lead tooling, run on our own laptop; it is not product.
//
//   leadLink(ticket, branch)   refuses (exit 5) unless `ticket` is an open ticket of the tracker or an open GitHub issue of this repo, and no
//                              open PR of another branch holds a commit with a note for it
//
// A lead link for a ticket whose open PR is on another branch becomes that ticket's newest lead link, outside that PR's chain, so the
// commits check reads the PR's own lead links as stale_link (staleSteps in next/apps/fabrika/src/exam/commits.ts). The PR's ticket is
// any note on its commits, signed or not: a refusal here only asks for another ticket.
import { Array as Arr, Effect, Option, Path, Predicate, Result, String as Str } from "effect";
import { dig, isCount, isSha, parseJson, present } from "./json.ts";
import { attempt, decode, git, home, refuse, text, words } from "./run.ts";

/** A lead link is signed under a real ticket: an open one in the tracker, or an open GitHub issue of this repo (the kalfa build tickets are issues). */
const realTicket = Effect.fn("leadlink.realTicket")(function* (ticket: string) {
  const path = yield* Path.Path;
  // A made-up number (ticket 0, 9902) is a link no ticket owns, and two such links collide as stale_link.
  // STEPCOMMIT_TICKETS names the command that lists the tracker's tickets (a test's stub); the default asks the app's own tracker.
  const common = Str.trim(text(yield* git("rev-parse", "--path-format=absolute", "--git-common-dir")));
  const mainDir = (process.env.MAIN ?? "") === "" ? path.dirname(common) : (process.env.MAIN ?? "");
  const stub = words(process.env.STEPCOMMIT_TICKETS);

  const [program = "", ...rest] =
    stub.length > 0 ? stub : ["node", `${mainDir}/apps/fabrika/src/cli.ts`, "post", "list", "--as", "lead"];

  const given = (process.env.FABRIKA_HOME ?? "") === "" ? undefined : process.env.FABRIKA_HOME;
  const trackerHome = given ?? path.join(home, "Library/Application Support/@kampus/fabrika-app");
  const listed = yield* attempt(program, rest, { env: { FABRIKA_HOME: trackerHome } });
  const readable = Option.filter(listed, (ran) => ran.code === 0);
  const open = Option.map(readable, (ran) => Arr.map([...text(ran).matchAll(/: #([0-9]+) open /g)], (m) => m[1]));

  if (Option.exists(open, (numbers) => numbers.includes(ticket))) {
    return;
  }

  // Not an open tracker ticket: is it an open GitHub issue? A pull request answers `issue view` too, and its url says /pull/.
  const viewed = yield* attempt("gh", ["issue", "view", ticket, "--json", "state,url"]);

  const issue = Option.flatMap(
    Option.filter(viewed, (ran) => ran.code === 0),
    (ran) => parseJson(text(ran)),
  );

  const url = Option.flatMap(issue, (i) => dig(i, "url"));
  const state = Option.flatMap(issue, (i) => dig(i, "state"));
  const issuePage = Option.exists(url, (u) => Predicate.isString(u) && u.includes("/issues/"));

  // GitHub answered "no such issue" (exit 1 and its own words), as against not answering at all.
  const answered =
    Option.isSome(issue) || Option.exists(viewed, (ran) => decode(ran.err).includes("Could not resolve"));

  if (issuePage && Option.exists(state, (s) => s === "OPEN")) {
    return;
  }

  if (!answered) {
    return yield* refuse(
      `a lead link cannot be signed: ticket ${ticket} is not an open tracker ticket${Option.isNone(open) ? " (the tracker cannot be read)" : ""} and GitHub cannot say if it is an open issue`,
      5,
    );
  }

  return yield* refuse(
    `unknown_ticket: ${ticket} is not an open tracker ticket or an open GitHub issue; sign a lead link under the ticket of the work (file one with tracker_file when there is none), never a made-up number`,
    5,
  );
});

// gh pr list --json commits asks for every author too, which GitHub refuses as too big.
const OPEN_PRS =
  "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:100){totalCount nodes{number headRefName baseRefOid headRefOid commits(first:100){totalCount nodes{commit{oid}}}}}}}";

/** An unexpected shape in what GitHub said about the open PRs, as a refusal. */
const unreadable = (problem: string) =>
  refuse(`open PRs cannot be read, so a lead link cannot be checked: ${problem}`, 5);

/** One open PR as the read checked it. `base` and `tip` are what GitHub said, unchecked until a compare needs them. */
type Pr = {
  readonly number: number;
  readonly head: string;
  readonly base: unknown;
  readonly tip: unknown;
  readonly total: number;
  readonly oids: ReadonlyArray<string>;
};

const readPrs = Effect.fn("leadlink.readPrs")(function* () {
  const listed = yield* attempt("gh", [
    "api",
    "graphql",
    "-F",
    "owner={owner}",
    "-F",
    "name={repo}",
    "-f",
    `query=${OPEN_PRS}`,
  ]);

  if (Option.isNone(listed)) {
    return yield* unreadable("gh could not start");
  }

  if (listed.value.code !== 0) {
    return yield* unreadable(Str.trim(decode(listed.value.err)));
  }

  const response = parseJson(text(listed.value));

  if (
    Option.isNone(response) ||
    !Predicate.isObject(response.value) ||
    Option.exists(dig(response.value, "errors"), present)
  ) {
    return yield* unreadable("unexpected answer");
  }

  const prs = dig(response.value, "data", "repository", "pullRequests");
  const nodes = Option.flatMap(prs, (p) => dig(p, "nodes"));
  const total = Option.flatMap(prs, (p) => dig(p, "totalCount"));

  if (Option.isNone(nodes) || Option.isNone(total)) {
    return yield* unreadable("unexpected answer");
  }

  if (!Array.isArray(nodes.value) || !isCount(total.value) || total.value !== nodes.value.length) {
    return yield* unreadable("more open PRs than one read holds or an invalid PR count");
  }

  const rows: Array<Pr> = [];

  for (const pr of nodes.value) {
    const number = dig(pr, "number");
    const head = dig(pr, "headRefName");
    const commits = dig(pr, "commits", "nodes");
    const expected = dig(pr, "commits", "totalCount");

    if (Option.isNone(number) || Option.isNone(head) || Option.isNone(commits) || Option.isNone(expected)) {
      return yield* unreadable("unexpected PR row");
    }

    if (
      !isCount(number.value) ||
      number.value < 1 ||
      Arr.some(rows, (row) => row.number === number.value) ||
      !Predicate.isString(head.value) ||
      head.value === ""
    ) {
      return yield* unreadable("invalid or duplicate PR row");
    }

    if (!Array.isArray(commits.value) || !isCount(expected.value) || expected.value < commits.value.length) {
      return yield* unreadable("invalid PR commit count");
    }

    const oids: Array<string> = [];

    for (const item of commits.value) {
      const oid = dig(item, "commit", "oid");

      if (Option.isNone(oid)) {
        return yield* unreadable("unexpected PR commit");
      }

      if (!isSha(oid.value)) {
        return yield* unreadable("invalid PR commit SHA");
      }

      if (oids.includes(oid.value)) {
        return yield* unreadable("repeated PR commit SHA");
      }

      oids.push(oid.value);
    }

    rows.push({
      number: number.value,
      head: head.value,
      base: Option.getOrNull(dig(pr, "baseRefOid")),
      tip: Option.getOrNull(dig(pr, "headRefOid")),
      total: expected.value,
      oids,
    });
  }

  return rows;
});

/** A PR whose commits the first read did not hold whole: every commit of it, by GitHub's own compare, checked page by page. */
const comparePr = Effect.fn("leadlink.comparePr")(function* (pr: Pr) {
  const { base, tip, total } = pr;

  if (!isSha(base) || !isSha(tip)) {
    return yield* unreadable(`PR ${pr.number} has invalid frozen refs`);
  }

  const compared = yield* attempt("gh", [
    "api",
    "--paginate",
    "--slurp",
    `repos/{owner}/{repo}/compare/${base}...${tip}?per_page=100`,
  ]);

  if (Option.isNone(compared)) {
    return yield* unreadable("gh could not start");
  }

  if (compared.value.code !== 0) {
    return yield* unreadable(`compare request failed: ${Str.trim(decode(compared.value.err))}`);
  }

  const parsed = parseJson(text(compared.value));

  if (Option.isNone(parsed)) {
    return yield* unreadable("compare response was not valid JSON");
  }

  const pages = parsed.value;

  if (!Array.isArray(pages) || pages.length !== Math.floor((total + 99) / 100)) {
    return yield* unreadable(`PR ${pr.number} compare pages are incomplete`);
  }

  const oids: Array<string> = [];

  for (const [index, page] of pages.entries()) {
    const counts = [dig(page, "ahead_by"), dig(page, "total_commits")];

    if (!Arr.every(counts, (count) => Option.exists(count, (c) => isCount(c) && c === total))) {
      return yield* unreadable(`PR ${pr.number} compare count changed`);
    }

    if (!Option.exists(dig(page, "base_commit", "sha"), (sha) => sha === base)) {
      return yield* unreadable(`PR ${pr.number} compare refs changed`);
    }

    const listed = Option.getOrNull(dig(page, "commits"));

    if (!Array.isArray(listed) || listed.length !== Math.min(100, total - index * 100)) {
      return yield* unreadable(`PR ${pr.number} compare page is incomplete`);
    }

    for (const commit of listed) {
      const oid = Option.getOrNull(dig(commit, "sha"));

      if (!isSha(oid)) {
        return yield* unreadable(`PR ${pr.number} compare has an invalid commit SHA`);
      }

      if (oids.includes(oid)) {
        return yield* unreadable(`PR ${pr.number} compare repeats a commit SHA`);
      }

      oids.push(oid);
    }
  }

  if (oids.length !== total || oids.length === 0 || oids[oids.length - 1] !== tip) {
    return yield* unreadable(`PR ${pr.number} compare count or tip changed`);
  }

  return oids;
});

/** The commits of each open PR, whole, or a refusal when the PRs cannot be read as one. */
const wholePrs = Effect.fn("leadlink.wholePrs")(function* () {
  const prs = yield* readPrs();
  const before = JSON.stringify(prs);
  const whole: Array<Pr> = [];
  let compared = false;

  for (const pr of prs) {
    if (pr.oids.length === pr.total) {
      whole.push(pr);

      continue;
    }

    const oids = yield* comparePr(pr);

    if (!Arr.every(pr.oids, (oid) => oids.includes(oid))) {
      return yield* unreadable(`PR ${pr.number} compare omitted a listed PR commit`);
    }

    whole.push({ ...pr, oids });
    compared = true;
  }

  if (compared && JSON.stringify(yield* readPrs()) !== before) {
    return yield* unreadable("open PR data changed during the check");
  }

  return whole;
});

/** The branch a quest's `-wip` branch is for. */
const questBranch = (branch: string): string =>
  Str.endsWith("-wip")(branch) ? branch.slice(0, -"-wip".length) : branch;

/** Refuse (exit 5) a lead link for `ticket` unless it is a real ticket that no open PR of another branch holds. */
export const leadLink = Effect.fn("leadlink.leadLink")(function* (ticket: string, branch: string) {
  yield* realTicket(ticket);

  const prs = yield* wholePrs();
  const listing = text(yield* git("notes", "--ref=fabrika", "list"));

  // A line is `<note blob> <commit>`; a commit's note is its blob.
  const notes = new Map(
    Arr.filterMap(Str.split(listing, "\n"), (line) => {
      const [blob = "", commit, ...more] = Str.split(Str.trim(line), /\s+/);

      return blob !== "" && commit !== undefined && more.length === 0
        ? Result.succeed([commit, blob] as const)
        : Result.failVoid;
    }),
  );

  const noteTicket = Effect.fn("leadlink.noteTicket")(function* (sha: string) {
    const blob = notes.get(sha);

    if (blob === undefined) {
      return Option.none();
    }

    return Option.flatMap(parseJson(text(yield* git("cat-file", "blob", blob))), (note) => dig(note, "ticket"));
  });

  for (const pr of prs) {
    if (questBranch(pr.head) === questBranch(branch)) {
      continue;
    }

    for (const oid of pr.oids) {
      if (Option.exists(yield* noteTicket(oid), (t) => t === ticket)) {
        return yield* refuse(
          `stale_link: ticket ${ticket}'s open PR ${pr.number} is on ${pr.head}; a lead link here would make that PR's lead links stale. Sign under a lead ticket of your own instead.`,
          5,
        );
      }
    }
  }
});
