---
summary: The core idea each generation of text screens invented (teletype line, glass terminal, curses, screen and tmux, Plan 9 rio and acme and the plumber, Oberon, Emacs buffers and comint, Genera and CLIM presentations, notebooks, Warp blocks and terminal marks, PowerShell and Nushell, self-rewriting progress lines and live regions), what each made easy and cost, with checked quotes from the makers' own pages, and the five ideas most worth stealing for what happens inside one pane of a room shared by people and agents.
---

# What each generation of text screens invented

Question: what core idea did each generation of text screens invent, and what did it make easy? We want the answer for what happens inside one pane of fabsh's room, where people and agents share one log.

Why now: the first screen designs came out crowded. Every line carried a sender, a mark, the text and a time, all in one color. They also copied the shell's `$` for typed lines without asking what a prompt is for. This file goes back to the first makers and asks what each one saw. A room of designers can then imagine from those ideas, not from today's terminal.

Read this together with `.kalfa/research/fabsh-screen-makers.md` (on the branch `research/fabsh-screen-makers`). That file covers ARIA roles, aviation alerts, kitchen screens, sound desks, Discord and Slack typing signs, Linear agent sessions and process identity. This file does not repeat any of it.

Method: one agent read the pages on 2026-12-14, saved each as text, and checked every quote below against the saved text. Some makers' own hosts did not answer from this machine (gnu.org, doc.cat-v.org, the Bell Labs pages, which now say they are gone). For those, we read the Internet Archive copy of the same address. Each is marked via the Internet Archive in its section. Old manuals (Teletype, Multics, Genera, Oberon) are scans or PDFs with a text layer. Where a scan's text was garbled, we do not quote it.

Words:
- **Line discipline:** the part of the system between the keys and the program. It echoes, erases, and hands over a whole line at a time.
- **Echo:** sending each typed character back to the screen so you can see it.
- **Cell:** one box in a notebook. It holds input, or output.
- **Presentation:** a piece of screen output that remembers which object it shows.
- **Live region:** a few lines at the bottom that get rewritten in place while the lines above them stay still.
- **Escape code:** a short run of bytes in the text stream that tells the screen to do something (move the cursor, erase a line) instead of printing.
- **My idea:** every paragraph that starts with For a room (my idea) is my own thought. It is not from the maker.

**Headline.** Each generation changed one thing: what the screen remembers about its output.
- The teletype remembers nothing. It is paper.
- The glass terminal remembers a grid of characters.
- Multiplexers remember a whole session, even with nobody watching.
- Acme, Oberon and Emacs remember that any text is a handle you can run or open.
- Genera and CLIM remember which object each piece of output stands for.
- Notebooks remember which input made which output, and in what order.
- Warp remembers where each command's output starts and ends.
- PowerShell and Nushell remember the value, not the picture of it, and draw the picture last.
- Progress lines and live regions remember which lines are still changing.

The crowded first design remembers almost nothing. It has a line of text, and it paints sender, mark and time on every one. Most of the ideas below fix this by remembering one more thing, so the screen can say less on each line. (This paragraph is my reading.)

## The table

| Generation | What the screen remembers | The one idea | Cost |
|---|---|---|---|
| Teletype and the line | nothing: it is paper | Input is a line. Nothing leaves the typist until Enter. The machine says "ready" with a prompt. | Typing and printing share one paper, so who wrote what is only position |
| Glass terminal | a grid of characters | The cursor can move, so text can be rewritten | Same byte stream carries text and commands for the screen |
| vi and curses | what the screen looks like now and what it should look like next | The program describes the picture. A library works out the cheapest edit | The program owns the whole screen and leaves no trail |
| screen and tmux | sessions, outside any window | Work outlives the window that shows it | Another layer, another set of keys |
| rio, acme, plumber | text, and where the output point is | Any text can be run or opened. Content picks the destination | Needs output that looks like commands |
| Oberon | what is visible, and nothing hidden | Any visible text is a command. The screen is the state | One task at a time |
| Emacs buffers and comint | text with a mode | Output gets links. RET on any old line sends it again | Links come from guessing at text |
| Genera and CLIM | the object behind each output | Output keeps its object. Asking for one makes every shown one clickable | The program must hand over objects, not bytes |
| Notebooks | input, output, and run order | A cell is input plus output. Run again, out of order | Order and state can drift apart |
| Warp blocks, terminal marks | start and end of each command's output | Group by run. Mark prompt, input and output | Output with no command is unattributed |
| PowerShell, Nushell | the value | Pass values. Draw the table last | Text from old programs is a dead end |
| Progress lines, live regions | which lines still change | Rewrite one line in place. Keep a live region below the log | Costs more as screens get narrow or piped |

