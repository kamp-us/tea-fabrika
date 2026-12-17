---
summary: Where the line a person is typing lives in Unix (the terminal driver, readline, ssh, mosh, VS Code), Erlang's shell and its remote shell, Discord, Phoenix LiveView, Elm and tmux, each claim checked against a primary source on 2026-12-16; read it before a call on a prompt, local echo, completion or a typing sign.
---

# Where the half-typed line lives: what Unix, Erlang, Discord and others do

Checked on 2026-12-16 from primary sources. Each answer says true / partly true / false / on no official page.
"Official page" means a vendor or standards page. "Source code" means the repo file. "Inferred" means I
read between the lines and no page says it.

Erlang source was read at `master` (the 30.0-rc0 tree) and compared with tags `OTP-26.2` and `OTP-27.0`. The
structure in items 7 to 9 is the same in all three. (Checked by search: `group:start(self(), RShell`,
`start_shell({Node,...})`, `edlin:edit_line` and the `erpc:call(Node, edlin_expand, ...)` completion hook all
exist in 26.2 and 27.0.) Line numbers below are for `master`.

Pages I could not open: the Discord support-center pages (HTTP 403 to my fetcher), and the USENIX copy of the
mosh paper (404; I used `https://mosh.org/mosh-paper.pdf` instead).

---

## Unix

### 1. Cooked mode: the kernel holds the line, `read()` waits. TRUE.

In canonical mode the terminal driver collects the line and applies erase and kill itself. A `read()` does not
return until a line is ended.

- Official page (POSIX, 11.1.6 Canonical Mode Input Processing):
  "a read request shall not return until an entire line has been typed or a signal has been received."
  Also: "The ERASE character shall delete the last character in the current line, if there is one."
  https://pubs.opengroup.org/onlinepubs/9799919799/basedefs/V1_chap11.html
- Official page (man7 `termios(3)`): "Input is made available line by line." and "An input line is available when
  one of the line delimiters is typed (NL, EOL, EOL2; or EOF at the start of line)."
  https://man7.org/linux/man-pages/man3/termios.3.html
- Source code (Linux `drivers/tty/n_tty.c`): the reader only sees bytes up to `canon_head` in canonical mode:
  `size_t head = ldata->icanon ? ldata->canon_head : ldata->commit_head;` (function `chars_in_buffer`, line 216).
  `canon_head` moves forward only when a newline arrives: `smp_store_release(&ldata->canon_head, ldata->read_head);`
  (function `n_tty_receive_handle_newline`, line 1240). The function `eraser()` (line 925) does the backspace.
  https://github.com/torvalds/linux/blob/master/drivers/tty/n_tty.c
- Small note: POSIX says "the terminal", not "kernel". That the driver lives in the kernel is how Linux does it
  (n_tty.c above), so "kernel" is right for Linux; POSIX itself does not force it.

### 2. Readline and ZLE switch to non-canonical mode and keep the line in shell memory. TRUE.

- Source code (GNU readline 8.2, `rltty.c`, in `prepare_terminal_settings`): `tiop->c_lflag &= ~(ICANON | ECHO);`
  Tarball: https://ftp.gnu.org/gnu/readline/readline-8.2.tar.gz (file `readline-8.2/rltty.c`, line 513).
- Official page (readline manual) on where the line is held: "rl_line_buffer: This is the line gathered so far."
  and "rl_point: The offset of the current cursor position in `rl_line_buffer`".
  https://tiswww.cwru.edu/php/chet/readline/readline.html
  The same manual says `readline()` "prints a prompt prompt and then reads and returns a single line of text
  from the user." So the caller gets the line only at the end.
- Source code (zsh `Src/Zle/zle_main.c`, function `zsetterm`, line 240):
  `ti.tio.c_lflag &= ~(ICANON | ECHO` (then `FLUSHO`). https://github.com/zsh-users/zsh/blob/master/Src/Zle/zle_main.c
- Official page (zsh ZLE): `BUFFER` holds "The entire contents of the edit buffer." and `CURSOR` is the cursor
  offset in it. https://zsh.sourceforge.io/Doc/Release/Zsh-Line-Editor.html

### 3. bash history: added when the line is accepted, file written at exit. TRUE for the file, PARTLY for "only when accepted".

