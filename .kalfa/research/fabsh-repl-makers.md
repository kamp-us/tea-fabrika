---
summary: How sixteen REPL-like systems over a live system (Erlang and IEx, Emacs, SLIME and SLY, Common Lisp conditions, the Lisp machine and CLIM, Pharo and Glamorous Toolkit, crdt.el, Jupyter, Observable, Mathematica, Pluto, Livebook, Nushell, PowerShell, acme, Oberon) and five notebook studies answer six questions for fabsh (what a printed thing is, asking what it is, a mid-run question, old lines and re-runs, several people, how few words); where they agree and split, one section per system, what a second check corrected, and what we could not find.
---

# How the REPL makers show live things

Question: fabsh is a chat-shaped shell on an actor system. People and agents type lines into one room. Lines start processes, send them inputs, and the room shows their events. It behaves like a REPL over a live system. How did the systems that built a REPL over a live system handle six things? (1) A thing printed earlier that keeps changing: does it change, stay, or stay as a live handle? (2) Asking what a thing is and what you can do with it. (3) Running work that needs a person's choice. (4) The old transcript: is it a fixed record, and what does re-running an old line do? (5) Several people in one session. (6) How many core words or keys there are, and how the rest is reached.

Read this before you write the rules for how the room prints a line, a running process, a result or a question, or what happens when someone re-runs an old line. It sits beside `.kalfa/research/fabsh-screen-makers.md` (chat, shells, run views and standards, on the branch `research/fabsh-screen-makers`) and `.kalfa/research/fabsh-prior-systems.md` (the systems fabsh grew from). Neither of those read a REPL. This one reads two families: the live-image systems that invented the REPL over a running system, and the notebooks and shells with structured output.

Method: two agents read first-party pages on 2026-12-15, one per family: official manuals and docs, language standards, protocol specs, source files in each maker's own repository, the original papers and reports, and five peer-reviewed studies of notebooks. Each saved its pages as text and checked its quotes with a script. A third agent then checked both, assuming each had mistakes. It fetched every cited page again with its own script and checked every quote against that fresh copy. It tried to refute each claim that carries weight (each lesson, each agree and split line, each number) from the sources, and it merged the two files into this one. Two pages would not load for a script: the ACM copy of the CHI 2018 study (behind a bot check) and Observable's current docs. For the study, the first reader's saved copy was used. For Observable, the old documentation site was read; it says on every page that it is old. Some PDFs came out of the converter with odd spacing, so quotes from them were picked from clean lines. No secondary write-up is used for a claim. Papers are cited by title, place and DOI, not by author, because this repo is public. Where a page's only address carries a person's name, the citation names a neutral copy and says where the quotes were checked.

Words: a "REPL" is a loop that reads a line, evaluates it, prints the result, and asks again. A "live image" is a running system you talk to from the inside, like a Lisp or Smalltalk system, where code, data and tools sit in one running thing. A "cell" is one block of code in a notebook. A "kernel" is the process that runs a notebook's code. A "frontend" is the screen a person uses (Jupyter's word). A "handle" is something printed that you can still use to reach the live thing. "Stale" means a handle whose thing is gone or changed, or a cell whose inputs changed after it last ran. "Out of order" means cells were run in a different order from how they sit on the page. "Hidden state" means the session holds a value that no cell on screen produces any more. A "condition" is the Common Lisp word for a situation a running program has noticed (an error is one kind). A "restart" is a named way to carry on after a condition. A "presentation" is a piece of screen text that remembers the live object it shows. A "mailbox" is a queue of messages for one running thing.

Scope note: the brief first named about twelve systems and was then split into two families with more depth per system. Pairs share a section: Erlang with IEx, SLIME with SLY, Pharo with Glamorous Toolkit, and Jupyter with its collaboration add-on and ipywidgets. That gives sixteen sections, seven in the live-image family and nine in the notebook and shell family. The studies of notebook problems have their own section.