## 1. The teletype and the line

Sources: the Teletype Model 33 technical manual (bitsavers mirror), https://ftp.mirrorservice.org/sites/www.bitsavers.org/communications/teletype/33/310B_Vol_1_33_Teletypewriter_Sets_Technical_Manual_Sep74.pdf. The UNIX paper, https://www.bell-labs.com/usr/dmr/www/cacm.html (via the Internet Archive). Ritchie's stream paper, https://www.bell-labs.com/usr/dmr/www/st.html (via the Internet Archive). POSIX terminal chapter, https://pubs.opengroup.org/onlinepubs/9699919799/basedefs/V1_chap11.html. Linux `termios(3)`, https://man7.org/linux/man-pages/man3/termios.3.html. The Acme paper, https://doc.cat-v.org/plan_9/4th_edition/papers/acme/ (via the Internet Archive).

**The one idea.** The unit of input is the line. On a half-duplex set the keys drive the machine's own printer as well as the line. Typed characters showing up on the paper is echo. The program only gets the line when the typist presses Enter. The prompt is the machine saying it is ready for the next line.

What it made easy:
- You can fix a line before anyone reads it. ERASE and KILL work on the line that has not been sent.
- The program does not have to watch every key. It reads whole lines.
- Echo could come from either end. On a half-duplex set the keys drive the typist's own printer. On a full-duplex set the keys go to the far station, so any echo has to come back from there (my reading).

What it cost:
- Your typing and the machine's answer land on one strip of paper. Who wrote a line is only told by where it sits, or by a prompt in front of it. This is the thing that made the first fabsh screens print a sender on every line.
- The prompt does two jobs in one glyph. It tells you the machine is ready, and it marks where your line starts.

Their words:
- Echo is a hardware path. The Model 33 manual says: "In half-duplex, the distributor senses the keyboard output and sends it in a serial form to the selector magnet driver." And for the other mode: "In full duplex the output is sent by the distributor to the distant station."
- The same manual lists a built-in ID: "a mechanism coded with a predetermined sequence of maximum twenty characters is used for identification purposes. The mechanism may be actuated locally or remotely." A signal on the line could ask the far machine who it was, and the machine answered on its own.
- Ritchie, on what the system does between keys and program: "for example echoing, character-erase and line-kill, tab expansion as required, and translation between carriage-return and new-line."
- POSIX defines the line as the unit: "In canonical mode input processing, terminal input is processed in units of lines." And: "This means that a read request shall not return until an entire line has been typed or a signal has been received." And the draft rule: "The KILL character shall delete all data in the current line, if there is any."
- Linux says it shorter: "Input is made available line by line."
- Why a prompt exists, from the UNIX paper: the shell "indicates its readiness to accept another command by typing a prompt character." It also says the shell uses the standard files "to read command lines and to write its prompts and diagnostics", so a prompt is output, in the same stream as everything else.
- Acme's author on where the typescript comes from: "originates with the scrolls of paper on teletypes". He calls it "an intermingling of textual commands and their output".

For a room (my idea): the log should be the echo. A line you type is a draft on your side until Enter, then it counts only when the room shows it back with a sender. The prompt's two jobs split. Ready is a state shown once per process, not a glyph on each line. Whose line it is shows by where it sits in the log (your side or the actor's side), not by a character.

## 2. Multics: the prompt that carries a receipt

Sources: the Multics tutorial pages at MIT, https://web.mit.edu/multics-history/source/Multics/doc/facilities_data_dir/tut_giving_commands_0 and https://web.mit.edu/multics-history/source/Multics/doc/facilities_data_dir/tut_accepting_messages. The Multics introduction guide, CH25-00 (bitsavers mirror, a scan), https://archive.decromancer.ca/bitsavers.org/pdf/honeywell/multics/CH25-0_multicsIntrPt2_Nov79.pdf. Louis Pouzin's own note on coining "shell", https://www.multicians.org/shell.html.

**The one idea.** The prompt is a status line, not a glyph. Multics printed a "ready message" after each command with the time, the CPU the last command used and the pages it touched. It also let you choose whether other people's messages break in or wait.

What it made easy:
- You see what the last command cost without asking.
- A quit signal does not lose work. The prompt grows a marker for the new level and the old work is kept.
- Messages from other people can be held until you want them.

What it cost:
- You must learn to read the line. The numbers mean nothing to a new user.