- Official page (bash manual): "The shell stores each command in the history list prior to parameter and variable
  expansion but after history expansion is performed". And: "When a shell with history enabled exits, Bash copies
  the last $HISTSIZE entries from the history list to the file named by $HISTFILE. If the histappend shell option
  is set ..., Bash appends the entries to the history file, otherwise it overwrites the history file."
  https://www.gnu.org/software/bash/manual/html_node/Bash-History-Facilities.html
- "Only when the line is accepted" is inferred: the manual speaks of "each command", not of half-typed text, so
  a half-typed line is not a command yet. "Unless told otherwise": the manual page for the history builtins has
  `history -a` (append now). The half-typed line itself is never in the list.

### 4. ssh: each key goes to the remote pty, the remote side echoes. PARTLY TRUE (true in practice, but RFC 4254 does not say it).

- Official page (RFC 4254, 6.2): the `pty-req` message carries "encoded terminal modes" (section 8, which lists
  `53 ECHO Enable echoing.`). The RFC does not say who echoes. It also does not say the local terminal goes raw.
  https://www.rfc-editor.org/rfc/rfc4254.html (text version: https://www.rfc-editor.org/rfc/rfc4254.txt)
  (The RFC text has a typo: "The client SHOULD ignore pty requests." It means the server.)
- Source code (OpenSSH `sshtty.c`, `enter_raw_mode`): the client puts its own terminal in raw mode so it sends
  every key unedited and does not echo: `tio.c_lflag &= ~(ISIG | ICANON | ECHO | ECHOE | ECHOK | ECHONL);`
  https://github.com/openssh/openssh-portable/blob/master/sshtty.c
- Inferred: so the remote pty runs the line discipline (and the echo, if the remote program leaves ECHO on).
  No page I read states "the remote side echoes" in one sentence.

### 5. mosh: predicts keystrokes locally. PARTLY TRUE. Details differ from the short version.

What it does: the client guesses the screen effect of each key, checks the guess against the real screen state
the server sends back, and only shows guesses it has reason to trust.

- Which keys: printable keys, backspace, left and right arrows. Official page (mosh.org): "hypothesizing that each
  keystroke will be echoed at the cursor location and that the backspace and left- and right-arrow keys will have
  their traditional effect." https://mosh.org/
- Not shown right away: "But only when a prediction is confirmed by the server are these effects actually shown
  to the user. (In addition, by default predictions are only displayed on high-delay connections or during a network
  'glitch.')" (mosh.org). Source code `terminaloverlay.h`: `SRTT_TRIGGER_HIGH = 30` ms starts showing
  predictions; `GLITCH_THRESHOLD = 250` ms.
  https://github.com/mobile-shell/mosh/blob/master/src/frontend/terminaloverlay.h
- Keys it will not trust: official page (mosh paper, section 3.2): "Some user keystrokes are likely to alter the
  host's echo state from echoing to not, or are otherwise hard to predict, including the up- and down-arrow keys
  and control characters. These cause Mosh to lose confidence and increment the epoch, so that future predictions
  are made in the background again." https://mosh.org/mosh-paper.pdf (USENIX ATC 2012)
- Prediction is grouped in "epochs": "either all of the predictions in an epoch will be correct, or none will."
- Wrong prediction: the guess is thrown away and the whole epoch is killed. Source code `terminaloverlay.cc`,
  `PredictionEngine::cull` calls `kill_epoch( j->tentative_until_epoch, fb )` on `IncorrectOrExpired`.
  https://github.com/mobile-shell/mosh/blob/master/src/frontend/terminaloverlay.cc
  Paper: "Mosh displayed an erroneous prediction, which it fixed within an RTT, for 0.9% of the keystrokes. These
  generally occurred because of word-wrap".
- How it tells right from wrong: the server sends an "echo ack" 50 ms after it hands a key to the program
  ("a server-side timeout of 50 ms"), so the client has no clock of its own.
- Why this matters for us: mosh keeps no line. The line lives in the program on the server (bash). The client only
  paints a guess on top of the screen and can erase it.

### 6. VS Code local echo. PARTLY TRUE. Default threshold is right; the on/off switch default differs from what I expected.

What it does: for remote terminals, VS Code draws the typed characters on the terminal right away, before the
server answers, and rolls them back if the real output differs. It styles them (default `dim`).

- Official page (VS Code docs, "Reducing remote input latency"): "Local echo is a feature that helps mitigate input
  latency on remote windows." "By default, the feature starts running when latency is detected to be above 30 ms".
  "Local echo disables itself dynamically depending on the active program in the terminal."
  https://code.visualstudio.com/docs/terminal/advanced
