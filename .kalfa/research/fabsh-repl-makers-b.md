---
summary: How Jupyter, Observable, Mathematica, Pluto, Livebook, Nushell, PowerShell, acme and Oberon show live things (a printed value that keeps changing, a running job, a cell whose inputs changed), answer "what is this", ask a person mid-run, treat the old transcript, share one session and count their core keys; where they agree, where they split, one section per maker with checked quotes, and what we could not find.
---

# How notebooks and structured shells show live things

Question: fabsh is a chat-shaped shell on an actor system. People and agents type lines into one room. Lines start processes, send them inputs, and the room shows their events. It behaves like a REPL over a live system. How do the notebooks and the shells with structured output handle six things: (1) a thing printed earlier that keeps changing, (2) asking what a thing is and what can be done with it, (3) running work that needs a person's input, (4) the old transcript, (5) several people in one session, (6) how many core words or keys there are and how the rest is reached?

Read this before you write the rules for how the room prints a running process, how a process asks a person a question, or what happens when someone re-runs an old line. It sits beside `fabsh-screen-makers.md` (the shared room screen) and `fabsh-prior-systems.md` (the earlier systems fabsh grew from). The Lisp, Emacs, Smalltalk and Erlang shell family is read in another file and is not covered here.

Method: one agent read first-party pages on 2026-12-15 and saved each page as text. Official manuals and docs, protocol specs, source files in the maker's own repository, the Plan 9 and Oberon papers and manuals, and five peer-reviewed studies of notebooks. No secondary write-up is used for a claim. Every quote below was checked by a script against the saved text of its page, after the script made quote marks, dashes and spaces alike. Two sites hid their pages from a script (Observable's current docs, which sit behind a bot check, and some Wolfram tutorial pages). For Observable the old documentation site was readable and is what we cite, and it says on every page that it is old. Where a maker's docs are silent, the section says "Not found".

