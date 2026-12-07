# Kalfa has six core pieces, and everything else is built from them

Fabrika's goal is a factory that takes a ticket to a merged pull request: code runs the steps, and agents only do the
writing. While naming kalfa's contexts one at a time, each grew its own copy of the same idea: work whose answer comes
later was built four times (hands tasks, agent runs, CI builds, Tracker's question to a person), and a record that keeps
a step from running twice was built twice (Program's journal, the hands client's journal). We decided that kalfa has six
core pieces, and every other context, program or word is built from them:

- **Program**: the code, a named piece of work with typed inputs and outputs.
- **Process**: one running copy of a program, with its own inbox and its own journal.
- **Message**: what one process tells another. A person's click is a message too.
- **Ledger**: what happened, kept in order and never changed.
- **Identity**: who sent a message. A key is only how an identity proves itself.
- **Task**: work handed to a doer outside the process, whose answer comes back later as a message. Hands, an agent, a
  CI build and a person asked "merge this?" are each a task's doer.

We chose this because the goal needs only these, and a context that brings its own copy of one makes two things to learn,
two sets of states and two places to fix.

## Considered Options

- Every kalfa context as an equal, each with its own words and states, as the glossary map has it today: rejected,
  because it is how the copies above were made.
- Hands as a place where a process runs, so machine work becomes a process's own steps: rejected for now. It reverses
  0044, and every machine touch stops being a message the brain sees.

## Consequences

- **What is not core.** Transport is plumbing under message: a program sends, and never knows where the receiver runs.
  Tracker, Code hosting, CI, Delivery, Agents, Chat and Incidents are contracts we own, each an Effect service with a
  backend that can be swapped (GitHub is the first). Fabrika's built-in programs fill them. Config, Secrets, Telemetry,
  Diagnostics and the repo's tooling support programs but are not pieces of the factory.
- **The rule.** A new word, context or part says which core pieces it is made of. If the answer is none, it is a new
  core piece, and only the owner adds one.
- **Task gets one home,** with one set of states for every doer. Dispatch, Tracker's question and CI's build each
  become a doer of a task, not a state machine of their own.
- A contract with no code yet (Tracker, Delivery, Agents, Chat, Incidents, Reconciliation) gets code only when a built-in
  program needs it.