- Source code (`terminalTypeAheadConfiguration.ts`, on `main` today):
  `localEchoLatencyThreshold`: "Length of network delay, in milliseconds, where local edits will be echoed on the
  terminal without waiting for server acknowledgement. If '0', local echo will always be on, and if '-1' it will be
  disabled." `default: 30`.
  `localEchoEnabled` default is `'off'` (values on / off / auto; `auto` = "Enabled only for remote terminals"),
  with an `experiment: { mode: 'auto' }` tag. So on `main` today the switch is off by default unless an experiment
  turns it on. Older docs say it is on for remote windows. I did not check which release changed this.
  `localEchoExcludePrograms` default: `['vim', 'vi', 'nano', 'tmux']`.
  https://github.com/microsoft/vscode/blob/main/src/vs/workbench/contrib/terminalContrib/typeAhead/common/terminalTypeAheadConfiguration.ts
- Source code `terminalTypeAheadAddon.ts` has `rollback()` on every prediction class (character, backspace,
  newline, cursor move). Same idea as mosh: a guess painted on top, never the real line.
  https://github.com/microsoft/vscode/blob/main/src/vs/workbench/contrib/terminalContrib/typeAhead/browser/terminalTypeAheadAddon.ts

---

## Erlang/OTP

### 7. Who owns what in the Erlang shell. TRUE, with one correction on naming.

- `user_drv` owns the terminal, `group` holds the line being edited (it calls `edlin`), `shell` evaluates.
  The evaluator only gets a line (really, a complete expression) when it is done.
- Source code, `lib/kernel/src/user_drv.erl` header comment: "Any data received from the terminal is sent to the
  current group like this: `{DrvPid :: pid(), {data, UnicodeCharacters :: list()}}`" ... "It serves as the job
  control manager (i.e. what happens when you type ^G)" ... "Starts potential -remsh sessions to other nodes".
  Keys are forwarded in `server(info, {ReadHandle,{data,UTF8Binary}}, ...)`, line 487:
  `State#state.current_group ! {self(), {data,UTF8Binary}}`.
  https://github.com/erlang/otp/blob/master/lib/kernel/src/user_drv.erl
- Source code, `lib/kernel/src/group.erl`: the `xterm` state (the "newshell") keeps the edit state in
  `input_state.cont` and calls `edlin:edit_line(...)` on each batch of keys (`get_line_edlin`, line 836 on).
  It draws by sending requests to `user_drv` (`send_drv_reqs(Drv, Rs)`).
  https://github.com/erlang/otp/blob/master/lib/kernel/src/group.erl
- The reply to the evaluator is sent only when the expression is complete. In `xterm(data, ...)`, line 417:
  `{stop, Result, Rest} -> ... io_reply(Data, Result)`. If the user pressed Enter on an unfinished expression
  (no final dot), the collect function returns "more" (the `_NewState` branch), the group keeps the lines in
  `lines = NewLines`, and nothing is sent to the shell. So the evaluator never sees a half-typed line, and not
  even a whole line that is an incomplete expression.
- Source code, `lib/stdlib/src/shell.erl`, `get_command`, line 429: the shell asks the group leader:
  `Res = io:scan_erl_exprs(group_leader(), Prompt, {1,1}, [text,{reserved_word_fun,ResWordFun}])`
  https://github.com/erlang/otp/blob/master/lib/stdlib/src/shell.erl
- Source code, `edlin.erl` module doc: "The action requests are handled either by modules `group` or the
  `user_drv`."
  https://github.com/erlang/otp/blob/master/lib/stdlib/src/edlin.erl
- Official page (erts, "tty - A Command-Line Interface"): "Completed lines are sent to the shell for
  interpretation." and "A simple history mechanism saves previous lines, which can be edited before sending them
  to the shell." https://www.erlang.org/doc/apps/erts/tty.html
- Official page (STDLIB, "The Erlang I/O Protocol"): the reader is a client that sends
  `{io_request, From, ReplyAs, Request}` and blocks for `{io_reply, ReplyAs, Reply}`; a line is requested with
  `{get_line, Encoding, Prompt}`. The page says nothing about line editing or the group leader.
  https://www.erlang.org/doc/apps/stdlib/io_protocol.html