Words: a "cell" is one block of code in a notebook. A "kernel" is the process that runs the code. A "handle" is something printed that you can still use to reach the live thing. "Stale" means a cell whose inputs changed after it last ran. "Out of order" means cells were run in a different order from how they sit on the page. "Hidden state" means the session holds a value that no cell on screen produces any more. "Frontend" means the screen a person uses (Jupyter's word). "Mailbox" is a queue of messages for one running thing.

Scope note: the brief named about ten systems and allowed pairs. Jupyter, JupyterLab's collaboration and ipywidgets are one section. Acme and Oberon are two short sections. Nushell and PowerShell have one each. Nine sections in all. The studies of notebook problems have their own section.

**Headline:** the makers agree on very little about live things and the split is clean. Three ways to treat something printed earlier all work, and each one fits one job.

- **Frozen.** Jupyter output, Nushell tables, PowerShell objects after formatting, acme and Oberon text. It is a record. What you see is what happened then.
- **Redrawn in place.** Mathematica `Dynamic`, Observable and Pluto cells, Livebook's `Kino.Frame`. The printed thing changes when its inputs change. Mathematica's own docs name the cost: a sentence next to a live output "will, of course, become incorrect".
- **A handle.** An ipywidget, a PowerShell job object, a Nushell job id, a Livebook input. The printed thing is a small view of one live object, and many views can point at the same object.

The studies agree on the cost of the frozen kind when you may re-run anything: 36% to 44% of the Jupyter notebooks they measured ran cells out of order, and of 863,878 notebooks that one study tried to re-run, only 24.11% ran without an error.

## What the makers agree on, per question

### 1. A thing printed earlier keeps changing

Agree:
- **The default is frozen.** Jupyter, Nushell, PowerShell, acme, Oberon, and Mathematica's ordinary cells all print once and leave it. Mathematica says so: "The first output still shows the value from when x was 5, even though it is now 7."
- **A live output has to be asked for by name.** Mathematica needs `Dynamic`. Jupyter needs a `display_id` before an output can be updated. Livebook needs a `Kino.Frame`. Observable and Pluto are the exceptions: every cell is live. Pluto lets a person opt a cell out ("disable a cell").
- **Updating means pointing at the old output.** Jupyter updates by `display_id`. Livebook's frame "will update in place". Observable's inspector is told "pending", then "fulfilled" or "rejected" for the same spot.
- **A handle is one object with many views.** ipywidgets: one object in the kernel, many views on screen, kept in step. Livebook inputs: "shared by default".

Split:
- **Who decides what re-runs.** Jupyter, Mathematica, Livebook and the shells leave it to the person. Observable and Pluto read the code and decide. Livebook only marks cells stale and lets the person run them.
- **What happens to a dead or removed thing.** Pluto deletes a variable when its cell goes. Jupyter keeps it as hidden state. A Nushell job's return value is "thrown away".
- **Whether an output survives when the screen goes away.** Jupyter RTC's experimental server-side run mode keeps the outputs even if the frontend disconnects. PowerShell sessions keep running while disconnected. The other pages read are silent.

### 2. What is this, and what can I do with it?

Agree:
- **A question mark or a help word, applied to the thing.** IPython `object?`. Mathematica `?name`. Nushell `help` and `describe`. PowerShell `Get-Help` and `Get-Member`. Pluto's Live Docs. Oberon `System.ShowCommands`.
- **The value can carry its own viewer.** IPython `_repr_html_`. Livebook's `Kino.Render`. Observable's inspector. PowerShell's format views. Nushell's `table`, which renders a value as a table.
- **The listing of what you can do is data too.** `Get-Member` returns objects. Nushell's `history` returns a table, and so does its `job list`. PowerShell's `Get-Job` returns job objects shown as a table.

Split:
- **Who gives the answer.** The kernel (Jupyter's `inspect_request`), the shell (Nushell), the value itself (Livebook, Observable), or the text on screen (acme and Oberon, where any word can be run or looked up).
- **Whether a UI element can be clicked into.** Observable's inspector and Livebook's `Kino.Tree` and tables expand. Nushell's `explore` is a pager you enter and leave. Plain printed output does not.

### 3. Running work needs a person's input

Agree:
- **The wait is a side channel, not the output.** Jupyter's `input_request` goes over a separate socket and the frontend "is responsible for displaying the prompt". Mathematica's `Input` opens a dialog box. PowerShell's `Read-Host` reads the console. Livebook says no to the terminal way and gives a widget (see below).
- **A system must be told that a person is there.** Jupyter's `allow_stdin` flag. If it is false, the call "should fail immediately". Acme connects standard input to `/dev/null` and sends interactive work through `win`.
- **While waiting, the thing stops.** Mathematica: "When Input is evaluated, the Wolfram System stops until the input has been read." Nushell's `job recv` blocks until a message comes.

Split:
- **Where the question shows up.** In the transcript (Livebook inputs, Jupyter output widgets), in a dialog (Mathematica), or on the prompt line (PowerShell, Nushell `input`).
- **Who may answer.** Jupyter routes the question to "the active frontend", the one that ran the code. Livebook's `Kino.Input` is shared by every user. Livebook's `Kino.Control` events carry an `origin`, so a handler can tell the clients apart.
- **What is refused.** Livebook's code evaluator answers `get_line` with `{:error, :enotsup}`. So a notebook cannot stop and ask on the terminal. It must draw an input and read it later.

### 4. Is the transcript a fixed record?

Agree:
- **Most let you go back.** Jupyter, Observable, Mathematica, Pluto, Livebook, PowerShell and Oberon let you run an old cell or line again. Mathematica's docs: "Because you can insert and delete anywhere in a notebook, the textual ordering of results in a notebook need have no relation to the order in which the results were generated."
- **The cost is hidden state and out-of-order runs.** Five peer-reviewed studies agree (see the studies section). Their numbers, over very large samples of real notebooks, are the best evidence in this file.
- **A number on every run is the common cure.** Jupyter's `execution_count`, Mathematica's `In[n]` and `Out[n]` labels, Livebook's cell status. Mathematica: "the only way to tell when a particular result was generated is to look at the `Out[n]` label".

Split:
- **Fix it in the model, or in the screen.** Pluto and Observable drop the idea that order matters: a cell runs when its inputs change. Jupyter and Mathematica keep order and add labels. Livebook keeps a top-to-bottom flow and adds a stale mark.
- **Whether the file is the truth.** Pluto notebooks are plain `.jl` files and Livebook notebooks are `.livemd` Markdown, so the file is readable code. Jupyter's file stores outputs next to code. Observable keeps a history you can revert to.
- **What an edit does to later output.** Pluto re-runs everything that depends on it. Livebook colors the dependents stale and waits. Jupyter does nothing: the later output stays as it was, and is wrong.

### 5. Several people in one session

Agree (only some makers have it):
- **Edits sync through one shared state.** Jupyter RTC uses a shared document. Pluto uses "one shared state object, any party can mutate it". Livebook and Observable are built for it.
- **Everyone sees the same outputs.** Jupyter broadcasts what each client sends to every client. Livebook's inputs replicate to all users.
- **There is no strong mark on a cell of who ran it.** None of the pages read says that a cell shows the name of the person who ran it.

Split:
- **Roles.** Jupyter RTC works "without user roles": anyone with the link can run cells. Observable has viewers, editors and a Tinker mode. Livebook has none that we read.
- **How people show.** Jupyter: cursors with a name "that will disappear in a few seconds". Observable: avatars at the top, and you can follow one. Livebook: a users panel (`s u`).
- **Output per person or for all.** Livebook has both on purpose. `Kino.Input` is shared and `Kino.Control.form` gives each user their own.

### 6. How many core words, and how is the rest reached

Agree:
- **A small set of modes and keys for the common acts, a long list for the rest.** Jupyter has two modes. Livebook has two modes and 48 listed shortcuts. Acme and Oberon get by with three mouse buttons.
- **A help screen for keys.** Pluto: F1 or `?`. Livebook: `?`. Jupyter has a command palette.
- **One name for each action behind every door.** JupyterLab: "Commands are the entry points for triggering actions for the user interface." Menu, key, launcher and palette all call the same command.

Split:
- **Menu, palette or text.** Jupyter has a palette. Mathematica has menus. Nushell and PowerShell have the command line plus a manual of hundreds of commands. Acme and Oberon have no palette: any word on screen can be run.
- **How the list is learned.** `Get-Command` and `help commands` ask the system. Livebook and Pluto show a modal. Observable has a long page ("covers nearly every command").

## One section per maker

### Jupyter (the notebook, JupyterLab collaboration, and ipywidgets)

Pages: https://jupyter-client.readthedocs.io/en/stable/messaging.html, https://nbformat.readthedocs.io/en/latest/format_description.html, https://ipython.readthedocs.io/en/stable/interactive/tutorial.html, https://ipython.readthedocs.io/en/stable/config/integrating.html, https://jupyterlab.readthedocs.io/en/stable/user/commands.html, https://jupyterlab.readthedocs.io/en/stable/user/notebook.html, https://jupyterlab-realtime-collaboration.readthedocs.io/en/latest/, https://jupyterlab-realtime-collaboration.readthedocs.io/en/latest/configuration.html, https://ipywidgets.readthedocs.io/en/stable/examples/Widget%20Basics.html, https://ipywidgets.readthedocs.io/en/stable/examples/Widget%20Low%20Level.html, https://ipywidgets.readthedocs.io/en/stable/examples/Widget%20Asynchronous.html, https://ipywidgets.readthedocs.io/en/stable/examples/Output%20Widget.html.

What it does:
- Part 1, printed output is frozen unless named. The file format stores outputs next to code: a code cell has "a list of outputs associated with executing that code" and an `execution_count`. The message spec lets an output be updated: "Displays can now be named with a display_id within the transient field of display_data or execute_result. When a display_id is specified for a display, it can be updated later with an update_display_data message." The `transient` field is for "Any information not to be persisted to a notebook or other environment", so a live update is not part of the saved record.
- Part 1, a handle: "Widgets are represented in the back-end by a single object. Each time a widget is displayed, a new representation of that same object is created in the front-end. These representations are called views." And: "If you display the same widget twice, the displayed instances in the front-end will remain in sync with each other." The wire is the comm API: "a symmetric, asynchronous, fire and forget style messaging API".
- Part 2, ask: IPython answers "Typing object_name? will print all sorts of details about any object, including docstrings, function definition lines (for call arguments) and constructor details for classes." Over the wire it is `inspect_request`: "It is up to the Kernel to decide what information should be displayed, and its formatting." A value brings its own viewer: "IPython can display richer representations of objects. To do this, you can define _ipython_display_(), or any of a number of _repr_*_() methods."
- Part 3, input: "If the execute_request message has allow_stdin==True, kernels may implement these functions so that they send an input_request message and wait for a corresponding input_reply. The frontend is responsible for displaying the prompt and getting the user's input." Which frontend: the stdin socket "allows the kernel to request input from the active frontend when raw_input() is called". The password flag asks the frontend not to echo. Widgets add a second way, and a hard one: "Typically this would be hard to do since running Python code blocks any widget messages from the frontend until the Python code is done." Errors go out on the broadcast channel with the other side effects: "errors generate tracebacks".
- Part 4: any cell can run in any order and again. The record keeps `execution_count`, and the studies below count how often it is out of order. Not found: a page read that says what happens to old outputs when a kernel restarts.
- Part 5: "the new collaborative editing feature enables collaboration in real-time between multiple clients without user roles". Sharing a link gives the full environment: "Collaborators will have full access to your JupyterLab environment, including the ability to edit and execute cells." Cursors show "with an anonymous username, a username that will disappear in a few seconds to make room for what is essential, the document's content". Every change "is saved after one second by default". The kernel side already broadcasts: "in a multi-client scenario, we want all frontends to be able to know what each other has sent to the kernel". An experimental mode runs cells on the server so that "the notebook state can be recovered even if the frontend disconnects, because cell outputs are not populated frontend-side but server-side".
- Part 6: "JupyterLab notebooks operate in two primary modes: Edit Mode and Command Mode." Everything else is a command: "They are linked to menu entries, keyboard shortcuts, the launcher and the command palette."

What does not carry over:
- A notebook has one kernel and one screen per person. A room has many processes and one shared log. Jupyter's broadcast channel is the closest piece: every client sees every message.
- The stdin design sends the question to one frontend, the one that ran the cell. In a room, the person who ran the line may be gone.
- Real-time collaboration has no roles and gives no mark of who ran a cell. Not found: any page that says an output shows the person who ran it.

### Observable (reactive runtime and multiplayer editing)

Pages: https://observablehq.github.io/documentation/cells/observable-javascript, https://observablehq.github.io/documentation/collaboration/, https://observablehq.github.io/documentation/collaboration/pause-live-edits, https://observablehq.github.io/documentation/collaboration/tinker-mode, https://observablehq.github.io/documentation/misc/keyboard-shortcuts, https://raw.githubusercontent.com/observablehq/runtime/main/README.md, https://raw.githubusercontent.com/observablehq/inspector/main/README.md, https://raw.githubusercontent.com/observablehq/notebook-kit/main/README.md. The current docs on observablehq.com refused our script, so we read the old documentation site. It says: "This is old." So this section describes Old Observable, plus the open runtime and inspector code. The newer Notebooks 2.0 is only seen through its code repository.

What it does:
- Part 1, how reactive notebooks decide what to re-run: "Cells re-run when any referenced cell changes" The page says: "Only the referencing cells run, then their referencing cells, and so on", and other cells are unaffected. And on order: "Observable runs like a spreadsheet, so you can define your cells in whatever order makes sense." The runtime tells the screen about each cell through an observer with three calls, `pending`, `fulfilled` and `rejected`. The standard inspector "Applies the `observablehq--running` class to this inspector's element" while a cell is pending. A cell's old display is not frozen: it is replaced. A generator cell is live: "If a cell yields, any referencing cell will see the most recently yielded value." Cleanup is the cell's job: use the invalidation promise "to dispose of these resources manually".
- Part 1, a handle: `viewof`. "A view is a cell with two faces: its user interface, and its programmatic value." `mutable` is an opt-in for state that another cell can set.
- Part 2, ask: the inspector builds "interactive displays for arbitrary values", and for objects it builds an expandable view. Nothing in the pages read is a help command.
- Part 3: the person answers through a view. The input is a cell, so a change re-runs the cells that read it. Errors stay local: "A runtime error in one cell doesn't affect the running of the other cells in the notebook." A blocking prompt in the middle of a cell is not in the model. Not found: any statement about how a long cell can ask a question.
- Part 4: re-run is the model, and order is not part of the record. A circular definition is refused: "circular definitions are not allowed". Cell names are unique, and "think of them as hoisted function declarations". The History pane shows what changed and lets you "revert back to an earlier version". The new file format is plain: "A notebook is an HTML file".
- Part 5: "When another user from your workspace is in the same notebook you're working in, you'll see their avatar at the top of the screen. You can click on their avatar to automatically follow them around." People without edit rights can still use inputs: "People with view access ("viewers") can also interact with and give feedback on notebooks using inputs and comments." Tinker mode lets a viewer edit a private copy: "Discard and your changes will not be saved". Live edits can be paused: "changes are visible to viewers immediately" unless paused. Not found: a mark of who ran what.
- Part 6: no command palette is named in the old docs. A shortcut page "covers nearly every command available in Observable", with groups for moving between cells, inserting, editing text and prose, and carets.

What does not carry over:
- The runtime is a JavaScript library that computes the cells. The pages read describe no shared server-side kernel, and no record of who started what.
- A cell is a function with no arguments. Fabsh lines start processes that keep running and take input. The nearest piece is a generator cell, whose old value is replaced by the next.
- The names `pending`, `fulfilled`, `rejected` are a small, useful state set for one live thing on screen.

### Mathematica notebooks

Pages: https://reference.wolfram.com/language/ref/Dynamic.html, https://reference.wolfram.com/language/ref/DynamicModule.html, https://reference.wolfram.com/language/tutorial/IntroductionToDynamic.html, https://reference.wolfram.com/language/ref/In.html, https://reference.wolfram.com/language/ref/Out.html, https://reference.wolfram.com/language/tutorial/UsingPreviousResults.html, https://reference.wolfram.com/language/ref/Information.html, https://reference.wolfram.com/language/ref/Input.html, https://reference.wolfram.com/language/howto/StopAComputation.html, https://reference.wolfram.com/language/workflow/ShareACloudNotebookWithOthers.html.

What it does:
- Part 1: the clearest statement of the two kinds anywhere. Ordinary output is static: "Ordinary Wolfram Language sessions consist of a series of static inputs and outputs, which form a record of calculations done in the order in which they were entered." And: "The first output still shows the value from when x was 5, even though it is now 7." `Dynamic` is the other kind: "Dynamic[expr] represents an object that displays as the dynamically updated current value of expr." "If you subsequently change the value of the variables, the displayed output will change retroactively." The same page warns about its own prose: "(This sentence will, of course, become incorrect as soon as the value of x is changed again.)" Not everything updates by itself: "Expressions such as RandomReal and DateString do not automatically update", and `UpdateInterval` forces it. `DynamicModule` keeps local state: its symbols "will by default have their values maintained even across Wolfram System sessions".
- Part 1, a handle: a `Dynamic` that is edited changes the value: "If the displayed form of Dynamic[expr] is interactively changed or edited, an assignment expr=val is done to give expr the new value val that corresponds to the displayed form." So a slider is a view with a write path.
- Part 2: "The special input form ?symbolName hides information other than the usage message by default." `??` gives the rest. `Information["symbolName"]` returns the same as `??symbolName`.
- Part 3: `Input` "interactively reads in one Wolfram Language expression". In a notebook, "Input typically works through a dialog box." The evaluation waits: "When Input is evaluated, the Wolfram System stops until the input has been read." To stop a run, the docs say to select the cell bracket and choose Abort Evaluation. Then: "The Wolfram System then outputs $Aborted". If that fails, quit the kernel.
- Part 4: the number labels are the cure. "In[n] is a global object that is assigned to have a delayed value of the n input line", "Typing In[n] causes the n input line to be reevaluated". And `%` "always stands for your last result". The tutorial states the catch: "You should realize that % is always defined to be the last result that the Wolfram Language generated. This may or may not be the result that appears immediately above your present position in the notebook." Also: "$HistoryLength" can cap how many past values the session keeps.
- Part 5: sharing is by link and permission, not live co-editing. `CloudShare` shares the current cloud document and takes a list of users. Not found: a Wolfram doc page saying two people edit one notebook at the same moment.
- Part 6: not found as a count. The pages read reach things through the Evaluation menu and `?`. No palette page was read.

What does not carry over:
- The notebook talks to one kernel in every page read. The room has many processes.
- `Dynamic` redraws when a symbol it reads changes. In a room of processes that send events that could be a firehose. `Dynamic` has options that limit updating, such as `UpdateInterval` and `TrackedSymbols`.
- The best idea: print a label on every run and tell the reader that position on the page means nothing.

### Pluto.jl (reactive, no hidden state)

Pages: https://plutojl.org/en/docs/reactivity/, https://plutojl.org/en/docs/faq/, https://plutojl.org/en/docs/bind/, https://plutojl.org/en/docs/architecture/, https://plutojl.org/en/docs/live-docs/, https://plutojl.org/en/docs/status/, https://plutojl.org/en/docs/keyboard-shortcuts/, https://plutojl.org/en/docs/disable-cell/, https://raw.githubusercontent.com/fonsp/Pluto.jl/main/README.md.

What it does:
- Part 1, how it decides what to re-run: "Pluto tracks the dependencies between cells by looking at the syntax tree of your code. Pluto searches for variable assignments and references, and it uses this to build up a reactive dependency graph of your notebook." The graph is read two ways: "Pluto can search "up the tree" to find out which cells should run before, and "down the tree" to find out which cells depend on a given cell." The docs add: "A cell never executes twice." The price is a rule: "You are not allowed to redefine a global variable in a second cell. Two cells cannot both define x."
- Part 1, no hidden state: "Global variables are deleted when their definition is removed. For example, if you change a cell from apple = 1 to banana = 2, then the apple variable will be deleted. It does not "linger around" in the background." The README claims the result: "No hidden state, no hidden bugs." There is no global off switch: "there is no "Jupyter mode"", only per-cell disable.
- Part 1, a handle: `@bind` ties a UI element to a global variable. "Anything that depends (indirectly) on the bound variable will automatically update when you change the UI element."
- Part 2: Live Docs, a tab beside the notebook: "While you are typing code, or when you select some text, Live Docs will automatically start searching for documentation."
- Part 3: the status tab "shows you what is currently running" and can notify you when all is done. Input is by `@bind` widgets, so a person answers by moving a control, not by a prompt. Not found: a stop-and-ask call in a running cell. Interrupt is a key: "Interrupt notebook" on Q.
- Part 4: the file is code: "your notebooks are stored as executable .jl files". Edits apply when submitted (Shift+Enter or "Submit all changes"). A removed cell removes its variables. The rule that each name is defined once is what makes running cells in any order safe.
- Part 5: "We support multiple synchronised clients". The design: "there is one shared state object, any party can mutate it, and it will synchronise to all others automatically." The state holds "cell code, cell results, status and intermediate progress (eg logs), cell order, package information". A client "will update cell inputs, the server will update cell outputs." Not found: any marker of which client changed what.
- Part 6: one keyboard page, with "F1 or ?" for a pop-up of the key tips. "Pluto can be used in keyboard-only mode", and the page ties that to accessibility.

What does not carry over:
- One definition per name only works because a notebook is one flat scope. A room has many processes with their own state, and a name there points at a live thing.
- "Cells run automatically when they need to" suits pure functions. A line that starts a process must not re-run when something upstream changes.
- The shared state object with diffs is a ready design for several screens on one session (Part 5).

### Livebook (Elixir notebooks on the Erlang VM)

Pages: https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/intro_to_livebook.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/kino/intro_to_kino.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/kino/smart_cells.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/notebook/learn/kino/vm_introspection.livemd, https://raw.githubusercontent.com/livebook-dev/livebook/main/docs/runtime.md, https://hexdocs.pm/livebook/use_cases.html, https://raw.githubusercontent.com/livebook-dev/livebook/main/README.md, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/session/data.ex, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook/runtime/evaluator/io_proxy.ex, https://raw.githubusercontent.com/livebook-dev/livebook/main/lib/livebook_web/live/session_live/shortcuts_component.ex, https://hexdocs.pm/kino/Kino.Control.html, https://hexdocs.pm/kino/Kino.Input.html, https://hexdocs.pm/kino/Kino.Frame.html, https://hexdocs.pm/kino/Kino.Process.html, https://hexdocs.pm/kino/Kino.Render.html, https://hexdocs.pm/kino/Kino.html. Kino is Livebook's output library. Its pages here are version 0.19.1. The Livebook source is the main branch on the day of the read.

What it does:
- Part 1, what is a cell's state: the session data names four validity states and three run states. `:fresh | :evaluated | :stale | :aborted` and `:ready | :queued | :evaluating`. The notebook says how a cell goes stale: "Livebook tracks which variables are used by each cell in order to detect which cells become stale. For example, try changing the `message` variable and you will see the status indicator on the bottom right of the second cell become yellow." Livebook does not re-run a stale cell by itself. The person does ("Evaluate all outdated cells" is a key). Bindings flow one way: "each cell *sees* only stuff that goes above itself".
- Part 1, live outputs by name: "A frame wraps outputs that can be dynamically updated at any time." "By default, a frame will update in place." Other outputs are snapshots: a table of ETS rows is empty until you "click on the "Refetch" icon in the table output". A process listing from `Kino.DataTable.new` is a table of one moment. The README promises "annotating which parts are stale".
- Part 1, a handle: a control is an event source, not a value. "Each widget is a UI control element that the user interacts with, consequently producing an event stream." A background reader is a `Kino.listen`: "consuming events without blocking the notebook". For running processes, `Kino.Process.render_seq_trace/1` draws "a sequence diagram of process messages" for code you run, and `Kino.Process.app_tree` draws a supervision tree. Both are pictures of a moment.
- Part 2: any value is rendered by a protocol, so a new type picks its own viewer: "Protocol defining term formatting in the context of Livebook." The README lists "inline documentation" and autocomplete. The intro notebook says to type a module name and a dot and the editor lists "many different options". A "Smart cell" is the notebook's own answer to the question of what you can do here: a cell with a small UI that writes the code. "The attributes are stored in the notebook source as JSON", and the "Source" icon shows the code it made, "however the editor is in read-only mode".
- Part 3: the terminal way is refused. In the evaluator's I/O proxy, `get_line`, `get_chars` and `get_until` all answer `{:error, :enotsup}`. The way to ask is an input. One cell builds it with `Kino.Input.text("Your name")` and a later cell reads it with `Kino.Input.read(name)`. A cell can stop itself on bad input with `Kino.interrupt!(:error, "You must fill in your name")`. "All inputs are shared by default: once you change the input, your changes will be immediately replicated to all users reading the notebook. Use Kino.Control.form/2 if you want each user to have their own input."
- Part 4: the `.livemd` file is Markdown and "you can easily keep notebooks under version control and get readable diffs". Branching sections give a place for long work: "it runs independently from other sections" and "is well suited for running long computations "in background"". "Crashes in branched sections also have limited scope and will affect only the branched section." The record keeps `:aborted` as a state.
- Part 5: "multiple users can work on the same notebook at once, no additional setup required." The session keeps a `clients_map` of client to user and a `users_map`. The queue operation for running cells carries the client id: `{:queue_cells_evaluation, client_id, cell_ids, evaluation_opts}`. The code that applies it names that field `_client_id` and does not use it (Not found: any place where the screen says who ran a cell). Control events carry an origin, shown in the docs as `{:hello, %{origin: "client1"}}`. Smart cells with a text editor are collaborative, but plain fields are not: "if users edit it simultaneously, one would override the other".
- Part 6: two modes, as in Vim: "It operates in one of two modes similarly to the Vim text editor." The shortcut file lists 14 keys for insert mode, 28 for navigation mode and 6 for both, 48 in all, and a "Basic view" that shows the essential ones only. `?` opens the list. Not found: a command palette.
- The Erlang link: "A Livebook runtime consists of a set of processes responsible for evaluating notebook code. Runtimes are trusted peers of the Livebook server." By default "Livebook starts a new Erlang VM node for each notebook". The attached runtime joins a live system: "your notebook's code cells execute within the same node as the external application. This is similar to attaching an IEx session to a running node." The use-cases page lists "Debugging live systems (with attached mode)".

What does not carry over:
- Livebook is built around people at notebooks, with Elixir as the language. It has no shared shell line and no per-line sender.
- Runtimes are "trusted peers", and no sandbox is mentioned. Fabsh's per-sender acts-as rule has no match here.
- The split between `Kino.Input` (shared) and `Kino.Control` (per user, with an `origin`) is the best piece for a room. A line that asks a question can pick whose answer counts.
- Stale marking without auto re-run is the middle road between Jupyter and Pluto, and is safe for work that has side effects.

### Nushell

Pages: https://www.nushell.sh/book/pipelines.html, https://www.nushell.sh/book/background_jobs.html, https://www.nushell.sh/book/types_of_data.html, https://www.nushell.sh/book/line_editor.html, https://www.nushell.sh/book/how_nushell_code_gets_run.html, https://www.nushell.sh/commands/docs/table.html, https://www.nushell.sh/commands/docs/explore.html, https://www.nushell.sh/commands/docs/input.html, https://www.nushell.sh/commands/docs/help.html, https://www.nushell.sh/commands/docs/history.html, https://www.nushell.sh/commands/docs/job_recv.html, https://www.nushell.sh/commands/docs/job_send.html. We read the Markdown source of these pages in the book's repository (https://github.com/nushell/nushell.github.io), version 0.117.0.

What it does:
- Part 1: output is data until the last step, then it is printed once. "A list, range, record or table is rendered by `table` with colors turned off, so the external command reads the bordered table you would see on screen." The `table` command's own line is "Render the table." So a printed table is frozen. Until it is printed the data is still typed: "Nu models data using a set of simple, structured data types." A running thing is a job, and `job list` returns a table of jobs. A background job's own result does not come back: "Whatever the closure returns is thrown away, and so is the output of the external commands it runs. Only `print` reaches the terminal."
- Part 1, a handle that is a mailbox: "Data can be sent to a job using `job send <id>`, and the job can receive it using `job recv`". "`job send` never waits for the receiver. The message goes straight into the mailbox." Messages can carry a tag, and "`job recv --tag` then only receives messages with that tag, leaving others in the mailbox". The main thread "has a job ID of 0". `job id` "lets each message say which job sent it". Jobs are threads: "all background jobs will terminate once the shell process exits".
- Part 2: `help` is a command: "Display help information about different parts of Nushell." `describe` "Describe the type and structure of the value(s) piped in." `explore` is a viewer you step into: "Explore acts as a table pager, just like `less` does for text." and "Press `:` then `h` to get a help menu." `--peek` puts the cell you stopped on back into the pipeline.
- Part 3: `input` is "Get input from the user via the terminal." An error in a job is printed: "If the closure fails, Nushell prints the error". A job that needs a message waits: "`job recv` waits until a matching message arrives", and the Ctrl+C key interrupts the wait. A timeout fails with a named error, `nu::shell::job::recv_timeout`. A job frozen with Ctrl+Z becomes a numbered job: "Job 4 is frozen".
- Part 4: the transcript is a plain history you can query as a table: "history | where command =~ cargo | get command". Not found: a rule about what happens to earlier output when an earlier line is run again, since printed output is not tied to a line.
- Part 5: single user. Jobs are threads inside one shell. Not found: a page on sharing a session.
- Part 6: a line editor with menus and a keybindings table, `help --find` to search commands, and a manual whose command folder holds 602 Markdown files, subcommands included. Not found: a small named set of core words.

What does not carry over:
- Nushell's whole bet is that pipes carry typed data and only the last step makes text. That is the right frame for fabsh lines whose results are values. The frozen table is a view and the value is what is kept.
- The mailbox with tags and a job id is the closest shell feature to an actor system we found, and it is still marked "experimental".
- A background job's output is lost except `print`. A room has the opposite need: every event of a process should show.

### PowerShell

Pages: https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_jobs, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_pipelines, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_remote_disconnected_sessions, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/about/about_history, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/out-default, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/receive-job, https://learn.microsoft.com/powershell/module/microsoft.powershell.core/get-help, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/format-table, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/get-member, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/read-host, https://learn.microsoft.com/powershell/module/microsoft.powershell.utility/out-gridview. We read the Markdown source of these pages in Microsoft's documentation repository (https://github.com/MicrosoftDocs/PowerShell-Docs), version 7.5.

What it does:
- Part 1: objects flow, then something draws them. "PowerShell automatically adds `Out-Default` to the end of every top-level interactive pipeline. `Out-Default` passes the objects it receives to the PowerShell format system. Then, it writes the formatted output to the console." The table is a drawing of live objects at that moment. `Format-Table` "returns format objects that represent the table", so formatting is the last step and not a thing to pipe on. A handle: "The `Start-Job` command returns an object that represents the job. The job object contains useful information about the job, but it doesn't contain the job results." Results are fetched, and then gone: "By default, aggregated stream data is erased after viewed with `Receive-Job`."
- Part 2: `Get-Member` "gets the members, the properties and methods, of objects". `Get-Help` shows "information about PowerShell concepts and commands". Conceptual help articles "begin with about_". `Get-Command` "gets all commands that are installed on the computer". `Show-Command` builds a command in a window and is "a very useful teaching and learning tool".
- Part 3: `Read-Host` "reads a line of input from the console (stdin)", and can read secure strings. A job state can be "Blocked". `Out-GridView` is an interactive table in a window. `Write-Progress` draws a bar for "the status of a running command or script". Not found: how a background job asks a person a question.
- Part 4: "PowerShell has two different history providers": the built-in session history is "deleted when the session ends" and the PSReadLine history is "written to a central file per host". `Invoke-History` "runs commands from the session history". A re-run writes new output. Nothing ties it to the old output.
- Part 5: the session can outlive the person: "you can disconnect from a PSSession and reconnect to the PSSession from the same computer or a different computer. The session state is maintained and commands in the PSSession continue to run while the session is disconnected." The docs list the places a reconnect can come from: the same session, "A different session on the same computer", or "a session on a different computer". Not found: two people attached at once, or any display of who is attached.
- Part 6: `Get-Command` and `Get-Help` find the rest. Not found: a count or a named core set.

What does not carry over:
- A job is a handle with a state (Blocked, Running, Complete, Failed) and a fetch that consumes output. A room should not erase an event once one person has read it.
- The split between objects and their drawing is the strongest idea: the same object can be drawn as a table, a list, or a grid window. A room needs it so that a person, an agent and a screen reader read the same event.
- Disconnect and reconnect, with the session still running, is what a room does when people leave and come back.

### Acme (Plan 9)

Pages: https://9p.io/sys/doc/acme/acme.html, https://9p.io/magic/man2html/1/acme, https://9p.io/magic/man2html/4/acme.

What it does:
- Part 1: all text. Output is written to a window and stays as text. Command output goes to a named window: "Diagnostics from commands run by acme appear in a window named directory/+Errors". The command that made it can stay on screen: "The mk command remains in the tag, serving as a sort of menu item for the associated window." Windows of text "may be edited interactively or by external programs".
- Part 2: any word is a question. "Mouse button 3" (the right button): "Pointing at text with button 3 instructs acme to locate or acquire the file, string, etc. described by the indicated text and its context." The paper puts it in one line: "the right combines context search and file opening functions to integrate the various applications and files in the system".
- Part 3: a command run from the screen has no keyboard: "Standard input is connected to /dev/null". "Programs that need interactive input use a different interface". That interface is `win`: "Win creates a new acme window and runs a command (default /bin/rc) in it, turning the window into something analogous to an rio(1) window."
- Part 4: the window text is the record and you can edit it. Each window has "a tag holding a single line of text, above a body". The body typically holds "the editable output of a program, analogous to an EMACS shell window". Re-running means middle-clicking the same words again, and the output of a command goes to the same named `+Errors` window.
- Part 5: not found. Acme is one person's screen. Programs, not people, share it: "external programs use a set of files served by acme".
- Part 6: three buttons: "the left selects text; the middle executes textual commands; and the right combines context search and file opening". A short list of built-ins "all by convention starting with a capital letter". Everything else is any command in `$path`. There is no palette.

What does not carry over:
- The text on screen is the menu. Running a line from a person's own typing does not need a new prompt. A room that wants a word to be clickable, to run or look up, gets it by treating every message as text with live words.
- The `+Errors` window per directory is an old precedent for sending diagnostics to a separate place named after the context. It matches a per-folder log.
- It has no model of two people.

### Oberon (before acme)

Pages: https://people.inf.ethz.ch/wirth/ProjectOberon/UsingOberon.pdf, https://people.inf.ethz.ch/wirth/ProjectOberon/PO.System.pdf.

What it does:
- Part 1: the log is a text viewer: "The top viewer shows a log, in which the system records the user's actions." Output is appended text. A viewer can show the same text twice: "Note that in this case the old and the new viewer show the same text, and not a copy of the text."
- Part 2: any command can be listed: "A list of loaded modules can be generated by the command System.ShowModules, and a list of its commands is obtained by the command System.ShowCommands." "Any parameter-less procedure in any (compiled) module is accessible as a command."
- Part 3: there is no prompt. A command reads its inputs from text on screen: "Its parameters are accessed via a scanner." A `^` in a tool text means a name must be selected first, and the command then applies to the selected name.
- Part 4: "Commands in Oberon have the form M.P, where M is the name of the module containing the procedure P. Commands may occur in any text, and they are activated by pointing at them and clicking the middle mouse button (the command button)." So the transcript is also the program: any old line is live text that can be clicked again. A text of commands is called a tool.
- Part 5: not found.
- Part 6: "The keyboard features two special keys, so-called control keys." Three mouse buttons carry the rest. A "standard tool" page lists the common commands. And: "The system's core consists of a loop which continuously senses for a command."

What does not carry over:
- A single user and a single loop. Nothing here runs while you wait.
- The idea that the command and the log are the same kind of text is the point. A chat room has it already.

## What the studies of notebook problems found

All five are peer reviewed. We read each from a copy on the authors' or the publisher's site.

- **A large sample of GitHub notebooks (MSR 2019).** "Among the main criticisms are hidden states, unexpected execution order with fragmented code, and bad practices in naming, versioning, testing, and modularizing code." They measured it: "Among the notebooks with unambiguous execution order, 36.36% have cells out-of-order." "76.90% of unambiguous execution order notebooks have at least one skip" (a gap in the run counters, which may point to hidden state). On re-running: "only 24.11% executed without errors and only 4.03% produced the same results."
- **A study of one million notebooks (CHI 2018).** "We found that 43.9% of notebooks with computational output had a non-linear execution order."
- **Code gathering (CHI 2019).** A notebook used over time becomes "cluttered and inconsistent". Their tools "archive all versions of code outputs" so that an analyst can recover the code that made a result.
- **Pain points (CHI 2020).** Twenty interviews and 156 survey answers gave nine pain points across the whole workflow. On collaboration: "However, collaboration is not possible in many notebook environments, which makes it challenging to"
- **A survey of 60 notebook systems (VL/HCC 2020).** "Most allow cell execution in any order, which means users can run cells out of order and multiple times as they iterate." "It is hard to tell which exact series of cell executions led to the notebook's current state or how to reproduce that state." The two fixes it finds: forced in-order runs ("the notebook will reset its global state and then run"), and reactive models, where "run-time value dependencies are automatically tracked by the notebook so there is still a predictable (albeit non-linear) execution order".

What the studies cannot say: they measure Python notebooks run by one person at a time. None of them measures a shared session, an agent running cells, or a chat. Their numbers say the problem is common. They do not say that reactive models fix it in practice.

## Not found

Each item was looked for on a first-party page and not found there, so it is not stated as fact above.

- **Jupyter:** a page saying the output of a cell shows who ran it, in real-time collaboration. The collaboration docs show cursors and a user panel only.
- **Observable:** a statement on how a running cell asks a person a question mid-run. A command palette. Any mark of who ran what. (The current docs on observablehq.com were blocked, so this is about Old Observable.)
- **Mathematica:** a page saying that two people edit the same notebook at once. A count of core keys. Wolfram's tutorial pages for the notebook interface and the evaluation queue returned errors from a script, so only reference pages and how-to pages were read.
- **Pluto:** a stop-and-ask call inside a running cell. A marker of which client made a change. A count of keys.
- **Livebook:** a place where the screen shows who ran a cell, and a command palette. We read the code, not the running app, so a feature that lives only in the interface may be missed.
- **Nushell:** any shared session. Any rule about output of a re-run line. A small set of core words.
- **PowerShell:** how a background job asks a person for input, two people attached to one session at once, and a count of core commands.
- **Acme:** more than one person in a window, any live auto-updating output, and a count of built-in commands (the manual lists them without a total).
- **Oberon:** any word on sharing, and on prompts that wait for a reply. The sources read are a user guide and the system chapters of the book.
- **Concurrent human and agent use:** none of these makers documents a person and an agent typing into one session.

## What this cannot tell us

- **Whether any of it works for this room.** Every system here has one person at one screen, or a small team on a notebook. None has many people and many agents starting long-running processes into one log.
- **How it feels.** These are manuals and specs. We ran none of the systems, so we did not see how live output, a stale mark or a shared cursor looks or whether it helps.
- **Whether the docs match the product.** Observable's pages say they are old. Jupyter's RTC docs show two version numbers. Nushell's job feature is marked experimental. Livebook's code is the main branch, not a release.
- **How much of a measured rate carries over.** The notebook studies count GitHub files and survey answers. They count Python and one person's work.
- **Anything after 2026-12-15.** Pages and repositories change.
- **Quotes were checked against saved text, not seen in a browser.** For GitHub-hosted docs the text is the Markdown source, so formatting marks were removed before checking.
