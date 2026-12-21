// Read actual routes and receipts from the rehearsal, without a second workflow.
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

import { createProject, execute, stop } from "./lab.mjs";
import { sources } from "./sources.mjs";

const money = (cents) => "$" + (cents / 100).toFixed(2);
const count = (table) => Object.keys(table).length;

// Titles label emitted facts. They do not decide what runs next.
const labels = {
  "lookup.found": "Read the saved ticket",
  "slot.held": "Reserve this ticket for the job",
  "job.held": "Keep the reservation across steps",
  "owner.assigned": "Assign only an empty ticket",
  "owner.kept": "Keep the existing assignee",
  "change.absent": "No change request yet",
  "change.open": "Pick up the open change",
  "change.merged": "Find the earlier merge",
  "worker.needs_plan": "No fitting plan on file",
  "worker.ready": "Use the recorded plan",
  "planner.needs_plan": "Request one planning turn",
  "planner.ready": "Use the recorded plan",
  "start.ready": "Give the checked plan to the builder",
  "start.open": "Reuse the open change",
  "start.delivering": "Follow existing delivery",
  "checks.landed": "Finish with the actual merged commit",
  "checks.changes": "Use a repair attempt",
  "editor.edited": "Check the builder’s work",
  "verifier.verified": "Hand checked work to the publisher",
  "publisher.pushed": "Verify the writer’s receipt",
  "builder.pushed": "Pass the exact commit to CI",
  "ci.passed": "Confirm the required checks",
  "reviewer.approved": "Deliver the approved patch set",
  "reviewer.changes": "Send the review notes back",
  "merger.landed": "Return the merged commit",
};

function evidence(step, db, forwarded) {
  const { brief, plan, commit, why, notes, question } = step.data;
  const turn = db.turns[step.receipt];
  const review = db.reviews[step.receipt];
  const proof = [];
  if (brief)
    proof.push(
      "Ticket " + brief.id + ", revision " + brief.revision + ", opening " + brief.opening,
    );
  if (step.data.worktree) proof.push("Edit " + step.data.worktree);
  if (step.data.checked) proof.push("Verified edit " + db.verified[step.data.checked].edit.turnId);
  if (step.source === "slot.held")
    proof.push("Owner " + db.receipts[step.receipt].call.id.split(":")[0]);
  if (step.source === "owner.kept" || step.source === "owner.assigned")
    proof.push("Assigned to " + db.ticket.assignee);
  if (plan) proof.push(plan.parts.length + " ordered plan parts");
  if (commit) proof.push("Commit " + commit);
  if (turn && !forwarded)
    proof.push(turn.agent + " · " + money(turn.cents) + " · session " + turn.session);
  if (step.source === "start.open") proof.push("Read prior checks before requesting another");
  if (step.source === "start.delivering") proof.push("Verify the saved delivery");
  if (step.source === "checks.changes" && step.kind !== "question")
    proof.push("Automatic repair " + step.count);
  if (step.source === "change.absent") proof.push("No linked change or unresolved write");
  if (step.source === "planner.needs_plan")
    proof.push("Free check complete. Preparation can now spend");
  if (review?.source) proof.push("Verified review " + review.source);
  if (step.source === "builder.pushed")
    proof.push("Writer matched turn " + db.pushes[commit].turnId);
  if (step.source === "ci.passed") {
    const build = Object.values(db.builds).findLast(
      (item) => item.work.commit === commit && item.result === "passed",
    );
    if (build) proof.push("Passed check " + build.id);
  }
  if (step.source === "merger.landed") proof.push("Merge of " + db.change.commit + " confirmed");
  if (step.kind === "question") proof.push("A fresh answer is required");
  if (why || notes || question) proof.push(why ?? notes ?? question);
  proof.push("Receipt " + step.receipt);
  return proof.join(" · ");
}

