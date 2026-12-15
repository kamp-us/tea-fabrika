---
summary: How seven live-image systems (Erlang shell and Elixir IEx, Emacs, SLIME and SLY, the Common Lisp condition system, the Lisp machine Listener with CLIM presentations, Smalltalk with Pharo and Glamorous Toolkit, and Emacs crdt.el) answer six questions about a chat-shaped shell on a live system, namely what a printed thing is, how you ask about it, how a mid-run question is shown and answered, what happens to old lines, how several people share one session, and how few words reach everything; where they agree, where they split, what each learned or got wrong, and what we could not find.
---

# How the live-image makers solve the REPL room

Question: fabsh is a chat-shaped shell on an actor system. People and agents type lines into one room. Lines start processes, send them inputs, and the room shows their events. The owner noticed it acts more like a REPL over a live system than like a plain shell. How did the systems that invented the REPL over a live system handle six things: a printed thing that keeps changing, a question about what a thing is, a mid-run choice, the old lines, several people at once, and a small set of words?

Read this before you write principles for how a line, a printed result and a question look. It feeds the design study next to `.kalfa/research/fabsh-screen-makers.md` (chat, shells, run views, standards) and `.kalfa/research/fabsh-prior-systems.md` (the repo's own ancestors). Those two never read a REPL. This one does, for the "live image" family only. A second file covers notebooks and structured shells, and a merge will join the two.

Method: one agent read first-party pages on 2026-12-15: official manuals, the language standard, the systems' own source code, and the original papers and reports. It saved each page as text, and a script checked every quote below against the saved text. Some PDFs came out of the converter with odd spacing, so quotes from them were picked from clean lines. No secondary write-up is used for a claim. Search results only found URLs, and only a page that was fetched and read counts. Papers are cited by title and place, not by author name, because this repo is public.

Words: a "REPL" is a loop that reads a line, evaluates it, prints the result, and asks again. A "live image" is a running system you talk to from the inside, like a Lisp or Smalltalk system, where code, data and tools all sit in one running thing. A "condition" is the Common Lisp word for a situation that a running program has noticed (an error is one kind). A "restart" is a named way to carry on after a condition. A "presentation" is a piece of screen text that remembers the live object it shows. "Handle" means something you can point at to reach the live thing. A "stale" handle points at a thing that is gone or changed.

Scope note: the brief first listed about twelve systems. A change of scope cut it to the live-image family and asked for more depth per system. Notebooks (Jupyter, Observable, Mathematica) and structured shells (Nushell, PowerShell, acme) are left to the second file. Erlang and Elixir are paired, SLIME and SLY are paired, and Pharo and Glamorous Toolkit are paired, so there are seven sections.

**Headline:** the old live systems agree on one big thing that a chat shell tends to miss. A printed line is not the live thing. It is a note that can point at the live thing. The Lisp machines and SLIME keep that pointer behind the text, so you can copy the result into a new line and use the object itself. The shells that skip it (Erlang, IEx) only print text, and the text of a pid can be pasted back but fails when the process is gone. The second thing they agree on is the mid-run question. It is a named condition with a list of named restarts, the list changes each time, a program or a person may pick one, and the stopped work waits at that exact spot. The third is that asking what a thing is takes one key or one word that works everywhere, and it answers from the same tables that run the system. They split on how much of this is shared with other people. Almost none of it was built for many people at one screen, and crdt.el, the one that was, hides input history by default (a shared shell would leak it) and has a rule for who may ask the server to run what.

## What the makers agree on, per question

### 1. A printed thing keeps changing: text, frozen, or a handle?

Agree:
- **A printed REPL line does not change.** In every REPL here, a line you printed stays as printed. Nobody rewrites an old result when the thing changes. The Emacs manual says a sentinel (a function that hears of a process change) "inserts a message in the process's buffer", so a change is a new line. The exceptions are display tools, not REPL lines: the CLIM process list and Pharo's live inspector update in place.
- **A handle can sit behind the text.** SLIME presentations, SLY buttons, Genera and CLIM presentations, and Pharo's inspector all connect screen text to the live object. The printed text is the label. The object is the thing.
- **A handle lets you use the result in a new line.** SLIME: you can "cut and paste presentations (i.e., Lisp objects, not just their printed presentation)". Erlang and IEx have `v(N)` for "the return value of command N". SLY has `#v` backreferences.
- **A handle can fail.** SLIME warns that presentations from the inspector and debugger "are only valid as long as the corresponding buffers are open". Erlang's shell parses a pid but "the command fails unless the corresponding pid, port, reference, or function can be created in the running system".

Split:
- **Where the handle lives.** Genera, CLIM and SLIME keep it in the screen text. Erlang and IEx do not: a pid is plain text you can paste back. Smalltalk keeps it in a separate inspector window.
- **Does the text stay in step with the thing?** Only the tools that name it: the CLIM `Peek` process list uses incremental redisplay, Pharo's "Basic Inspect it" gives "live updates of changes to the object", and the Blue Book's dependents tell a view to update. A printed result in a REPL does not.
- **Presentations or stable references.** SLIME chose text that is the object. SLY dropped it and chose numbered references that "remain stable throughout the REPL session".
- **Editing the text.** In SLIME, editing a presentation turns it to plain text and the link is lost. In Emacs it is just text.

### 2. What is this, and what can I do with it?

Agree:
- **One short route, always on.** Emacs: a Help character "is only used for asking for help, and is always available". Erlang: `help()`, and `h(Module, Function)` for docs. IEx: `h()` and `i()`. Genera: Help in the debugger. SLIME: `C-c C-d` commands.
- **The answer comes from the live tables.** The Emacs paper: "questions to be answered based on the same tables and data structures that control the functioning of the system". Emacs says its answers come from the running system.
- **Describe and inspect are two verbs.** The Common Lisp standard has `describe` (print facts) and `inspect` ("an interactive version of describe"). IEx has `h` for docs and `i` for a value. Pharo has Print it and Inspect it.
- **A thing says what you can do with it.** SLY right-click menus list actions for an interactive object. CLIM makes the objects "sensitive" for the command you are typing.

Split:
- **Ask by name or by pointing.** Erlang, IEx and Emacs ask by name or key. Lisp machines and SLIME also ask by pointing at a printed object.
- **One generic view, or one per kind of thing.** The Common Lisp standard leaves `describe` to each implementation, and Emacs has one set of describe commands. IEx lets a type add its own `i` output through a protocol. Pharo and Glamorous Toolkit let any object add its own inspector views.
- **Does help work in the middle of a line?** Emacs does: "Help is also available in the middle of typing a command". The other pages read do not say.

### 3. Work needs a person's choice mid-run

Agree:
- **The work stops at the spot and waits.** Common Lisp: `error` "cannot directly return"; it enters the debugger. SLIME's `y-or-n-p-in-emacs` and the debugger loop both block the running thread until Emacs answers. IEx pry: "blocking the caller during the evaluation cycle". Smalltalk: a process with an error is "suspended".
- **The choices are named and listed.** Common Lisp restarts have names, a report string and an optional prompt. SLDB prints them with numbers. The Lisp machine debugger prints its list and says why: "The possibilities depend on the kind of error and where it happened, so the list is different each time".
- **A program or a person can answer.** A restart "can be invoked by the user from the debugger or by a program". The 2001 paper calls the debugger "an interactive handler" that stands in as the person's proxy.
- **The answer can carry data.** Restarts take arguments, and an `:interactive` function asks the person for them with "query I/O". Pharo's debugger lets you write the missing method in the debugger and press Proceed.

Split:
- **Ask before or after the stop.** Common Lisp's handler can pick a restart without any person (`handler-bind`). IEx and SLDB always ask a person.
- **Nesting.** SLIME numbers the debugger levels. Smalltalk's notifier and debugger are views on one stopped process. Erlang has no such stop in the shell: the shell kills the evaluator on an exception.
- **How the question reaches the person.** SLIME sends it to Emacs with a thread id and a tag. Emacs's shell mode has a hook named `comint-watch-for-password-prompt`, which watches the output for a password prompt.

### 4. Is the transcript fixed? What happens below an old line?

Agree:
- **An old line is a recipe, not a record.** Erlang: `e(N)` "Repeats command N", and the manual says that for side effects "the result can be different". SLIME: "Pressing RET on a line with old input copies that line to the newest prompt." Emacs's shell: you can send an old line again.
- **Old output is not recomputed.** Re-running a line prints new output at the end. Nothing above it changes. The Emacs `*scratch*` buffer is only text: "the buffer records a transcript of the evaluated expressions and their values".
- **You may delete old output.** SLIME `C-c C-o` removes "the output and result of the previous expression". Emacs comint has the same.
- **The command history is separate from the buffer.** Emacs: "editing the shell buffer, or even killing large parts of it, does not affect the history".

Split:
- **Is the transcript the truth?** In Genera it is a history of presentations you can scroll back into and use as input. In Erlang it is a list of numbered commands and values. In `*scratch*` it is editable text with no record at all.
- **Does a re-run change the old object?** In Smalltalk the live object keeps its old shape unless you make a new one (see the Pharo tutorial below).

### 5. Several people in one session, and who did what

Agree:
- **Sharing one session is not described.** None of the Erlang, IEx, SLIME or Emacs manuals describes several people typing into one shell. Their answer for a second person is a second connection to the same system.
- **A second person gets their own shell, not the same one.** Erlang's `-remsh` connects another shell to a node. SLIME gives each connection its own REPL. In IEx, "Since shells are isolated from each other, you can't access the variables defined in one shell from the other one."
- **The shared thing is the system underneath.** A second person reaches the same Erlang node or Lisp image. The shell or REPL is their own.

Split:
- **Who sees whose output.** SLY redirects output from every thread to your REPL when asked, and otherwise "you only see output caused by the commands you issued to the REPL".
- **Who may type.** crdt.el has a list of remote commands that guests may ask the server to run, and a rule that the server can disconnect a user.
- **Who is named.** crdt.el shows each user's cursor and can color text "based on which user authored it". The other pages read do not mention an author for each line.

### 6. How many core words or keys, and how is the rest reached?

Agree:
- **A small named set, plus a way to reach the rest by name.** Emacs: "Most Emacs commands have no key bindings, so the only way to run them is by name." Erlang's shell has 33 entries under 24 names. IEx's helper page lists 29 "examples", 8 more for debugging, and `exports(IEx.Helpers)` for all. SLIME has 15 REPL shortcuts, reached with a comma.
- **A way to see what is available.** `C-h` has 31 entries in the Emacs summary. The Lisp machine debugger has a Help key that prints its commands.
- **Names that complete.** Emacs completes command names. The Genera command processor completes and answers a help request "by displaying (mouse-sensitively) all the possible commands".

Split:
- **Keys or names.** Emacs and SLIME use keys heavily. Erlang and IEx use named function calls. Genera uses typed names or the pointer.
- **Can you add words?** Erlang looks in `user_default` for your own commands. Emacs calls itself "Extensible, Customizable" in its paper's title.

## One section per maker

### The Erlang shell and Elixir's IEx

Pages: https://www.erlang.org/doc/apps/stdlib/shell.html, https://www.erlang.org/doc/apps/stdlib/c.html, https://www.erlang.org/doc/apps/erts/erl_cmd.html, https://www.erlang.org/doc/apps/kernel/logger_chapter.html, https://www.erlang.org/doc/system/distributed.html, the 2003 doctoral thesis that describes Erlang's design (https://erlang.org/download/armstrong_thesis_2003.pdf), https://hexdocs.pm/iex/IEx.html, https://hexdocs.pm/iex/IEx.Helpers.html, https://hexdocs.pm/iex/IEx.Pry.html, https://hexdocs.pm/iex/IEx.Info.html.

What it built:
- A shell that is a loop around one helper process. "The shell uses a helper process for evaluating commands to protect the history mechanism from exceptions." By default the helper is killed when your line throws, and a new one starts.
- Printed values you can reuse. `v(N)` takes the value of command N, `e(N)` runs command N again. The history keeps 20 by default.
- Helpers called as local functions. "If a command (local function call) is not recognized by the shell, an attempt is first made to find the function in module user_default, where customized local commands can be placed."
- Job control as a second mode. The shell escape `^G` "detaches the current job and activates JCL mode". The commands are `c` connect, `i` interrupt, `k` kill, `j` list, `s` start, `r` remote start, `q` quit. "Only the currently connected job can 'talk' to the shell."
- Process tools as plain functions. `i()`: "i/0 displays system information, listing information about all processes." `regs()`: "regs/0 displays information about all registered processes." `flush()`: "Flushes any messages sent to the shell."
- In IEx, the same idea with names that read better: `h/1` "prints help for the given module, function or macro", `i/1` "prints information about the given term", `recompile/0` "recompiles the current project", `pid/1` "creates a PID from a string". `IEx.Info` is a protocol, so each data type adds its own `i` output.
- Debugging that stops the running process. `IEx.pry` and `break!`: "When a breakpoint is reached, IEx will ask if you want to pry the given function and arity." Allowing it makes the caller the evaluator: "Keep in mind that IEx.pry/0 runs in the caller process, blocking the caller during the evaluation cycle."

What it learned or got wrong:
- **Printing a pid gives text, and the text is brittle.** The manual says the shell can read a pid typed back, "but the command fails unless the corresponding pid, port, reference, or function can be created in the running system". The pid helper is "only to be used when debugging". The Erlang data-types page adds: "a Pid of a terminated process may be reused as a Pid for a new process after a while." So a pasted old pid can point at a different process.
- **The shell is in the blast radius of what you start.** The doctoral thesis warns: "Evaluating kv:lookup(crash) directly in the shell will crash the supervisor, which is probably not what was intended." The shell links to what it starts.
- **Background events land in your screen.** The default log handler "receives and processes standard log events produced by the Erlang runtime system", and "The log events are by default written to the terminal." So an error from any process prints in the middle of your typing. `flush()` exists because messages sent to the shell pile up.
- **Re-running a line is not safe.** `e(N)` re-evaluates. The manual's own example is a line that prints, and it says "For a function with side effects, the result can be different."
- **Variables live in the shell, not the system.** "Variable bindings, and local process dictionary changes that are generated in user expressions are preserved". IEx adds: "Since shells are isolated from each other, you can't access the variables defined in one shell from the other one."
- **A line editor sits in front of the shell.** The `tty` page describes a program where "Completed lines are sent to the shell for interpretation", with Emacs-like keys.

What does not carry over:
- The Erlang shell has one connected job at a time. A room with many people has many.
- `i()` lists processes. It does not list what you can do with each one.
- A detached job that wants the terminal waits: "All other jobs, which are said to be detached, are blocked if they attempt to use standard I/O." The manual does not say that anyone is told.

Six answers:
1. Text, frozen. A pid prints as `<0.60.0>` and can be typed back, with no handle behind it. `v(N)` is the only link to old values.
2. `h(Module, Function)` for docs, `i()` and `regs()` for processes, `h()` and `help()`. In IEx `h/1` and `i/1`, with a protocol so types can describe themselves.
3. Erlang: the shell pages describe no mid-run question. IEx: pry asks permission and blocks the caller; `continue` runs to the next break.
4. Numbered history. `e(N)` re-runs, `v(N)` reuses a value. Old output stays.
5. Not built for it. `-remsh Node` connects a second shell to a node: "Starts Erlang with a remote shell connected to Node." Nodes trust a shared cookie: "All nodes use a magic cookie, which is an Erlang atom, when connecting to another node."
6. 33 entries and 24 names in the shell list, plus the helpers in the `c` module. IEx: 29 examples and 8 debugging helpers, and `exports/1` for the rest.

### Emacs

Pages: https://www.gnu.org/software/emacs/manual/html_node/emacs/M_002dx.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Help-Summary.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Name-Help.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Key-Help.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Lisp-Interaction.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Lisp-Eval.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Echo-Area.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Interactive-Shell.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Shell-Mode.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Shell-Ring.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Emacs-Server.html, https://www.gnu.org/software/emacs/manual/html_node/emacs/Help-Echo.html, https://www.gnu.org/software/emacs/manual/html_mono/eshell.html, https://www.gnu.org/software/emacs/manual/html_node/elisp/Output-from-Processes.html, https://www.gnu.org/software/emacs/manual/html_node/elisp/Sentinels.html, https://www.gnu.org/software/emacs/manual/html_node/elisp/Buttons.html, https://www.gnu.org/software/emacs/manual/html_node/elisp/Debugger.html, and the 1981 paper titled EMACS: The Extensible, Customizable, Self-Documenting Display Editor (https://www.gnu.org/software/emacs/emacs-paper.html).

What it built:
- Every command has a name, and the name is the base. "Every Emacs command has a name that you can use to run it." "The existence of a key binding does not stop you from running the command by name." M-x reads the name with completion, and afterward "Emacs mentions this in the echo area" when the command also has a key.
- A family of describe commands. `C-h k` shows the documentation of a key. `C-h f` and `C-h v` and `C-h o` describe functions, variables and any symbol. `C-h x` describes a command. `C-h l` shows "a description of your last 300 keystrokes". `C-h e` shows the `*Messages*` buffer. `C-h .` shows help for "a special text area" at point. The summary has 31 entries.
- Self-documentation from the live tables. The 1981 paper: "EMACS provides powerful and complete interactive self-documentation facilities with which the user can find out what is available." It adds that "A special character, called the Help character, is used. This character is only used for asking for help, and is always available." and "Help is also available in the middle of typing a command."
- `*scratch*` and `C-x C-e` as a small REPL. "When Emacs starts up, it contains a buffer named *scratch*, which is provided for evaluating Emacs Lisp expressions interactively." `C-x C-e` evaluates "the Emacs Lisp expression before point, and print the value in the echo area". `C-j` writes the value into the buffer, so "the buffer records a transcript of the evaluated expressions and their values".
- A message log for things that flash by. "Informative echo area messages are saved in a special buffer named *Messages*." And "If you miss a message that appeared briefly on the screen, you can switch to the *Messages* buffer to see it again."
- Comint, the shared base for shells in a buffer. "Emacs inserts the output from the subshell into the Shell buffer whenever it has time to process it". "Subshells in different buffers run independently and in parallel." Prompts and input lines get faces ("comint-highlight-prompt", "comint-highlight-input") to tell them apart.
- Eshell, a shell written in Lisp. "Eshell is both a command shell and an Emacs Lisp REPL." It looks up a command as an alias, a built-in, an external program, then a Lisp function.
- Process events as hooks. Output goes to a filter function. A sentinel "is a function that is called whenever the associated process changes status for any reason".

What it learned or got wrong:
- **A shell in a text buffer is not a terminal.** Eshell: "If you try to run programs from within Eshell that are not line-oriented, such as programs that use ncurses, you will just get garbage output, since the Eshell buffer is not a terminal emulator". Eshell hands such programs to a terminal emulator.
- **Eshell gave up job control.** "Eshell has no job control, so you can not suspend or background the current process, or bring a background process into the foreground." Its `jobs` just lists processes, "using the function list-processes".
- **Status changes can merge.** The manual says Emacs "records just the current status and the fact that there has been a change. Therefore two changes in status, coming in quick succession, can call the sentinel just once." Only an end is promised to run once.
- **Output only arrives when Emacs is free.** "Output from a subprocess can arrive only while Emacs is waiting". This was a choice to avoid timing bugs.
- **A password prompt needs a special path.** `comint-send-invisible` sends text "after reading it without echoing", and "Emacs will not echo passwords by default." The manual names a hook, `comint-watch-for-password-prompt`, so the prompt is found by watching the output text (our reading).
- **The unsaved scratch.** "By default, the *scratch* buffer is not associated with any file. Therefore, any text in the buffer is lost when you quit Emacs." The transcript is not a record.
- **History and buffer are separate on purpose.** "These commands get the text of previous shell commands from a special history list, not from the shell buffer itself."
- **The debugger is a recursive edit.** "Since a break is a recursive edit, all the usual editing facilities of Emacs are available; you can even run programs that will enter the debugger recursively."

What does not carry over:
- Emacs has one person at one keyboard, and it gives each shell its own buffer. A buffer has no author per line.
- `C-h l` lists only keystrokes, not who typed.
- Nothing in the pages read asks a running process what you can do with it. `C-h` describes Lisp objects and commands, not processes.

Six answers:
1. Text. A buffer is text, and Emacs lets text carry properties ("A button is essentially a set of text or overlay properties, attached to a stretch of text in a buffer."). Comint can turn `ls --hyperlink` output "into clickable buttons". The text does not follow the live thing.
2. `C-h k`, `C-h f`, `C-h v`, `C-h o`, `C-h x`, `C-h m`, `M-x apropos-command`. `C-h .` for text at point: "stretches of active text ... often have associated help text".
3. No general question mechanism in the shell pages. The subshell's output goes into the buffer and its input comes from text typed there. `comint-send-invisible` sends a password without echo. Lisp debugger breaks are recursive edits.
4. Fixed? No. It is text. Edit it, send an old line again (`RET` anywhere in the shell buffer), delete a batch of output (`C-c C-o`). History is separate from the buffer.
5. `M-x server-start` makes Emacs listen for outside edit requests, because a second Emacs process "doesn't share buffers, a command history, or other kinds of information with any existing Emacs process." That is one person using one Emacs from many programs. Several people at one screen: not found in the manual. See crdt.el below.
6. Not found as a count in the manual. `M-x` reaches all by name. 31 `C-h` entries in the summary.

### SLIME and SLY

Pages: https://slime.common-lisp.dev/doc/html/ (REPL, Presentations, Inspector, Debugger, Restarts, Multithreading, Multiple connections, Shortcuts, Input Navigation, Evaluation, Documentation), https://joaotavora.github.io/sly/, https://github.com/joaotavora/sly (README and NEWS), https://github.com/slime/slime (NEWS, `swank.lisp`, `contrib/slime-presentations.el`). The source files were read from each repository's main branch on 2026-12-15.

What it built:
- A split in two: Emacs on one side, a Lisp server on the other. "SLIME has a custom Emacs-based debugger called SLDB. Conditions signalled in the Lisp system invoke SLDB in Emacs by way of the Lisp *DEBUGGER-HOOK*." The server is called Swank (SLY: Slynk).
- A REPL that does not mix input and output. "Emacs manages the REPL prompt with markers. This ensures that Lisp output is inserted in the right place, and doesn't get mixed up with user input." "Return values are distinguished from printed output by separate Emacs faces (colours)."
- Presentations. A presentation is, in the manual's words, "a region of text associated with a Lisp object." A right click opens a menu for that object. You can "cut and paste presentations (i.e., Lisp objects, not just their printed presentation)". The manual says presentations generalize the old `*`, `**`, `***` history variables. A footnote says: "Presentations are a feature originating from the Lisp machines."
- An inspector. "The SLIME inspector is a Emacs-based alternative to the standard INSPECT function." Keys: `RET` goes into a value, `d` describes a slot, `e` evaluates in the object's context, `l` goes back, `g` re-inspects, `M-RET` stores the value in `*`.
- The debugger shows the list of restarts. "SLDB pops up a buffer when a condition is signalled. The buffer displays a description of the condition, a list of restarts, and a backtrace." Keys: `a` abort, `q` quit, `c` continue, `0` to `9` by number. "Restarts can also be invoked by pressing RET or Mouse-2 on them in the buffer."
- One thread per request. "If the Lisp system supports multithreading, SLIME spawns a new thread for each request, e.g., C-x C-e creates a new thread to evaluate the expression. An exception to this rule are requests from the REPL: all commands entered in the REPL buffer are evaluated in a dedicated REPL thread."
- A question from the running Lisp to the person. The Swank source has `y-or-n-p-in-emacs` ("Like y-or-n-p, but ask in the Emacs minibuffer.") and `read-from-minibuffer-in-emacs` ("Ask user a question in Emacs' minibuffer."). Each sends an event with the thread id and a tag, then waits for a reply carrying that tag.
- Nested debuggers with levels. The source says `*sldb-level*` is "The current level of recursive debugging." and `*sldb-restarts*` is "The list of currently active restarts." One more condition in the debugger is just reported: "Rather than recursively debug the debugger (a dangerous idea!), these conditions are simply reported."
- Shortcuts by name. Shortcuts are, in the manual's words, "a special set of REPL commands that are invoked by name." You press a comma. There are 15, among them `help (aka ?)`, `restart-inferior-lisp`, `resend-form`, `sayoonara`.
- SLY's own additions: stickers ("It's an alternative to the print or break statements you add to your code when debugging."), a trace dialog, multiple REPLs on one connection, and numbered backreferences.

What it learned or got wrong:
- **Presentations confuse new people.** The manual says so: "Warning: Presentations can confuse new users." Its example: `(cons 1 2)` prints `(1 . 2)`, and then `(eq '(1 . 2) '(1 . 2))` returns T. "One could have expected NIL here, because it looks like two fresh cons cells are compared regarding object identity." The text looked like a value, and it was an identity.
- **A handle goes stale.** "Warning: The presentations that stem from the inspector and debugger are only valid as long as the corresponding buffers are open." And editing the text kills the link: "When you copy an incomplete presentation or edit the text within a presentation, the presentation changes to plain text, losing the association with a Lisp object." The color tells you: red to black.
- **A handle can hold memory.** "Warning: On Lisp implementations without weak hash tables, all objects associated with presentations are protected from garbage collection." A command forgets them all.
- **SLY dropped presentations.** Its README lists a change: presentations are replaced by interactive backreferences "which highlight the object and remain stable throughout the REPL session". SLY kept the idea of an object behind a result, as a button: "Each line of printed text, called a REPL result, persists after more expressions are evaluated, and is actually a button (see Interactive objects) presenting the Lisp-side object." Its numbered references are `#v` plus two indexes. While you type `#v`, "all the REPL results that can possibly be referenced are temporarily annotated on their left with two special numbers."
- **Output from other threads is a choice, and input is not shared.** SLY has a switch. When on, output from every thread goes to the REPL, "meaning output may be diverted from wherever you started the Lisp server originally". When off, "you only see output caused by the commands you issued to the REPL". And "*standard-input* is currently never globally redirected into Emacs, because it can interact badly with the Lisp's native REPL by having it try to read from the Emacs one."
- **A debugger from another thread leaked into your REPL.** SLY's changelog fixes it: "Popping up SLY-DB buffers from different threads no longer misteriously updates a REPL's environment". Before the fix, a debugger popped up by one thread changed what `*` meant in the REPL.
- **SLY says what it changed.** "SLIME has traditionally focused on the stability of its core functionality, SLY aims for a richer feature set, a more consistent user interface, and an experience generally closer to Emacs' own."

What does not carry over:
- One person owns the Emacs, and a restart list is for the person at that Emacs. The pages read have no rule about who may answer.
- A debugger buffer is tied to a connection: "Other buffers created by SLIME are similarly tied to the connections they originate from, including SLDB buffers". The manual does not say what happens when two Emacs share one Lisp.

Six answers:
1. A handle, for results. In SLIME, presentations (the manual names them a contrib package). In SLY, buttons plus backreferences. SLIME warns that handles from the inspector and debugger go stale.
2. `C-c C-d d` describe, `C-c C-d f`, `C-c C-d A` apropos, `C-c I` inspect, plus the right-click menu on an object, which lists actions for that kind of object.
3. SLDB: condition, restart list, backtrace. Keys by number. A running Lisp can also ask in the minibuffer (`y-or-n-p-in-emacs`). Each debugger event names its thread and its level.
4. Not fixed. `C-c C-o` removes the last output. `RET` on old input copies it to the newest prompt. In SLY, backreferences "remain stable throughout the REPL session".
5. Per connection and per thread, one REPL each. Two people in one REPL: not found. SLY has `M-x sly-mrepl-new` for a second REPL on one connection: "Multiple REPLs are possible in the same Lisp connection."
6. 15 REPL shortcuts, reached with a comma. The rest by `M-x` command names.

### The Common Lisp condition system

Pages: the language standard's section 9.1 (http://www.lispworks.com/documentation/HyperSpec/Body/09_a.htm and its subsections 09_aa to 09_adbd), the function pages for `error`, `cerror`, `invoke-restart`, `find-restart`, `invoke-restart-interactively`, `abort`, `inspect` and `describe`, and `restart-case` (m_rst_ca.htm), the 2001 paper "Condition Handling in the Lisp Language Family" by a member of the standards committee (https://www.nhplace.com/kent/Papers/Condition-Handling-2001.html), and the Lisp Machine Manual's error chapter (https://hanshuebner.github.io/lmman/).

What it built:
- A separation of three jobs. The paper says the old Lisp-machine system "clearly separated the treatment of exceptional situations into three logically distinct programming activities". They are establishing handlers, managing proceed types (what Common Lisp later called restarts), and detecting situations and signaling conditions.
- A condition as an object. The standard: "A condition is an object that represents a specific situation that has been detected." "Signaling a condition has no side-effect on the condition, and there is no dynamic state contained in a condition." An error is only one kind: "All detected errors can be represented by conditions, but not all conditions represent errors."
- A handler can decline, handle or defer. "It can decline to handle the condition. It does this by simply returning rather than transferring control."
- Restarts as named choices, set up by the code that knows what is possible. "A restart contains a function to be called when the restart is invoked, an optional name that can be used to find or invoke the restart, and an optional set of interaction information for the debugger to use to enable the user to manually invoke a restart."
- The debugger as the last handler. "The interactive condition handler returns only through non-local transfer of control to specially defined restarts that can be set up either by the system or by user code." And "If the condition is not handled, (invoke-debugger condition) is done. As a consequence of calling invoke-debugger, error cannot directly return".
- A report string and a prompt for each restart. `restart-case` takes `:report` and `:interactive`. The standard says `invoke-restart-interactively` "uses query I/O for user interaction." So the person is asked for the data the restart needs.
- A way to look without acting. "condition system's ability to introspect (through operators such as FIND-RESTART) about what possible actions are pending, without actually invoking those pending actions, is an important reflective capability."
- An example the standard prints for you: `cerror` reports "Correctable error in REAL-SQRT" and then `Restart options: 1: Return sqrt(9) instead. 2: Top level.`

What it learned or got wrong:
- **Names are the wrong identity for an error.** The paper's Maclisp story: error messages were compared as names, so changing their case "would have immediately begun to fail, breaking a lot of installed code". The lesson: "the identity of an error should not be its name". A condition is an object with a type.
- **Maclisp had to lie to say that nobody could recover.** "the programmer was forced to lie and to say that it was an error of arbitrary type, using just the short form, to avoid the misperception on the part of potential handlers that returning a recovery value would be useful." The new system freed the class of error from whether anyone can recover.
- **Passive versus active recovery.** The Lisp machines' handler returned a value naming a proceed type, which the paper calls "a passive recovery mechanism". Common Lisp made it active: a handler "must imperatively transfer control to that restart". A handler that returns normally has declined, and the next handler is tried.
- **Handle where it happened.** "In both Zetalisp and Common Lisp, handlers are functions that are called in the dynamic context of the signaling operation. No stack unwinding has yet occurred when the handlers are called." This is why a program can pick a restart set up deep below it. The paper gives a case where `handler-case` (which unwinds first) cannot find the `use-value` restart that `handler-bind` can.
- **The paper's own regret about asking the person.** "Consider that even a doctor who is sure of what a patient needs will ask the patient's permission before acting. However, this last step of confirmation, which would allow more flexibility in the reasoning process, is not manifest in Common Lisp as of the time of writing this paper." A handler acts. It does not propose.
- **A protocol, not a feature.** The paper has a heading, "Condition Handling Is Primarily a Protocol Matter", and says "it is critical to understand that it is primarily about protocol, rather than mere computational ability." The paper adds when it is not needed: "Protocol is simply not needed when communicating lexically among parts of a program that were written as a unit".
- **Vendors feared it would be slow.** "one initial concern voiced by a number of vendors was that they were fearful that somehow the ideas of the condition system, being taken from the Lisp Machine environment, would not perform well on standard hardware."
- **A condition cannot be read back.** The standard: "It is not required that a condition can be recreated by reading its printed representation." A printed condition is a label.
- **The Lisp machine's own list changes each time.** Its debugger manual explains why it prints the list of proceed commands: "The possibilities depend on the kind of error and where it happened, so the list is different each time; that is why the debugger prints it." And "The Resume (or Control-C ) command is often synonymous with Super-A . But Resume only proceeds, never aborts."

What does not carry over:
- Restarts belong to the stack. They are "established dynamically, and only active restarts can be invoked", and they "have dynamic extent which extends for the duration of that form's execution". A room whose process crashed and ended has no stack to return to (our reading).
- The standard leaves the user interface to the implementation. For restarts invoked interactively, "the precise action of the debugger on those values is implementation-defined."
- One condition can have several restarts and one restart several conditions: "A single restart may be associated with several conditions at the same time." The standard does not say who is asked when many are present.

Six answers:
1. A condition prints as text and cannot be read back. Its restarts are live and valid only while the code that set them up is running.
2. `describe` (print facts; "must not, by default, prompt for user input") and `inspect` ("an interactive version of describe"). `find-restart` and `compute-restarts` look at what you can do.
3. This is the system's answer. Signal a condition. Handlers run in the context of the signal. If none handles it, the debugger shows the report string and the list of restarts. A person or a program invokes one. Arguments are asked by `:interactive`.
4. Not a record. Picking a restart transfers control, and the debugger returns only that way.
5. Not found in the standard. `*debugger-hook*` and threads are left to implementations. Swank sends each debugger with its thread id and level.
6. A small set of operators: `signal`, `error`, `cerror`, `warn`, `handler-bind`, `restart-case`, `invoke-restart`, `find-restart`, `compute-restarts`. The standard's figures list the rest.

### The Lisp machine Listener and CLIM presentations

Pages: the Symbolics Genera manual "Programming the User Interface" (https://ftp.mirrorservice.org/sites/www.bitsavers.org/pdf/symbolics/software/genera_8/Programming_the_User_Interface.pdf), the Lisp Machine Manual (https://hanshuebner.github.io/lmman/), the CLIM 2.2 user guide (https://franz.com/ftp/pub/clim/clim-ug.pdf), the CLIM 2 chapter on presentation types (https://www.lispworks.com/documentation/lw80/clim/clim-ch6-1.htm), the McCLIM manual (https://mcclim.common-lisp.dev/static/manual/mcclim.html), and the catalog page of the 1984 MIT AI Lab technical report AITR-794 "Presentation Based User Interface" (https://dspace.mit.edu/handle/1721.1/6946). Only the report's abstract was readable (see Not found).

What it built:
- A Listener, a window where you type Lisp forms and commands. "The simplest interface to an application program is just the Lisp Listener itself." "The Command Processor is the top-level function run in all Lisp Listener windows."
- Output that remembers what it shows. "Each time output is done to a dynamic window, one or more presentations are created and saved in the window's history." A presentation records "The underlying object, which is the object that was displayed", its type, and where it sits. "All values printed by the Lisp Listener are sys:expression presentations."
- A history you can scroll and use. "Dynamic Windows remember all the output ever done on a window until the user enters the Clear Output History command." "Any output presented with the appropriate type, even if it is not visible in the window, can become mouse-sensitive".
- An input context. CLIM: "A command that takes arguments as input states the presentation type of each argument. This sets up an input context, in which presentations of that type are sensitive (they are highlighted when the pointer passes over them)." And: "Presentations that have been output in previous user interactions retain their semantics."
- One command path for keys, names, pointer and menus. "A common command processing mechanism manages all commands, including those that cannot be entered with the mouse, and those that would be difficult or impossible to enter without some mouse-sensitive items to accelerate them". The processor "can perform command completion, and it can respond to a request for help by displaying (mouse-sensitively) all the possible commands."
- Several ways, all at once. "All modes of interaction are available to the user simultaneously; there is no need for either the user or the application programmer to choose a particular style of interaction at any time."
- Presentation translators: CLIM lets an object that is not a command become one. "In the presence of a presentation translator that translates from students to commands, however, both students and commands would be sensitive."
- A live process list as a normal display. CLIM: "A dynamic process monitor (aka, 'Peek') is an example; this window displays the status of processes and other changing system information." It updates by incremental redisplay: "The updating-output informs CLIM that some piece of output may change in the future".
- The model underneath, from the 1984 report's abstract: "The primitive presentation system model treats the interface as a system of processes maintaining a semantic relation between an application data base and a presentation data base". "A presenter continually updates the presentation data base from the application data base. The user manipulates presentations with a presentation editor. A recognizer translates the user's presentation manipulation into application data base commands."

What it learned or got wrong:
- **A history keeps everything until told otherwise.** Genera's output history is kept until the person enters the Clear Output History command. CLIM's guide says a presentation "remembers not only output, but the object associated with the output and the semantic type associated with that object". Output scrolled off the top is still a handle, so the history grows.
- **Updating a display is an act of the program.** CLIM does not update old output by itself. The program tells it what may change ("identifies under what circumstance a branches of the output history is known not to have changed", in the guide's words) and then calls redisplay. Old output is a record until someone redraws it.
- **Two designs for staying in step.** The 1984 report's model has a presenter that "continually updates" the screen from the application data. CLIM's later guide has the program say what may change and then redisplay. One pushes by itself, and the other waits for the program (our reading).
- **A keyboard-only gap.** Genera's manual notes that single-keystroke command accelerators are "not currently available in the toplevel Command Processor (such as that used by the Lisp Listener)".
- **Standin types.** For pointing, the system treats `sys:expression` as the real type: "the result of (present 5 'sys:expression) will be treated by mouse handlers as though it were the type fixnum". The printed text says little. The type decides what you may do.
- **The Lisp machine debugger prints its proceed list each time**, and Help lists commands that fit the error ("Self-documentation is provided by the Help or ? command, which types out some documentation on the debugger commands, including any special commands that apply to the particular error currently being handled.").

What does not carry over:
- A Listener has one user and one output history. The history is a display list, not a log of who typed what.
- The pages read describe the pointer path at length and the keyboard path less. A room used by agents has no pointer, and typing the name is the path left (our reading).
- The Genera manual covers the programmer's interface. It does not describe sharing.

Six answers:
1. A handle. "CLIM keeps track of the association between a visual representation of an object and the object itself." The printed text is a label for a typed object, and screen output becomes input.
2. Pointing at a presentation lists the commands that fit its type. Help lists commands and shows them "mouse-sensitively". `describe` and `inspect` as in the standard.
3. The debugger prints the proceed list, keyed `Super-A`, `Super-B`. A command asks for its arguments with prompts that make fitting old objects sensitive: "Cause previously displayed objects of the required types to be mouse-sensitive". Dialogs through `accepting-values`.
4. A history, scrollable, and usable as input. Output from the past stays a handle until cleared. Re-running a line prints new output below.
5. Not found in the pages read. The manuals describe one user's window.
6. A command table with completion and Help. The Genera listener accepts commands or forms. Count: not found.

### Smalltalk: Pharo's Playground and Inspector, and Glamorous Toolkit

Pages: https://books.pharo.org/pharo-by-example9/ (chapters on the tour, first application and the counter, read from its public repository: https://github.com/SquareBracketAssociates/PharoByExample9), the 1983 book Smalltalk-80: The Language and Its Implementation (http://stephane.ducasse.free.fr/FreeBooks/BlueBook/Bluebook.pdf), https://book.gtoolkit.com (what is GT, history, contextual views, Lepiter, Contextual Playground), and the University of Bern paper Towards Moldable Development Tools (https://scg.unibe.ch/archive/papers/Chis15d-TowardsMoldableDevelopmentTools.pdf).

What it built:
- A text area where any text can run. Pharo: "A Playground is useful for typing and running snippets of code that you would like to experiment with. You can also use Playgrounds for typing any text that you would like to remember". Select text, then Do it, Print it, Inspect it, Debug it.
- A split between doing and showing. "Normally, the resulting 7 would have been computed and returned to you, but since the playground did not know what to do with this answer, it simply did not show the answer. If you want to see the result, you should Print it instead."
- An inspector. "The inspector is an extremely useful tool that allows you to browse and interact with any object in the system." It has "specific tabs that show different information and views on an object depending on the kind of object you are inspecting". The bottom panel runs code with the object as `self`. The classic one "offers a more minimal interface and live updates of changes to the object".
- A debugger you work in. "Often, you can fix the code directly in the Debugger window and click Proceed to continue running the application." "The Debugger will create the method cellsPerSide on the fly and invoke it immediately." Pharo's own tutorial uses the debugger as the place to write code.
- Notifier and debugger as two views of one stopped process (1983). "A notifier is a simple view of a process suspended after an error." "A debugger provides a more detailed view and also the ability to change the state of the suspended process before resuming it."
- Views kept fresh by dependents (1983). "The receiver changed in some general way; inform all the dependents by sending each dependent an update: message."
- Glamorous Toolkit: "Glamorous Toolkit (GT) is the Moldable Development Environment." Its inspector: "An Inspector is the most basic tool in the environment, and yet it's the most expressive. Like any object inspector, it works with any object, but at the same time, any object can customize it through dedicated views." The history page: "The first version of a Moldable Inspector was implemented in 2011", and "The Moldable Debugger followed in 2013."
- Lepiter, GT's notebook: "Lepiter is made of snippets assembled into pages. Each snippet has its own language and comes with its own editor."

What it learned or got wrong:
- **A live object keeps its old shape.** The Pharo tutorial: "In our case, because the bug was in the initialization of an object, rather than in the method that failed, the easiest thing to do is to close the Debugger window, destroy the running instance of the game (by opening the halo with Alt-Shift-Click and selecting the pink x), and then create a new one." Fixing the code does not fix the objects that already exist.
- **The tutorial built an error on purpose.** "this chapter contains a few deliberate mistakes in order for us to demonstrate how to handle errors and find bugs". The debugger is a place people go on purpose, not only when they fail.
- **Do it with no output looks like nothing happened.** The tutorial warns: "Don't be surprised if nothing happened!" An evaluation with no print is silent.
- **Generic inspectors were not enough, the Bern group argued.** The paper: "traditional object inspectors favor generic approaches to display and explore the state of arbitrary objects." It proposed "an inspector model that supports multiple domain-specific views for each object". They report "131 custom views for 84 objects belonging to 15 applications". GT's book says a conventional inspector shows only a raw view of a treemap, and that its own inspector shows "numerous custom tools that are specific to the context of the treemap instance".
- **GT turned the Playground into a place per object.** The book has a page called Contextual Playground: "Use the contextual playground to write code snippets to extract data, test hypotheses, navigate to parts or other related objects, to explore the API, or to prototype new behavior." Inside it `self` is bound to the object: "Note that self in the code snippet is bound to the context of the MovieCollection instance." The result of a snippet opens a new tool: "Evaluating the code will typically open a new instance of another moldable tool on the result returned by the code, with a new contextual playground." The book also says "A REPL (Read-eval-print loop) or language shell is essentially a contextual playground for a programming language or an operating system." And Lepiter, the notebook, is the starting point: "Whether it's a note to ourselves, an initial program, or an exploration of data, we start in Lepiter."
- **The Playground is also a notepad.** Pharo says you can use it "for typing any text that you would like to remember, such as to-do lists or instructions for anyone who will use your image". The notes live next to the code in the same image.

What does not carry over:
- In the tutorial, the inspector and debugger are windows that one person opens on one object.
- The inspector assumes you have the object. A chat room has an event and an id, and needs a way to get the object.
- The Pharo tour counts "over 200 shortcuts for all of its different tools". That is many keys, and it is a count of keys, not of words.

Six answers:
1. A handle, in an inspector window. Print it makes text. Inspect it makes a window on the live object. The classic inspector updates live. A printed result is text.
2. Inspect it, Print it, Debug it, Browse it. GT: any object adds its own views, and each tool has a contextual playground bound to the object.
3. The process is suspended with a notifier or a debugger. You fix the code and Proceed, or close and restart. The choices are buttons (Proceed, Create).
4. The Playground is a text area. Do it again at any time. Old results are not recomputed. In GT a snippet evaluates into a new tool on the result. Not found: a record of old lines.
5. Not found in the Pharo and GT pages read.
6. "over 200 shortcuts" in Pharo, by the tour's own count. The Playground menu has Do it, Do it and go, Print it, Inspect it, Debug it, Profile it and Code search.

### crdt.el: shared buffers and REPLs in Emacs

Pages: https://elpa.gnu.org/packages/crdt.html, the package's README (https://github.com/emacs-straight/crdt) and its source, `crdt.el`, version 0.2.7 in the copy read (the README is for the 0.3 line).

What it built:
- "crdt.el is a real-time collaborative editing environment for Emacs using Conflict-free Replicated Data Types." Highlights: "Share multiple buffer in one session", "See other users' cursor and region", and "Comint derivatives integration (experimental)".
- A session is a place: "A shared session is a place that can contains multiple buffers (or files), and multiple users can join to collaboratively edit those buffers (or files). Think about a meeting room with some people working together on some papers."
- Who did what: `crdt-list-users` lists users, and you can follow one. "Turn on crdt-visualize-author-mode to color text based on which user authored it."
- A shared shell. "Just go ahead and share you comint REPL buffer! Tested: shell and cmuscheme."
- A rule that remote people ask the server to run commands. The source: `crdt-register-remote-command` "Allow remote calls to COMMAND-SYMBOL. Delegate calls to COMMAND-SYMBOL at client side to the server." The comint commands for sending input, a region or EOF are on this list.
- A question goes back to the person who started the command. `crdt-register-interaction-function` says: "Delegate calls to FUNCTION-SYMBOL inside some remote command call back to the site where the remote command is originally invoked." The package registers `read-from-minibuffer` this way. So when a command that a guest started asks for input, the guest is asked.
- A server with power: "The server Emacs has the privilege to disconnect a user from a session." Guests may add their own buffers when the server allows it: "If the server has provided the permission (this is the default case), connected user may also add their buffers to the session".

What it learned or got wrong:
- **Sharing a shell leaks the history.** "By default, when sharing a comint buffer, crdt.el temporarily reset input history (as in M-n M-p) so others don't spy into your .bash_history and alike." The default is `censor`: "show only input history generated during a CRDT session to its peers".
- **Versions must match.** "Please make sure that you and your peers are on the same crdt.el version!" It calls this "one of the most common causes of crdt.el not working", and "behavior when using mismatched versions is unexpectable".
- **The shared shell is experimental.** The README marks the comint integration "(experimental)" and lists "Tested: shell and cmuscheme". Eshell is not in that list.
- **Permissions are rough.** The README describes "Command Functions" as the setting that "specifies user permissions", under "Experimental settings", and tells readers it is fine to use the defaults.
- **There is a server.** The design needs one Emacs to be the host. `crdt-stop-share-buffer` is "only allowed at server side".

What does not carry over:
- It copies a buffer's text among people. It does not give each person a name on each line of a shell (only on text you edit, with the author-color mode on).
- A shared shell has one real process, which a guest reaches by asking the server to run a command. A room of actors would need that as a rule (our reading).

Six answers:
1. Text synchronized as text. Cursors and regions are shared. The shell process runs on the server (our reading of the remote-command design).
2. Not found. The README lists commands for sessions, users and buffers: `crdt-list-sessions`, `crdt-list-users`, `crdt-list-buffers`.
3. A guest's command that asks for input is routed back to the guest. Other mid-run questions: not found.
4. The shared buffer is the transcript. Edits merge. Not found: a rule for re-running a line.
5. This is its answer. Several people in one buffer. Names in `crdt-list-users`, cursors, author color. The server can disconnect users.
6. Commands by name through `M-x`. The README does not give a count.

## Where the makers split, in short

- **Text or handle.** Erlang and IEx print text. Genera, CLIM and SLIME print text with a live object behind it. SLY keeps the object behind a button and moves the copy-it-again job to numbered references.
- **Who picks the answer to a mid-run question.** A Lisp handler picks without asking a person. IEx pry, SLDB and Smalltalk's debugger ask a person.
- **Does the list of choices change?** In the Lisp machine and in Common Lisp, yes, by where the error happened. In IEx it is fixed (continue, next, respawn).
- **Update the old output or print a new line.** CLIM and Smalltalk update a view. Emacs, Erlang, SLIME print a new line.
- **Where the question goes.** SLIME sends it to the Emacs of the connection. crdt.el sends it back to the person who started the command.
- **Does history belong to a person, to a session or to the system.** Emacs keeps it apart from the buffer. Erlang keeps it in the shell. Genera keeps it with the window. crdt.el hides it by default.

## What this says for fabsh

These are readings of the sources above, not facts from them.

- **Print a line, keep a handle.** A line that names a process (`started proc 4`) can be text, and a person or agent should be able to point at it and use the live process. SLIME's warning is the cost: the handle goes stale, and the old text is only a label. Show a stale handle as stale (SLIME's red to black), and never reuse an id that points at a different thing (Erlang pids).
- **A question is a condition with a list.** Ask it as a named situation with named choices, each with a report string and, if needed, a prompt for data. The list changes each time, so print it each time. A program may answer without a person. A person answers by name or number. The stopped work waits at its spot.
- **Keep three things apart.** The old line (text), the live thing (a handle), and the screen of it now (a view that updates). The places where they were mixed up (SLIME's identity example, Pharo's old instance) are where the docs warn readers.
- **Name the asker's route in a shared room.** crdt.el routes a mid-run question back to the person who started the command. SLIME routes it to one Emacs. A chat room needs a rule for who is asked when many are present.
- **Few words, one help.** One help verb that works on any printed thing and in the middle of a line, and a by-name way to reach the rest, is the pattern in Emacs, Genera and SLIME. The count is small (15 shortcuts in SLIME, about 24 names in Erlang's shell).

## Not found

Each item below was looked for on a first-party page and not found there, so it is not stated as fact above.

- **Erlang and IEx:** no page says what a second person sees when two people attach to one node with `-remsh`. The docs say a shell is connected to the node. They do not say how the screen names who typed.
- **Emacs:** a count of all commands. The manual does not give one. Several people at one screen: only crdt.el, which is a separate package.
- **SLIME and SLY:** whether two people can share one REPL. The manuals describe one Emacs per connection. The manual names presentations a contrib package. We did not check which contribs a default install loads.
- **Common Lisp:** how a debugger should look for more than one person. The standard leaves it to each system. The paper names asking the person as an open area and gives no design.
- **Lisp machine and CLIM:** the original presentation-based interface reports could not be read in full. The catalog page lists AITR-794 (1984, 7.4 MB PDF) and a thesis, and both PDFs are served in a way that blocked our fetch. We only have the abstract. A 1991 journal article on CLIM is behind a paywall and was not read. Genera's own debugger chapter, and anything on sharing a Listener, were not found in "Programming the User Interface". The Lisp Machine Manual (6th edition, hypertext copy) was read for the error and debugger chapters only.
- **Smalltalk:** the Blue Book's text came out of OCR with broken spacing, so quotes were taken from clean lines only. The 1984 companion book on the Smalltalk-80 environment was not read. Pharo and GT pages on shared editing were not found. The Playground has no page in the GT book we read.
- **crdt.el:** the full permission model ("Command Functions") is in code that we did not read through. The README is for 0.3, and the source we read is 0.2.7. Other Emacs sharing packages were not read.
- **Erlang history:** the thesis was read for the shell examples and for the supervisor warning only, not whole.

## What this cannot tell us

- **Whether any of it works for this room.** These are systems for one person at one screen, or a small group. None has many people and many agents starting and steering work in one stream. Agreeing means they agree on their own cases.
- **How it feels.** These are manuals, source and papers. They say what was built, not how well it worked. We watched no one use any of it.
- **Whether docs match the product.** The SLIME manual we read is version 2.24 (June 2020), and the source we read is the current main branch. The Pharo book is for Pharo 9. The crdt.el README and source differ by one minor version.
- **What was a lesson and what was a story.** Where a section says learned or got wrong, it is a reading of warnings, notes, changelogs and a regret in a paper. We found no postmortem for any of them.
- **The old reports, in full.** The report on presentation-based interfaces (1984) and the CLIM journal article were not read. What we say of their model comes from the abstract and from the later manuals.
- **Anything after 2026-12-15.** Pages change.
- **Quotes were checked against saved text, not seen in a browser.** The text came from each maker's own page or file. For PDFs it came from a converter, which can change spacing.
