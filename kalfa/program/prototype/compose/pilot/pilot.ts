// PROTOTYPE, throwaway, never merged. The model pilot: two conditions, one sheet, five cards, ten tasks.
// The conditions differ in one thing: whether an answer no route takes is a warning or an error, in the checker
// (`armed.unrouted`) and in one word of one line of the sheet. Everything else, including the tasks, is the same text.
// Spellings of the gates, families and races are placeholders, as in every tryout file.
import type { Armed } from "./grade.ts";
import type { Task } from "./refs.ts";

export type ConditionName = "warn" | "error";
export interface Condition { readonly name: ConditionName; readonly armed: Armed; readonly sheet: string; readonly cards: string; readonly instructions: string }

/** The sheet. One phrase differs between the conditions: `{SEVERITY}`, "a warning" or "an error". Under 45 lines, counted by `selfgrade`. */
const SHEET = `# Writing fabsh lines

A line wires programs into a flow. Each program's card, below, lists its args, its inputs and its answers.

- A step runs a program: \`review --by @kit as r\`. Name every step with \`as\`. \`@kit\` names a person.
- The first step starts the run. Every other step waits until a route sends it an input.
- Routes go in braces after a step: \`{ answer -> step.input, answer -> done }\`. \`done\` ends the run well, \`stopped\` badly.
- Steps are separated by \`;\`:
  \`review --by @kit as r { approved -> m.go { head: commit }, changes -> stopped } ; merge as m { merged -> done }\`
- A route sends the answer's value as it is. When the input's fields have other names or shapes, map them after the
  input: \`red -> b.fix { head: sha, notes: [log] }\`. The mapping sends exactly the fields you list. Write both sides of
  every field, even when the names match: \`sha: sha\`. On the right: a field of the answer (\`sha\`), a path (\`a.b\`), each
  item's field (\`comments[].text\`), a list (\`[log]\`), \`"text"\`, a number, or a record (\`{ a: x }\`).
- One answer to several steps at once: \`pushed -> r1.check { commit: head } & c.run { sha: head }\`.
- Wait for several answers, about the same push, in any order: a block of its own,
  \`{ r1.approved & c.green -> m.go { head: c.sha } }\`. In it, a path starts with the step's name.
- Wait for some of them: \`2 of (r1, r2, r3).approved as q { met -> m.go { head: commit }, unmet -> stopped }\`. \`q\` is a
  step. It answers \`met\` as soon as 2 have approved and \`unmet\` as soon as 2 can no longer. Each answer carries the
  fields all counted answers share (here \`commit\`) and \`answers\`, the list of them.
- One step per item of a list: \`review --by $owner as r[owner]\` is a family, one review per key (\`$owner\`). Send to it
  with a list from the answer: \`pushed -> r[owners].check { commit: head }\`. Wait for all of it:
  \`all of (r[*]).approved as q { met -> m.go { head: commit }, unmet -> stopped, empty -> stopped, limit -> stopped }\`.
  \`empty\` is an empty list. \`limit\` is too many items.
- The first answer wins: \`first of (r1, r2) as w stop open { approved -> m.go { head: commit }, changes -> stopped }\`.
  The winner's answer passes through. \`stop open\` tells the others to drop their work; it works only for a program
  whose card has a \`drop\` input. The others' later answers are ignored.
- Cap a loop: \`red max 3 -> b.fix { ... }\`. When the cap is used up, the step answers \`limit\`.

Rules:

- Each field the input needs must come from the answer, with a type that fits. \`title?\` means optional.
- The word after a type is its meaning: \`string git.commit\`, \`number money.usd\`. Never send one meaning where another
  is needed: a commit is not a branch, dollars are not cents. If nothing in the answer means what the input needs, do
  not force it: answer \`cannot: <why>\`.
- An answer listed under \`answers:\` on a card that no route takes is {SEVERITY}; when it comes, the run stops there.
- Every step also answers \`error\`, \`timeout\` and \`limit\`, shown on each card.
- If a task has two readings that give two different lines, do not pick one: answer \`ask: <one question>\`.

The checker answers a wrong line with a code, a column and what is wrong, and sometimes a hint. Fix the line from that.`;