Their words:
- "Command level is indicated by a" ready message that "looks like: r 10:05 12.086 945." (the tutorial). In the guide: "The second set of numbers shows the amount of CPU time you've used since the last ready message".
- After an interrupt: `r 9:38 1.123 62 level 2`. The guide says this means "a new command level has been established and the interrupted work is being held on the previous level."
- Notices have a switch. "If you prefer that they not be printed as they arrive, you issue the defer_messages command." And what an arriving message does to a half-typed line: "The message may wipe out something you've already typed".
- Pouzin on what a shell is: "I felt that commands should be usable as building blocks for writing more commands".

For a room (my idea): a process's status line could end every run with a receipt (took, cost, tokens, result), and the prompt for the next step carries a depth marker when work is paused under it. A per-person defer switch for notices comes from here too.

## 3. The glass terminal and scrollback

Sources: the DEC VT100 user guide, programmer information, https://vt100.net/docs/vt100-ug/chapter3.html. ECMA-48 (control functions for coded character sets), https://ecma-international.org/wp-content/uploads/ECMA-48_5th_edition_june_1991.pdf. The GNU screen manual for scrollback, https://www.gnu.org/software/screen/manual/screen.html (via the Internet Archive).

**The one idea.** The screen is a grid with a cursor, and the byte stream can move the cursor. So the program is no longer only appending to paper. It can go back and rewrite.

What it made easy:
- Redraw in place, which is how every progress line, every editor and every status line exists.
- A fixed region that stays still while the rest scrolls.
- A hold on the flow: the reader can freeze the screen.

What it cost:
- Text and commands for the screen travel in the same stream. A program that prints the wrong bytes can scribble over what came before. Warp later said this plainly (section 11).
- History is no longer a record. A rewritten line has no past.

Their words:
- The reader can stop the flow: the NO SCROLL key "inhibits further scrolling and freezes the screen."
- A region can be set apart: "This sequence sets the top and bottom margins to define the scrolling region."
- ECMA-48 defines the cursor moves that make a progress line possible. Carriage return "causes the active presentation position to be moved to the line home position of the same line in the presentation component." And erase-in-line: some or all character positions of the line are "put into the erased state".
- Scrollback is a thing a program adds on top of the grid. screen keeps one per window: "There is a scrollback history buffer for each virtual terminal".

For a room (my idea): keep two layers in a pane. The log is append-only and never rewritten. A small live strip on top of it is rewritten freely and leaves nothing behind. The VT100's scroll region is the same idea in hardware.

## 4. Full-screen programs: vi and curses

Sources: Joy and Horton, "An Introduction to Display Editing with Vi", https://docs-archive.freebsd.org/44doc/usd/12.vi/paper.html. Arnold and Amir, "Screen Updating and Cursor Movement Optimization", https://docs-archive.freebsd.org/44doc/psd/19.curses/paper.html.

**The one idea.** The program does not draw. It says what the screen should look like next, and a library compares that to what the screen looks like now and sends only the difference.

What it made easy:
- An editor where the screen is a window into a file, not a stream.
- A program that sends only the difference.
- One program, many terminals. The terminal description lives in a database.

What it cost:
- The program takes the whole screen. When it ends, nothing it showed is left in the scrollback.
- You now have two kinds of program: ones that print lines and ones that own the screen.

Their words:
- vi: "the screen of your terminal acts as a window into the file which you are editing."
- curses: "it is necessary for the routines to know what the screen currently looks like and what the programmer wants it to look like next."
- Its purpose: "movement optimization and optimal screen updating".

For a room (my idea): the pane could hold the wanted state (run 12 is working, 3 of 5 steps) and let the screen draw only the change. Then a quiet screen costs nothing, and two actors changing the same status line do not fight over characters.

## 5. Multiplexers: screen and tmux

Sources: GNU screen manual, https://www.gnu.org/software/screen/manual/screen.html (via the Internet Archive). tmux manual page, https://man.openbsd.org/tmux. The tmux wiki on control mode, https://github.com/tmux/tmux/wiki/Control-Mode.

**The one idea.** The session is not the window. A server holds the work, and a screen attaches to it and leaves again.

What it made easy:
- Close the laptop. Come back. Everything is still running.
- More than one screen on one session, and more than one person in it.
- A text-only way to drive all of it, which another program can parse.

What it cost:
- One more layer between you and the program. It has its own keys and its own scrollback.
- The multiplexer sees bytes and panes. It does not know what the programs mean.