**Headline:** the makers agree that a printed line is a note, not the live thing. Every REPL and shell here leaves an old line as it was. A line that changes has to be asked for by name (Mathematica's `Dynamic`, Jupyter's `display_id`, Livebook's frame), or the whole system is built to redraw (Observable, Pluto). The best of them keep a handle behind the text, so you can point at an old result and use the object itself (the Lisp machines, CLIM, SLIME, ipywidgets). A handle goes stale, and the systems differ in how loudly. SLIME turns a broken presentation from red to black. Erlang lets you type an old pid back in, but "Sending a message to a pid never fails, even if the pid identifies a non-existing process", and a pid can be reused. The second agreement is the mid-run question. In Lisp it is a named condition with a list of named restarts, printed each time because the list changes, answerable by a program or a person, while the stopped work waits at that spot. Notebooks agree that the question must not be a prompt in the output stream: Jupyter sends it on a separate channel to the screen that ran the code, and Livebook refuses a terminal read outright and makes the code draw an input. They split on who answers, and that is the open problem for a room. Jupyter asks the screen that ran the code. Livebook lets the code pick a shared input or one per person. crdt.el, the one live-image tool built for several people, once sent a question back to whoever started the command, and its current version no longer does. The third finding is an absence: none of the pages read marks who ran a line. The shared notebooks show cursors, avatars and user lists, but not an author per run, and Livebook's code receives the client id with each run request and does not use it.

## What the makers agree on, per question

### 1. A thing printed earlier keeps changing: frozen, redrawn, or a handle?

Agree:
- **The default is frozen.** In every REPL and shell here, a line you printed stays as printed: Erlang, IEx, Emacs, SLIME, Nushell, PowerShell, acme, Oberon, and the ordinary cells of Jupyter and Mathematica. A change is a new line. The Emacs manual says a sentinel (a function that hears of a process change) "inserts a message in the process's buffer". Mathematica says it plainly: "The first output still shows the value from when x was 5, even though it is now 7."
- **A live output has to be asked for by name.** Mathematica needs `Dynamic`. Jupyter needs a `display_id` before an output can be updated. Livebook needs a `Kino.Frame`. CLIM needs the program to mark output that may change and then call redisplay. Observable and Pluto are the exceptions: every cell is live, and Pluto lets a person opt one cell out ("disable a cell").
- **Updating means pointing at the old output.** Jupyter updates by `display_id`. Livebook's frame "will update in place". Observable's inspector is told `pending`, then `fulfilled` or `rejected`, for the same spot. CLIM's process list ("Peek") redraws its own window.
- **A handle can sit behind the text.** SLIME presentations, SLY buttons, Genera and CLIM presentations, Pharo's inspector, ipywidgets, PowerShell job objects and Livebook inputs all tie something on screen to the live object. The printed text is the label. The object is the thing.
- **A handle lets you use a result in a new line.** SLIME: you can "cut and paste presentations (i.e., Lisp objects, not just their printed presentation)". Erlang's `v(N)` uses "the return value of command N", IEx has `v/1`, SLY has `#v` references, and Mathematica has `%` and `Out[n]`.
- **One object can have many views.** ipywidgets: "If you display the same widget twice, the displayed instances in the front-end will remain in sync with each other." Oberon: "the old and the new viewer show the same text, and not a copy of the text." Livebook inputs are "shared by default".

Split:
- **How loudly a handle goes stale.** SLIME warns that presentations from the inspector and debugger "are only valid as long as the corresponding buffers are open", and a presentation whose text you edit turns from red to black. Erlang fails silently: the shell reads a typed pid back, and the manual says the line "fails unless the corresponding pid, port, reference, or function can be created in the running system", but a pid of a dead process can still be made, a send to it "never fails", and "a Pid of a terminated process may be reused as a Pid for a new process after a while." Livebook colors a stale cell. PowerShell erases a job's output once read.
- **Where the handle lives.** In the screen text (Genera, CLIM, SLIME), in a button (SLY), in a separate window (Pharo's inspector), in a widget (ipywidgets, Livebook), or nowhere: Erlang prints a pid as `<0.60.0>`, which the shell can parse, and IEx rebuilds one from text with `pid/1`, which "creates a PID from a string".
- **Who decides what re-runs.** The person (Jupyter, ordinary Mathematica cells, the shells, Livebook by default). The system, by reading the code (Observable, Pluto). Or the thing itself, by opting in: a Mathematica `Dynamic`, or a Livebook cell with its `reevaluate_automatically` setting, which is off by default.
- **Presentations or stable references.** SLIME chose text that is the object. SLY dropped it for numbered references that "remain stable throughout the REPL session".
- **What happens to a removed thing.** Pluto deletes a variable when its cell goes. Jupyter keeps it as hidden state. A Nushell background job's return value is "thrown away". SLIME keeps every presented object from garbage collection on a Lisp without weak hash tables.
- **Whether output outlives the screen.** Jupyter's experimental server-side mode keeps outputs if the frontend disconnects. PowerShell sessions keep running while disconnected. The other pages read are silent.

### 2. What is this, and what can I do with it?

Agree:
- **One short route, always on.** Emacs: a Help character "is only used for asking for help, and is always available". Erlang: `help()` and `h(Module, Function)`. IEx: `h` and `i`. IPython: `object?`. Mathematica: `?name`. Nushell: `help` and `describe`. PowerShell: `Get-Help` and `Get-Member`. SLIME: the `C-c C-d` commands. Pluto: Live Docs. Oberon: `System.ShowCommands`. The Lisp machine debugger: Help.
- **The answer comes from the running system.** The Emacs paper: "questions to be answered based on the same tables and data structures that control the functioning of the system". Jupyter: "It is up to the Kernel to decide what information should be displayed". `Get-Member` asks the object itself.
- **Describe and inspect are two verbs.** The Common Lisp standard has `describe` (print facts) and `inspect` ("an interactive version of describe"). IEx has `h` for docs and `i` for a value. Pharo has Print it and Inspect it. Nushell has `describe` and `explore`.
- **A value can bring its own viewer.** IPython's `_repr_*_` methods, Livebook's `Kino.Render` protocol, IEx's `IEx.Info` protocol, Glamorous Toolkit's views, PowerShell's format views, Observable's inspector.
- **A thing can say what you can do with it.** SLIME's and SLY's right-click menu lists actions for that kind of object. CLIM makes fitting objects "sensitive" while a command waits for an argument. `Get-Member` lists methods. In acme any word is a question for the right button.

Split:
- **Ask by name or by pointing.** Erlang, IEx, Emacs, Mathematica and the shells ask by name or key. The Lisp machines, SLIME, acme and Oberon also ask by pointing at something on screen.
- **One generic view, or one per kind of thing.** The Common Lisp standard leaves `describe` to each implementation, and Emacs has one set of describe commands. IEx, Livebook and IPython let a type add its own. Glamorous Toolkit makes per-object views the point.
- **Who gives the answer.** The kernel (Jupyter's `inspect_request`), the shell (Nushell), the value itself (Livebook, Observable, IEx), or the text on screen (acme and Oberon).
- **Help in the middle of a line.** Emacs: "Help is also available in the middle of typing a command". Pluto's Live Docs search while you type. The other pages read do not say.
- **Can you step into the answer?** Pharo's inspector, Observable's inspector and Livebook's tree and table outputs expand. Nushell's `explore` is a pager you enter and leave. Plain printed output does not.

### 3. Work needs a person's choice mid-run

Agree:
- **The work stops at the spot and waits.** Common Lisp: `error` "cannot directly return"; it enters the debugger. SLIME's `y-or-n-p-in-emacs` and its debugger loop block the running thread until Emacs answers. IEx pry: "blocking the caller during the evaluation cycle". Smalltalk: a process with an error is "suspended". Mathematica: "When Input is evaluated, the Wolfram System stops until the input has been read." Nushell's `job recv` waits until a message comes.
- **The choices are named and listed.** Common Lisp restarts have a name, a report string and an optional prompt. SLDB prints them with numbers. The Lisp machine debugger prints its list and says why: "The possibilities depend on the kind of error and where it happened, so the list is different each time".
- **A program or a person can answer.** A restart "can be invoked by the user from the debugger or by a program". A 2001 paper on the condition system calls the debugger "an interactive handler", acting as "the human user's proxy".
- **The answer can carry data.** Restarts take arguments, and an `:interactive` function asks the person for them through query I/O. Pharo's debugger lets you write the missing method in the debugger and press Proceed. Livebook and ipywidgets take the answer as a widget value.
- **The question travels on its own channel, not in the output.** Jupyter's `input_request` goes over a separate socket, and the frontend "is responsible for displaying the prompt". SLIME sends an event with the thread id and a tag, then waits for a reply with that tag. Mathematica's `Input` opens a dialog box. Acme connects standard input to `/dev/null` and sends interactive work through a separate `win` window.
- **A system must be told a person is there.** Jupyter has an `allow_stdin` flag, and without it the call "should fail immediately". Livebook's evaluator answers a terminal read with `{:error, :enotsup}`, so a cell cannot stop and ask on the terminal: it must draw an input and read it later.

Split:
- **Ask before or after the stop.** A Common Lisp handler can pick a restart without any person (`handler-bind`). IEx pry and SLDB always ask a person.
- **Where the question shows up.** In the transcript as a widget (Livebook, Jupyter widgets), in a dialog (Mathematica), on the prompt line (PowerShell's `Read-Host`, Nushell's `input`), in a debugger buffer (SLDB), in the minibuffer (SLIME), or in a window on the stopped process (Pharo).
- **Who may answer.** Jupyter asks "the active frontend", and the spec adds that "The frontend that executed the code" plays the keyboard. SLIME asks the Emacs of the connection. Livebook's `Kino.Input` is shared by every user, `Kino.Control.form` gives each user their own, and control events carry an `origin` so code can tell clients apart. crdt.el 0.2.7 sent a minibuffer question asked inside a guest's command back to that guest. Its current version, 0.3.5, has no such routing, and a comment in its source says of a debugger prompt: "I can't get input prompt from debugger to pop up at the right place", because "there seems to be no way to know the correct SPAWN-SITE-ID".
- **Nesting.** SLIME numbers debugger levels. Smalltalk's notifier and debugger are two views on one stopped process. Erlang has no such stop in the shell: by default the shell kills its evaluator when a line throws.

### 4. Is the transcript a fixed record, and what does re-running an old line do?

Agree:
- **An old line is a recipe, not a record.** Erlang: `e(N)` "Repeats command N", and for a function with side effects "the result can be different". SLIME: "Pressing RET on a line with old input copies that line to the newest prompt." Emacs's shell sends the line under the cursor. Mathematica: "Typing In[n] causes the n input line to be reevaluated". PowerShell's `Invoke-History` "runs commands from the session history". In acme and Oberon any old command in the text runs again with a middle click. Jupyter, Observable, Pluto and Livebook let you run any cell again.
- **A re-run makes new output and leaves the past alone.** In a REPL or shell the new output lands at the end, and nothing above it changes. A notebook keeps one output per cell, so a re-run replaces that cell's output. No system here goes back and rewrites other old output, except the reactive ones (Pluto, Observable), which re-run what depends on the change.
- **A number on every run is the common label.** Erlang and IEx number each prompt. Jupyter stores an `execution_count`. Mathematica labels `In[n]` and `Out[n]` and warns that "the textual ordering of results in a notebook need have no relation to the order in which the results were generated", so "the only way to tell when a particular result was generated is to look at the Out[n] label".
- **The command history is separate from the screen.** Emacs: "editing the shell buffer, or even killing large parts of it, does not affect the history". PowerShell has a session history and a separate saved one. Nushell's `history` is a table you can query.
- **You may delete old output.** SLIME's `C-c C-o` removes "the output and result of the previous expression". Emacs's shell has the same. Genera keeps everything until the Clear Output History command.
- **Runs out of order are common where they are allowed.** Two large studies of Jupyter notebooks on GitHub measured it. One found that 36.36% of notebooks with a clear run order had cells run out of order. The other found that 43.9% of notebooks with output had a non-linear run order, and calls that a lower bound (see the studies).

Split:
- **Fix order in the model, or label it on the screen.** Pluto and Observable drop order: a cell runs when its inputs change. Jupyter and Mathematica keep order and add numbers. Livebook keeps a top-to-bottom flow and marks stale cells.
- **What an edit does to later output.** Pluto re-runs everything that depends on it. Livebook colors the dependents stale and waits, unless a cell opted in to re-run by itself. Jupyter does nothing: later output stays as it was, and may now be wrong.
- **Whether the file is the truth.** Pluto notebooks are plain `.jl` files and Livebook's are `.livemd` Markdown, so the file is readable code. Jupyter's file stores outputs next to code. Observable keeps a history you can revert to. Emacs's `*scratch*` is "lost when you quit Emacs". Genera's output history is a list of live objects you can scroll back into and use as input.
- **Does a re-run change the old object?** In Smalltalk the live object keeps its old shape, and you make a new one (see Pharo below).

### 5. Several people in one session, and who did what

Agree:
- **The REPLs give a second person a second shell on the same system.** Erlang's `-remsh` connects another shell to a node. SLIME gives each connection its own REPL. IEx: "Since shells are isolated from each other, you can't access the variables defined in one shell from the other one." The shared thing is the system underneath. The shell is each person's own.
- **The tools built for sharing sync one shared state.** Jupyter's collaboration add-on uses a shared document. Pluto: "there is one shared state object, any party can mutate it, and it will synchronise to all others automatically." Livebook and Observable are built for it. crdt.el shares Emacs buffers, a shell buffer among them.
- **Everyone sees the same outputs.** Jupyter's kernel broadcasts, because "we want all frontends to be able to know what each other has sent to the kernel". Livebook's inputs replicate to all users.
- **Presence is shown, but nobody marks who ran a line.** Jupyter shows cursors with a name "that will disappear in a few seconds". Observable shows avatars you can follow. Livebook has a users panel. crdt.el shows cursors and can color edited text by author. None of the pages read marks a cell or line with the person who ran it. Livebook's run request carries the client's id, and the code that applies it names that field `_client_id` and does not use it.

Split:
- **Roles.** Jupyter's collaboration works "without user roles": anyone with the link can run cells. Observable has viewers, editors and a Tinker mode for private changes. crdt.el's server can disconnect a user and grants each session a list of functions guests may call. Livebook has none that we read.
- **Who sees whose output.** SLY can redirect output from every thread to your REPL, or show only "output caused by the commands you issued to the REPL". Jupyter broadcasts everything.
- **Whether history is private.** crdt.el hides your shell's input history by default "so others don't spy into your .bash_history and alike".
- **One answer for all, or one per person.** Livebook has both on purpose: `Kino.Input` is shared, and `Kino.Control.form` gives each user their own.
- **Several screens on one system.** One Emacs "can talk to more than one X display", and "When you open frames on different X servers, Emacs makes a separate input stream for each server." The buffers are shared. The manual does not describe this as two people, and it marks no author.

### 6. How many core words, and how is the rest reached?

Agree:
- **A small named set, and a way to reach the rest by name.** Emacs: "Most Emacs commands have no key bindings, so the only way to run them is by name." Erlang's shell lists 33 commands under 24 names. IEx's helper page lists 29 examples, 8 more for debugging, and `exports(IEx.Helpers)` for all. SLIME has 15 REPL shortcuts, reached with a comma. JupyterLab: "Commands are the entry points for triggering actions for the user interface." PowerShell's `Get-Command` and Nushell's `help --find` search the rest.
- **A way to see what is available.** Emacs's help summary has 30 `C-h` entries. The Lisp machine debugger's Help lists its commands. Pluto: F1 or `?`. Livebook: `?`, with 48 shortcuts and a basic view. Jupyter has a command palette.
- **Names complete.** Emacs completes command names. The Genera command processor completes and answers a help request "by displaying (mouse-sensitively) all the possible commands".
- **One name behind every door.** JupyterLab's commands "are linked to menu entries, keyboard shortcuts, the launcher and the command palette." Genera: "All modes of interaction are available to the user simultaneously".

Split:
- **Keys, names, or the pointer.** Emacs and SLIME lean on keys. Erlang and IEx use function calls. Genera takes typed names or the pointer. Acme and Oberon need three mouse buttons and treat any word on screen as a command. Jupyter and Livebook have two modes, one for typing and one for commands.
- **Can you add words?** Erlang looks in `user_default` for your own commands. Emacs calls itself "Extensible, Customizable" in its paper's title. In Oberon "Any parameter-less procedure in any (compiled) module is accessible as a command."
- **How long the long list is.** Pharo has "over 200 shortcuts". Nushell's manual has a page for each of 749 commands and subcommands. PowerShell's has hundreds.

## One section per maker

The first seven sections are the live-image family. Each says what the system built, what it learned or got wrong (a reading of its own warnings, notes, changelogs and papers), what does not carry over to a room, and its answer to the six questions. The nine after them are the notebooks and data shells, each walked through the six questions in order.

### The Erlang shell and Elixir's IEx

Pages: https://www.erlang.org/doc/apps/stdlib/shell.html, https://www.erlang.org/doc/apps/stdlib/c.html, https://www.erlang.org/doc/apps/erts/erl_cmd.html, https://www.erlang.org/doc/apps/erts/tty.html, https://www.erlang.org/doc/apps/kernel/logger_chapter.html, https://www.erlang.org/doc/system/distributed.html, https://www.erlang.org/doc/system/data_types.html, https://www.erlang.org/doc/system/expressions.html, the 2003 doctoral thesis on Erlang's design, Making reliable distributed systems in the presence of software errors (KTH, https://kth.diva-portal.org/smash/get/diva2:9492/FULLTEXT01.pdf), https://hexdocs.pm/iex/IEx.html, https://hexdocs.pm/iex/IEx.Helpers.html, https://hexdocs.pm/iex/IEx.Pry.html, https://hexdocs.pm/iex/IEx.Info.html.

What it built:
- A shell that is a loop around one helper process. "The shell uses a helper process for evaluating commands to protect the history mechanism from exceptions." By default the helper is killed when a line throws, and a new one starts.
- Printed values you can reuse. `v(N)` takes the value of command N, and `e(N)` runs command N again. The history keeps 20 commands and 20 results by default.
- Helpers called as local functions. "If a command (local function call) is not recognized by the shell, an attempt is first made to find the function in module user_default, where customized local commands can be placed."
- Job control as a second mode. The shell escape `^G` "detaches the current job and activates JCL mode". The commands are `c` connect, `i` interrupt, `k` kill, `j` list, `s` start, `r` remote start, `q` quit. "Only the currently connected job can 'talk' to the shell."
- Process tools as plain functions. "i/0 displays system information, listing information about all processes." "regs/0 displays information about all registered processes." `flush()`: "Flushes any messages sent to the shell."
- In IEx, the same idea with names that read better: `h/1` "prints help for the given module, function or macro", `i/1` "prints information about the given term", `recompile/0` "recompiles the current project", `pid/1` "creates a PID from a string". `IEx.Info` is a protocol, so each data type adds its own `i` output.
- Debugging that stops the running process. With `IEx.pry` and `break!`, "When a breakpoint is reached, IEx will ask if you want to pry the given function and arity." Saying yes makes the caller the evaluator: "Keep in mind that IEx.pry/0 runs in the caller process, blocking the caller during the evaluation cycle."

What it learned or got wrong:
- **A printed pid is text, and stale text fails silently.** The shell can parse a typed pid, "but the command fails unless the corresponding pid, port, reference, or function can be created in the running system". A pid of a dead process can still be made, and the language reference says "Sending a message to a pid never fails, even if the pid identifies a non-existing process." The data types page adds: "a Pid of a terminated process may be reused as a Pid for a new process after a while." So a pasted old pid either goes nowhere without a word or reaches a different process. The `c` module's pid helper is "only to be used when debugging".
- **What you start from the shell can share its fate.** The thesis starts a supervisor from the shell with `supervisor:start_link/4`, so it "is thus linked to the query shell", and warns: "Evaluating kv:lookup(crash) directly in the shell will crash the supervisor, which is probably not what was intended." Its crash test runs in a spawned process instead.
- **Background events land in your screen.** The default log handler "receives and processes standard log events produced by the Erlang runtime system", and "The log events are by default written to the terminal." So an error from any process prints among your typing. `flush()` exists because messages sent to the shell pile up.
- **Re-running a line is not safe.** `e(N)` evaluates again. The manual's own example is a line that prints, and it says "For a function with side effects, the result can be different."
- **Variables live in the shell, not the system.** "Variable bindings, and local process dictionary changes that are generated in user expressions are preserved". IEx: "Since shells are isolated from each other, you can't access the variables defined in one shell from the other one."
- **A line editor sits in front of the shell.** The `tty` page describes a program where "Completed lines are sent to the shell for interpretation", with Emacs-like keys.

What does not carry over:
- The Erlang shell has one connected job at a time. A room with many people has many.
- `i()` lists processes. It does not list what you can do with each one.
- A detached job that wants the terminal waits: "All other jobs, which are said to be detached, are blocked if they attempt to use standard I/O." The manual does not say that anyone is told.

Six answers:
1. Text, frozen. A pid prints as `<0.60.0>` and can be typed back with nothing behind it, and a message to it never fails. `v(N)` is the only link to old values.
2. `h(Module, Function)` for docs, `i()` and `regs()` for processes, `h()` and `help()`. In IEx `h/1` and `i/1`, with a protocol so types can describe themselves.
3. Erlang: the shell pages describe no mid-run question. IEx: pry asks permission and blocks the caller; `continue` runs to the next breakpoint.
4. Numbered history. `e(N)` runs again, `v(N)` reuses a value. Old output stays.
5. Not built for it. `-remsh Node` "Starts Erlang with a remote shell connected to Node." Nodes trust a shared secret: "All nodes use a magic cookie, which is an Erlang atom, when connecting to another node."
6. 33 commands under 24 names in the shell list, plus the helpers in the `c` module. IEx: 29 examples and 8 debugging helpers, and `exports/1` for the rest.

### Emacs

Pages: https://www.gnu.org/software/emacs/manual/html_node/emacs/M_002dx.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Help-Summary.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Name-Help.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Key-Help.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Misc-Help.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Lisp-Interaction.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Lisp-Eval.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Echo-Area.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Interactive-Shell.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Shell-Mode.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Shell-Ring.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Emacs-Server.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Multiple-Displays.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Help-Echo.html, https://www.gnu.org/software/emacs/manual/html_mono/eshell.html, https://www.gnu.org/software/emacs/manual/html_node/elisp/Output-from-Processes.html, https://www.gnu.org/software/emacs/manual/html_node/elisp/Sentinels.html, https://www.gnu.org/software/emacs/manual/html_node/elisp/Buttons.html, https://www.gnu.org/software/emacs/manual/html_node/elisp/Debugger.html, and the 1981 paper EMACS: The Extensible, Customizable, Self-Documenting Display Editor (https://www.gnu.org/software/emacs/emacs-paper.html).

What it built:
- Every command has a name, and the name is the base. "Every Emacs command has a name that you can use to run it." "The existence of a key binding does not stop you from running the command by name." `M-x` reads the name with completion, and when the command also has a key, "Emacs mentions this in the echo area".
- A family of describe commands. `C-h k` documents a key. `C-h f`, `C-h v` and `C-h o` describe functions, variables and any symbol. `C-h x` describes a command. `C-h l` shows "a description of your last 300 keystrokes". `C-h e` shows the `*Messages*` buffer. `C-h .` shows help for text at point. The help summary has 30 entries.
- Self-documentation from the live tables. The 1981 paper: "EMACS provides powerful and complete interactive self-documentation facilities with which the user can find out what is available." It adds that "A special character, called the Help character, is used. This character is only used for asking for help, and is always available." and "Help is also available in the middle of typing a command."
- `*scratch*` and `C-x C-e` as a small REPL. "When Emacs starts up, it contains a buffer named *scratch*, which is provided for evaluating Emacs Lisp expressions interactively." `C-j` writes the value into the buffer, so "the buffer records a transcript of the evaluated expressions and their values".
- A log for messages that flash by. "Informative echo area messages are saved in a special buffer named *Messages*." "If you miss a message that appeared briefly on the screen, you can switch to the *Messages* buffer to see it again."
- Comint, the shared base for shells in a buffer. "Emacs inserts the output from the subshell into the Shell buffer whenever it has time to process it". "Subshells in different buffers run independently and in parallel." Prompts and input lines get their own faces (`comint-highlight-prompt`, `comint-highlight-input`).
- Eshell, a shell written in Lisp. "Eshell is both a command shell and an Emacs Lisp REPL." It looks a command up as an alias, then a built-in, then an external program, then a Lisp function.
- Process events as hooks. Output goes to a filter function. A sentinel "is a function that is called whenever the associated process changes status for any reason".
- One Emacs on several screens. "A single Emacs can talk to more than one X display." "When you open frames on different X servers, Emacs makes a separate input stream for each server." Each X server gets its own selected frame, in the same Emacs and so over the same buffers (our reading).

What it learned or got wrong:
- **A shell in a text buffer is not a terminal.** Eshell: "If you try to run programs from within Eshell that are not line-oriented, such as programs that use ncurses, you will just get garbage output, since the Eshell buffer is not a terminal emulator".
- **Eshell gave up job control.** "Eshell has no job control, so you can not suspend or background the current process, or bring a background process into the foreground."
- **Status changes can merge.** Emacs "records just the current status and the fact that there has been a change. Therefore two changes in status, coming in quick succession, can call the sentinel just once." Only the end of a process is promised to run the sentinel exactly once.
- **Output arrives only when Emacs is free, on purpose.** "Output from a subprocess can arrive only while Emacs is waiting", which "minimizes the problem of timing errors that usually plague parallel programming."
- **A password prompt is found by watching the output.** `comint-send-invisible` sends text "after reading it without echoing", and "Emacs will not echo passwords by default." The hook that does it is named `comint-watch-for-password-prompt`, so the prompt is found in the output text (our reading).
- **The scratch transcript is not a record.** "By default, the *scratch* buffer is not associated with any file. Therefore, any text in the buffer is lost when you quit Emacs."
- **History and buffer are separate on purpose.** "These commands get the text of previous shell commands from a special history list, not from the shell buffer itself."
- **The debugger is a recursive edit.** "Since a break is a recursive edit, all the usual editing facilities of Emacs are available; you can even run programs that will enter the debugger recursively."

What does not carry over:
- A buffer has no author per line. Even with frames on two displays, nothing records who typed what.
- `C-h l` lists keystrokes, not who typed them.
- Nothing in the pages read asks a running process what you can do with it. `C-h` describes Lisp objects and commands, not processes.

Six answers:
1. Text. Emacs lets text carry properties ("A button is essentially a set of text or overlay properties, attached to a stretch of text in a buffer."), and comint can turn `ls --hyperlink` output into "clickable buttons". The text does not follow the live thing.
2. `C-h k`, `C-h f`, `C-h v`, `C-h o`, `C-h x`, `C-h m`, `M-x apropos-command`, and `C-h .` for text at point.
3. No general question mechanism in the shell pages. The subshell's output goes into the buffer and its input comes from text typed there. `comint-send-invisible` sends a password without echo. Lisp debugger breaks are recursive edits.
4. Fixed? No, it is text. Edit it, send an old line again (`RET` anywhere in the shell buffer), delete a batch of output (`C-c C-o`). History is separate from the buffer.
5. `M-x server-start` lets outside programs open files in a running Emacs, because a second Emacs process "doesn't share buffers, a command history, or other kinds of information with any existing Emacs process." Frames on several X displays give each screen its own input stream on shared buffers. The manual does not describe either as several people. See crdt.el below.
6. Not found as a count in the manual. `M-x` reaches all by name. 30 entries in the `C-h` summary.

### SLIME and SLY

Pages: https://slime.common-lisp.dev/doc/html/ (REPL, Presentations, Inspector, Debugger, Restarts, Multithreading, Multiple connections, Shortcuts, Input Navigation, Evaluation, Documentation), https://github.com/slime/slime (`NEWS`, `swank.lisp`, `slime.el`, `contrib/slime-presentations.el`, `contrib/slime-fancy.el`, read from the main branch on 2026-12-15), and SLY's page, manual and release on NonGNU ELPA (https://elpa.nongnu.org/nongnu/sly.html, https://elpa.nongnu.org/nongnu/doc/sly.html, release 1.0.43 with its `README.md` and `NEWS.md`).

What it built:
- A split in two: Emacs on one side, a Lisp server on the other. "SLIME has a custom Emacs-based debugger called SLDB. Conditions signalled in the Lisp system invoke SLDB in Emacs by way of the Lisp *DEBUGGER-HOOK*." The server is called Swank (in SLY, Slynk).
- A REPL that does not mix input and output. "Emacs manages the REPL prompt with markers. This ensures that Lisp output is inserted in the right place, and doesn't get mixed up with user input." "Return values are distinguished from printed output by separate Emacs faces (colours)."
- Presentations. A presentation is "a region of text associated with a Lisp object." A right click opens a menu for that object. You can "cut and paste presentations (i.e., Lisp objects, not just their printed presentation)". The manual says presentations generalize the history variables `*`, `**` and `***`, and a footnote says: "Presentations are a feature originating from the Lisp machines." Presentations are a contrib package, and they are on by default: `slime.el` sets `slime-contribs` to `(slime-fancy)`, and `slime-fancy` loads `slime-presentations`.
- An inspector. "The SLIME inspector is a Emacs-based alternative to the standard INSPECT function." `RET` goes into a value, `d` describes a slot, `e` evaluates in the object's context, `l` goes back, `g` inspects again, and `M-RET` stores the value in `*`.
- A debugger that lists restarts. "SLDB pops up a buffer when a condition is signalled. The buffer displays a description of the condition, a list of restarts, and a backtrace." Keys: `a` abort, `q` quit, `c` continue, `0` to `9` by number. "Restarts can also be invoked by pressing RET or Mouse-2 on them in the buffer."
- One thread per request. "If the Lisp system supports multithreading, SLIME spawns a new thread for each request, e.g., C-x C-e creates a new thread to evaluate the expression. An exception to this rule are requests from the REPL: all commands entered in the REPL buffer are evaluated in a dedicated REPL thread."
- A question from the running Lisp to the person. Swank has `y-or-n-p-in-emacs` ("Like y-or-n-p, but ask in the Emacs minibuffer.") and `read-from-minibuffer-in-emacs` ("Ask user a question in Emacs' minibuffer."). Each sends an event with the thread id and a tag, then waits for a reply carrying that tag.
- Nested debuggers with levels. `*sldb-level*` is "The current level of recursive debugging." and `*sldb-restarts*` is "The list of currently active restarts." A condition inside the debugger is only reported: "Rather than recursively debug the debugger (a dangerous idea!), these conditions are simply reported."
- Shortcuts by name: "a special set of REPL commands that are invoked by name." You press a comma. There are 15, among them `help (aka ?)`, `restart-inferior-lisp`, `resend-form` and `sayoonara`.
- SLY's own additions: stickers ("It's an alternative to the print or break statements you add to your code when debugging."), a trace dialog, several REPLs on one connection, and numbered references to old results.

What it learned or got wrong:
- **Presentations confuse new people.** "Warning: Presentations can confuse new users." The example: `(cons 1 2)` prints `(1 . 2)`, and then `(eq '(1 . 2) '(1 . 2))` with both copied from that output returns T. "One could have expected NIL here, because it looks like two fresh cons cells are compared regarding object identity." The text looked like a value, and it was an identity.
- **A handle goes stale, and says so.** "Warning: The presentations that stem from the inspector and debugger are only valid as long as the corresponding buffers are open." Editing kills the link: "When you copy an incomplete presentation or edit the text within a presentation, the presentation changes to plain text, losing the association with a Lisp object." The color changes "from red to black".
- **A handle can hold memory.** "Warning: On Lisp implementations without weak hash tables, all objects associated with presentations are protected from garbage collection." A command (`slime-clear-presentations`) drops them all.
- **SLY dropped presentations.** Its README lists "Presentations" as replaced by interactive backreferences "which highlight the object and remain stable throughout the REPL session". SLY kept an object behind each result, as a button: "Each line of printed text, called a REPL result, persists after more expressions are evaluated, and is actually a button (see Interactive objects) presenting the Lisp-side object." While you type `#v`, "all the REPL results that can possibly be referenced are temporarily annotated on their left with two special numbers."
- **Output from other threads is a choice, and input is not shared.** With SLY's switch on, output from every thread goes to the REPL, "meaning output may be diverted from wherever you started the Lisp server originally". Off, "you only see output caused by the commands you issued to the REPL". And "*standard-input* is currently never globally redirected into Emacs, because it can interact badly with the Lisp's native REPL by having it try to read from the Emacs one."
- **A debugger from another thread leaked into your REPL.** SLY's changelog: "Popping up SLY-DB buffers from different threads no longer misteriously updates a REPL's environment for `*`, `**`, `***`, etc..." Before the fix, a debugger in one thread changed what `*` meant in the REPL.
- **SLY says what it changed.** "SLIME has traditionally focused on the stability of its core functionality, SLY aims for a richer feature set, a more consistent user interface, and an experience generally closer to Emacs' own."

What does not carry over:
- One person owns the Emacs, and a restart list is for the person at that Emacs. The pages read have no rule about who may answer.
- A debugger buffer is tied to a connection: "Other buffers created by SLIME are similarly tied to the connections they originate from, including SLDB buffers". The manual does not say what happens when two Emacs share one Lisp.

Six answers:
1. A handle, for results. SLIME: presentations, on by default. SLY: buttons plus numbered references. SLIME warns that handles from the inspector and debugger go stale.
2. `C-c C-d d` describe, `C-c C-d f`, `C-c C-d A` apropos, `C-c I` inspect, and the right-click menu, which lists actions for that kind of object.
3. SLDB: the condition, the restart list and a backtrace, keys by number. A running Lisp can also ask in the minibuffer (`y-or-n-p-in-emacs`). Each debugger event names its thread and its level.
4. Not fixed. `C-c C-o` removes the last output. `RET` on old input copies it to the newest prompt. SLY's references "remain stable throughout the REPL session".
5. One REPL per connection and per thread. Two people in one REPL: not found. SLY: "Multiple REPLs are possible in the same Lisp connection."
6. 15 REPL shortcuts, reached with a comma. The rest by `M-x` command names.

### The Common Lisp condition system

Pages: the language standard's section 9.1 (http://www.lispworks.com/documentation/HyperSpec/Body/09_a.htm and its subsections), the pages for `error`, `cerror`, `signal`, `invoke-restart`, `invoke-restart-interactively`, `find-restart`, `compute-restarts`, `abort`, `inspect`, `describe` and `restart-case`; the 2001 paper "Condition Handling in the Lisp Language Family" by a member of the standards committee, in Advances in Exception Handling Techniques (https://doi.org/10.1007/3-540-45407-1_3, quotes checked against a public web copy of the same text); and the error chapter of the Lisp Machine Manual, 6th edition (scan at https://www.bitsavers.org/pdf/mit/cadr/chinual_6thEd_Jan84/, chapter 30; quotes checked against a hypertext transcription, because the scan has no text layer).

What it built:
- Three jobs kept apart. The paper says the Lisp machine's system "clearly separated the treatment of exceptional situations into three logically distinct programming activities": establishing handlers, managing "proceed types" (what Common Lisp later called restarts), and detecting situations and signaling conditions.
- A condition as an object. "A condition is an object that represents a specific situation that has been detected." "Signaling a condition has no side-effect on the condition, and there is no dynamic state contained in a condition." "All detected errors can be represented by conditions, but not all conditions represent errors."
- A handler can decline. "It can decline to handle the condition. It does this by simply returning rather than transferring control."
- Restarts as named choices, set up by the code that knows what is possible. "A restart contains a function to be called when the restart is invoked, an optional name that can be used to find or invoke the restart, and an optional set of interaction information for the debugger to use to enable the user to manually invoke a restart."
- The debugger as the last handler. "The interactive condition handler returns only through non-local transfer of control to specially defined restarts that can be set up either by the system or by user code." And "If the condition is not handled, (invoke-debugger condition) is done. As a consequence of calling invoke-debugger, error cannot directly return".
- A report string and a prompt for each restart. `restart-case` takes `:report` and `:interactive`, and `invoke-restart-interactively` "uses query I/O for user interaction." So the person is asked for the data the restart needs.
- A way to look without acting. The "condition system's ability to introspect (through operators such as FIND-RESTART) about what possible actions are pending, without actually invoking those pending actions, is an important reflective capability."
- An example in the standard: `cerror` reports "Correctable error in REAL-SQRT" and then `Restart options: 1: Return sqrt(9) instead. 2: Top level.`

What it learned or got wrong:
- **Names are the wrong identity for an error.** In Maclisp, programs compared error messages by identity, so changing their case "would have immediately begun to fail, breaking a lot of installed code". The lesson: "the identity of an error should not be its name". A condition is an object with a type.
- **Maclisp had to lie to say nobody could recover.** "the programmer was forced to lie and to say that it was an error of arbitrary type, using just the short form, to avoid the misperception on the part of potential handlers that returning a recovery value would be useful."
- **Passive versus active recovery.** The Lisp machine's handler returned a value naming a proceed type, "a passive recovery mechanism". Common Lisp made it active: a handler "must imperatively transfer control to that restart". A handler that returns normally has declined, and the next one is tried.
- **Handle where it happened.** "In both Zetalisp and Common Lisp, handlers are functions that are called in the dynamic context of the signaling operation. No stack unwinding has yet occurred when the handlers are called." So a program can pick a restart set up deep below it. The paper's example uses two restarts with the same name, `foo`: `handler-bind` can reach the inner one, and `handler-case`, which unwinds first, cannot.
- **The paper's own regret about asking the person.** "Consider that even a doctor who is sure of what a patient needs will ask the patient's permission before acting. However, this last step of confirmation, which would allow more flexibility in the reasoning process, is not manifest in Common Lisp as of the time of writing this paper." A handler acts. It does not propose.
- **A protocol, not a feature.** Under the heading "Condition Handling Is Primarily a Protocol Matter": "it is critical to understand that it is primarily about protocol, rather than mere computational ability." And when it is not needed: "Protocol is simply not needed when communicating lexically among parts of a program that were written as a unit".
- **Vendors feared it would be slow.** "one initial concern voiced by a number of vendors was that they were fearful that somehow the ideas of the condition system, being taken from the Lisp Machine environment, would not perform well on standard hardware."
- **A printed condition is a label.** "It is not required that a condition can be recreated by reading its printed representation."
- **The Lisp machine's list changes each time.** Its manual explains why the debugger prints its list of proceed commands: "The possibilities depend on the kind of error and where it happened, so the list is different each time; that is why the debugger prints it." And "But Resume only proceeds, never aborts."

What does not carry over:
- Restarts belong to the stack. They are "established dynamically, and only active restarts can be invoked", and they "have dynamic extent which extends for the duration of that form's execution". A room whose process crashed and ended has no stack to return to (our reading).
- The standard leaves the screen to each implementation: "the precise action of the debugger on those values is implementation-defined."
- "A single restart may be associated with several conditions at the same time." The standard does not say who is asked when several are pending.

Six answers:
1. A condition prints as text and cannot be read back. Its restarts are live only while the code that set them up is running.
2. `describe` (print facts; it "must not, by default, prompt for user input") and `inspect` ("an interactive version of describe"). `find-restart` and `compute-restarts` look at what you can do.
3. This is the system's answer. Signal a condition. Handlers run where it was signaled. If none handles it, the debugger shows the report and the list of restarts. A person or a program invokes one, and `:interactive` asks for its arguments.
4. Not a record. Picking a restart transfers control, and the debugger returns only that way.
5. Not found in the standard. `*debugger-hook*` and threads are left to implementations. Swank sends each debugger with its thread id and level.
6. A small set of operators: `signal`, `error`, `cerror`, `warn`, `handler-bind`, `restart-case`, `invoke-restart`, `find-restart`, `compute-restarts`. The standard's figures list the rest.

### The Lisp machine Listener and CLIM presentations

Pages: the Symbolics Genera manual "Programming the User Interface" (https://ftp.mirrorservice.org/sites/www.bitsavers.org/pdf/symbolics/software/genera_8/Programming_the_User_Interface.pdf), the Lisp Machine Manual's debugger section (as above), the CLIM 2.2 user guide (https://franz.com/ftp/pub/clim/clim-ug.pdf), the CLIM 2 chapter on presentation types (https://www.lispworks.com/documentation/lw80/clim/clim-ch6-1.htm), the McCLIM manual (https://mcclim.common-lisp.dev/static/manual/mcclim.html), and the catalog page of the 1984 MIT AI Lab technical report AITR-794, "Presentation Based User Interface" (https://dspace.mit.edu/handle/1721.1/6946). Only the report's abstract was readable.

What it built:
- A Listener, a window where you type Lisp forms and commands. "The simplest interface to an application program is just the Lisp Listener itself." "The Command Processor is the top-level function run in all Lisp Listener windows."
- Output that remembers what it shows. "Each time output is done to a dynamic window, one or more presentations are created and saved in the window's history." A presentation records "The underlying object, which is the object that was displayed", its type, and where it sits. "All values printed by the Lisp Listener are sys:expression presentations."
- A history you can scroll and use. "Dynamic Windows remember all the output ever done on a window until the user enters the Clear Output History command." "Any output presented with the appropriate type, even if it is not visible in the window, can become mouse-sensitive".
- An input context. CLIM: "A command that takes arguments as input states the presentation type of each argument. This sets up an input context, in which presentations of that type are sensitive (they are highlighted when the pointer passes over them)." And: "Presentations that have been output in previous user interactions retain their semantics."
- One command path for keys, names, pointer and menus. "A common command processing mechanism manages all commands, including those that cannot be entered with the mouse, and those that would be difficult or impossible to enter without some mouse-sensitive items to accelerate them". The processor "can perform command completion, and it can respond to a request for help by displaying (mouse-sensitively) all the possible commands."
- Every way at once. "All modes of interaction are available to the user simultaneously; there is no need for either the user or the application programmer to choose a particular style of interaction at any time."
- Presentation translators, so an object that is not a command can become one. "In the presence of a presentation translator that translates from students to commands, however, both students and commands would be sensitive."
- A live process list as a normal display. "A dynamic process monitor (aka, 'Peek') is an example; this window displays the status of processes and other changing system information." It updates by incremental redisplay: "The updating-output informs CLIM that some piece of output may change in the future".
- The model underneath, from the 1984 report's abstract: "The primitive presentation system model treats the interface as a system of processes maintaining a semantic relation between an application data base and a presentation data base". "A presenter continually updates the presentation data base from the application data base. The user manipulates presentations with a presentation editor. A recognizer translates the user's presentation manipulation into application data base commands."

What it learned or got wrong:
- **A history keeps everything until told otherwise.** Genera keeps output until the Clear Output History command. CLIM's guide says a presentation "remembers not only output, but the object associated with the output and the semantic type associated with that object". Output scrolled off the top is still a handle, so the history grows.
- **Updating a display is the program's act.** CLIM does not update old output by itself. The program says what may change (it "identifies under what circumstance a branches of the output history is known not to have changed", in the guide's words) and then calls redisplay. Old output is a record until someone redraws it.
- **Two designs for staying in step.** The 1984 model has a presenter that "continually updates" the screen from the application data. CLIM's later guide has the program say what may change and then redisplay. One pushes by itself, the other waits for the program (our reading).
- **A keyboard gap.** Single-keystroke command accelerators are "not currently available in the toplevel Command Processor (such as that used by the Lisp Listener)".
- **The type decides, not the text.** For pointing, "the result of (present 5 'sys:expression) will be treated by mouse handlers as though it were the type fixnum". The printed text says little.
- **The debugger prints its proceed list each time**, and its Help fits the error: "Self-documentation is provided by the Help or ? command, which types out some documentation on the debugger commands, including any special commands that apply to the particular error currently being handled."

What does not carry over:
- A Listener has one user and one output history. The history is a display list, not a log of who typed what.
- The pages read describe the pointer path at length and the keyboard path less. A room used by agents has no pointer, and typing a name is the path left (our reading).
- The Genera manual covers the programmer's interface. It does not describe sharing.

Six answers:
1. A handle. "CLIM keeps track of the association between a visual representation of an object and the object itself." The printed text is a label for a typed object, and screen output becomes input.
2. Pointing at a presentation lists the commands that fit its type. Help lists commands "mouse-sensitively". `describe` and `inspect` as in the standard.
3. The debugger prints the proceed list, keyed `Super-A`, `Super-B` and on. A command asks for its arguments with prompts that make fitting old objects sensitive: "Cause previously displayed objects of the required types to be mouse-sensitive". Dialogs go through `accepting-values`.
4. A scrollable history, usable as input. Old output stays a handle until cleared. Re-running a line prints new output below.
5. Not found in the pages read. The manuals describe one user's window.
6. A command table with completion and Help. The Genera Listener accepts commands or forms. Count: not found.

### Smalltalk: Pharo's Playground and inspector, and Glamorous Toolkit

Pages: Pharo by Example 9 (https://books.pharo.org/pharo-by-example9/, PDF of 2026-11-21: https://books.pharo.org/pharo-by-example9/pdf/2026-11-21-PBE9.pdf; the chapters on the tour, the first application and the counter), the 1983 book Smalltalk-80: The Language and Its Implementation (https://rmod-files.lille.inria.fr/FreeBooks/BlueBook/Bluebook.pdf), the Glamorous Toolkit book (https://book.gtoolkit.com: the pages "What is Glamorous Toolkit?", "A short history of Glamorous Toolkit", "Handling objects through contextual views", "Contextual Playground", "Molding the environment" and the Lepiter page), and the paper "Towards moldable development tools" from a 2015 workshop on the usability of programming tools (https://doi.org/10.1145/2846680.2846684, read from the University of Bern's copy).

What it built:
- A text area where any text can run. "A Playground is useful for typing and running snippets of code that you would like to experiment with. You can also use Playgrounds for typing any text that you would like to remember". Select text, then Do it, Print it, Inspect it, Debug it.
- A split between doing and showing. "Normally, the resulting 7 would have been computed and returned to you, but since the playground did not know what to do with this answer, it simply did not show the answer. If you want to see the result, you should Print it instead."
- An inspector. "The inspector is an extremely useful tool that allows you to browse and interact with any object in the system." It has "specific tabs that show different information and views on an object depending on the kind of object you are inspecting", and a bottom panel that runs code with the object as `self`. The classic inspector "offers a more minimal interface and live updates of changes to the object".
- A debugger you work in. "Often, you can fix the code directly in the Debugger window and click Proceed to continue running the application." "The Debugger will create the method cellsPerSide on the fly and invoke it immediately."
- Notifier and debugger as two views of one stopped process (1983). "A notifier is a simple view of a process suspended after an error." "A debugger provides a more detailed view and also the ability to change the state of the suspended process before resuming it."
- Views kept fresh by dependents (1983). "The receiver changed in some general way; inform all the dependents by sending each dependent an update: message."
- Glamorous Toolkit: "Glamorous Toolkit (GT) is the Moldable Development Environment." "An Inspector is the most basic tool in the environment, and yet it's the most expressive. Like any object inspector, it works with any object, but at the same time, any object can customize it through dedicated views." "The first version of a Moldable Inspector was implemented in 2011", and "The Moldable Debugger followed in 2013."
- Lepiter, GT's notebook: "Lepiter is made of snippets assembled into pages. Each snippet has its own language and comes with its own editor."

What it learned or got wrong:
- **A live object keeps its old shape.** The tutorial: "In our case, because the bug was in the initialization of an object, rather than in the method that failed, the easiest thing to do is to close the Debugger window, destroy the running instance of the game (by opening the halo with Alt-Shift-Click and selecting the pink x), and then create a new one." Fixing the code does not fix the objects that already exist.
- **The tutorial builds errors on purpose.** "this chapter contains a few deliberate mistakes in order for us to demonstrate how to handle errors and find bugs". The debugger is a place people go on purpose.
- **Do it with no output looks like nothing happened.** "Don't be surprised if nothing happened!"
- **Generic inspectors were not enough, the Bern group argued.** "traditional object inspectors favor generic approaches to display and explore the state of arbitrary objects." It proposed "an inspector model that supports multiple domain-specific views for each object", and reports "131 custom views for 84 objects belonging to 15 applications". GT's book says a conventional inspector would show only the raw view of a treemap, while its own shows "numerous custom tools that are specific to the context of the treemap instance".
- **GT turned the Playground into a place per object.** "Use the contextual playground to write code snippets to extract data, test hypotheses, navigate to parts or other related objects, to explore the API, or to prototype new behavior." Inside it, "self in the code snippet is bound to the context of the MovieCollection instance." A result opens a new tool: "Evaluating the code will typically open a new instance of another moldable tool on the result returned by the code, with a new contextual playground." And: "A REPL (Read-eval-print loop) or language shell is essentially a contextual playground for a programming language or an operating system." Lepiter is the starting point: "Whether it's a note to ourselves, an initial program, or an exploration of data, we start in Lepiter."
- **The Playground is also a notepad**, "for typing any text that you would like to remember, such as to-do lists or instructions for anyone who will use your image". The notes live next to the code in the same image.

What does not carry over:
- In the tutorial, the inspector and debugger are windows one person opens on one object.
- The inspector assumes you have the object. A chat room has an event and an id, and needs a way to get the object.
- The Pharo tour counts "over 200 shortcuts for all of its different tools". That is a count of keys, not words.

Six answers:
1. A handle, in an inspector window. Print it makes text. Inspect it opens a window on the live object, and the classic inspector updates live. A printed result is text.
2. Inspect it, Print it, Debug it, Browse it. In GT any object adds its own views, and each tool has a playground bound to the object.
3. The process is suspended under a notifier or a debugger. You fix the code and press Proceed, or close and start again.
4. The Playground is a text area. Do it again at any time. Old results are not recomputed. In GT a snippet opens a new tool on its result. Not found: a record of old lines.
5. Not found in the Pharo and GT pages read.
6. "over 200 shortcuts" in Pharo, by the tour's count. The Playground menu has Do it, Do it and go, Print it, Inspect it, Debug it, Profile it and Code search.

### crdt.el: shared buffers and REPLs in Emacs

Pages: the GNU ELPA page (https://elpa.gnu.org/packages/crdt.html, which shows the README), the current release, 0.3.5 of 2024-03-31 (https://elpa.gnu.org/packages/crdt-0.3.5.tar, its `crdt.el` and `README.org`), and release 0.2.7 of 2021-10-02 (https://elpa.gnu.org/packages/crdt-0.2.7.tar.lz, checked against a mirror copy of the same version). The first read used 0.2.7's source. Where the two versions differ, this section says which.

What it built:
- "crdt.el is a real-time collaborative editing environment for Emacs using Conflict-free Replicated Data Types." Highlights: "Share multiple buffer in one session", "See other users' cursor and region", and "Comint derivatives integration (experimental)".
- A session is a place: "A shared session is a place that can contains multiple buffers (or files), and multiple users can join to collaboratively edit those buffers (or files). Think about a meeting room with some people working together on some papers."
- Who did what: `crdt-list-users` lists users, and you can follow one. "Turn on crdt-visualize-author-mode to color text based on which user authored it."
- A shared shell. "Just go ahead and share you comint REPL buffer! Tested: shell and cmuscheme."
- Guests ask the server to run commands. In 0.2.7, `crdt-register-remote-command` would "Allow remote calls to COMMAND-SYMBOL. Delegate calls to COMMAND-SYMBOL at client side to the server." In 0.3.5 this became a per-session permission list (`crdt-default-session-permissions`, "A list that describes default policies for public session-scoped functions."), and each granted function carries a secret token. In both, sending input, a region or end of file to a shared shell is on the default list.
- A question sent back to the person who started the command, in 0.2.7 only. `crdt-register-interaction-function` would "Delegate calls to FUNCTION-SYMBOL inside some remote command call back to the site where the remote command is originally invoked", and the package registered `read-from-minibuffer` this way. In 0.3.5 that function is gone. A command's arguments are now read on the guest's side before the call goes to the server, and a source comment on the Scheme debugger says: "I can't get input prompt from debugger to pop up at the right place", because "there seems to be no way to know the correct SPAWN-SITE-ID".
- A server with power: "The server Emacs has the privilege to disconnect a user from a session." Guests may add buffers when the server allows it: "If the server has provided the permission (this is the default case), connected user may also add their buffers to the session".

What it learned or got wrong:
- **Sharing a shell leaks the history.** "By default, when sharing a comint buffer, crdt.el temporarily reset input history (as in M-n M-p) so others don't spy into your .bash_history and alike." The default setting is `censor`: "show only input history generated during a CRDT session to its peers".
- **Versions must match.** "Please make sure that you and your peers are on the same crdt.el version!" It calls this "one of the most common causes of crdt.el not working", and "behavior when using mismatched versions is unexpectable".
- **Routing a mid-run question to the right person proved hard.** The routing in 0.2.7 is gone from 0.3.5. The source comment above says why for one case: a prompt that comes later, from the process, does not know whose command caused it. That is our reading of the code and the comment; no changelog entry was found.
- **The shared shell is experimental.** The README marks the comint integration "(experimental)" and lists "Tested: shell and cmuscheme".
- **Permissions are rough.** The README describes "Command Functions" as the setting that "specifies user permissions", under "Experimental settings", and tells readers it is fine to use the defaults.
- **There is a server.** One Emacs is the host. `crdt-stop-share-buffer` is "only allowed at server side".

What does not carry over:
- It copies a buffer's text among people. It names an author only for text you edit, with the author color mode on, not for each line of a shell.
- A shared shell has one real process, on the server, which a guest reaches by asking the server to run a command. A room of actors would need that as a rule (our reading).

Six answers:
1. Text, synchronized as text. Cursors and regions are shared. The shell process runs on the server (our reading of the remote-command design).
2. Not found. The README lists commands for sessions, users and buffers: `crdt-list-sessions`, `crdt-list-users`, `crdt-list-buffers`.
3. In 0.2.7, a guest's command that asks for input asked the guest. In 0.3.5, a command's arguments are asked on the guest's side up front, and a question asked later in the run is not routed.
4. The shared buffer is the transcript. Edits merge. Not found: a rule for re-running a line.
5. This is its answer. Several people in one buffer, names in `crdt-list-users`, cursors, author color, and a server that can disconnect users.
6. Commands by name through `M-x`. The README gives no count.

### Jupyter (the notebook, JupyterLab's collaboration add-on, and ipywidgets)

Pages: https://jupyter-client.readthedocs.io/en/stable/messaging.html, https://nbformat.readthedocs.io/en/latest/format_description.html, https://ipython.readthedocs.io/en/stable/interactive/tutorial.html, https://ipython.readthedocs.io/en/stable/config/integrating.html, https://jupyterlab.readthedocs.io/en/stable/user/commands.html, https://jupyterlab.readthedocs.io/en/stable/user/notebook.html, https://jupyterlab-realtime-collaboration.readthedocs.io/en/latest/, https://jupyterlab-realtime-collaboration.readthedocs.io/en/latest/configuration.html, https://ipywidgets.readthedocs.io/en/stable/examples/Widget%20Basics.html, https://ipywidgets.readthedocs.io/en/stable/examples/Widget%20Low%20Level.html, https://ipywidgets.readthedocs.io/en/stable/examples/Widget%20Asynchronous.html, https://ipywidgets.readthedocs.io/en/stable/examples/Output%20Widget.html.

What it does:
- Question 1, frozen unless named. The file format stores outputs next to code: a code cell has "a list of outputs associated with executing that code" and an `execution_count`. An output can be updated: "Displays can now be named with a display_id within the transient field of display_data or execute_result. When a display_id is specified for a display, it can be updated later with an update_display_data message." The `transient` field is for "Any information not to be persisted to a notebook or other environment", so a live update is not part of the saved record.
- Question 1, a handle: "Widgets are represented in the back-end by a single object. Each time a widget is displayed, a new representation of that same object is created in the front-end. These representations are called views." "If you display the same widget twice, the displayed instances in the front-end will remain in sync with each other." The wire is the comm API: "a symmetric, asynchronous, fire and forget style messaging API".
- Question 2: "Typing object_name? will print all sorts of details about any object, including docstrings, function definition lines (for call arguments) and constructor details for classes." Over the wire it is `inspect_request`: "It is up to the Kernel to decide what information should be displayed, and its formatting." A value brings its own viewer: "IPython can display richer representations of objects. To do this, you can define _ipython_display_(), or any of a number of _repr_*_() methods."
- Question 3: "If the execute_request message has allow_stdin==True, kernels may implement these functions so that they send an input_request message and wait for a corresponding input_reply. The frontend is responsible for displaying the prompt and getting the user's input." Which frontend: the stdin socket "allows the kernel to request input from the active frontend when raw_input() is called", and "The frontend that executed the code has a DEALER socket that acts as a 'virtual keyboard' for the kernel". A password flag asks the frontend not to echo. Widgets offer a second way, and a hard one: "Typically this would be hard to do since running Python code blocks any widget messages from the frontend until the Python code is done." Side effects go out on a broadcast channel: "print() writes to sys.stdout, errors generate tracebacks, etc."
- Question 4: any cell can run in any order and again, and the record keeps `execution_count`. The studies below count how often the order is broken. Not found: a page that says what happens to old outputs when a kernel restarts.
- Question 5: "The new collaborative editing feature enables collaboration in real-time between multiple clients without user roles." Others with the link "will have access to the same environment you are working on (they can e.g. write and execute the cells of a notebook)". Cursors show "with an anonymous username, a username that will disappear in a few seconds to make room for what is essential, the document's content". Every change "is saved after one second by default". The kernel already broadcasts: "in a multi-client scenario, we want all frontends to be able to know what each other has sent to the kernel". An experimental mode runs cells on the server so that "the notebook state can be recovered even if the frontend disconnects, because cell outputs are not populated frontend-side but server-side".
- Question 6: "JupyterLab notebooks operate in two primary modes: Edit Mode and Command Mode." Everything else is a command, and commands "are linked to menu entries, keyboard shortcuts, the launcher and the command palette."

What does not carry over:
- A notebook has one kernel and one screen per person. A room has many processes and one shared log. Jupyter's broadcast channel is the closest piece: every client sees every message.
- The question goes to one frontend, the one that ran the cell. In a room, the person who ran the line may be gone.
- The collaboration add-on has no roles and no mark of who ran a cell.

### Observable (reactive runtime and multiplayer editing)

Pages: https://observablehq.github.io/documentation/cells/observable-javascript, https://observablehq.github.io/documentation/collaboration/, https://observablehq.github.io/documentation/collaboration/pause-live-edits, https://observablehq.github.io/documentation/collaboration/tinker-mode, https://observablehq.github.io/documentation/misc/keyboard-shortcuts, https://raw.githubusercontent.com/observablehq/runtime/main/README.md, https://raw.githubusercontent.com/observablehq/inspector/main/README.md, https://raw.githubusercontent.com/observablehq/notebook-kit/main/README.md. The current docs on observablehq.com refused a script, so this section describes the old documentation site, which says "This is old.", plus the open runtime and inspector code. The newer Notebooks 2.0 is seen only through its code repository.

What it does:
- Question 1, how it decides what to re-run: "Cells re-run when any referenced cell changes". "Only the referencing cells run, then their referencing cells, and so on", and other cells are left alone. On order: "Observable runs like a spreadsheet, so you can define your cells in whatever order makes sense." The runtime tells the screen about each cell through an observer with three calls, `pending`, `fulfilled` and `rejected`. The standard inspector "Applies the `observablehq--running` class to this inspector's element" while a cell is pending. A cell's old display is replaced, not frozen. A generator cell is live: "If a cell yields, any referencing cell will see the most recently yielded value." Cleanup is the cell's job: it uses the invalidation promise "to dispose of these resources manually".
- Question 1, a handle: `viewof`. "A view is a cell with two faces: its user interface, and its programmatic value." `mutable` is an opt-in for state that another cell can set.
- Question 2: the inspector builds "interactive displays for arbitrary values", with an expandable view for objects. Nothing in the pages read is a help command.
- Question 3: a person answers through a view. The input is a cell, so a change re-runs the cells that read it. The docs say "A runtime error in one cell doesn't affect the running of the other cells in the notebook." A blocking prompt inside a cell is not in the model. Not found: how a long-running cell can ask a question.
- Question 4: re-running is the model, and order is not part of the record. "circular definitions are not allowed". Cell names are unique, and you should "think of them as hoisted function declarations". The History pane shows what changed and lets you "revert back to an earlier version". The new file format is plain: "A notebook is an HTML file".
- Question 5: "When another user from your workspace is in the same notebook you're working in, you'll see their avatar at the top of the screen. You can click on their avatar to automatically follow them around." People without edit rights can still use inputs: viewers "can also interact with and give feedback on notebooks using inputs and comments." Tinker mode lets a viewer try changes on a private copy: "Discard and your changes will not be saved". Live edits "are visible to viewers immediately" unless paused. Not found: a mark of who ran what.
- Question 6: no command palette is named in the old docs. A shortcut page "covers nearly every command available in Observable", grouped by moving between cells, inserting, editing text and prose, and carets.

What does not carry over:
- The runtime is a JavaScript library that computes the cells in the page. The pages read describe no shared server-side kernel and no record of who started what.
- A cell is a function with no arguments. A fabsh line starts a process that keeps running and takes input. The nearest piece is a generator cell, whose old value is replaced by the next.
- The names `pending`, `fulfilled` and `rejected` are a small state set for one live thing on screen.

### Mathematica notebooks

Pages: https://reference.wolfram.com/language/ref/Dynamic.html, https://reference.wolfram.com/language/ref/DynamicModule.html, https://reference.wolfram.com/language/tutorial/IntroductionToDynamic.html, https://reference.wolfram.com/language/ref/In.html, https://reference.wolfram.com/language/ref/Out.html, https://reference.wolfram.com/language/tutorial/UsingPreviousResults.html, https://reference.wolfram.com/language/ref/Information.html, https://reference.wolfram.com/language/ref/Input.html, https://reference.wolfram.com/language/howto/StopAComputation.html, https://reference.wolfram.com/language/workflow/ShareACloudNotebookWithOthers.html.

What it does:
- Question 1: the clearest statement of the two kinds anywhere. "Ordinary Wolfram Language sessions consist of a series of static inputs and outputs, which form a record of calculations done in the order in which they were entered." "The first output still shows the value from when x was 5, even though it is now 7." `Dynamic` is the other kind: "Dynamic[expr] represents an object that displays as the dynamically updated current value of expr." "If you subsequently change the value of the variables, the displayed output will change retroactively." The same page warns about its own prose: "(This sentence will, of course, become incorrect as soon as the value of x is changed again.)" Not everything updates by itself: "Expressions such as RandomReal and DateString do not automatically update", and `UpdateInterval` forces it. `DynamicModule` keeps local state, and its symbols "will by default have their values maintained even across Wolfram System sessions".
- Question 1, a handle with a write path: "If the displayed form of Dynamic[expr] is interactively changed or edited, an assignment expr=val is done to give expr the new value val that corresponds to the displayed form." A slider is a view you can write through.
- Question 2: "The special input form ?symbolName hides information other than the usage message by default." `??` gives the rest, and `Information["symbolName"]` returns the same.
- Question 3: `Input` "interactively reads in one Wolfram Language expression". In a notebook, "Input typically works through a dialog box." The run waits: "When Input is evaluated, the Wolfram System stops until the input has been read." To stop a run, you select the cell bracket and choose Abort Evaluation from the Evaluation menu: "The Wolfram System then outputs $Aborted". If that fails, you quit the kernel.
- Question 4: numbered labels. "In[n] is a global object that is assigned to have a delayed value of the n input line", and "Typing In[n] causes the n input line to be reevaluated". `%` "always stands for your last result", and the tutorial gives the catch: "You should realize that % is always defined to be the last result that the Wolfram Language generated. This may or may not be the result that appears immediately above your present position in the notebook." `$HistoryLength` caps how many past values the session keeps.
- Question 5: sharing is by copy and permission, not live co-editing. `CloudShare` shares a notebook with a list of people, and "Each time a desktop notebook is shared via CloudShare, a new copy is made." Not found: a page saying two people edit one notebook at the same moment.
- Question 6: not found as a count. The pages read reach things through the Evaluation menu and `?`.

What does not carry over:
- The notebook talks to one kernel in every page read. The room has many processes.
- `Dynamic` redraws when a symbol it reads changes. In a room of processes sending events, that could be a flood, so its limits matter: `UpdateInterval` and `TrackedSymbols`.
- The idea that carries best: print a label on every run, and tell the reader that position on the page means nothing.

### Pluto.jl (reactive, no hidden state)

Pages: https://plutojl.org/en/docs/reactivity/, https://plutojl.org/en/docs/faq/, https://plutojl.org/en/docs/bind/, https://plutojl.org/en/docs/architecture/, https://plutojl.org/en/docs/live-docs/, https://plutojl.org/en/docs/status/, https://plutojl.org/en/docs/keyboard-shortcuts/, https://plutojl.org/en/docs/disable-cell/, https://raw.githubusercontent.com/JuliaPluto/Pluto.jl/main/README.md.

What it does:
- Question 1, how it decides what to re-run: "Pluto tracks the dependencies between cells by looking at the syntax tree of your code. Pluto searches for variable assignments and references, and it uses this to build up a reactive dependency graph of your notebook." It reads the graph both ways, up the tree "to find out which cells should run before", and down the tree "to find out which cells depend on a given cell". On one change it "knows exactly which cells to re-evaluate, in which order. A cell never executes twice." The price is a rule: "You are not allowed to redefine a global variable in a second cell. Two cells cannot both define x."
- Question 1, no hidden state: "Global variables are deleted when their definition is removed. For example, if you change a cell from apple = 1 to banana = 2, then the apple variable will be deleted." The README: "No hidden state, no hidden bugs." There is no global off switch: the FAQ says there is no "Jupyter mode", only disabling one cell.
- Question 1, a handle: `@bind` ties a control to a global variable. "Anything that depends (indirectly) on the bound variable will automatically update when you change the UI element."
- Question 2: Live Docs, a tab beside the notebook: "While you are typing code, or when you select some text, Live Docs will automatically start searching for documentation."
- Question 3: the status tab "shows you what is currently running" and can notify you when all is done. Input is through `@bind` controls, so a person answers by moving a control, not at a prompt. Interrupt is a key: Q, "Interrupt notebook". Not found: a call that stops a running cell to ask.
- Question 4: the file is code: "your notebooks are stored as executable .jl files". Edits apply when submitted. A removed cell removes its variables. The rule that each name is defined once is what makes running cells in any order safe.
- Question 5: "We support multiple synchronised clients". The design: "there is one shared state object, any party can mutate it, and it will synchronise to all others automatically." The state holds "cell code, cell results, status and intermediate progress (eg logs), cell order, package information". A client "will update cell inputs, the server will update cell outputs." Not found: any mark of which client changed what.
- Question 6: one keyboard page, with "F1 or ?" for a pop-up of key tips. "Pluto can be used in keyboard-only mode", and the page ties that to accessibility.

What does not carry over:
- One definition per name works because a notebook is one flat scope. A room has many processes with their own state, and a name there points at a live thing.
- Automatic re-runs suit pure code. A line that starts a process must not run again because something upstream changed.
- The shared state object with diffs is a ready design for several screens on one session.

### Livebook (Elixir notebooks on the Erlang VM)

Pages: https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/intro_to_livebook.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/kino/intro_to_kino.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/kino/smart_cells.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/kino/vm_introspection.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/chat_app.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/docs/runtime.md, https://hexdocs.pm/livebook/use_cases.html, https://raw.githubusercontent.com/livebook-dev/livebook/main/README.md, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/session/data.ex, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/cell/code.ex, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/runtime/evaluator/io_proxy.ex, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook_web/live/session_live/shortcuts_component.ex, https://hexdocs.pm/kino/Kino.Control.html, https://hexdocs.pm/kino/Kino.Input.html, https://hexdocs.pm/kino/Kino.Frame.html, https://hexdocs.pm/kino/Kino.Process.html, https://hexdocs.pm/kino/Kino.Render.html, https://hexdocs.pm/kino/Kino.html. Kino is Livebook's output library; its pages here are version 0.19.1. The Livebook source is the main branch on the day of the read.

What it does:
- Question 1, a cell's state: the session data names four validity states and three run states, `:fresh | :evaluated | :stale | :aborted` and `:ready | :queued | :evaluating`. The intro notebook says how a cell goes stale: "Livebook tracks which variables are used by each cell in order to detect which cells become stale. For example, try changing the `message` variable and you will see the status indicator on the bottom right of the second cell become yellow." By default the person re-runs stale cells ("Evaluate all outdated cells" is a key). A code cell can opt in to re-run by itself: its `reevaluate_automatically` setting is `false` by default, and when it is on, the session code checks "if any of them should be automatically reevaluated" and queues them, unless a cell they depend on failed. Bindings flow one way: "each cell *sees* only stuff that goes above itself".
- Question 1, live outputs by name: "A frame wraps outputs that can be dynamically updated at any time." "By default, a frame will update in place." Other outputs are snapshots: a table of ETS rows stays as it was until you click the "Refetch" icon. The README promises "annotating which parts are stale".
- Question 1, a handle: a control is an event source, not a value. "Each widget is a UI control element that the user interacts with, consequently producing an event stream." A background reader consumes events "without blocking the notebook". For running processes, `Kino.Process` draws "a sequence diagram of process messages" for code you run, and a supervision tree. Both are pictures of a moment.
- Question 2: any value is rendered by a protocol, so a new type picks its own viewer: "Protocol defining term formatting in the context of Livebook." The README lists "inline documentation" and autocomplete. A "Smart cell" is a cell with a small form that writes the code for you. "The attributes are stored in the notebook source as JSON", and the generated code can be viewed, "however the editor is in read-only mode".
- Question 3: the terminal way is refused. In the evaluator's I/O proxy, `get_line`, `get_chars` and `get_until` all answer `{:error, :enotsup}`. The way to ask is an input. One cell builds it with `Kino.Input.text("Your name")`, and a later cell reads it with `Kino.Input.read(name)`. A cell can stop itself on bad input with `Kino.interrupt!(:error, "You must fill in your name")`. "All inputs are shared by default: once you change the input, your changes will be immediately replicated to all users reading the notebook. Use Kino.Control.form/2 if you want each user to have their own input."
- Question 4: the `.livemd` file is Markdown, and "you can easily keep notebooks under version control and get readable diffs". Branching sections give a place for long work: a branched section "runs independently from other sections" and "is well suited for running long computations" in the background. "Crashes in branched sections also have limited scope and will affect only the branched section." The record keeps `:aborted` as a state.
- Question 5: "multiple users can work on the same notebook at once, no additional setup required." The session keeps a `clients_map` from client to user and a `users_map`. The request to run cells carries the client id: `{:queue_cells_evaluation, client_id(), list(Cell.id()), evaluation_opts :: keyword()}`. The code that applies it names that field `_client_id` and does not use it. Control events carry an origin, shown in the docs as `{:hello, %{origin: "client1"}}`. Smart cells with a text editor are collaborative, but plain fields are not: "if users edit it simultaneously, one would override the other".
- Question 6: two modes, "similarly to the Vim text editor". The shortcut file lists 14 keys for insert mode, 28 for navigation mode and 6 for both, 48 in all, with a "Basic view" that shows the essential ones. `?` opens the list, and `s u` toggles the users panel. Not found: a command palette.
- The Erlang link: "A Livebook runtime consists of a set of processes responsible for evaluating notebook code. Runtimes are trusted peers of the Livebook server." By default "Livebook starts a new Erlang VM node for each notebook". The attached runtime joins a live system: "your notebook's code cells execute within the same node as the external application. This is similar to attaching an IEx session to a running node." The use-cases page lists "Debugging live systems (with attached mode)".

What does not carry over:
- Livebook is built around people at notebooks, with Elixir as the language. It has no shared shell line and no sender per line.
- Runtimes are "trusted peers", and no sandbox is mentioned. Fabsh's rule that each sender acts as itself has no match here.
- The split between `Kino.Input` (shared) and `Kino.Control.form` (one per user, with an `origin` on each event) is the best piece for a room: a line that asks a question can pick whose answer counts.
- The stale mark with an opt-in per cell is the middle road between Jupyter and Pluto, and it is safe for work that has side effects.

### Nushell

Pages: https://www.nushell.sh/book/pipelines.html, https://www.nushell.sh/book/background_jobs.html, https://www.nushell.sh/book/types_of_data.html, https://www.nushell.sh/book/line_editor.html, https://www.nushell.sh/book/how_nushell_code_gets_run.html, https://www.nushell.sh/commands/docs/table.html, https://www.nushell.sh/commands/docs/describe.html, https://www.nushell.sh/commands/docs/explore.html, https://www.nushell.sh/commands/docs/input.html, https://www.nushell.sh/commands/docs/help.html, https://www.nushell.sh/commands/docs/history.html, https://www.nushell.sh/commands/docs/job_recv.html, https://www.nushell.sh/commands/docs/job_send.html. These are the docs for version 0.117.0.

What it does:
- Question 1: output is data until the end, then it is drawn once. "When a pipeline typed at the prompt ends, or a script or nu -c command finishes, the display_output hook configuration defines how the result will be displayed." The default hook "uses the table command to render structured data as a visual table". The `table` command's own line is "Render the table." So a printed table is frozen. Until then the data is typed: "Nu models data using a set of simple, structured data types." A running thing is a job, and `job list` returns a table of jobs. A background job's own result does not come back: "Whatever the closure returns is thrown away, and so is the output of the external commands it runs. Only print reaches the terminal."
- Question 1, a handle that is a mailbox: "Data can be sent to a job using `job send <id>`, and the job can receive it using `job recv`". "`job send` never waits for the receiver. The message goes straight into the mailbox." Messages can carry a tag, and "`job recv --tag` then only receives messages with that tag, leaving others in the mailbox". "The main thread has a job ID of 0". `job id` "lets each message say which job sent it". Jobs are threads: "all background jobs will terminate once the shell process exits".
- Question 2: `help` will "Display help information about different parts of Nushell." `describe` will "Describe the type and structure of the value(s) piped in." `explore` is a viewer you step into: "Explore acts as a table pager, just like `less` does for text." "Press `:` then `h` to get a help menu." With `--peek`, quitting outputs "the value of the cell the cursor was on".
- Question 3: `input` will "Get input from the user via the terminal." An error in a job is printed: "If the closure fails, Nushell prints the error". A job that needs a message waits: "`job recv` waits until a matching message arrives", and Ctrl+C interrupts the wait. A timeout fails with a named error, `nu::shell::job::recv_timeout`. A process paused with Ctrl+Z becomes a numbered job: "Job 4 is frozen".
- Question 4: the transcript is a history you can query as a table: "history | where command =~ cargo | get command". Not found: a rule for earlier output when an earlier line runs again, since printed output is not tied to a line.
- Question 5: one person. Jobs are threads inside one shell. Not found: a page on sharing a session.
- Question 6: a line editor with menus and a keybindings table, `help --find` to search commands, and a manual with 749 command pages, subcommands included. Not found: a small named set of core words.

What does not carry over:
- Nushell's bet is that pipes carry typed data and only the last step makes text. That fits fabsh lines whose results are values: the drawn table is a view, and the value is what is kept.
- The mailbox with tags and a job id is the closest shell feature to an actor system we found. The book calls job support "experimental".
- A background job's output is lost except `print`. A room needs the opposite: every event of a process should show.

### PowerShell

Pages: https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_jobs, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_pipelines, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_remote_disconnected_sessions, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_history, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/out-default, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/receive-job, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/get-help, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/get-command, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/invoke-history, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/format-table, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/get-member, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/read-host, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/out-gridview, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/show-command, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/write-progress. Version 7.5.

What it does:
- Question 1: objects flow, then something draws them. "PowerShell automatically adds `Out-Default` to the end of every top-level interactive pipeline. `Out-Default` passes the objects it receives to the PowerShell format system. Then, it writes the formatted output to the console." The table is a drawing of the objects at that moment. `Format-Table` "returns format objects that represent the table", so formatting is the last step, not something to pipe on. A handle: "The `Start-Job` command returns an object that represents the job. The job object contains useful information about the job, but it doesn't contain the job results." Results are fetched, and then gone: "By default, aggregated stream data is erased after viewed with `Receive-Job`."
- Question 2: `Get-Member` "gets the members, the properties and methods, of objects". `Get-Help` shows "information about PowerShell concepts and commands", and conceptual articles "begin with about_". `Get-Command` "gets all commands that are installed on the computer". `Show-Command` builds a command in a window and is "a very useful teaching and learning tool".
- Question 3: `Read-Host` "reads a line of input from the console (stdin)", and can read a secure string. A job's state can be "Blocked". `Out-GridView` is an interactive table in a window. `Write-Progress` draws a bar for "the status of a running command or script". Not found: how a background job asks a person a question.
- Question 4: "PowerShell has two different history providers". The session history is "deleted when the session ends", and the PSReadLine history is "written to a central file per host". `Invoke-History` "runs commands from the session history". A re-run writes new output, and nothing ties it to the old output.
- Question 5: the session can outlive the person: "you can disconnect from a PSSession and reconnect to the PSSession from the same computer or a different computer. The session state is maintained and commands in the PSSession continue to run while the session is disconnected." A reconnect can come from the same session, "A different session on the same computer", or "a session on a different computer". Not found: two people attached at once, or a display of who is attached.
- Question 6: `Get-Command` and `Get-Help` find the rest. Not found: a count or a named core set.

What does not carry over:
- A job is a handle with a state (Blocked, Running, Completed, Failed) and a fetch that consumes the output. A room should not erase an event once one person has read it.
- The split between objects and their drawing is the strongest idea: the same object can be drawn as a table, a list or a grid window. A room needs it so that a person, an agent and a screen reader read the same event.
- Disconnect and reconnect, with the session still running, is what a room does when people leave and come back.

### Acme (Plan 9)

Pages: https://9p.io/sys/doc/acme/acme.html, https://9p.io/magic/man2html/1/acme, https://9p.io/magic/man2html/4/acme.

What it does:
- Question 1: all text. Output is written to a window and stays as text. "Diagnostics from commands run by acme appear in a window named directory/+Errors". The command that made a window can stay on screen: "The mk command remains in the tag, serving as a sort of menu item for the associated window." Windows "may be edited interactively or by external programs".
- Question 2: any word is a question. "Pointing at text with button 3 instructs acme to locate or acquire the file, string, etc. described by the indicated text and its context." The paper puts it in one line: "the right combines context search and file opening functions to integrate the various applications and files in the system".
- Question 3: a command run from the screen has no keyboard: "Standard input is connected to /dev/null". "Programs that need interactive input use a different interface". That interface is `win`: "Win creates a new acme window and runs a command (default /bin/rc) in it, turning the window into something analogous to an rio(1) window."
- Question 4: the window text is the record, and you can edit it. Each window has "a tag holding a single line of text, above a body", and a body may hold "the editable output of a program, analogous to an EMACS shell window". Re-running means middle-clicking the same words again, and the output goes to the same `+Errors` window.
- Question 5: not found. Acme is one person's screen. Programs, not people, share it: "external programs use a set of files served by acme".
- Question 6: three buttons: "the left selects text; the middle executes textual commands; and the right combines context search and file opening". A short list of built-ins, "all by convention starting with a capital letter". Everything else is any command on the path. There is no palette.

What does not carry over:
- The text on screen is the menu. A room that wants a word to be clickable, to run it or look it up, gets that by treating every message as text with live words.
- The `+Errors` window per directory is an old example of sending diagnostics to a separate place named after the context.
- It has no model of two people.

### Oberon (before acme)

Pages: the Project Oberon site (https://www.projectoberon.net/), which links the two documents read: "Using Oberon" and the system chapters of the 2013 edition of Project Oberon. Their download addresses carry the author's name, so they are named here and not linked.

What it does:
- Question 1: the log is a text viewer: "The top viewer shows a log, in which the system records the user's actions." Output is appended text. A viewer can show the same text twice: "Note that in this case the old and the new viewer show the same text, and not a copy of the text."
- Question 2: any command can be listed: "A list of loaded modules can be generated by the command System.ShowModules, and a list of its commands is obtained by the command System.ShowCommands." "Any parameter-less procedure in any (compiled) module is accessible as a command."
- Question 3: there is no prompt. A command reads its inputs from text on screen: "Its parameters are accessed via a scanner." An arrow `^` in a command's parameter list stands for the current text selection.
- Question 4: "Commands in Oberon have the form M.P, where M is the name of the module containing the procedure P. Commands may occur in any text, and they are activated by pointing at them and clicking the middle mouse button (the command button)." So the transcript is also the program: any old line is live text that can be clicked again. A text of commands is called a tool.
- Question 5: not found.
- Question 6: "The keyboard features two special keys, so-called control keys." Three mouse buttons carry the rest. A standard tool lists the common commands. And: "The system's core consists of a loop which continuously senses for a command."

What does not carry over:
- One user and one loop. Nothing runs while you wait.
- The point is that the command and the log are the same kind of text. A chat room has that already.

## What the studies of notebook problems found

All five are peer reviewed. Each was read from a copy on its authors' or publisher's site. The CHI 2018 study was read from the first reader's saved copy, because its online copies refused a script.

- **A large sample of GitHub notebooks** (Mining Software Repositories 2019, "A Large-scale Study about Quality and Reproducibility of Jupyter Notebooks", https://doi.org/10.1109/MSR.2019.00077). "Among the main criticisms are hidden states, unexpected execution order with fragmented code, and bad practices in naming, versioning, testing, and modularizing code." On order: "Among the notebooks with unambiguous execution order, 36.36% have cells out-of-order." And "76.90% of unambiguous execution order notebooks have at least one skip" (a gap in the run numbers, which may point to hidden state). On re-running, out of 863,878 notebooks it tried to run, "only 24.11% executed without errors and only 4.03% produced the same results." The main cause was the setup, not the run order: "29.23% of the notebook executions failed due to ImportError and ModuleNotFoundError exceptions. These exceptions are related to missing dependencies."
- **Over a million notebooks** (CHI 2018, "Exploration and Explanation in Computational Notebooks", https://doi.org/10.1145/3173574.3173606). "We found that 43.9% of notebooks with computational output had a non-linear execution order." The authors add: "This figure should be considered as a lower-bound".
- **Code gathering** (CHI 2019, "Managing Messes in Computational Notebooks", https://doi.org/10.1145/3290605.3300500). A notebook used over time becomes "cluttered and inconsistent". Their tools "archive all versions of code outputs" so that an analyst can recover the code that made a result.
- **Pain points** (CHI 2020, "What's Wrong with Computational Notebooks? Pain Points, Needs, and Design Opportunities", https://doi.org/10.1145/3313831.3376729). Interviews with 20 data scientists and a survey of 156 gave nine pain points across the whole workflow. On working together, the paper reports that "collaboration is not possible in many notebook environments", which makes it hard to "develop side-by-side with somebody, especially remotely" (a participant's words).
- **A survey of 60 notebook systems** (VL/HCC 2020, "The Design Space of Computational Notebooks: An Analysis of 60 Systems in Academia and Industry", https://doi.org/10.1109/VL/HCC50065.2020.9127201). "Most allow cell execution in any order, which means users can run cells out of order and multiple times as they iterate." "It is hard to tell which exact series of cell executions led to the notebook's current state or how to reproduce that state." It finds two fixes: forced in-order runs ("the notebook will reset its global state and then run"), and reactive models, where "run-time value dependencies are automatically tracked by the notebook so there is still a predictable (albeit non-linear) execution order".

What the studies cannot say: two of the five count notebooks at scale. The others are a tool with a lab study, interviews and a survey, and a review of system designs. The counts are of Python notebooks on GitHub, run by one person at a time. None measures a shared session, an agent running cells, or a chat. The 36% and 44% figures measure different things over different sets, and both say only that runs out of order are common. The 24% re-run figure is mostly about missing libraries and files. None of the studies shows that a reactive model fixes the problem in practice.

## Where the makers split, in short

- **Frozen, redrawn, or a handle.** Frozen: Erlang, IEx, Emacs, Nushell, PowerShell's drawn tables, acme, Oberon, and ordinary Jupyter and Mathematica cells. Redrawn: Mathematica's `Dynamic`, Observable, Pluto, Livebook's frames, CLIM's process list and Pharo's classic inspector. A handle: the presentations of Genera, CLIM and SLIME, SLY's buttons, ipywidgets, PowerShell's job objects, Nushell's job ids and Livebook's inputs.
- **How a stale handle shows.** SLIME turns it from red to black. Livebook colors a stale cell. Erlang says nothing: a send to a dead pid never fails.
- **Who picks the answer to a mid-run question.** A Lisp handler can pick without asking anyone. IEx pry, SLDB and Smalltalk's debugger ask a person. The notebooks draw an input and read it later.
- **Who is asked.** Jupyter asks the frontend that ran the code. SLIME asks the Emacs of the connection. Livebook lets the code choose one shared input or one per person. crdt.el asked the person who started the command in 0.2.7, and stopped in 0.3.5.
- **Does the list of choices change?** In the Lisp machine and Common Lisp, yes, by where the error happened. In IEx pry it is a fixed set (`continue`, `next`, `respawn`).
- **What re-runs by itself.** Nothing (the REPLs, the shells, Jupyter), everything downstream (Pluto, Observable), or only what opted in (a Livebook cell, a Mathematica `Dynamic`).
- **Who owns the history.** Emacs keeps it apart from the buffer. Erlang keeps it in the shell. Genera keeps it with the window. PowerShell keeps one per session and one in a file. crdt.el hides it from others by default.

## What this says for fabsh

These are readings of the sources above, not facts from them.

- **Print a line, keep a handle, and make staleness loud.** A line that names a process (`started proc 4`) can be text, and a person or agent should be able to point at it and reach the live process. The handle will go stale. Show that on screen (SLIME's red to black, Livebook's stale color), and make a stale handle fail with an error. Erlang's silent send to a dead or reused pid is the failure to avoid, and it is the same lesson as the per-life id in the screen study.
- **A question is a condition with a list, on its own channel.** Ask it as a named situation with named choices, each with a short report and, if needed, a prompt for data. The list changes each time, so print it each time. A program may answer without a person. The stopped work waits at its spot. Never read the answer out of the output stream: Jupyter uses a separate channel, and Livebook refuses a terminal read.
- **Say who answers, for each question.** No maker solved this for a room. Jupyter asks the screen that ran the code, Livebook lets the code choose shared or per person, and crdt.el tried sending the question back to whoever started the command and then took it out. A room needs a stated rule per question: the starter, a named group, anyone, or each person.
- **Keep three things apart.** The old line (text), the live thing (a handle), and a view of it now (a display that updates). Where they were mixed is where the docs warn readers: SLIME's identity example, Pharo's old instance, and Mathematica's sentence that "will, of course, become incorrect".
- **Re-running appends, marks stale, and runs nothing by itself unless asked.** Old lines stay. A re-run prints a new line with a new run number. Results that depend on it are marked stale, not run again, unless a line opted in (Livebook's middle road). A line that starts a process never runs again on its own.
- **Mark who ran each line.** No maker read does this, and Livebook drops the client id it receives with each run. A shared room needs it, and needs each person's history private by default (crdt.el).
- **Few words, one help.** One help verb that works on any printed thing and in the middle of a line, and a by-name way to reach the rest. The core sets read are small: 15 shortcuts in SLIME, 24 names in Erlang's shell, and a 48-key list with a basic view in Livebook.

## Not found

Each item was looked for on a first-party page and not found there, so it is not stated as fact above.

- **Erlang and IEx:** what a second person sees when two people attach to one node with `-remsh`, and how the screen names who typed.
- **Emacs:** a count of all commands. A page that treats frames on several displays as several people, or that marks who typed.
- **SLIME and SLY:** whether two people can share one REPL. The manuals describe one Emacs per connection.
- **Common Lisp:** how a debugger should look for more than one person. The standard leaves it to each system, and the 2001 paper names asking the person as an open area with no design.
- **The Lisp machine and CLIM:** the 1984 report on presentation-based interfaces and a related thesis could not be read in full; both PDFs are served in a way that blocked a script, so only the abstract was read. A 1991 journal article on CLIM is behind a paywall. Genera's own debugger chapter, and anything on sharing a Listener, were not found in "Programming the User Interface". The Lisp Machine Manual was read for its error and debugger sections only.
- **Smalltalk:** the 1984 companion book on the Smalltalk-80 environment was not read. Pharo and Glamorous Toolkit pages on shared editing were not found. The Blue Book's text came from OCR with broken spacing, so quotes were taken from clean lines only.
- **crdt.el:** a changelog entry or note that says why 0.3 dropped the routing of a question back to the guest. Other Emacs sharing packages were not read.
- **Jupyter:** a page saying a cell's output shows who ran it. The collaboration docs show cursors and a user list only. A page on what happens to old outputs when a kernel restarts.
- **Observable:** how a running cell asks a person a question. A command palette. Any mark of who ran what. (This is about the old Observable, since the current docs were blocked.)
- **Mathematica:** a page saying two people edit one notebook at once. A count of core keys. Wolfram's tutorial pages on the notebook interface and the evaluation queue returned errors to a script, so only reference and how-to pages were read.
- **Pluto:** a call that stops a running cell to ask. A mark of which client made a change. A count of keys.
- **Livebook:** a place where the screen shows who ran a cell, and a command palette. The code was read, not the running app, so a feature that lives only in the interface may be missed.
- **Nushell:** any shared session, any rule for the output of a re-run line, and a small set of core words.
- **PowerShell:** how a background job asks a person for input, two people attached to one session at once, and a count of core commands.
- **Acme:** more than one person in a window, output that updates itself, and a count of built-in commands (the manual lists them without a total).
- **Oberon:** anything on sharing, or on prompts that wait for a reply.
- **A person and an agent at once:** none of these makers documents a person and an agent typing into one session.
- **The Erlang thesis** was read for the shell examples and the supervisor warning only, not whole.

## What the check changed

The second check re-read every source. These claims in the two first reads were wrong or too strong, and the text above is corrected:

- An old Erlang pid typed back does not fail when its process is gone. A send to it "never fails", and the pid may be reused. IEx does not take its printed pid back as text: it rebuilds one with `pid/1`.
- crdt.el's command list and its routing of a question back to the guest were read from 0.2.7 (2021). The current 0.3.5 (2024) replaced the list with per-session permissions and has no such routing.
- Emacs can open frames on several X displays, each with its own input stream. The first read listed several people at one Emacs as not found, which was too strong: the mechanism exists, though the manual does not call it sharing.
- The Erlang shell does not link to what it starts. In the thesis, the supervisor was started with `start_link`, which is what tied it to the shell.
- Livebook cells can opt in to re-run by themselves when stale. The first read said Livebook never does, which holds only for the default.
- Nushell's quote about a table "rendered by table with colors turned off" is about piping into an outside program, not about what the screen shows. It was replaced with the quote about the display hook.
- The 24.11% re-run figure is mostly about missing libraries and files, not run order, and 36% and 44% measure different things over different sets. The first reads used them together as the cost of frozen output.
- Smaller fixes: the Emacs help summary has 30 entries, not 31. Nushell's manual has 749 command pages, not 602. The 2001 paper's example uses two restarts named `foo`, not `use-value`. SLIME's presentations are on by default (a question the first read left open). Pharo's published book names the classic inspector's menu item Inspect it; only the book's source files say Basic Inspect it. A cut-off quote from the CHI 2020 study was completed. Livebook's cell status is not a run number. Of the five studies, two count notebooks at scale, not all five.

## What this cannot tell us

- **Whether any of it works for this room.** Every system here has one person at one screen, or a small team on a notebook. None has many people and many agents starting long-running processes into one log. Agreeing means they agree on their own cases.
- **How it feels.** These are manuals, specs, source and papers. They say what was built, not how well it worked. We ran none of the systems and watched no one use them.
- **Whether the docs match the product.** The SLIME manual is version 2.24 (June 2020), and the source is the main branch. The Pharo book is for Pharo 9. crdt.el changed a lot between 0.2.7 and 0.3.5. Observable's pages say they are old. Nushell's job feature is called experimental. Livebook's code is the main branch, not a release.
- **What was a lesson and what was a story.** Where a section says what a system learned or got wrong, that is a reading of warnings, notes, changelogs, source comments and a regret in a paper. We found no postmortem for any of them.
- **The old reports, in full.** The 1984 report on presentation-based interfaces and the CLIM journal article were not read. What we say of their model comes from the abstract and the later manuals.
- **How much of a measured rate carries over.** The notebook studies count Python notebooks on GitHub and survey answers, from one person's work.
- **Anything after 2026-12-15.** Pages and repositories change.
- **Quotes were checked against saved text, not seen in a browser.** The text came from each maker's own page or file. For PDFs it came from a converter, which can change spacing, and for files hosted on GitHub it is the Markdown source, so formatting marks were removed before checking. The quotes of the CHI 2018 study were checked against the first reader's saved copy, and those of the condition paper, the Lisp Machine Manual and the Bern paper against copies whose addresses carry a person's name.
