// Throwaway. One previously linked ticket, no GitHub operations. Simulated reads and writes.
// Can looking at the provider's own display undo an assignment or a legitimate close?
import { strict as assert } from "node:assert";

const work = { ticket: 7, assignee: "forge", criteria: { footer: "met", screenshot: "open" } };
const view = (ticket) => ({
  assignee: ticket.assignee === "forge" ? null : ticket.assignee,
  bot: ticket.assignee === "forge" ? "Assigned to @forge" : null,
});
const displayed = view(work);
console.log("GitHub view", displayed);
console.log("Blindly copying the field back would assign", displayed.assignee);
const readAssignment = (ticket, previous, observed) => {
  if (observed.assignee === previous.assignee) return ticket.assignee;
  return "Needs a checked edit";
};
assert.equal(readAssignment(work, displayed, { assignee: null }), "forge");
assert.equal(readAssignment(work, displayed, { assignee: "ada" }), "Needs a checked edit");
console.log(
  "Two reads of an unchanged empty field",
  readAssignment(work, displayed, displayed),
  readAssignment(work, displayed, displayed),
);
console.log("A real change to the field", readAssignment(work, displayed, { assignee: "ada" }));

const links = new Map([
  ["q57", 7],
  ["q58", 8],
  ["q59", 9],
]);
const visibleTo = (number) => ["q57", "q58", "q59", "budget"].filter((q) => links.get(q) === number);
for (const n of [7, 8, 9]) {
  const questions = visibleTo(n);
  assert.equal(questions.length, 1);
  assert.ok(!questions.includes("budget"));
  console.log("Ticket", n, "shows only", questions[0]);
}
console.log("Budget remains in fabsh");

const done = (t) =>
  Object.keys(t.criteria).length > 0 && Object.values(t.criteria).every((c) => c === "met" || c === "dropped");
const action = (ticket, issue) => {
  if (issue.state === "open") return "No reopen";
  if (issue.reason !== "completed") return "Separate decision";
  if (done(ticket)) return "No reopen";
  return "Reopen and explain";
};
const closed = { state: "closed", reason: "completed" };
let issue = closed;
let reopens = 0,
  explanations = 0;
function refresh(label, ticket) {
  const next = action(ticket, issue);
  if (next === "Reopen and explain") {
    issue = { state: "open" };
    reopens++;
    explanations++;
  }
  console.log(label, next, "issue", issue.state, "reopens", reopens, "explanations", explanations);
  return next;
}
assert.equal(refresh("Merge with screenshot missing", work), "Reopen and explain");
assert.equal(refresh("Same wake after observing current state", work), "No reopen");
assert.equal(refresh("Bot's own update", work), "No reopen");
const complete = { ...work, criteria: { ...work.criteria, screenshot: "met" } };
issue = closed;
assert.equal(refresh("An old wake after the screenshot was accepted", complete), "No reopen");
assert.equal(reopens, 1);
assert.equal(explanations, 1);
for (const reason of ["not_planned", "duplicate", undefined]) {
  issue = { state: "closed", reason };
  assert.equal(refresh(reason ?? "No reason", work), "Separate decision");
}
console.log(
  "Assumes fresh reads and immediate successful writes. No proof of ordering, retry after partial failure or live permissions.",
);