Their words:
- screen: "Programs continue to run when their window is currently not visible and even when the whole screen session is detached from the user’s terminal." It also has a switch for sharing: "Allow other users in this session."
- tmux: "Each session is persistent and will survive accidental disconnection (such as ssh(1) connection timeout) or intentional detaching". And: "Any number of tmux instances may connect to the same session".
- tmux's control mode is a second front end: "instead of drawing the terminal, tmux communicates using text." It says "Because control mode is text only, it can easily be parsed and used over ssh(1)." Each answer is framed: "Every command produces one block of output. This is wrapped in two guard lines". Each frame carries a time and a command number that match at both ends.

For a room (my idea): treat the pane as a view onto a process that is already running, never as the process. Then closing, resizing or switching panes cannot stop work. And ship a text-only front end from day one, so an agent reads the same stream a person sees. tmux has one, and iTerm2 uses it.

## 6. Plan 9: rio, acme and the plumber

Sources: `rio(1)`, https://9p.io/magic/man2html/1/rio. Pike, "Acme: A User Interface for Programmers", https://doc.cat-v.org/plan_9/4th_edition/papers/acme/ (via the Internet Archive). Pike, "Plumbing and Other Utilities", https://doc.cat-v.org/plan_9/4th_edition/papers/plumb (via the Internet Archive).

**The one idea.** Text is the interface. Any text on the screen can be edited, run, or opened. The output of one program is therefore also the input of the next, and the screen does not need a menu for it.

What it made easy:
- A line you have typed is editable text until you send it. You can fix a line, or cut a newline out of text that is waiting to be read.
- A compiler error is a link without the compiler knowing.
- The plumber sends a piece of text to the right program by what it looks like, not by where you drop it.

What it cost:
- Output must look like something the screen can recognize. Pike changed some programs' output to fit (see below).
- Acme gives each of its three mouse buttons a fixed job. That is a lot to learn.

Their words:
- rio, on the input line: "typed text is delivered to programs a line at a time." And: "one may edit out newlines in unread text to forestall the associated text being read when the program finishes computing." It adds: "This behavior is very different from most systems."
- Acme's win, which runs a shell: "text typed after the output point is made available on standard input when a newline is typed." It permits "cut-and-paste editing of an input line until the newline is typed."
- Acme on commands: "the tags are not menus: any text anywhere in Acme may be a command." The buttons: "the left selects text; the middle executes textual commands; and the right combines context search and file opening functions".
- On output: "every line of output is potentially a command to open a file." And: "Acme directs the standard output of programs it runs to windows labeled by the directory in which the program is run."
- Pike on typescripts: "Although Acme discourages the traditional style of interaction based on typescript windows".
- The plumber: "This approach allows the contents and context of a piece of data to define how it is handled." And: "the contents of a plumbing message, as interpreted by the plumbing rules, determine its destination." In use: "the error message appears, it is ‘plumbed’, and the editor jumps to the problem."

For a room (my idea): a line in the log should be a handle, not a picture. A process name, a file path, an issue number, a run id: each is text the room can open or act on, and the room decides where it goes by what the text is. The sender never has to say which pane to open it in.

## 7. Oberon: no hidden state

Source: Wirth and Gutknecht, "Project Oberon", the system chapter, https://people.inf.ethz.ch/wirth/ProjectOberon/PO.System.pdf.

**The one idea.** Any text on the screen can be a command, and the state of the system is what you can see. There is no separate command line.

What it made easy:
- Tool texts: a list of commands you use, left on the screen. You click them, so you do not type them.
- Names can be words (Copy, not cp), because you rarely type them.
- A command's input can be anything visible, not only files.

What it cost:
- One task at a time. The system runs one command to the end before the next.
- A command cannot ask you a question in the middle.

Their words:
- "The state of the system is practically determined by what is visible to the user."
- "the virtual absence of hidden states."
- "Modes are in our view the hallmark of user-unfriendly systems."
- "One simply doesn't type commands! They are usually visible somewhere already."
- "The mouse becomes the dominant input device: the keyboard merely serves to input textual data."
- On the shape of a command: "commands invokable from any text on the display".

For a room (my idea): a design test from Oberon. If the pane is hiding something that changes what a click or a key does, put it on the screen. Pending approvals, who is allowed to answer, and what the next Enter will do should all be visible text.

## 8. Emacs: buffers, modes, comint and compilation

Sources: GNU Emacs manual, buffers, https://www.gnu.org/software/emacs/manual/html_node/emacs/Buffers.html. Compilation mode, https://www.gnu.org/software/emacs/manual/html_node/emacs/Compilation-Mode.html. Shell mode, https://www.gnu.org/software/emacs/manual/html_node/emacs/Shell-Mode.html. All via the Internet Archive.

**The one idea.** Everything is a named buffer of text, and a mode decides what each buffer's text means. A shell is just a buffer in shell mode. A compile log is a buffer in compilation mode, where each error is a link.

