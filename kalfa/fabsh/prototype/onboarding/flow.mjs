// Throwaway lesson runner. Both programs write only to this in-memory sample.
import { readFab } from "./reader.mjs";

const lessonInputs = {
  "change.write": { key: "title" },
  "change.choose": { key: "reviewer" },
  "change.release": { key: null },
};

function lessonContext(change) {
  return {
    runId: change.runId,
    changeId: change.id,
    revision: change.revision,
    title: change.title,
    reviewer: change.reviewer,
    landed: change.landed,
  };
}

function lessonSameContext(change, context) {
  return Object.entries(lessonContext(change)).every(([key, value]) => context[key] === value);
}

function lessonEmit(state, event) {
  const to = state.edges[event];
  if (to === "stopped!") return { ...state, question: null, stopped: true };
  if (to === "done!") {
    return { ...state, question: null, done: true };
  }
  const step = state.step + 1;
  const input = state.inputs[to];
  const { key } = lessonInputs[to];
  const hint = key
    ? key === "title"
      ? "Correct the ticket title."
      : "Choose scout or robin."
    : event === "@ticket:mismatch"
      ? "Change 7 is still open. Try again?"
      : "Release the approved change.";
  return {
    ...state,
    step,
    question: {
      id: state.runId + "/q" + step,
      event,
      input,
      key,
      hint,
      context: lessonContext(state.change),
      destination: to,
    },
  };
}

export function openLesson(source, runId) {
  const { nodes, errors } = readFab(source);
  if (errors.length) return { error: errors[0].message };
  const imports = [];
  const starts = new Map();
  const inputs = {};
  const edges = {};
  let output = false;
  const refusal = {
    error:
      "This copy only has the sample programs. It cannot start the other steps in this lesson.",
  };
  for (const node of nodes) {
    switch (node.kind) {
      case "import":
        if (node.room !== "/bin/samples") return refusal;
        imports.push(node.name.value);
        break;
      case "start":
        if (node.fields.length !== 1 || node.bindings.length || !node.alias) return refusal;
        if (node.fields[0].key.value !== "--title" || node.fields[0].value.kind !== "quoted")
          return refusal;
        if (starts.has(node.program.value)) return refusal;
        starts.set(node.program.value, {
          name: node.alias.value,
          title: node.fields[0].value.value,
        });
        break;
      case "inputs":
        for (const item of node.items) {
          const to = item.input.value;
          if (!Object.hasOwn(lessonInputs, to) || Object.hasOwn(inputs, to)) return refusal;
          if (Object.values(inputs).includes(item.key.value)) return refusal;
          inputs[to] = item.key.value;
        }
        break;
      case "outputs":
        if (output || node.items.length !== 2) return refusal;
        if (
          node.items[0].key.value !== "done" ||
          node.items[0].fields.length !== 1 ||
          node.items[0].fields[0].value !== "title" ||
          node.items[1].key.value !== "stopped" ||
          node.items[1].fields.length !== 1 ||
          node.items[1].fields[0].value !== "why"
        )
          return refusal;
        output = true;
        break;
      case "edge": {
        const event = node.actor.value + ":" + node.event.value;
        if (node.cap || node.to.map || Object.hasOwn(edges, event)) return refusal;
        if (
          node.to.kind === "send" &&
          event === "@change:landed" &&
          node.to.input.value === "@ticket.check"
        ) {
          edges[event] = "ticket.check";
        } else if (node.to.kind === "question" && node.to.input.value !== "@ticket.check") {
          edges[event] = node.to.input.value.slice(1);
        } else if (node.to.kind === "ending") {
          edges[event] = node.to.event.value + "!";
        } else return refusal;
        break;
      }
      default:
        return refusal;
    }
  }

  const opening = edges["@ticket:opened"];
  if (
    imports.length !== 2 ||
    !imports.includes("sample_ticket") ||
    !imports.includes("practice_change") ||
    starts.size !== 2 ||
    starts.get("sample_ticket")?.name !== "ticket" ||
    starts.get("practice_change")?.name !== "change" ||
    !output ||
    Object.keys(inputs).length !== 2 ||
    !["change.write", "change.choose"].includes(opening) ||
    !Object.hasOwn(inputs, opening) ||
    !Object.hasOwn(inputs, "change.release") ||
    Object.keys(edges).length !== 6 ||
    edges["@ticket:conflict"] !== "stopped!" ||
    edges["@change:approved"] !== "change.release" ||
    edges["@change:landed"] !== "ticket.check" ||
    edges["@ticket:verified"] !== "done!" ||
    edges["@ticket:mismatch"] !== "change.release"
  )
    return refusal;

  const title = starts.get("sample_ticket").title,
    goal = starts.get("practice_change").title;
  if (!goal.trim() || !title.trim() || (opening === "change.choose" && title !== goal))
    return refusal;
  const change = {
    runId,
    id: 7,
    title,
    reviewer: null,
    revision: 1,
    landed: false,
  };
  return lessonEmit(
    {
      runId,
      change,
      goal,
      inputs,
      edges,
      step: 0,
      approved: null,
      done: false,
      stopped: false,
      pending: null,
      attempts: [],
    },
    "@ticket:opened",
  );
}

