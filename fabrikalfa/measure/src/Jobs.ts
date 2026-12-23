/**
 * Which jobs a job of the queue build waited on, read from the checkout's `check.yaml`. GitHub names a finished job by
 * its shown name, so each `name:` of the file is matched against it.
 */
import { Option, Result, Schema } from "effect";
import { parse as parseYaml } from "yaml";

import { type Known, known, unknown } from "./Snapshot.ts";

/** A workflow's name, and each of its jobs with the ids it needs. */
export interface JobGraph {
  readonly workflow: string;
  readonly jobs: ReadonlyArray<{
    readonly id: string;
    readonly needs: ReadonlyArray<string>;
    readonly shownAs: (name: string) => boolean;
  }>;
}

const File = Schema.Struct({
  name: Schema.String,
  jobs: Schema.Record(
    Schema.String,
    Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      needs: Schema.optionalKey(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
    }),
  ),
});

const EXPRESSION = /\$\{\{(.*?)\}\}/gsu;
const OUTCOME = /(?:&&|\|\|)\s*'([^']*)'/gu;

const literally = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/**
 * The names a job may be shown as. An expression that picks between texts, as `x && 'a' || 'b'`, is one of those texts;
 * any other is anything at all. A matrix job with no name of its own is shown as `id (values)`.
 */
const shownAs = (id: string, name: string | undefined): ((shown: string) => boolean) => {
  if (name === undefined) {
    return (shown) => shown === id || (shown.startsWith(`${id} (`) && shown.endsWith(")"));
  }
  // `split` on a pattern with a group gives plain text and expressions in turn.
  const pattern = name
    .split(EXPRESSION)
    .map((part, index) => {
      if (index % 2 === 0) {
        return literally(part);
      }
      const texts = [...part.matchAll(OUTCOME)].map(([, text = ""]) => literally(text));
      return texts.length === 0 ? ".+" : `(?:${texts.join("|")})`;
    })
    .join("");
  const whole = new RegExp(`^${pattern}$`, "u");
  return (shown) => whole.test(shown);
};

/** Reads a workflow file's text, or says why it cannot. */
export const parse = (text: string): Known<JobGraph> => {
  const file = Option.flatMap(
    Result.getSuccess(Result.try((): unknown => parseYaml(text))),
    Schema.decodeUnknownOption(File),
  );
  if (Option.isNone(file)) {
    return unknown("the workflow file does not read");
  }
  const jobs = Object.entries(file.value.jobs).map(([id, { name, needs = [] }]) => ({
    id,
    needs: typeof needs === "string" ? [needs] : needs,
    shownAs: shownAs(id, name),
  }));
  const ids = new Set(jobs.map(({ id }) => id));
  return jobs.every(({ needs }) => needs.every((need) => ids.has(need)))
    ? known({ workflow: file.value.name, jobs })
    : unknown("the workflow file needs a job that it does not have");
};

/** The shown names each shown name waited on. Unknown when a name fits no job or two, or a needed job is not there. */
export const waitedOn = (
  graph: JobGraph,
  names: ReadonlyArray<string>,
): Known<ReadonlyMap<string, ReadonlyArray<string>>> => {
  const shown = new Map<string, Array<string>>();
  const jobOf = new Map<string, JobGraph["jobs"][number]>();

  for (const name of names) {
    const [job, second] = graph.jobs.filter((each) => each.shownAs(name));
    if (job === undefined || second !== undefined) {
      return unknown("the build has a job that the workflow file does not know");
    }
    jobOf.set(name, job);
    shown.set(job.id, [...(shown.get(job.id) ?? []), name]);
  }

  const after = new Map<string, ReadonlyArray<string>>();
  for (const [name, { needs }] of jobOf) {
    const before = needs.map((need) => shown.get(need) ?? []);
    if (before.some((each) => each.length === 0)) {
      return unknown("the build lacks a job that another one waited on");
    }
    after.set(name, before.flat());
  }
  return known(after);
};