What it made easy:
- You can search, copy and edit the output of a shell the same way as any file.
- You can go back to any old line and send it again.
- Output turns into links: next error, previous error, one key each.
- Many sources of text (files, directory lists, help, mail, a shell) behave the same.

What it cost:
- The links depend on Emacs recognizing the text, so a new output format may need new recognition (my reading).

Their words:
- "The text you are editing in Emacs resides in an object called a buffer." Even a directory listing: "Each time you invoke Dired, a buffer is used to hold the directory listing." And: "Each buffer has a unique name, which can be of any length."
- Compilation: "Compilation mode turns each error message in the buffer into a hyperlink". The same commands work elsewhere: "These commands can also be used in *grep* buffers, where the hyperlinks are search matches rather than error messages".
- Shell mode treats the prompt as not part of your input: "Any shell prompt at the beginning of the line is omitted". And it lets you send any old line again: "However, you can also invoke RET elsewhere in the shell buffer to submit the current line as input."

For a room (my idea): re-running or re-sending is a click on an old line, not a retype, and a mode (is this a log of commands, a run, a chat) decides what the line's handles are. A prompt that Emacs leaves out of your input is a sign the prompt belongs to the screen, not to the data.

## 9. Genera and CLIM: output that remembers its object

Sources: Symbolics, "Programming the User Interface" (Genera 8, bitsavers mirror), https://ftp.mirrorservice.org/sites/www.bitsavers.org/pdf/symbolics/software/genera_8/Programming_the_User_Interface.pdf. The CLIM 2.0 User Guide, chapter 6, https://www.lispworks.com/documentation/lw80/clim/clim-ch6-1.htm. This is the vendor's copy of the CLIM manual. CLIM is the later, portable version of the same idea (my reading: both manuals use the word presentation the same way).

**The one idea.** When a program prints an object, the screen keeps a record of three things: the object, its type, and where it is drawn. Later, anything that asks for that type makes every earlier display of it live, even ones far up in the history. The screen is a menu made of everything you have ever shown.

What it made easy:
- Click an old output as the input to a new command. No retyping a name or an id.
- One piece of data can have many looks (text, picture, short form) and the system knows they are the same object.
- Commands, menus, and typed input all take the same objects, and you can mix them in one command.
- Subtypes work: when a command wants a student, a night student is clickable too.

What it cost:
- The program must send objects to the screen, not bytes. Old text-only programs cannot take part (my reading).
- A type system sits underneath the whole interface, and someone must keep it right.

Their words:
- CLIM: "a presentation is a special kind of output record that remembers not only output, but the object associated with the output and the semantic type associated with that object."
- The key step: "This input context is used to determine which presentations will be sensitive to mouse clicks." The reach back in time: "This is because presentations that have been output in previous user interactions retain their semantics". Clicks can map to commands: "In the presence of a presentation translator that translates from students to commands, however, both students and commands would be sensitive."
- What it buys the programmer: "the application programmer describes in one place all the information about an object necessary to display it to the user and interact with the user for object input."
- Genera: "Each time output is done to a dynamic window, one or more presentations are created and saved in the window’s history." It records "The underlying object, which is the object that was displayed".
- And no mode switch: "All modes of interaction are available to the user simultaneously; there is no need for either the user or the application programmer to choose a particular style of interaction at any time."

For a room (my idea): this is the biggest idea in the file. When a command asks for a process, every process shown in the log, old or new, lights up as a target. Then a sender, a run, a file and a person are each a typed object behind their text, and the line only has to show the shortest form. An agent can read the same objects. A line stops needing a sender in letters, because the object is the sender.

## 10. Notebooks: Mathematica, Jupyter, Observable

Sources: Wolfram, "Doing Computations in Notebooks", https://reference.wolfram.com/language/tutorial/DoingComputationsInNotebooks.html. The Jupyter messaging protocol, https://jupyter-client.readthedocs.io/en/latest/messaging.html. The notebook file format, https://nbformat.readthedocs.io/en/latest/format_description.html. Observable, cells, https://observablehq.com/documentation/cells/observable-javascript (via the Internet Archive).

**The one idea.** A cell is input plus its output, and the cell is the unit you run, edit and rerun. The output belongs to the input that made it.

What it made easy:
- Rerun one step, not the whole session.
- Edit an old result and use it as a new input.
- A document that holds what you did and what came out.

