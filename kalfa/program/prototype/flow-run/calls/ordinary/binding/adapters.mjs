import { isDeepStrictEqual } from "node:util";

// Both simulations assume atomic writes to the native ticket and completed-update journal.
// The journal stands for provider-side evidence that survives a restart. This setup
// makes no claim about real GitHub or Linear delivery, concurrency, or receipt APIs.
function makeAdapter(snapshot, seed, operations) {
  const state = structuredClone(snapshot ?? seed());
  let unavailable = false;

  function ticket(number) {
    const record = operations.find(state, number);
    if (!record) throw new Error(`unknown ticket: ${number}`);
    return record;
  }

  return {
    apply(update) {
      const previous = state.completed.find((entry) => entry.id === update.id);
      if (previous && !isDeepStrictEqual(previous, update)) {
        throw new Error(`conflicting update id: ${update.id}`);
      }
      if (unavailable) {
        unavailable = false;
        return {
          event: "failed",
          payload: { update: structuredClone(update), why: "unavailable" },
        };
      }
      if (!previous) {
        operations.write(ticket(update.ticket), update);
        state.completed.push(structuredClone(update));
      }
      return {
        event: "synced",
        payload: { update: structuredClone(update), receipt: { id: update.id } },
      };
    },

    observe(number) {
      return { ticket: number, ...operations.read(ticket(number)) };
    },

    answer(number, question, member, notes) {
      return operations.answer(ticket(number), question, member, notes);
    },

    failNext() {
      unavailable = true;
    },

    toJSON() {
      return structuredClone(state);
    },
  };
}

export function makeGitHub(snapshot) {
  return makeAdapter(
    snapshot,
    () => ({
      issues: [7, 8].map((number) => ({
        number,
        state: "open",
        assignees: [],
        comments: [],
      })),
      completed: [],
    }),
    {
      find: (state, number) => state.issues.find((issue) => issue.number === number),

      write(issue, update) {
        switch (update.kind) {
          case "assign":
            issue.assignees = [{ login: update.member }];
            break;
          case "ask":
            issue.comments.push({
              user: { login: "tracker-bot" },
              body: update.prompt,
              question: update.question,
            });
            break;
          case "close":
            issue.state = "closed";
            break;
          case "reopen":
            issue.state = "open";
            break;
          default:
            throw new Error(`unknown update kind: ${update.kind}`);
        }
      },

      read(issue) {
        return {
          status: issue.state,
          member: issue.assignees[0]?.login ?? null,
          questions: issue.comments
            .filter((comment) => comment.question !== undefined)
            .map((comment) => ({ question: comment.question, prompt: comment.body })),
        };
      },

      answer(issue, question, member, notes) {
        if (!issue.comments.some((comment) => comment.question === question)) {
          throw new Error(`unknown question: ${question}`);
        }
        const comment = { user: { login: member }, body: notes, replyToQuestion: question };
        issue.comments.push(comment);
        return {
          ticket: issue.number,
          question: comment.replyToQuestion,
          member: comment.user.login,
          notes: comment.body,
        };
      },
    },
  );
}

export function makeLinear(snapshot) {
  const workflow = { open: "workflow-started", closed: "workflow-completed" };
  return makeAdapter(
    snapshot,
    () => ({
      issues: [7, 8].map((number) => ({
        identifier: `DEMO-${number}`,
        stateId: workflow.open,
        assigneeId: null,
        threads: [],
      })),
      completed: [],
    }),
    {
      find: (state, number) => state.issues.find((issue) => issue.identifier === `DEMO-${number}`),

      write(issue, update) {
        switch (update.kind) {
          case "assign":
            issue.assigneeId = update.member;
            break;
          case "ask":
            issue.threads.push({ id: update.question, markdown: update.prompt, replies: [] });
            break;
          case "close":
            issue.stateId = workflow.closed;
            break;
          case "reopen":
            issue.stateId = workflow.open;
            break;
          default:
            throw new Error(`unknown update kind: ${update.kind}`);
        }
      },

      read(issue) {
        return {
          status: issue.stateId === workflow.closed ? "closed" : "open",
          member: issue.assigneeId,
          questions: issue.threads.map((thread) => ({
            question: thread.id,
            prompt: thread.markdown,
          })),
        };
      },

      answer(issue, question, member, notes) {
        const thread = issue.threads.find((candidate) => candidate.id === question);
        if (!thread) throw new Error(`unknown question: ${question}`);
        const reply = { authorId: member, markdown: notes };
        thread.replies.push(reply);
        return {
          ticket: Number(issue.identifier.slice(5)),
          question: thread.id,
          member: reply.authorId,
          notes: reply.markdown,
        };
      },
    },
  );
}