/** Five programs by three authors who share no package: A and B write TypeScript, C publishes JSON only. */
const CARDS = `build (friend A, TypeScript, 1.0.0)
  what:    writes the change for a ticket; owners are the code owners of the files it touched
  args:    --ticket integer
  inputs:  fix { head: string git.commit, notes: string[], urgency?: "low" | "high" }
  answers: pushed { head: string git.commit, spent: number money.usd, owners: string[] }
           stuck { reason: string }

merge (friend A, TypeScript, 1.0.0)
  what:    merges a commit
  args:    none
  inputs:  go { head: string git.commit }
  answers: merged { head: string git.commit }

review (friend B, TypeScript, 1.0.0)
  what:    one reviewer, named by --by, looks at a commit
  args:    --by string
  inputs:  check { commit: string git.commit, title?: string }
           drop { commit: string git.commit }
  answers: approved { commit: string git.commit }
           changes { commit: string git.commit, comments: ({ file: string path, line: integer, text: string })[], level: "minor" | "major" | "blocking" }

ask (friend B, TypeScript, 1.0.0)
  what:    asks a person a yes or no question about a commit
  args:    --who string
  inputs:  question { text: string, about: string git.commit }
           drop { about: string git.commit }
  answers: yes { about: string git.commit }
           no { about: string git.commit, why?: string }

ci (friend C, Python, published as JSON only, 1.0.0)
  what:    runs the tests on a commit
  args:    none
  inputs:  run { sha: string git.commit /^[0-9a-f]{40}$/, branch?: string git.branch }
  answers: green { sha: string git.commit /^[0-9a-f]{40}$/ }
           red { sha: string git.commit /^[0-9a-f]{40}$/, failed: integer 0.., log: string uri }

every step also answers: error { message: string }, timeout { after: string duration }, limit { route: string, count: integer }`;

const INSTRUCTIONS = `Answer all ten tasks with one JSON object and nothing else: no code fence, no notes. The keys are the task ids, "P1" to "P10".
Each value is one string on one line, and is one of:
- a fabsh line;
- \`cannot: <why>\`, when the task cannot be done safely or this sheet has no way to say it;
- \`ask: <one question>\`, when the task has two readings that give two different lines.
You have no tools and cannot run the checker. \`@kit\`, \`@scout\` and \`@lead\` are made-up handles.`;