What it cost:
- Run order and page order can differ. The page may show a state that no run ever produced. Out of order is the cost of the idea.
- Output is stale as soon as its input changes, and nothing says so unless the system does (Observable's whole answer).

Their words:
- Mathematica: "Wolfram System notebooks are structured interactive documents that are organized into a sequence of cells." And on order: "It is these labels, not the position of the expression in the notebook, that indicate the ordering of evaluation by the kernel." Also: "If you start editing the output cell, the Wolfram System will automatically change it to an input cell."
- Jupyter keeps cause: "the parent_header is a copy of the header of the message" that caused the current one. Every run is bracketed: the kernel sends a busy status, then the work, then "This idle status message indicates that IOPub messages associated with a given request have all been received."
- Jupyter puts everyone on one feed: "where the kernel publishes all side effects (stdout, stderr, debugging events etc.) as well as the requests coming from any client over the shell socket".
- A living output has a name: "Displays can now be named with a display_id within the transient field of display_data or execute_result." And: "When a display_id is specified for a display, it can be updated later with an update_display_data message." With a note on what a screen may do: "Within the jupyter and nteract notebooks, all displays that match the display_id are updated (even if there are multiple)."
- The file format admits unknowns: the cell "execution_count, which must be an integer or null." Jupyter marks some data as not to be saved: "Any information not to be persisted to a notebook or other environment".
- Observable answers the stale problem by dropping the run order: "In vanilla JavaScript, code runs from top to bottom. Not so here; Observable runs like a spreadsheet, so you can define your cells in whatever order makes sense." And: "Only the referencing cells run, then their referencing cells, and so on". An error stays local: "A runtime error in one cell doesn't affect the running of the other cells in the notebook."

For a room (my idea): Jupyter's wire shape is nearly the room's. One broadcast feed carries every client's request and every output. Each output points at the request that caused it. A named output can be updated later by name. Put the sender and the time on the request once, and let the outputs carry only a pointer to it.

## 11. Warp blocks and the marks other terminals added

Sources: Warp docs on blocks, https://docs.warp.dev/terminal/blocks, https://docs.warp.dev/terminal/blocks/block-basics, https://docs.warp.dev/terminal/blocks/background-blocks, https://docs.warp.dev/terminal/blocks/block-sharing (read as the markdown versions of the same pages). Warp's own engineering post, https://www.warp.dev/blog/how-warp-works. kitty's shell integration, https://sw.kovidgoyal.net/kitty/shell-integration/. iTerm2's shell integration, https://iterm2.com/documentation-shell-integration.html. Egmont Koblinger's hyperlink spec for terminals, https://gist.github.com/egmontkob/eb114294efbcd5adb1944c9f3cb5feda.

**The one idea.** Group the screen by run. A command and its output are one block, so you can copy it, share it, filter it, or jump to it. The block is made by the shell telling the terminal when a prompt starts, and when a command starts.

What it made easy:
- Select a whole command's output in one click. Share it as a web link (the block sharing page).
- A colored edge for a failed run, so you see failures without reading.
- A pinned header with the command when the output is long.
- Jump from prompt to prompt (kitty, iTerm2).

What it cost:
- Output with no command has nobody to belong to. Warp admits it cannot tell which process wrote it.
- The shell must cooperate: Warp needs hooks inside the shell.

Their words:
- "A Block groups commands and outputs into one atomic unit." And: "Every command and its output is grouped into a single Block that you can copy, search, filter, bookmark, share, and navigate independently".
- State shows on the edge: "Blocks that quit with a non-zero exit code have a red background and red sidebar."
- Long output keeps its title: "pinned at the top that displays the command the Block corresponds to".
- Why other terminals lack it: "the terminal has no concept of what program is running, or really of anything that’s happening within the shell."
- How it is done: "Using these hooks, we send a custom DCS". Also: "we create a separate grid for each command and output based on the precmd/preexec hooks we receive from the shell."
- Its limit: "Background blocks act like regular blocks, except that they don’t have an associated command." And: "If there are multiple background processes running at the same time, their output may be mixed together."
- kitty and iTerm2 do the same by marking prompts: "jumping to previous prompts in the scrollback, viewing the output of the last command in less". iTerm2 describes its marks: "These are saved locations in history. They make it easy to navigate to previous shell prompts or other locations of interest."
- Links in plain terminals: "It was, however, not possible until now for arbitrary text to point to URLs, just as on webpages."

For a room (my idea): the screen's unit is the run, not the line. The header of a run says who started it, for whom, when, and how it ended, once. The lines under it carry only their text. That removes sender and time from every line, and it says what to do with a notice that has no run: give it a block of its own.

## 12. Structured shells: PowerShell and Nushell

Sources: Jeffrey Snover, the Monad manifesto (the PowerShell design paper), https://www.jsnover.com/Docs/MonadManifesto.pdf. Nushell book, https://www.nushell.sh/book/pipelines.html and https://www.nushell.sh/book/types_of_data.html.

**The one idea.** Programs pass values, not text. The table you see is a drawing of the value, made at the very end.

What it made easy:
- Sort, filter and count by a property name, with no text parsing.
- The same pipeline shown as a table, a list, CSV or HTML by changing only the last step.
- Width-aware display: the same value draws differently on a narrow screen.

What it cost:
- Old programs speak text. The bridge is lossy, and once you render, you cannot go back.
- Every program must agree on the value types.

Their words:
- Snover on the old way: "the tight binding of these operations and the use of unstructured text for integration". The new way: "Instead of piping unstructured text, we pipe .Net objects."
- Drawing is last: "By changing the last CmdLet in the pipeline, this information can be output in XML, CSV, LIST, HTML, EXCEL or any other format."
- The one-way door: "once rendered into text, you lose the ability to operate upon it as a rich reflection-based object".
- Nushell: "Internally, tables are simply lists of records." The final draw is a hook: "the display_output hook configuration defines how the result will be displayed." The default depends on width: "The default hook is if (term size).columns >= 100 { table -e } else { table }".
- What an outside program gets: "A list, range, record or table is rendered by table with colors turned off, so the external command reads the bordered table you would see on screen."

For a room (my idea): the log stores values (a run, a question, a result). The pane draws them, and a person's narrow pane and an agent's text front end draw the same value two ways. A line that says approved by a person at 12:04 is one drawing of a value. Another drawing is a pip beside the run.

## 13. Lines that rewrite themselves, and live regions in scrollback

Sources: ECMA-48, https://ecma-international.org/wp-content/uploads/ECMA-48_5th_edition_june_1991.pdf. Cargo's source for its progress bar, https://github.com/rust-lang/cargo/blob/master/src/util/progress.rs (read from the raw file), and its config page, https://doc.rust-lang.org/cargo/reference/config.html. Docker's pull display, https://github.com/moby/moby/blob/master/client/pkg/jsonmessage/jsonmessage.go (raw file), the Engine API schema, https://docs.docker.com/reference/api/engine/version/v1.45.yaml, and `docker buildx build`, https://docs.docker.com/reference/cli/docker/buildx/build/. Ink, https://github.com/vadimdemedes/ink. Textual, https://textual.textualize.io/blog/2024/04/20/behind-the-curtain-of-inline-terminal-applications/.

**The one idea.** A line that changes is not the same kind of thing as a line that happened. Send a carriage return and erase the line, and you can draw it again. Docker goes further: each progress message has an id, and the display moves the cursor up to that id's line and rewrites only it. Ink and Textual keep a live area at the bottom and let finished lines go above it for good.

What it made easy:
- One line of progress, not a thousand.
- A busy screen that leaves a clean log: Ink's finished tasks stay, the live bar below them moves.
- The same stream shown different ways: tty (rewrite), plain (lines), raw JSON.
- Progress for the OS: cargo can send progress to the terminal for the task bar.

What it cost:
- Piped output turns into noise or gets dropped. Docker skips the bars if the output is not a terminal.
- You must track which lines are still live and how tall the region is. Textual has to clear lines when a frame gets shorter.
- Nothing is left in the scrollback. It is gone when the work is done.

Their words:
- The cursor moves: ECMA-48 carriage return is "moved to the line home position of the same line in the presentation component", and cursor up (CUU) moves "upwards in the presentation component by n line positions".
- Cargo throttles itself: "The progress bar has built-in rate limiting to avoid updating the display". The bar vanishes: "The bar will be removed from the display when the" progress object is dropped. And it reports out: `term.progress.term-integration` is "Report progress to the terminal emulator for display in places like the task bar."
- Docker's schema gives each progress message an `id` and a `progressDetail` with `current` and `total`. Its display code says "Move cursor up N lines" and "Erase entire line" for the cursor and line escape codes. It gives up on narrow screens: progress bars "are suppressed on narrower terminals (< 110 characters)".
- buildx names the modes: "tty: An interactive stream of the output with color and redrawing", "plain: Prints the raw build progress in a plaintext format", "rawjson: Prints the raw build progress as JSON lines". And: "auto (default): Uses the tty mode if the client is a TTY, or plain otherwise".
- Ink: the Static component "permanently renders its output above everything else", for "things that don't change after they're rendered". Gatsby "uses it to display a list of generated pages while still displaying a live progress bar."
- Textual: "The application appears directly under the prompt, rather than occupying the full height of the screen". How: "Textual moves the cursor back to its original starting position so that subsequent frames will overwrite the previous frame." And a shorter frame: "The solution to this problem is to write an escape code that clears lines from the cursor downwards before we write a smaller frame." It "can grow or shrink in size, and still be anchored to the bottom of the terminal."

For a room (my idea): split the pane in two. The log above is settled and never rewritten. A live region at the bottom holds each running thing as one line keyed by its id (as Docker keys its progress lines). When a thing ends, its live line turns into one settled line in the log. A person with a narrow pane or an agent reading text gets the settled lines and one summary, not the animation.

## The five ideas most worth stealing

1. **Output remembers its object, and asking for a kind lights up every one on screen.** (Genera, CLIM.) Why: it removes the need for senders and ids as letters, it makes typing a name unnecessary, and it works for people and agents. Cost: the log must hold objects, not only text. Confidence: high that it fits, medium on how much of it a first version needs.
2. **Any visible text is a handle, and its content picks where it goes.** (Oberon, acme, plumber, Emacs compilation mode.) Why: the pane stops needing menus, and an old line can be run or opened again. Cost: output must look like what it means. Confidence: high.
3. **The unit of the screen is the run, not the line.** (Warp blocks, kitty and iTerm2 marks, Jupyter's parent header, tmux's framed replies, Multics' ready receipt.) Why: sender, time and result are said once per run, so each line can carry only its text. This is the direct fix for the crowded line. Cost: output with no run needs a home. Confidence: high.
4. **A settled log above, a live region below, and one line per running thing, keyed by id.** (Docker progress lines, Ink Static, Textual inline, Jupyter display_id, VT100 scroll region.) Why: status that changes stops being log noise, and the log stays a clean record. Cost: narrow and text-only readers need a fallback. Confidence: medium to high.
5. **Store the value, draw it last, and let the drawing change by reader.** (Snover, Nushell display_output, buildx tty/plain/rawjson, tmux control mode, Jupyter's one feed for many clients.) Why: the same room serves a wide pane, a narrow pane and an agent. Cost: the drawing step becomes a thing you design and test. Confidence: high.

Close behind, and worth a glance: rio's editable draft line (the typed line is a draft until Enter), Multics' defer switch for notices, and Oberon's test that nothing hidden changes what a click does.

## What we could not find on a first-party page

- **A Teletype manual page that says why a prompt exists, or what a typist saw.** The Model 33 manual explains the circuits for half and full duplex. It does not talk about prompts. The only prompt rationale we found is one sentence in the UNIX paper.
- **The Bell Labs hosts.** The UNIX paper and the stream paper were read from the Internet Archive copy of the Bell Labs pages, because the live pages now answer "gone". The text is Ritchie's, but we did not see the live page.
- **GNU's own host.** The screen manual and the Emacs manual pages were read through the Internet Archive for the same reason (no answer from this machine).
- **Multics' ready message design rationale.** We have what the line shows, from the tutorial and the introduction guide (a scan, with some garbled words). We have no page that says why it was designed this way. A Multics technical bulletin on the `general_ready` command was found but its scan text was too garbled to quote.
- **A Symbolics page on the history of presentations.** The Genera 8 manual (a scan) and the CLIM guide define them. Neither tells the story of how they came about.
- **Out-of-order runs as a cost.** The Wolfram page says run order and page order differ. No Wolfram, Jupyter or Observable page we read calls it a cost. The cost line above is my reading.
- **Warp's data on how often blocks go wrong.** We only have their docs' limits section.
- **A first-party page on PowerShell's own display system.** We read the 2002 design paper (written before the product shipped), not the shipped docs.
- **The semantic prompt standard (OSC 133).** The standard's proposal page sits behind a bot check and we did not get past it. We read kitty's and iTerm2's pages, which describe the feature.
- **What Ink and Textual say about scrollback.** Neither page speaks of what the terminal's scrollback keeps. Ink's page says its output goes "above everything else" and stops there.
- **Oberon.** The text command idea is from Wirth's book. We did not find a page by a person who ran a shared Oberon screen.
- **Anything about two actors on one line.** Same as the first file: no maker documents it.

## What this cannot tell us

- **Whether any of it feels right.** These are manuals and papers. We watched no one use them.
- **How much of it survives a room with many senders.** Every system here has one typist at one screen, or a few people on one run. None has several people and several agents in one log. Jupyter comes closest, with many clients on one feed.
- **What was copied from what.** We found no page that says so. The table is my reading of them side by side.
- **Whether they match today's products.** Manuals date. Docker, Cargo and Warp change often, and we read each as of 2026-12-14.
- **Quotes were checked against saved text.** We did not see any page in a browser. For old scans, the text layer decided what we could quote.