- Correction to my brief: the module is `group` (a `gen_statem`) and the editing logic is the stdlib module
  `edlin`, a pure function over a continuation that `group` stores. The terminal drawing itself (`prim_tty`) is
  in `user_drv`. Also, before OTP 26 the structure was the same in spirit; the shell was reworked in 26 (multiline,
  completion below the line). I did not find an OTP 26 blog or release note that describes this split. The OTP 26
  highlights post only says "many improvements to the experience of using the Erlang shell":
  https://www.erlang.org/blog/otp-26-highlights/ (I read only a search snippet of it; not opened in full.)

### 8. Remote shell (`erl -remsh`, or `r` in the job menu). PARTLY TRUE. Keystrokes do not cross nodes, but completion text does.

- `user_drv` runs on the local node (the one with your terminal). `group`, and so the line editing and the open
  completion list, also run on the local node. Only the evaluator (`shell` process) runs on the remote node.
- Source code, `user_drv.erl` `init_remote_shell`, line 344: `Group = group:start(self(), RShell, ...)` with
  `RShell = {RemoteNode, M, F, A}`. `group:start` is called inside the local `user_drv` process, so the group is
  local.
- Source code, `group.erl`, line 207:
  `start_shell({Node,Mod,Func,Args}) -> start_shell_mfa(erpc, call, [Node,Mod,Func,Args]);`
  and `start_shell_mfa` first does `group_leader(self(), self())`, so the shell that `erpc:call` starts on the
  remote node gets the local group as its group leader.
- So each key is a message from `user_drv` to `group`, both on the same (local) node. What crosses between nodes
  is: the I/O protocol traffic from the remote shell to the local group (a get_line request; the reply with a
  finished expression; output written by the remote program). Not keystrokes.
- One exception, found in the source: Tab. `group.erl` line 979: `{Found, CompleteChars, Matches} =
  ExpandFun(Before, [])`. For a remote shell, `user_drv.erl` lines 912 to 915 set
  `ExpandFun` to `erpc:call(Node, edlin_expand, expand, [B, Opts])`. So on each Tab the text before the cursor
  (the half-typed line, up to the cursor) goes to the remote node, which looks up its own modules and functions,
  and sends back the matches. The completion list is then drawn and held locally (`put_expand`).
  This is a deliberate design: the half-typed line is local, but the knowledge for completing it is on the remote
  node, so it is asked on demand, per Tab, as a call.
- Official page (erts `erl` command, `-remsh`): "Starts Erlang with a remote shell connected to `Node`." and
  "The connecting node needs to have a proper shell with terminal emulation."
  https://www.erlang.org/doc/apps/erts/erl_cmd.html . The page does not say outright which node edits the line;
  the last sentence points the same way. (Inferred from that page; the source above settles it.)
- Same code shape in `OTP-26.2` and `OTP-27.0` (checked: remote `ExpandFun` via `erpc:call`, `group:start(self(),
  RShell` in `user_drv`). For OTP before 26 on the remote side, `group_opts/1` calls `edlin_expand:expand/1`
  instead of `/2`.
- Your history file in a remsh session is the local node's: `group_history:load()` runs in the local group.

### 9. Is editing state saved anywhere other than history? NO, only history. TRUE.

- I found no code that writes the half-typed line, cursor or completion state to disk. They live in the `group`
  process's state (`input_state.cont`, an edlin continuation). `group.erl` even blanks `line_history` in
  `format_status` (so crash dumps do not print it). The one other place: the "open editor" key writes the
  buffer to a temp file for an external editor (`user_drv`, `editor` record). That is a feature you invoke,
  not saving of state. (Inferred from reading the code; I did not run it.)
- History: off by default. Official page (kernel app): "Specifies whether shell history should be logged to disk
  between usages of `erl` (`enabled`), not logged at all (`disabled`), or a user-specified module will be used to
  log shell history." and "By default logging is disabled." Path: "defaults to the user's cache directory as
  returned by `filename:basedir(user_cache, "erlang-history")`." Size: "By default, the value is set to 512kb".
  https://www.erlang.org/doc/apps/kernel/kernel_app.html
- Source code, `group_history.erl`: `-define(DEFAULT_STATUS, disabled).` (line 33). A line is written when it is
  accepted, not at exit: in `group.erl`, `save_line_buffer/2` (line 1285) calls `group_history:add(Line)` right after
  `{stop, Result, Rest}` (line 429), and `group_history:add` does `disk_log:log(?LOG_NAME, Line)` (line 116).
  History is read once at start by `group_history:load()` (group `init`, line 172).
  https://github.com/erlang/otp/blob/master/lib/kernel/src/group_history.erl
  This is a difference from bash, which writes the file at exit (item 3).

