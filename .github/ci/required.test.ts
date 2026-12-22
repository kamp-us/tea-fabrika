// Covers which names check.yaml's jobs report (ticket 3871). GitHub's ruleset for main counts a check by its name on the
// commit, whichever run reported it. So the branch CI makes for a build reports none of the names main requires, and a
// pull request, the merge queue and main report each of them once. The workflows are read as text: no YAML parser is a
// dependency here, and a job's name is one line.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

/** The checks GitHub's ruleset for main requires. The one list of them in the repo: change it with the ruleset. */
const REQUIRED = ["ci-required", "gitleaks"];

const folder = join(import.meta.dirname, "..", "workflows");

/** Each job of a workflow file by its id, with its `name:` line, which stands for the id when it has none. */
const jobsOf = (text: string) => {
  const [, jobs = ""] = text.split(/^jobs:$/mu);

  return jobs
    .split(/^(?= {2}[\w-]+:$)/mu)
    .slice(1)
    .map((job) => ({
      id: /^ {2}([\w-]+):$/mu.exec(job)?.[1] ?? "",
      name: /^ {4}name: (.+)$/mu.exec(job)?.[1],
    }));
};

/** The one form a job of a required name may take: another name on a CI branch and on a branch's delete. */
const TWO_NAMES =
  /^\$\{\{ \(github\.event\.deleted \|\| startsWith\(github\.ref, 'refs\/heads\/kalfa-ci\/'\)\) && '([\w-]+)' \|\| '([\w-]+)' \}\}$/u;

it("R1: a job that reports a name main requires reports another one on a CI branch, and each required name has one job", () => {
  // Plant: drop either job's `name:`; or give it the required name on a CI branch; or drop `github.event.deleted`.
  const jobs = readdirSync(folder)
    .filter((file) => file.endsWith(".yaml"))
    .flatMap((file) =>
      jobsOf(readFileSync(join(folder, file), "utf8")).map((job) => ({ ...job, file })),
    );
  const holders = jobs.flatMap(({ file, id, name = id }) => {
    const [, onBranch, elsewhere] = TWO_NAMES.exec(name) ?? [];
    const names = REQUIRED.some((each) => name.includes(each)) || REQUIRED.includes(id);

    return names ? [{ file, onBranch, elsewhere }] : [];
  });

  expect(jobs.length).toBeGreaterThan(REQUIRED.length);
  expect(holders.map(({ elsewhere }) => elsewhere).toSorted()).toEqual(REQUIRED.toSorted());

  for (const { file, onBranch } of holders) {
    expect(file).toBe("check.yaml");
    expect(onBranch).toBeDefined();
    expect(REQUIRED).not.toContain(onBranch);
  }
});