// Consuming a question and checking the effect are different moments.
export function answerLesson(lesson, questionId, line) {
  const { question, change, approved } = lesson;
  if (!question || question.id !== questionId)
    return { error: "This answer belongs to a different or closed question." };
  if (!lessonSameContext(change, question.context))
    return { error: "The change has moved since this question opened." };

  const { nodes, errors } = readFab(line, "prompt");
  if (errors.length) return { error: errors[0].message };
  const answer = nodes[0];
  if (
    nodes.length !== 1 ||
    answer.kind !== "input" ||
    answer.actor.value !== "@t7" ||
    answer.input.value !== question.input
  )
    return { error: "Answer this question with @t7 " + question.input + "." };

  const { key } = lessonInputs[question.destination];
  if (key !== null) {
    const field = answer.fields[0];
    if (
      answer.fields.length !== 1 ||
      field.key.value !== "--" + key ||
      field.value.kind === "step" ||
      (key === "title"
        ? field.value.value !== lesson.goal
        : !["scout", "robin"].includes(field.value.value))
    )
      return {
        error:
          key === "title"
            ? "Try --title " + JSON.stringify(lesson.goal) + "."
            : "Try --reviewer scout or --reviewer robin.",
      };

    // The practice program applies the input and reports approval of this revision.
    const written = { ...change, [key]: field.value.value, revision: change.revision + 1 };
    const expected = {
      ...change,
      [key]: key === "title" ? lesson.goal : field.value.value,
      revision: change.revision + 1,
    };
    if (!lessonSameContext(written, lessonContext(expected)))
      return { error: "The practice change could not be read back after the write." };
    return lessonEmit(
      {
        ...lesson,
        change: written,
        approved: lessonContext(written),
      },
      "@change:approved",
    );
  }

  if (answer.fields.length)
    return { error: "Release uses the approved change. Give no extra fields." };
  if (!approved || !lessonSameContext(change, approved))
    return { error: "Release needs the exact approved revision." };

  return { ...lesson, question: null, pending: { questionId, expected: approved } };
}

export function checkLesson(lesson, receipt) {
  const { change, pending } = lesson;
  if (
    !pending ||
    pending.questionId !== receipt.questionId ||
    !lessonSameContext(change, pending.expected) ||
    lesson.edges["@change:landed"] !== "ticket.check"
  ) {
    return { error: "No matching release is waiting for this result." };
  }
  const { questionId, reported, written, stored } = receipt;
  const expected = { ...change, landed: true, revision: change.revision + 1 };
  const matches =
    reported === change.id &&
    written === change.id &&
    stored &&
    lessonSameContext(stored, lessonContext(expected));
  // A definite no-write for this attempt is different from changing the wrong
  // item or losing the reply. Only the first case permits asking again.
  const missed =
    written === null &&
    reported !== change.id &&
    stored &&
    lessonSameContext(stored, pending.expected);
  const conflict = Number.isInteger(written) && written !== change.id;
  if (!matches && !missed && !conflict)
    return { error: "Cannot confirm what happened. Check the original release again." };
  const attempts = [
    ...lesson.attempts,
    { questionId, reported, written, verified: Boolean(matches) },
  ];
  const next = { ...lesson, pending: null, attempts, change: matches ? stored : change };
  if (conflict)
    return lessonEmit(
      {
        ...next,
        why:
          "Practice changed " +
          written +
          " instead of " +
          change.id +
          ". Stop and inspect both changes.",
      },
      "@ticket:conflict",
    );
  return lessonEmit(next, matches ? "@ticket:verified" : "@ticket:mismatch");
}

// The offline page checks a sample map. The separate CLI checks SQLite.
export function respond(lesson, questionId, line, outcome = "normal") {
  const next = answerLesson(lesson, questionId, line);
  if (!next.pending) return next;
  const { change } = next;
  const board = new Map([[change.id, change]]);
  const written = outcome === "wrong" ? null : outcome === "conflict" ? 8 : change.id;
  if (written !== null)
    board.set(written, { ...change, id: written, revision: change.revision + 1, landed: true });
  return checkLesson(next, {
    questionId,
    reported: outcome === "wrong" ? 8 : change.id,
    written,
    stored: board.get(change.id),
  });
}