---

## Discord

### 10. Where an unsent message (draft) lives. ON NO OFFICIAL PAGE.

- I found no draft endpoint, field or gateway event in the Discord developer docs (I searched the Channel
  resource, Gateway Events, Application Commands and Receiving-and-Responding pages for "draft": nothing).
  https://docs.discord.com/developers/resources/channel.md and the other three.
- A web search found only user-written posts in the support community (feature requests and bug reports), for
  example "Syncing Drafts" and "Unclearable drafts appearing in quick switcher". The search snippet said drafts
  "are only saved in the local client app". I could not open those pages (HTTP 403), and they are posts by
  users, not official statements. I do not rely on them.
- So: client-only and per-channel are not confirmed or denied by any official page. Do not state them as fact.

### 11. Typing indicator. MOSTLY TRUE. The 10 seconds is on an official page; "renewed" and "stored" are not.

- Official page (Channel resource, "Trigger Typing Indicator"): "Post a typing indicator for the specified
  channel, which expires after 10 seconds. Returns a 204 empty response on success. Fires a Typing Start Gateway
  event." It also says: "Generally bots should **not** use this route."
  https://docs.discord.com/developers/resources/channel (markdown: ...channel.md, section "Trigger Typing Indicator")
  (`https://discord.com/developers/docs/...` redirects here now.)
- Official page (Gateway Events, "Typing Start"): "Sent when a user starts typing in a channel." Fields:
  `channel_id`, `guild_id?`, `user_id`, `timestamp` ("Unix time (in seconds) of when the user started typing"),
  `member?`. https://docs.discord.com/developers/events/gateway-events
- Whether the event is stored: on no official page. The event carries no message id and the docs list no endpoint
  to read past typing events. Inferred: it is a live signal, not a record. Not proven.
- "Unless renewed": the pages only say the indicator "expires after 10 seconds". Renewing by calling again is
  inferred.
- Note: the docs describe the bot-facing route. The normal client's own typing call is not documented.

### 12. Slash command autocomplete. TRUE. Time limit: 3 seconds (inferred from the general rule).

- Official page (Application Commands, "Autocomplete"): "Autocomplete interactions allow your application to
  dynamically return option suggestions to a user as they type." "An autocomplete interaction **can return partial
  data** for option values. Your application will receive partial data for any existing user input, as long as that
  input passes client-side validation." The focused option has `focused: true`.
  https://docs.discord.com/developers/interactions/application-commands
- Official page (Receiving and Responding): the interaction type is `APPLICATION_COMMAND_AUTOCOMPLETE` (4); the
  reply type is `APPLICATION_COMMAND_AUTOCOMPLETE_RESULT` (8); "autocomplete choices (max of 25 choices)".
  https://docs.discord.com/developers/interactions/receiving-and-responding
- Time limit, same page: "you **must send an initial response within 3 seconds of receiving the event**. If
  the 3 second deadline is exceeded, the token will be invalidated." That note is written for interactions in
  general. The autocomplete result is the initial response, so I infer 3 seconds applies. Not stated for autocomplete
  alone.
- Yes: a half-typed value reaches the app's server without being a submitted command. The docs warn "This
  validation is **client-side only**", so the app must not trust it.

### 13. `@` mention completion in the message box. OPCODE 8 TRUE; CLIENT BEHAVIOR ON NO OFFICIAL PAGE.

- Official page (Gateway Events, "Request Guild Members"): the field `query?` is "string that username starts with,
  or an empty string to return all members". "Requesting a prefix (`query` parameter) will return a maximum of 100
  members". "If a client wishes to receive additional members, they need to explicitly request them via this
  operation." The server answers with Guild Members Chunk events (up to 1000 members per chunk).
  https://docs.discord.com/developers/events/gateway-events
- The pages are written for bots and for the gateway in general. No official page says that the desktop client
  computes `@` suggestions from members it already holds and then asks with opcode 8. I will not claim that.

---

## Others who made the same call

### 14. Phoenix LiveView forms. TRUE.

- The browser JavaScript owns the value of the input that has focus. Official page (hexdocs, form bindings,
  "JavaScript client specifics"): "The JavaScript client is always the source of truth for current input values.
  For any given input with focus, LiveView will never overwrite the input's current value, even if it deviates
  from the server's rendered updates." (`phx-patch-focused` opts out.)
  https://phoenix-live-view.hexdocs.pm/form-bindings.html
