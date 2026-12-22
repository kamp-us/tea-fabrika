/**
 * Why a run of GitHub's failed, in the words a person reads: each failed job, its failed step, and the notes GitHub pinned to the job or, without a
 * useful note, the end of the job's log.
 */
import * as GitHub from "@kalfa/github";
import { Effect } from "effect";

import * as Routes from "./Routes.ts";

/** What GitHub writes on every job a command failed in. It says nothing of the fault. */
const GENERIC = /^Process completed with exit code \d+\.?$/u;

/** The time GitHub writes before each line of a log. */
const TIME = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /gmu;

const encoder = new TextEncoder();
const size = (text: string) => encoder.encode(text).length;

/** The longest start of a text within `room` bytes. No character is cut in two. */
const startOf = (text: string, room: number) =>
  text.slice(0, encoder.encodeInto(text, new Uint8Array(room)).read);

/** The longest end of a text within `room` bytes. No character is cut in two. */
const endOf = (text: string, room: number) => {
  const bytes = encoder.encode(text);
  let start = Math.max(0, bytes.length - room);
  while (((bytes[start] ?? 0) & 0xc0) === 0x80) start += 1;
  return new TextDecoder().decode(bytes.subarray(start));
};

/** One failed job as a person reads it: its name and step, then what it said. */
export interface Block {
  readonly job: string;
  readonly title: string;
  readonly body: string;
  readonly cut: typeof startOf;
}

/** Reads what one failed job said. What cannot be read is left out: the job's verdict stands without it. */
export const read = Effect.fnUntraced(function* (
  repo: { readonly owner: string; readonly repo: string },
  job: Routes.Job,
) {
  const step = job.steps?.find((each) => each.conclusion === "failure")?.name;
  const title = job.name + (step === undefined ? "" : `, step ${step}`);
  const notes = yield* GitHub.call(Routes.ListAnnotations, {
    params: { ...repo, check_run_id: job.id },
    query: { per_page: 100 },
  }).pipe(Effect.orElseSucceed((): ReadonlyArray<Routes.Annotation> => []));
  const useful = notes.flatMap(({ message, annotation_level: level, path, start_line: line }) =>
    level !== "failure" || !message || GENERIC.test(message)
      ? []
      : // GitHub pins a note of no file to its own folder.
        [path === undefined || path === ".github" ? message : `${path}:${line ?? 1} ${message}`],
  );
  if (useful.length > 0)
    return { job: job.name, title, body: useful.join("\n"), cut: startOf } satisfies Block;
  const log = yield* GitHub.call(Routes.JobLog, { params: { ...repo, job_id: job.id } }).pipe(
    Effect.orElseSucceed(() => ""),
  );
  return {
    job: job.name,
    title,
    body: log.replace(TIME, "").trimEnd(),
    cut: endOf,
  } satisfies Block;
});

/** The blocks as one text of at most `bytes` bytes: every title that fits, then an equal share of the rest for each body. */
export const text = (blocks: ReadonlyArray<Block>, bytes: number): string => {
  let room = bytes;
  const shown = blocks.filter(({ title }, index) => {
    // One newline before each title but the first, and one before each body.
    const cost = size(title) + (index === 0 ? 0 : 1);
    if (cost > room) return false;
    room -= cost;
    return true;
  });
  const bodies = new Map<Block, string>();
  // The shortest goes first, so what it leaves of its share is there for the longer ones.
  const waiting = shown
    .filter(({ body }) => body !== "")
    .toSorted((a, b) => size(a.body) - size(b.body));
  for (const [index, block] of waiting.entries()) {
    const share = Math.floor(room / (waiting.length - index)) - 1;
    const body = share > 0 ? block.cut(block.body, share) : "";
    if (body === "") continue;
    bodies.set(block, "\n" + body);
    room -= size(body) + 1;
  }
  return shown.map((block) => block.title + (bodies.get(block) ?? "")).join("\n");
};
