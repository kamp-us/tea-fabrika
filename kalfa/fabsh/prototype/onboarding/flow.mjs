// Throwaway lesson runner. Both programs write only to this in-memory sample.
import { readFab } from "./reader.mjs";

const lessonInputs = {
  "change.write": { key: "title", value: "Fix the login typo" },
  "change.choose": { key: "reviewer", value: "scout" },
  "change.release": { key: null, value: null },
};

function lessonContext(change) {
  return {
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
  if (to === "done!") {
    return { ...state, question: null, done: true };
  }
  const input = state.inputs[to];
  const { key } = lessonInputs[to];
  const hint = key
    ? key === "title"
      ? "Correct the ticket title."
      : "Choose scout as the reviewer."
    : "Release the approved change.";
  return {
    ...state,
    question: {
      id: `${state.runId}/${event}/${state.change.revision}`,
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
  const starts = [];
  const inputs = {};
  const edges = {};
  let output = false;
  const refusal = {
    error: "This lesson only runs the two practice programs and their three lesson edges.",
  };
  for (const node of nodes) {
    switch (node.kind) {
      case "import":
        if (node.room !== "/packs/practice") return refusal;
        imports.push(node.name.value);
        break;
      case "start":
        if (node.fields.length || node.bindings.length || !node.alias) return refusal;
        starts.push(node.program.value + " as " + node.alias.value);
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
        if (output || node.items.length !== 1) return refusal;
        if (
          node.items[0].key.value !== "done" ||
          node.items[0].fields.length !== 1 ||
          node.items[0].fields[0].value !== "title"
        )
          return refusal;
        output = true;
        break;
      case "edge": {
        const event = node.actor.value + ":" + node.event.value;
        if (node.cap || node.to.map || Object.hasOwn(edges, event)) return refusal;
        if (node.to.kind === "question") {
          edges[event] = node.to.input.value.slice(1);
        } else if (node.to.kind === "ending" && node.to.event.value === "done") {
          edges[event] = "done!";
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
    starts.length !== 2 ||
    !starts.includes("sample_ticket as ticket") ||
    !starts.includes("practice_change as change") ||
    !output ||
    Object.keys(inputs).length !== 2 ||
    !["change.write", "change.choose"].includes(opening) ||
    !Object.hasOwn(inputs, opening) ||
    !Object.hasOwn(inputs, "change.release") ||
    Object.keys(edges).length !== 3 ||
    edges["@change:approved"] !== "change.release" ||
    edges["@change:landed"] !== "done!"
  )
    return refusal;

  const change = {
    id: 7,
    title: opening === "change.choose" ? "Fix the login typo" : "Fix the logni typo",
    reviewer: null,
    revision: 1,
    landed: false,
  };
  return lessonEmit(
    { runId, change, inputs, edges, approved: null, done: false },
    "@ticket:opened",
  );
}

// The program under practice reports an event and writes to a toy store.
// Its report and what the next read finds are separate.
function lessonPracticeRelease(change, wrong) {
  const landed = { ...change, revision: change.revision + 1, landed: true };
  const store = new Map([[change.id, wrong ? change : landed]]);
  if (wrong) store.set(8, { ...landed, id: 8 });
  return { event: "@change:landed", store };
}

export function respond(lesson, questionId, line, wrong = false) {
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

  const { key, value } = lessonInputs[question.destination];
  if (key !== null) {
    const field = answer.fields[0];
    if (
      answer.fields.length !== 1 ||
      field.key.value !== "--" + key ||
      field.value.kind === "step" ||
      field.value.value !== value
    )
      return { error: "Give the exact " + key + ": " + value + "." };

    // The practice program applies the input and reports approval of this revision.
    const written = { ...change, [key]: field.value.value, revision: change.revision + 1 };
    const expected = { ...change, [key]: value, revision: change.revision + 1 };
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

  // A reported landed event is insufficient. Check the independent store read.
  const expected = { ...change, landed: true, revision: change.revision + 1 };
  const { event, store } = lessonPracticeRelease(change, wrong);
  const stored = store.get(question.context.changeId);
  if (!stored || !lessonSameContext(stored, lessonContext(expected)))
    return {
      error:
        "The program reported success, but the stored change did not match the approved change.",
    };
  return lessonEmit({ ...lesson, change: stored }, event);
}