- The server gets values on change: "To handle form changes and submissions, use the phx-change and phx-submit
  events." (same page). `phx-debounce` is on the bindings page: "All events can be rate-limited on the client by
  using the phx-debounce and phx-throttle bindings". https://phoenix-live-view.hexdocs.pm/bindings.html
- The page also says the input does not freeze while the event is in flight: "the phx-change input does not
  concern itself with disabling input editing while an event to the server is in flight."
- Server state is in the LiveView process memory (not persisted). Evidence: "all forms marked with phx-change and
  having id attribute will recover input values automatically after the user has reconnected or the LiveView has
  remounded after a crash. This is achieved by the client triggering the same phx-change to the server as soon as
  the mount has been completed." That is, after a crash, the client re-sends the values, because the server lost
  them. (Same form-bindings page.) "Held in server memory and not persisted" is inferred from this.
- Why this is relevant to us: the same people who built a server-process-first framework let the client own the
  focused, half-typed value, and re-seed the server on reconnect.

### 15. Elm. TRUE.

- Official page (Elm guide, text fields): the view is
  `input [ placeholder "Text to reverse", value model.content, onInput Change ] []` and the guide says: "We know
  we have to keep track of whatever the user has typed into the text field." and "The record stores the user input
  in the `content` field."
  https://guide.elm-lang.org/architecture/text_fields.html
- `onInput` fires a message on each input event (each change of the text), so the model gets the text every
  keystroke. The page does not use the word "keystroke"; that is my reading of `onInput`.
- Note: in Elm the browser is the only place anything runs, so the model and the field are in the same process.
  It does not answer a server-versus-client question. It is the "model owns the text, the field is a view of it"
  pattern.

### 16. tmux, two clients on one pane. TRUE.

- Official page (tmux man page): "Each session has one or more windows linked to it. A window occupies the entire
  screen and may be split into rectangular panes, each of which is a separate pseudo terminal". "Any number of tmux
  instances may connect to the same session". "The tmux server manages clients, sessions, windows and panes."
  https://github.com/tmux/tmux/blob/master/tmux.1 (also https://man7.org/linux/man-pages/man1/tmux.1.html)
- Source code (`input-keys.c`, `input_key_pane`): a key becomes bytes written into the pane's pty:
  `return (input_key(wp->screen, wp->event, key));` and `bufferevent_write(bev, data, size);`.
  https://github.com/tmux/tmux/blob/master/input-keys.c
- So the half-typed line lives in the program inside the pane (bash, with readline, or whatever the pty's other end
  runs). tmux holds no line. Both clients see the same line because they see the same pane screen.
  "The line lives in the program" is inferred from the two quotes above; the man page does not say it in those
  words. One real wrinkle: with two clients on one pane, both clients' keys are written into the same pty, so
  they mix into one line. (Inferred from the source; I did not test it.)

---

## What the three have in common

- Unix: the half-typed line sits in the process or the driver nearest the keyboard (kernel driver in cooked mode,
  readline or ZLE in the shell). The part that runs your command (`execve`, the program) only sees it after Enter.
  Even mosh and VS Code only paint a guess on top; they never own the line.
- Erlang: the line sits in `group` (edit state from `edlin`), on the node with your terminal. `user_drv` owns the
  terminal and forwards keys; `shell` asks for a line over the I/O protocol and gets a complete expression only.
  With `-remsh`, keys do not cross nodes. Only Tab sends the text before the cursor, as a call, so the remote node
  can answer the completion.
- Discord: no official page says where the draft lives. What the public docs show is that the server sees only
  signals about typing (typing indicator, autocomplete queries for slash commands), never the draft itself, and
  that an app can ask for a partial value only through autocomplete, which is a query with a short deadline.
- Common shape: one part holds the half-typed line and cursor and draws feedback; the part that acts on a
  finished line gets only the finished line. Anything the far side needs earlier (completion, typing signal) is a
  separate, small, disposable request, not a copy of the line.
- Where it does leak: Tab in Erlang remsh and slash autocomplete in Discord both send the partial text out, but as
  a question to be answered and forgotten, not as saved input.
- Limits of what I checked: Discord's real client is closed, so items 10 and 13 are open. mosh and VS Code
  predictions are display only. I did not run any of the code.