function describe(title, description, db, runId, result) {
  const charged = new Set();
  let cents = 0;
  const steps = result.trace.map((step) => {
    const file = sources[step.script].split("\n");
    let code = file[step.line - 1];
    if (file[step.line]?.trim().startsWith("then ->")) code += "\n" + file[step.line].trimStart();
    const saved = db.receipts[step.receipt];
    assert.ok(saved, "No receipt for " + step.source);
    assert.ok(code.startsWith("@" + step.source.split(".")[0] + ":"));
    const turn = db.turns[step.receipt];
    const forwarded = charged.has(step.receipt);
    if (turn && !forwarded) {
      charged.add(turn.id);
      cents += turn.cents;
    }
    return {
      script: step.script + ".fab",
      line: step.line,
      code,
      source: "@" + step.source.replace(".", ": "),
      target:
        step.kind === "ending"
          ? step.target + "!"
          : step.kind === "event"
            ? step.target
            : (step.kind === "question" ? "? → @" : "@") + step.target,
      kind:
        step.kind === "question"
          ? "Wait for a person"
          : step.source === "planner.ready" && forwarded
            ? "Pass the checked brief and plan"
            : (labels[step.source] ?? step.source.replace(".", " · ").replaceAll("_", " ")),
      evidence: evidence(step, db, forwarded),
      cents,
    };
  });
  const actual = Object.values(db.turns)
    .filter((t) => t.runId === runId)
    .reduce((n, t) => n + t.cents, 0);
  const last = steps.at(-1);
  if (result.status === "held") {
    last.cents = actual;
    last.kind = "Stop before CI";
  }
  assert.equal(last.cents, actual);
  const ending = result.question
    ? "Waiting for " + result.question.input + " on " + result.question.id
    : (result.reason ??
      result.ending.event + (result.ending.data.commit ? " · " + result.ending.data.commit : ""));
  return { title, description, ending, steps };
}

export function scenarios() {
  const cases = [];
  const fresh = createProject();
  const first = execute(fresh, "t7");
  assert.equal(first.ending.data.commit, "m1");
  cases.push(
    describe(
      "First landing",
      "Ticket 7 needs a Help link. A fitting plan would skip the planner.",
      fresh,
      "t7",
      first,
    ),
  );
  const repeat = execute(fresh, "again");
  assert.equal(count(fresh.turns), 3);
  cases.push(
    describe(
      "Same ticket, already merged",
      "A new run verifies the earlier merge. The amount shown covers this run alone.",
      fresh,
      "again",
      repeat,
    ),
  );

  const interrupted = createProject();
  const stopped = execute(interrupted, "original", { crashAt: "ci" });
  assert.equal(stopped.status, "interrupted");
  stop(interrupted, "original");
  const repair = execute(interrupted, "resume", { reviews: ["changes", "approved"] });
  assert.equal(interrupted.change.commit, "c2");
  cases.push(
    describe(
      "Open change needs a fix",
      "The previous job stopped after CI passed. The reviewer asks for a correction to c1.",
      interrupted,
      "resume",
      repair,
    ),
  );

  const lost = createProject();
  assert.equal(execute(lost, "lost", { crashAt: "writer" }).status, "interrupted");
  const restored = JSON.parse(JSON.stringify(lost));
  const recovered = execute(restored, "lost");
  assert.equal(count(restored.pushes), 1);
  cases.push(
    describe(
      "Lost push reply",
      "The writer saved c1. The same job restarts and verifies the original receipt before CI.",
      restored,
      "lost",
      recovered,
    ),
  );

  const wrong = createProject();
  const blocked = execute(wrong, "wrong", { wrongJob: true });
  assert.equal(blocked.status, "held");
  assert.equal(count(wrong.builds), 0);
  cases.push(
    describe(
      "Right bot, wrong job",
      "A plausible commit came from a different job. The builder has spent its turn. No check starts.",
      wrong,
      "wrong",
      blocked,
    ),
  );

  const questions = createProject();
  const asking = execute(questions, "fix", { reviews: ["changes", "changes", "changes"] });
  assert.equal(asking.question.input, "fix");
  cases.push(
    describe(
      "Third request for changes",
      "Two automatic repairs are allowed. The third request needs fresh instructions.",
      questions,
      "fix",
      asking,
    ),
  );
  return cases;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cases = scenarios();
  if (process.argv.includes("--json")) console.log(JSON.stringify(cases));
  else {
    console.log("Ticket 7 · local backends · illustrative turn costs");
    for (const scene of cases) {
      console.log(
        "\n" + scene.title + " · " + scene.ending + " · " + money(scene.steps.at(-1).cents),
      );
      if (process.argv.includes("--trace")) {
        for (const step of scene.steps) {
          console.log(step.script + ":" + step.line, step.code, "\n  " + step.evidence);
        }
      }
    }
  }
}
