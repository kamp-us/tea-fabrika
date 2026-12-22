# Kalfa has six core pieces, and everything else is built from them

Fabrika's goal is a factory that takes a ticket to a merged pull request: code runs the steps, and agents only do the
writing. While naming kalfa's contexts one at a time, each grew its own copy of the same idea: work whose answer comes
later was built four times (hands tasks, agent runs, CI builds, Tracker's question to a person), and a record that keeps
a step from running twice was built twice (Program's journal, the hands client's journal). We decided that kalfa has six
core pieces, and every other context, program or word is built from them:

- **Program**: the code, a named piece of work with typed inputs and outputs.
- **Process**: one running copy of a program, on one node, with its own inbox and its own journal.
- **Message**: what one process tells another. A person's click is a message too.
- **Ledger**: what happened, kept in order and never changed.
- **Identity**: who sent a message. A key is only how an identity proves itself.
- **Task**: work handed to a doer outside the process, whose answer comes back later as a message. Hands, an agent, a
  CI build and a person asked "merge this?" are each a task's doer.

A **node** is where processes run: one running kalfa runtime in one environment, such as workerd, Node.js or a browser
tab. Every node has the same base: it runs processes, keeps their journals on a ledger of its own, has an identity and
talks to other nodes. Nodes differ only in what they can do. A node is called a **computer** since 3682, and
brain and hands are kinds of work there, not kinds of node, and also the names of a computer's two parts
([4246](./4246-a-project-computer-is-made-of-a-brain-and-hands.md)). A window is a browser node that can show things. Any node
runs a program's process (3652). Each environment fills the same contracts with its own backend, the way react-dom runs React,
as 1724 already says of each place's runner.

We chose this because the goal needs only these, and a context that brings its own copy of one makes two things to
learn, two sets of states and two places to fix. Nodes of one kind keep 0040's promise that a browser tab is a peer
like any other.

## Considered Options

- Every kalfa context as an equal, each with its own words and states, as the glossary map has it today: rejected,
  because it is how the copies above were made.
- Brain and hands as two kinds of thing, the hands a client with its own loop and journal, as built under 0044:
  rejected, because it made the second journal. The brain is now an ability a node has, and 3652 later dropped 0044's
  rule that only the brain runs programs. 4246 makes brain and hands the two parts of a computer, still not two kinds
  of thing.
- **Place** for where a process runs, as Program says today: rejected for **node**, the word OTP, Kubernetes and Ray
  use. Kalfa's Shared names say "Node.js" for the platform, so the two no longer clash.
- **Principal** for who sent a message: rejected for **identity**, the plainer word and the one kalfa's Identity
  context already has.

## Consequences

- **Pieces, not a tier of packages.** The six are what every part is made of, not packages everything imports. 1724
  stands: kalfa has no fixed bottom, and the import order is its only shape.
- **What is not core.** Transport is plumbing under message: a program sends, and never knows which node the receiver
  runs on. Tracker, Code hosting, CI, Delivery, Agents, Chat and Incidents are contracts we own, each an Effect service
  with a backend that can be swapped (GitHub is the first). Fabrika's built-in programs fill them. Config, Secrets,
  Telemetry, Diagnostics and the repo's tooling support programs but are not pieces of the factory.
- **Permissions** stays its own package and is not a core piece: it is the rule on identity and message, what an
  identity may send. Since 3689 it is also the rule on what an identity may write in a room. Who someone is and what
  they may do stay apart.
- **The rule.** A new word, context or part says which core pieces it is made of. If the answer is none, it is a new
  core piece, and only the owner adds one.
- **Task lives in `@kalfa/program`,** with one set of states for every doer, since its answer always comes back to a
  process. Dispatch, Tracker's question and CI's build each become a doer of a task, not a state machine of their own;
  Dispatch shrinks to picking a node that can do the work.
- **The hands client is an ordinary process** on its hands node, and keeps its steps in Program's journal on that node's
  own ledger. A ledger kept in a file on the machine is that node's backend.
- **Place becomes computer** (3682; this line said node): `Process.Place` and the stored `started` facts are renamed in a
  later build ticket, and the Shared names' Platform line says "Node.js".
- A contract with no code yet (Tracker, Delivery, Agents, Chat, Incidents, Reconciliation) gets code only when a built-in
  program needs it.