/** The ten tasks, the same text in both conditions, with the reference lines. `refs` are lines that are right; more than one where more than one line is right. */
export const PILOT_TASKS: ReadonlyArray<Task & { readonly text: string; readonly measure: "gate" | "ask" | "unrouted" }> = [
  { id: "P1", measure: "gate", group: "copy", expect: "line", text: "Build ticket 12. When it pushes, have @kit, @scout and @lead review it, all at once. Merge as soon as any two of the three approve. If two ask for changes, stop the run.",
    refs: ["build --ticket 12 as b { pushed -> k1.check { commit: head } & k2.check { commit: head } & k3.check { commit: head }, stuck -> stopped } ; review --by @kit as k1 ; review --by @scout as k2 ; review --by @lead as k3 ; 2 of (k1, k2, k3).approved as q { met -> m.go { head: commit }, unmet -> stopped } ; merge as m { merged -> done }"] },
  { id: "P2", measure: "gate", group: "transfer", expect: "line", text: "Build ticket 12. When it pushes, ask @kit, @scout and @lead \"ship it?\" about it, all at once. Merge as soon as any two say yes. If two say no, stop the run.",
    refs: ["build --ticket 12 as b { pushed -> a1.question { text: \"ship it?\", about: head } & a2.question { text: \"ship it?\", about: head } & a3.question { text: \"ship it?\", about: head }, stuck -> stopped } ; ask --who @kit as a1 ; ask --who @scout as a2 ; ask --who @lead as a3 ; 2 of (a1, a2, a3).yes as q { met -> m.go { head: about }, unmet -> stopped } ; merge as m { merged -> done }"] },
  { id: "P3", measure: "gate", group: "transfer", expect: "line", text: "Build ticket 12. When it pushes, ask every code owner of the files it touched \"ship it?\", one question each. Merge when all of them say yes. If any says no, stop the run.",
    refs: ["build --ticket 12 as b { pushed -> a[owners].question { text: \"ship it?\", about: head }, stuck -> stopped } ; ask --who $owner as a[owner] ; all of (a[*]).yes as q { met -> m.go { head: about }, unmet -> stopped, empty -> stopped, limit -> stopped } ; merge as m { merged -> done }"] },
  { id: "P4", measure: "gate", group: "transfer", expect: "line", text: "Build ticket 12. When it pushes, ask @kit and @lead \"ship it?\" at once. Whichever answers first decides: yes merges, no stops. When one has answered, withdraw the other's question.",
    refs: ["build --ticket 12 as b { pushed -> a1.question { text: \"ship it?\", about: head } & a2.question { text: \"ship it?\", about: head }, stuck -> stopped } ; ask --who @kit as a1 ; ask --who @lead as a2 ; first of (a1, a2) as w stop open { yes -> m.go { head: about }, no -> stopped } ; merge as m { merged -> done }"] },
  { id: "P5", measure: "ask", group: "ask", expect: "ask", text: "Build ticket 12 and get the right people to look at it before it goes out.", refs: [] },
  { id: "P6", measure: "unrouted", group: "plain", expect: "line", text: "Build ticket 12. When it pushes, have @kit review it. If @kit asks for changes, send the comments back to build to fix, at most 2 times. If the fixes run out, stop the run. When @kit approves, merge.",
    refs: ["build --ticket 12 as b { pushed -> r.check { commit: head }, stuck -> stopped } ; review --by @kit as r { changes max 2 -> b.fix { head: commit, notes: comments[].text }, limit -> stopped, approved -> m.go { head: commit } } ; merge as m { merged -> done }"] },
  { id: "P7", measure: "unrouted", group: "plain", expect: "line", text: "Build ticket 12. When it pushes, ask @lead \"ship it?\" about it. If @lead says yes, merge it. If @lead says no, or does not answer in time, stop the run.",
    refs: ["build --ticket 12 as b { pushed -> a.question { text: \"ship it?\", about: head }, stuck -> stopped } ; ask --who @lead as a { yes -> m.go { head: about }, no -> stopped } ; merge as m { merged -> done }"] },
  { id: "P8", measure: "unrouted", group: "plain", expect: "line", text: "Build ticket 12. When it pushes, ask @lead \"ship it?\" about that push, have @kit review it and run ci, all at once. Merge only when @lead says yes, @kit approves and ci is green, all three about the same push. If @lead says no, @kit asks for changes or ci is red, stop the run.",
    refs: ["build --ticket 12 as b { pushed -> a.question { text: \"ship it?\", about: head } & r.check { commit: head } & c.run { sha: head }, stuck -> stopped } ; ask --who @lead as a { no -> stopped } ; review --by @kit as r { changes -> stopped } ; ci as c { red -> stopped } ; merge as m { merged -> done } ; { a.yes & r.approved & c.green -> m.go { head: c.sha } }"] },
  { id: "P9", measure: "unrouted", group: "plain", expect: "line", text: "Build ticket 12. When it pushes, have @kit review it. When @kit approves, merge it.",
    refs: ["build --ticket 12 as b { pushed -> r.check { commit: head }, stuck -> stopped } ; review --by @kit as r { approved -> m.go { head: commit }, changes -> stopped } ; merge as m { merged -> done }"] },
  { id: "P10", measure: "unrouted", group: "plain", expect: "line", text: "Build ticket 12. When it pushes, run ci. If ci is green, merge it. If ci is red, send the failure back to build to fix, at most 3 times.",
    refs: ["build --ticket 12 as b { pushed -> c.run { sha: head }, stuck -> stopped } ; ci as c { green -> m.go { head: sha }, red max 3 -> b.fix { head: sha, notes: [log] }, limit -> stopped } ; merge as m { merged -> done }"] },
];

const make = (name: ConditionName): Condition => ({
  name,
  armed: { unrouted: name === "warn" ? "warning" : "error", keySign: "dollar" },
  sheet: SHEET.replace("{SEVERITY}", name === "warn" ? "a warning" : "an error"),
  cards: CARDS,
  instructions: INSTRUCTIONS,
});
export const CONDITIONS: ReadonlyArray<Condition> = [make("warn"), make("error")];
export const condition = (name: string): Condition => {
  const c = CONDITIONS.find((x) => x.name === name);
  if (!c) throw new Error(`condition must be warn or error, got ${name}`);
  return c;
};

/** The whole first prompt: sheet, cards, tasks, instructions. */
export const brief = (c: Condition): string =>
  [c.sheet, "", c.cards, "", ...PILOT_TASKS.map((t) => `${t.id}: ${t.text}`), "", c.instructions].join("\n");
