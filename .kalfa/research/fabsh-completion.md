---
summary: How fish, zsh, bash with readline, nushell and PSReadLine, Vim and Neovim (with blink.cmp and nvim-cmp), tmux, Emacs (icomplete, vertico, completion preview), irssi and WeeChat, Discord, VS Code, Warp, and the tools that declare their own completions (fish complete, cobra, clap, Fig and Amazon Q, carapace, MCP) help a person complete what they type; plus the ARIA combobox pattern, the WCAG criteria it touches, a phone keyboard and Excel; for each, the key, what shows where, accept, dismiss, one or many, and where candidates come from; what carries over to fabsh (typed flags, live names, shared room, one row, a model as caller), where the makers clash, and what we could not check.
---

# How the makers help a person complete what they type

Question: fabsh is the shell of a shared room where people and AI agents type lines. A line calls a program with typed flags (`land --ticket 7 --builder forge --reviewer scout as t7`), addresses a running process by name (`@t7 fix --notes "do what the review asked"`), or talks to the room (a line that starts with `#`). fabsh has six words of its own: `ps`, `summon`, `stop`, `kill`, `help` and `exit`. Its screen is an old-school terminal: one fixed-width font, a prompt at the bottom, and one row above the prompt for what waits on the person. How do the makers help a person complete what they type, and what should fabsh take from them?

Read this before you write the rules for Tab, ghost text, the candidate row, `help`, or what a model gets when it asks "what can I type here". It sits beside `.kalfa/research/fabsh-repl-makers.md` (on the branch `research/fabsh-repl-makers`), which already covers REPLs over live systems. That file has a few lines on completion (Emacs `M-x`, the Genera command processor, CLIM objects that become "sensitive" while a command waits for an argument). This file does not redo them. It reads the tools that spent their effort on completion.

Method: one agent read first-party pages on 2026-12-15: manuals, man pages, help files, option references, protocol specs, the makers' own repositories and one source file where the docs were thin (tmux's `prompt.c`). It saved each page as text with a script and checked every quote below against that saved copy with a second script. No second agent re-read the pages, so this file has had one reader. A few pages did not load. They are listed in the last section.

Words:
- A "candidate" is one thing the tool offers to fill in.
- "Ghost text" is a faint guess shown after the cursor that you accept with a key. It is the common name for fish's autosuggestion, PSReadLine's inline prediction and the like.
- A "menu" or "list" is the set of candidates shown together. fish calls it the "pager". Vim and others call it a "popup menu".
- The "common start" is the longest beginning that every candidate shares.
- A "completion spec" is data that tells a tool how to complete one program: its flags, their types, where values come from.
- A "caller" is whatever sends the line: a person at the prompt or an agent.
- "Start of a name" means its first letters. The word "prefix" is not used for that here, because fabsh's keys page already uses "prefix key" for `ctrl+b`.

**Headline.** The makers agree on one plain way. A faint guess sits after the cursor and one key takes it. A second key asks for a list. That key first fills in what is sure, the common start, and only then shows or cycles the candidates. One key backs out to exactly what you typed. The words come from the program, asked while you type, with the line so far. Nothing here runs a line for you; accepting and running are two keys. Where the makers split, the split is over three things: whether the list opens unasked, whether Tab takes the first candidate or only the common start, and how much room a description gets.

Three findings change a fabsh design most:
1. **One row holds words, not descriptions.** Every maker that shows candidates in one row (Vim's `wildmenu`, tmux's prompt, Emacs's icomplete, WeeChat's completion bar) shows the words alone, clips to the width, and relies on typing more to narrow. Every maker that shows a description has a column, a popup or a printed block. tmux, icomplete and WeeChat do not use a row above the prompt; they draw after the cursor or in a bar. Vim draws over the status line. So the row for what waits on the person is in competition, and descriptions need a second place. One maker found a use for a single row that is not a list: nushell's status line, which is one row under the line that shows the signature of the command under the cursor, and which "reuses that parse" it already runs to color the line. [nu-line-editor] That is a description of the slot you are in, not of each candidate.
2. **Completion is one query, and a model needs the same query.** Cobra, clap, Fig, carapace, fish, bash and Vim each had to invent a way for a program to say what completes, because the shell cannot read a program's arguments. fabsh can read them: the flags are a declared schema. The pattern that fits is one function from (line so far, cursor) to candidates, used by Tab, by ghost text and by `help`. Three tools already expose it as a plain call a script or model can use: cobra's hidden `__complete` command, Neovim's `getcompletion()` and MCP's `completion/complete`.
3. **A name completes loosely and submits exactly.** Discord says its autocomplete choices do not confine the user. irssi warns that completing on Enter "will eventually bite you." [irssi-settings] Excel enters one guess for an ambiguous name and leaves you to check it. fabsh already refuses a name unless it matches exactly. So completion is the one place where a prefix is allowed, it must insert the exact name, and it must not decide for the person at submit. MCP adds a duty: "Prevent completion-based information disclosure" [mcp-completion]

## 1. What the makers agree on

Before any lean of ours. Each point names who shows it and gives one checked quote.

1. **A suggestion is not a command.** Accept and run are two different keys. fish: "If the autosuggestion is not what you want, ignore it: it won't execute unless you accept it." [fish-interactive] PSReadLine: "After accepting the suggestion, you can edit the command line before hitting Enter to run the command." [psreadline-predictors] VS Code makes running on Enter an opt-in: "optionally run the command when Enter is used (not Tab)." [vscode-terminal] The makers that break this rule warn about it (see point 10).
2. **There are two jobs, done by two different things.** A quiet guess is shown after the cursor with no key pressed. A list is asked for. The guess: fish, zsh-autosuggestions, nushell, PSReadLine, Warp, VS Code, Emacs's completion preview, blink.cmp's ghost text and the iPhone keyboard. The list: every maker here. nushell's docs say how they meet: the line editor takes "Accept a history hint, otherwise move right in an open menu, otherwise move one character right". [nu-line-editor]
3. **The guess is accepted whole with one key, in part with a word key.** fish: "To accept the autosuggestion (replacing the command line contents), press right (→) or ctrl-f. To accept the first suggested word, press alt-right (→) or alt-f." [fish-interactive] zsh-autosuggestions: "If you invoke the `forward-word` widget, it will partially accept the suggestion up to the point that the cursor moves to." [zsh-autosuggestions] nushell: Ctrl+→ takes one word. [nu-line-editor] PSReadLine: "Accept the next word of the inline or selected suggestion" (unbound by default). [psreadline-functions] Warp: "There are several ways to accept autosuggestions, either completely or partially:" [warp-autosuggestions] VS Code: "To accept only part of a suggestion:" then Ctrl+Right takes the next word. [vscode-inline]
4. **The first press of the list key does what is sure. Pressing again shows or steps.** fish: "If it finds exactly one possibility, it inserts it. If it finds more, it inserts the longest unambiguous part and then opens a menu (the “pager”) that you can navigate to find what you're looking for." [fish-interactive] Emacs: "Complete the text in the minibuffer as much as possible; if unable to complete, display a list of possible completions." [emacs-completion-commands] PSReadLine: "If there are multiple possible completions, the longest unambiguous prefix is used for completion." [psreadline-functions] zsh: "Automatically use menu completion after the second consecutive request for completion, for example by pressing the tab key repeatedly." [zsh-options] readline: whether the list shows at once or on a second press is a switch, "listed immediately instead of ringing the bell." [bash-readline-vars] WeeChat: "Complete command or nick (Tab again: find next completion)." [weechat-user]
5. **One candidate is put in whole. Many candidates are shown.** Neovim: "The menu is only shown when there is more than one match." [nvim-options] Vim's `wildmode`: "If only one match exists, it is completed fully" [vim-options]. nushell: with a menu open, Complete "accepts the suggestion if it's the only one." [nu-line-editor] tmux's code adds a space after a single match, so the next word can start at once (see tmux below).
6. **Once a list is open, typing narrows it.** Emacs icomplete: "typing in the minibuffer continuously displays a list of possible completions that match the string you have typed." [emacs-icomplete] zsh's interactive mode: "after each character completion is tried again and the list changes to contain only the new matches" [zsh-complist]. The ARIA pattern: "typing input serves to filter suggestions presented in the popup." [apg-combobox] fish's pager has a search box: "Pressing ctrl-s (the pager-toggle-search binding - / in vi mode) opens up a search menu that you can use to filter the list." [fish-interactive]
7. **One key goes back to exactly what you typed.** Vim: "CTRL-E - end completion, go back to what was there before selecting a match." [vim-options] fish: "escape and ctrl-g cancel the current operation. Immediately after an unambiguous completion this undoes it." [fish-interactive] zsh: "send-break leaves menu selection and restores the previous contents of the command line" [zsh-complist]. ARIA: "Escape: Dismisses the popup if it is visible." [apg-combobox] The iPhone keyboard keeps your own word in the strip: "Reject the suggestions: Tap your original word (shown as the option in quotation marks), or just continue to type." [apple-predictive]
8. **The candidates come from the program, asked now, with the line so far.** bash: a compspec function "must put the possible completions in the COMPREPLY array variable, one per array element." [bash-progcomp] fish: `complete -c myprog -l output -a '(myprog list-outputs)'` runs the program's own command at Tab time. [fish-completions] cobra: "Cobra will call your registered function after having parsed all flags and arguments provided in the command-line." [cobra] Vim's `customlist` function gets `ArgLead`, `CmdLine` and `CursorPos`. [vim-map] MCP sends "already-resolved argument names to their values." [mcp-completion] Discord sends "options the user has already filled" with the one being typed marked `focused: true`. [discord-commands]
9. **A description sits beside a candidate when there is room.** fish: "Add a description for this completion, to be shown in the completion pager." [fish-complete] zsh: "This function associates completions with descriptions." [zsh-compsys] nushell: "description - text shown beside the value in the menu." [nu-custom-completions] PSReadLine: "When displaying possible completions, tooltips are shown in the list of completions." [psreadline-option] Emacs: the annotation "is displayed after the completion string". [elisp-programmed] Vertico: "Annotations are displayed next to the candidates". [vertico] With one row, the descriptions go: Vim's `customlist` takes an `info` and a `menu` text per candidate, but only for a popup; without it the row shows the word. [vim-map]
10. **A new name has no candidates, and what you typed stays valid.** Vertico: "Non-existing candidates can be submitted with M-RET or by moving the point to the prompt." [vertico] Excel: "At any time that you are using Formula AutoComplete, you can type what you want to finish the formula." [excel-ac] ARIA: "The character string the user has typed will become the value of the combobox unless the user selects a value in the popup." [apg-combobox] Cobra's Active Help prints a hint when the list is empty: "$ helm repo add [tab]" shows "You must choose a name for the repo you are adding." [cobra-active-help]
11. **Auto-fixing at submit is a known trap.** irssi's `completion_auto` expands a half-typed nick when you press Enter, and its own page says "This will eventually bite you." [irssi-settings] Excel's cube-name entry guesses between two members: "If an MDX text string is ambiguous, then a unique member name is still entered but you must decide if the correct one was entered." [excel-ac]

## 2. The kinds of completion

"Unasked" means the thing shows with no key pressed. Where a cell says "not found", the pages I read did not say.

| Kind | What it is | Who does it | Asked with, or unasked | Candidates come from |
|---|---|---|---|---|
| Ghost text from history | One faint guess after the cursor | fish, zsh-autosuggestions, nushell, PSReadLine InlineView, Warp, VS Code inline suggestions, Emacs completion preview, iPhone | Unasked. Take it with Right, End, Ctrl-F, Tab or Space (differs) | Your own history first; then completions (zsh-autosuggestions, fish); nushell prefers "the most recent such command that you ran in the current directory" [nu-line-editor] |
| A menu of candidates | Many shown together | every maker here | Tab, Ctrl-Space or Ctrl-N, or unasked after you type (VS Code terminal, blink.cmp, Neovim `autocomplete`, Vim's cmdline autocompletion) | The program or a spec; a built-in kind (files, commands, options) |
| Cycling in place | Each press puts the next candidate in the line | Vim `wildmode=full`, readline `menu-complete`, zsh `MENU_COMPLETE`, PSReadLine Tab, WeeChat, irssi | Tab again, Shift-Tab back | The same list; the line itself is the display |
| Narrowing as you type | The list shrinks as you add letters | Emacs icomplete and Vertico, zsh interactive mode, nushell menu, VS Code, ARIA combobox, fish pager search | Typing | The same list, filtered. Match style differs: prefix (bash, fish), flex or fuzzy (Emacs, Vim `fuzzy`, Warp, Fig) |
| Descriptions beside candidates | A short line of text per candidate | fish pager, zsh `_describe`, nushell, cobra, Fig, PSReadLine tooltips, Vertico, VS Code docs panel, Vim popup `menu` and `info` | With the list | A field the program fills in (`description`, `help`, `annotation`) |
| Knows the program's arguments | Candidates depend on the flag or position under the cursor | fish `complete -c`, bash compspec, zsh `_arguments`, cobra, clap, Fig, carapace, Vim `-complete=customlist`, WeeChat templates, Discord option types, Excel argument ScreenTips | Same as the list | The program's declaration, or the program itself called at Tab time |
| Names of live things | The names are in a running system | irssi and WeeChat nicks, Excel defined names, Discord mentions, tmux's `choose-tree`, Vim buffer names, cobra `helm status [tab]` listing releases | Tab, or `@` first (Discord roles and apps) | Something that changes: who spoke last, what exists now |

## 3. One section per maker

Each section answers the same six things: what asks for it, what it shows and where, how you accept all or part, how you dismiss it, one or many, and where candidates come from. If the pages did not say, the line says "not found". A quote is followed by the tag of the page it was checked against. The tags are spelled out as links at the end.

### fish

- **Asks.** Ghost text with no key. Tab for the list: "When you type tab, fish tries to guess the rest of the word under the cursor." [fish-interactive]
- **Shows.** Ghost text: "a suggestion offered after the cursor, in a muted gray color". [fish-interactive] The list: "fish will sometimes present a list of choices in a table, called the pager." [fish-interactive] It has colors for the description: `fish_pager_color_description` is "the completion description". [fish-interactive]
- **Accepts.** Whole: right, or ctrl-f. One word: alt-right. "ctrl-left (←) and ctrl-right (→) move the cursor left or right by one token. These accept one token of the autosuggestion - the part they'd move over." [fish-interactive] In the pager: "The pager can be navigated with the arrow keys, pageup / pagedown, tab or shift-tab." [fish-interactive]
- **Dismisses.** "escape and ctrl-g cancel the current operation. Immediately after an unambiguous completion this undoes it." [fish-interactive] A wrong guess can be unlearned: "shift-delete removes the current history item or autosuggestion from the command history." [fish-interactive]
- **One or many.** One: inserted. Many: the common start goes in, then the pager opens (quoted in section 1).
- **Reads the line as typed.** "fish interprets the command line as it is typed and uses syntax highlighting to provide feedback." [fish-interactive] Errors are marked red by default. I did not check whether the highlighter and the completer share one parse.
- **Comes from.** Ghost text: "based on command history, completions, and valid file paths". [fish-interactive] Tab: general completions plus scripts per program, "Completion scripts are loaded on demand, like functions are." [fish-interactive] The docs I read are the 4.9.3 set, which the page labels as an old version. [fish-completions]

### zsh

- **Asks.** Tab. Whether the list or the menu comes first is a set of switches. `AUTO_LIST`: "Automatically list choices on an ambiguous completion." [zsh-options] `MENU_COMPLETE`, for cycling: "On an ambiguous completion, instead of listing possibilities or beeping, insert the first match immediately." [zsh-options]
- **Shows.** A list under the line. With the `zsh/complist` module there is menu selection: "If the value contains the string ‘select’, menu selection will be started unconditionally." [zsh-compsys] A group label shows above the matches if you set a format: "The descr is taken as a string to display above the matches if the format style for the descriptions tag is set." [zsh-compsys]
- **Accepts.** In menu selection, "accept-line, accept-search accept the current match and leave menu selection (but do not cause the command line to be accepted)". [zsh-complist] Note the second half: Enter does not run the line.
- **Dismisses.** "send-break leaves menu selection and restores the previous contents of the command line". [zsh-complist]
- **One or many.** Not found for one. For many: the list, then the menu after a second request (above). Interactive mode narrows by typing (section 1).
- **Comes from.** Completion functions per command; `_describe` takes `completion:description` pairs. [zsh-compsys] The zsh-autosuggestions plugin adds ghost text: "It suggests commands as you type based on history and completions." [zsh-autosuggestions] Its strategies "are tried successively until a suggestion is found". [zsh-autosuggestions]

### bash and readline

- **Asks.** Tab: "Attempt to perform completion on the text before point." [bash-readline-cmds] `M-?` lists: "List the possible completions of the text before point." [bash-readline-cmds] `menu-complete` is "intended to be bound to TAB, but is unbound by default." [bash-readline-cmds]
- **Shows.** The list is printed as text into the terminal under the line, in columns: "Readline sets the number of columns used for display to the value of completion-display-width, the value of the environment variable COLUMNS, or the screen width, in that order." [bash-readline-cmds] A long list asks first: "Readline asks whether or not the user wishes to view them". [bash-readline-vars]
- **Accepts.** Not found for the printed list; you keep typing. `menu-complete`: "Repeatedly executing menu-complete steps through the list of possible completions, inserting each match in turn." [bash-readline-cmds]
- **Dismisses.** For cycling: "At the end of the list of completions, menu-complete rings the bell (subject to the setting of bell-style) and restores the original text." [bash-readline-cmds] The printed list has nothing to dismiss; it is in the scrollback.
- **One or many.** What a second Tab does is the library's rule about a key "called twice in succession": `rl_completion_mode` returns the right action "depending on whether cfunc was called twice in succession and the values of the show-all-if-ambiguous and show-all-if-unmodified variables." [readline-tech] So by default the first Tab on an ambiguous word rings the bell and the second lists. The manual does not say in one sentence what the first Tab inserts.
- **Comes from.** A "compspec" per command: "If a compspec has been defined for that command, the compspec is used to generate the list of possible completions for the word." [bash-progcomp] Without one, "it falls back to filename completion." [bash-readline-cmds]
- **A model-shaped door.** `export-completions` writes the candidates to a stream: "the number of matches N; the word being completed;" then each match on its own line. [bash-readline-cmds] It is a machine form, in the manual's own list of commands.

### nushell (Reedline)

- **Asks.** Hints with no key. Tab: "Open the completion menu, otherwise select the next item, otherwise complete" [nu-line-editor]. Ctrl+Space opens a second, IDE-style menu. [nu-line-editor] F1 opens a help menu that searches command names and descriptions. [nu-line-editor]
- **Shows.** Hint: "Reedline shows a hint in a dimmed color". [nu-line-editor] "show_hints defaults to true, but hints also need color." [nu-line-editor] The menu replaces the prompt marker: a menu has a marker, "the text shown in place of the prompt indicator while the menu is open". [nu-line-editor]
- **Accepts.** Hint: → or End takes it all, Ctrl+→ one word. Menu: "Accept selection" on Enter, Tab for the next item. [nu-line-editor]
- **Dismisses.** Esc: "Close an open menu and clear the selection". [nu-line-editor]
- **One or many.** "accepts the suggestion if it's the only one. Otherwise, with completions.partial on, fills in the text the suggestions share." [nu-line-editor] Typing past the last match: "It shows NO RECORDS FOUND and fills again as soon as the text matches something." [nu-line-editor]
- **Comes from.** A completer command or a list on the parameter: "A list of values, such as string@[up down left right]." and "use a completer command when you want descriptions or styles". [nu-custom-completions] An external completer for programs outside nushell, such as carapace. [nu-custom-completions] A completer can match on the description too: "The inserted completion is still the suggestion's value." [nu-custom-completions] That is the live-names trick: type a display name, insert the id.
- **Hints and place.** "Nushell prefers the most recent such command that you ran in the current directory". [nu-line-editor]
- **A status line, the closest thing to our one row.** "Nushell already parses the line on every keystroke to highlight it, and the status line reuses that parse." [nu-line-editor] It is below the line, and it shows the signature of the command under the cursor with the parameter you are typing in bold and underlined. [nu-line-editor] "The status line never takes more than one row." [nu-line-editor] When the line has an error it shows the first one instead. Two details matter for fabsh. An error waits until it is not about the word you are still typing: "An unfinished line, such as one with an open {, shows no error." [nu-line-editor] And a parse that does not know a name shows it as unknown: "The parse behind the highlighting doesn't load the module, so the names it imports would look unknown." [nu-line-editor] A live name that the parse was not given would look the same.

### PowerShell with PSReadLine

- **Asks.** Predictions with no key (the default view needs a terminal that takes escape codes): "The latest version, PSReadLine 2.2.6, enables predictions by default." [psreadline-predictors] Tab: in the Windows key set Tab is `TabCompleteNext`, "Attempt to complete the text surrounding the cursor with the next available completion." [psreadline-functions] `MenuComplete` is on Ctrl+Space. [psreadline-functions]
- **Shows.** Two views: "The previous image shows the default InlineView of the suggestion." and "PSReadLine also offers a ListView presentation of the suggestions." [psreadline-predictors] "List view also shows the source of the prediction." [psreadline-predictors] F2 switches: "You can switch between InlineView and ListView by pressing the F2 key." [psreadline-predictors]
- **Accepts.** "Pressing RightArrow key accepts an inline suggestion." [psreadline-predictors] A word: "AcceptNextSuggestionWord" (unbound). [psreadline-functions] In the list, "users can select using UpArrow and DownArrow". [psreadline-option]
- **Dismisses.** Not found for predictions in the pages I read.
- **One or many.** `Complete`: "If trying to complete the longest unambiguous completion, a list of possible completions is displayed." [psreadline-functions]
- **Comes from.** "Suggestions can come from the user's history and other domain-specific plugins." [psreadline-predictors] Plugins need PowerShell 7.2 or higher.
- **Color.** "By default, predictions appear in light grey text on the same line the user is typing. To support accessibility needs, you can customize the prediction color." [psreadline-predictors]

### Vim

- **Asks.** Command line: Tab, or the key set in `wildchar`: "Character you have to type to start wildcard expansion in the command-line, as specified with 'wildmode'." [vim-options] Unasked, if you turn it on: "automatically showing a popup menu of suggestions as you type, whether searching (/ or ?) or entering commands (:)." [vim-cmdline] Insert mode: Ctrl-N, Ctrl-P, or Ctrl-X then a letter for each source (lines, file names, tags, the cmdline, user functions, spelling). [vim-insert]
- **Shows.** The command-line list is a row: "Otherwise they are displayed just above the command line, with the first match highlighted (overwriting the status line, if there is one)." [vim-options] Too many for the row: "If there are more matches than can fit in the line, a ">" is shown on the right and/or a "<" is shown on the left." [vim-options] With `wildoptions=pum` the same matches go in a popup menu. Insert mode: "By default, the possible completions are showed in a menu and the first completion is inserted into the text." [vim-insert]
- **Accepts.** Tab cycles: "When typed again and there were multiple matches, the next match is inserted. After the last match, the first is used again (wrap around)." [vim-cmdline] Accept and stop: "CTRL-Y - accept the currently selected match and stop completion." [vim-options] Part: Ctrl-L: "A match is done on the pattern in front of the cursor. If there is one match, it is inserted in place of the pattern. If there are multiple matches the longest common part is inserted in place of the pattern." [vim-cmdline] In the insert popup, "CTRL-L Add one character from the current match, may reduce the number of matches." [vim-insert]
- **Dismisses.** "CTRL-E - end completion, go back to what was there before selecting a match." [vim-options] "you can use <S-Tab> or CTRL-P to go straight back to what you typed." [vim-cmdline]
- **One or many.** The `wildmode` string says it per press: "This option is a comma-separated list of up to four parts, corresponding to the first, second, third, and fourth presses of 'wildchar'." [vim-options] Examples in the page: "longest,list" gives "First press: longest common substring" and "Second press: list all matches". [vim-options] One match: "If only one match exists, it is completed fully". [vim-options]
- **Comes from.** By kind: "Command names: At the start of the command-line." and options, file names, tags, mappings, variable names. [vim-cmdline] A user command names a function: `-complete=customlist,{func}`, called as `{func}(ArgLead, CmdLine, CursorPos)`. [vim-map] Each item may be a string or a Dictionary with `word`, `abbr`, `kind`, `menu` ("extra text shown after the match in the popup menu") and `info` ("long description shown in the info popup"). [vim-map] The page says items that are not a string or a Dictionary, and Dictionary items with no `word` key, are ignored. The program does its own filtering for `customlist`. [vim-map]
- **Version.** Vim help 9.2, last change 2026 Nov 15. [vim-cmdline]

### Neovim

What it adds to Vim, from its own docs.
- **Popup is the default.** The `wildoptions` default is "pum,tagfile", so command-line matches use the popup, and its diff page lists the `pum` flag as the way to get a popup menu for wildmode completion. [nvim-vim-diff]
- **Insert mode `autocomplete`.** "When on, Vim shows a completion menu as you type, similar to using i_CTRL-N, but triggered automatically." [nvim-options] A delay and a time limit tune it: "Delay in milliseconds before the autocomplete menu appears after typing." [nvim-options] "A decaying timeout keeps Vim responsive." [nvim-insert]
- **One candidate.** `completeopt` has `menu` ("The menu is only shown when there is more than one match.") and `menuone` ("Use the popup menu also when there is only one match. Useful when there is additional information about the match, e.g., what file it comes from."). [nvim-options]
- **Common start inserted unasked.** With `longest` and autocomplete on, "the longest common prefix of the matches is inserted after the cursor" and highlighted, and "Press CTRL-Y to accept." [nvim-options]
- **Ghost text built in.** Neovim 0.12 supports the language server's inline completion: "Unlike regular completion, this is typically presented as overlay text instead of a menu of completion candidates." [nvim-lsp] Its news says "Support for textDocument/inlineCompletion". [nvim-news-012]
- **A machine call.** "Return a list of command-line completion matches." is `getcompletion({pat}, {type})`, with types such as `buffer`, `cmdline` and `command`. [nvim-vimfn]
- **Outside UIs.** Not checked in this pass (the UI protocol page returned a stub).

### blink.cmp and nvim-cmp

blink.cmp is the plugin read in depth. nvim-cmp is a comparison.
- **Asks.** Unasked: "Updates on every keystroke (0.5-4ms async, single core)". [blink-readme] Ctrl-Space opens it by hand. [blink-keymap] In the command line it is not unasked: "Menu will not show automatically (cmdline.completion.menu.auto_show = false)" and "Pressing <Tab> will show the completion menu and insert the first item". [blink-cmdline]
- **Shows.** A menu, and optionally ghost text: "Ghost text shows a preview of the currently selected item as virtual text inline." [blink-completion] The page suggests both at once or either alone: "You may want to try setting completion.menu.auto_show = false and enabling ghost text, or you may use both in parallel." [blink-completion]
- **Accepts.** Default keys: `<C-y>` is `select_and_accept` and `<Tab>` is `snippet_forward`, so Tab does not accept a candidate in the default preset. [blink-keymap] A "super-tab" preset exists. [blink-keymap] nvim-cmp: `cmp.mapping.confirm({ select = true })` in its example config, and the comment goes on: "Accept currently selected item. Set `select` to `false` to only confirm explicitly selected items." [nvim-cmp-readme]
- **Dismisses.** `<C-e>` is `hide`. [blink-keymap] In the command line, "<C-e> cancels the completion". [blink-cmdline]
- **One or many.** `show_and_insert_or_accept_single` is blink's own command for the command line: one candidate is accepted, many are shown. [blink-cmdline]
- **Comes from.** Sources with one interface: "Blink provides a sources interface, modelled after LSPs, for getting completion items, trigger characters, documentation and signature help." [blink-sources] "The lsp, path, snippets, buffer, and omni sources are built-in." [blink-sources] Each source has a time limit, `timeout_ms = 2000 -- How long to wait for the provider to return before showing completions and treating it as asynchronous`, and a fallback: "If this provider returns 0 items, it will fallback to these providers." [blink-sources] "By default, the buffer source will only show when the LSP source is disabled or returns no items." [blink-sources]
- **nvim-cmp warns about its own keys.** "Please manage key-mapping by yourself." and the preset "can be changed without announcement". [nvim-cmp-readme] Its ghost text is marked experimental: "this feature conflict with copilot.vim's preview." [nvim-cmp-doc]
- **Version.** The blink docs read are v1.10.2; the README says v2 is "under active development with many breaking changes." [blink-readme]

### tmux

The one maker that draws a list in a plain terminal row. Read from the man page and from `prompt.c` on master (revision dated 2026-12-09), in the 3.9 change list.
- **Asks.** Tab in the command prompt: "Look for completions" is the table row for Tab. [tmux-man] The prompt has a type, and "This affects what completions are offered when". [tmux-man] The types are `command` and `search`. [tmux-man]
- **Shows.** The matches go inline on the prompt's own row, after the cursor, separated by a space, clipped to the width. The man page: "Set the format for each match shown inline in the command prompt." [tmux-man] The code comment: "Multiple matches but nothing to insert: keep them for redraw." [tmux-prompt] By default each match shows whole, with the typed start dimmed and the rest bold and underlined: the default is `#[dim]#{q/e:completion_prefix}#[default,bold,underscore]#{q/e:completion_suffix}`. [tmux-options] The man page example shows only the rest, "to show only the suffix of each match". [tmux-man] The change list: "prompt-completion-format controls how command prompt completions appear". [tmux-changes]
- **Accepts.** The common start goes in at the first Tab. A mouse click picks one of the shown matches: "Choose a completion from a mouse position." [tmux-prompt] I found no key in the code that steps through the shown matches.
- **Dismisses.** An edit drops them. The code comment: "Drop any inline completion matches" (the Tab handler builds them again if completion still applies). [tmux-prompt] Escape (emacs keys) or q (vi keys) will "Cancel command prompt". [tmux-man]
- **One or many.** One: the code inserts the name and a space, `xasprintf(&out, "%s ", list[0])`. Many: the common start goes in. If that adds nothing and the cursor is at the end, the matches show in the row. They are sorted with `strcmp` first. [tmux-prompt]
- **Comes from.** A fixed table: command names, command aliases, option names and layout names. [tmux-prompt] It only completes after the first word for options and layouts. No session or window names in this code. The 2008 first version was "Naive tab completion in the command prompt. This only completes command names if a) they are at the start of the text b) the cursor is at the end of the text c) the text contains no spaces." [tmux-changes] The 3.8a fix list has "Restore command prompt completion for option and layout names (issue 5731)." [tmux-changes] So a small prompt completer grew by use, and lost a feature once.
- **`choose-tree`, a list of live things in a pane.** "Put a pane into tree mode, where a session, window or pane may be chosen interactively from a tree." [tmux-man] "Each session, window or pane is shown on one line. A shortcut key is shown on the left in brackets allowing for immediate choice, or the tree may be navigated and an item chosen or otherwise manipulated using the keys below." [tmux-man] It has `C-s` "Search by name" and `f` "Enter a format to filter items". [tmux-man] The list is drawn in cells of a pane, so it needs no floating window.
- **`display-menu`.** "A menu is passed as a series of arguments: first the menu item name, second the key shortcut (or empty for none) and third the command to run when the menu item is chosen." [tmux-man] tmux paints the menu itself over the screen; the 3.8a fixes include "Prevent live pane output from overwriting open menus (issue 5593)." [tmux-changes] It can sit at "The line above or below the status line". [tmux-man] In 3.9 popups became floating panes: "Floating panes have replaced popups." [tmux-changes]

### Emacs

- **Asks (minibuffer).** TAB: "Complete the text in the minibuffer as much as possible; if unable to complete, display a list of possible completions." [emacs-completion-commands] `?` lists. SPC completes "up to one word". [emacs-completion-commands] Whether the list shows on the first or second press is a switch: "If the value is lazy, Emacs only shows the completion list buffer on the second attempt to complete." [emacs-completion-options]
- **Shows.** A list "in another window". [emacs-completion-commands] The list is in rows by default: "By default, the ‘*Completions*’ buffer lists the sorted completions horizontally". [emacs-completion-options] Sort order: `completions-sort` can be `historical`, which "sorts alphabetically first, and then rearranges according to the order of the candidates in the minibuffer history". [emacs-completion-options]
- **Accepts.** M-DOWN and M-UP "navigate through the completions displayed in the completions buffer". [emacs-completion-commands] RET exits with the highlighted one; "with a prefix argument (that is, C-u M-RET or C-u RET) they insert the currently selected candidate into the minibuffer without exiting it." [emacs-completion-commands]
- **Dismisses.** "C-g hides the completion window, but leaves the minibuffer active, so you can continue typing at the prompt." (when `minibuffer-visible-completions` is on). [emacs-completion-commands] `q` quits the window. [emacs-completion-commands]
- **One or many.** Not found for one in these pages. Many: list.
- **Comes from.** A completion table, a function that answers a "metadata" request with `annotation-function` and others: "It should return a string, which is displayed after the completion string". [elisp-programmed] Styles decide how loose the match is. The defaults include `basic`, `partial-completion` and `emacs22`; `partial-completion` turns `l-ode` into `emacs-lisp-mode`. [emacs-styles]
- **Icomplete, the one-row style.** "Icomplete mode and Fido mode display the possible completions on the same line as the prompt by default." [emacs-icomplete] "At any time, you can type C-j to select the first completion in the list." and "M-TAB will select the first completion in the list, like C-j but without exiting the minibuffer, so you can edit it further." [emacs-icomplete] To rotate the list: "you can use C-. and C-, to rotate the list until the desired buffer is first." [emacs-icomplete] The vertical form is a switch: "To display the completion candidates vertically under the prompt, type M-x icomplete-vertical-mode". [emacs-icomplete]
- **Vertico, the narrowing list.** "Vertical display with arrow key navigation." [vertico] "Prompt shows the current candidate index and the total number of candidates." [vertico] "The current candidate is inserted with TAB and selected with RET." [vertico] "Non-existing candidates can be submitted with M-RET or by moving the point to the prompt." [vertico] "Support for candidate grouping and group cycling commands". [vertico]
- **Completion preview, the ghost text.** "Emacs automatically displays the suggested completion for text around point as an in-line preview right after point; type TAB to accept the suggestion." [emacs-symbol-completion]

### irssi

- **Asks.** Tab, completing a nick. The settings page covers it as a set of switches. Whether the key does anything on an empty line is one: "When this setting is OFF, tab completion will be disabled when the input line is empty." [irssi-settings]
- **Shows.** Not found in the pages I read: they describe what goes in the line, not a separate list.
- **Accepts.** What goes in: "The text that Irssi puts after a tab-completed nickname". [irssi-settings] The default is `:`.
- **Dismisses.** Shift-Tab steps back, and your own word can stay in the cycle: "Whether to keep the original word that was completed, in the list of completions." [irssi-settings] The page says Shift-Tab is how you undo a wrong completion.
- **One or many.** Not found.
- **Comes from.** Names that spoke: "Irssi keeps a list of nicknames from public messages (sent and received) to search during nick completion." [irssi-settings] The default is 50 for channels and 10 for private messages. [irssi-settings] Matching is a switch: "When off, Irssi will first try a strict match." then it tries again without leading non-letter characters, so `vis` can find a nick that starts with a bracket. [irssi-settings]
- **The trap.** `completion_auto`: "Tell Irssi to detect incomplete nicknames in your input and look up their completions automatically." [irssi-settings] "This will eventually bite you." [irssi-settings] The example it gives is `Vis::Hello(12);`, which is code that was never a nick.

### WeeChat

- **Asks.** Tab: "Complete command or nick (Tab again: find next completion)." Shift+Tab: "Without completion: do a partial completion, with pending completion: complete with previous completion." [weechat-user]
- **Shows.** A bar item that is a row of words with counts: "List of words for completion, with number of possible completions for each word." [weechat-user] The example in the page is `abc(2) def(5)`. The page also shows a bar made of one row of items, "time, buffer number + name, and completion". [weechat-user]
- **Accepts.** Tab again for the next one. Partial completion can be the default for chosen templates: "comma-separated list of templates for which partial completion is enabled by default (with Tab key instead of shift-Tab)". [weechat-user]
- **Dismisses.** Not found.
- **One or many.** What goes after a nick: `weechat.completion.nick_completer` is "string inserted after nick completion (when nick is first word on command line)" with default `": "`, and `nick_add_space` for other places. [weechat-user] Whether Tab wraps: "if enabled, restart from beginning (first completion found) when the last completion is reached, otherwise stop at last completion". [weechat-user]
- **Comes from.** Plugins declare a command with a completion template: "The completion template is a list of completions for each argument, separated by spaces." [weechat-plugin] A name in the template is a list the plugin fills at completion time. The example is `list || add %(filters_names) || del %(filters_names)|-all`. [weechat-plugin]
- **Order.** Live names are ordered by who spoke: "smart completion for nicks (completes first with last speakers)". [weechat-user] The default is `speakers`. You can also ignore some: "comma-separated list of nicks to ignore (not completed)". [weechat-user]

### Discord

From the public developer docs (the help center pages did not load; see the last section).
- **Asks.** Typing `/` lists commands. An option can be marked for autocomplete: "If autocomplete interactions are enabled for this option". [discord-commands] "Autocomplete interactions allow your application to dynamically return option suggestions to a user as they type." [discord-commands]
- **Shows.** The developer docs do not say where on screen. Not found.
- **Accepts.** Not found in the developer docs. The reply has "choices" with at most 25: "autocomplete choices (max of 25 choices)". [discord-interactions]
- **Dismisses.** Not found.
- **One or many.** Not found.
- **Comes from.** The app answers each keystroke. "Your application will receive partial data for any existing user input, as long as that input passes client-side validation." and "The option the user is currently typing will be sent with a focused: true boolean field and options the user has already filled will also be sent but without the focused field." [discord-commands] The clock is short: "you must send an initial response within 3 seconds of receiving the event." [discord-interactions]
- **Typed options.** The types include `STRING`, `INTEGER`, `NUMBER`, `USER`, `CHANNEL`, `ROLE`, `MENTIONABLE` ("Includes users and roles") and `ATTACHMENT`. [discord-commands] A `CHANNEL` option has "The channels shown will be restricted to these types". [discord-commands] "Required options must be listed before optional options". [discord-commands]
- **Fixed set or open set.** "If you specify choices for an option, they are the only valid values for a user to pick". [discord-commands] "autocomplete may not be set to true if choices are present." and "Options using autocomplete are not confined to only use choices given by the application." [discord-commands] So Discord has two kinds on purpose: a closed list, and a suggestion that does not confine.
- **Limits that show the shape.** A command has at most 25 options. A name is 1 to 32 characters, a description 1 to 100. [discord-commands]
- **A mention on the wire.** The client writes an id, not a name: "Discord utilizes a subset of markdown for rendering message content on its clients, while also adding some custom functionality to enable things like mentioning users and channels." The formats are `<@USER_ID>` for a user and `<@&ROLE_ID>` for a role. [discord-reference]
- **How a mention is completed.** Not read from a primary page. Discord's help-center article "Mention Suggestions FAQ" returned HTTP 403 to automated clients. A web search summary of it said that typing a name without `@` pops up a suggestion that Tab accepts, and that roles and apps still need `@` first. I could not check that, so it is not quoted and not relied on.

### VS Code

- **Asks.** The Command Palette: "The Command Palette provides access to many commands. You can run editor commands, open files, search for symbols, and see a quick outline of a file, all using the same interactive window." [vscode-ui] "Type ? in the input field to get a list of available commands that you can run from the Command Palette." [vscode-ui] Editor suggestions: "If a language service knows possible completions, the IntelliSense suggestions will pop up as you type." [vscode-intellisense] The terminal: "As you type, a list of suggestions will appear." [vscode-terminal]
- **Shows.** A popup list. Details beside it: "The accompanying documentation for the method expands to the side." [vscode-intellisense] Icons name the kind: "IntelliSense gives both inferred proposals and the global identifiers of the project." [vscode-intellisense]
- **Accepts.** Terminal: "By default, Tab inserts the suggestion. Once you navigate the list, Enter inserts the suggestion." [vscode-terminal] Editor: "Controls if suggestions should be accepted on 'Enter' - in addition to 'Tab'. Helps to avoid ambiguity between inserting new lines or accepting suggestions." [vscode-intellisense] Tab completion in the editor "inserts the best matching completion when pressing Tab" and "By default, tab completion is disabled." [vscode-intellisense] Ghost text from Copilot: "Press Tab to accept it, or Escape to dismiss it." and Ctrl+Right takes the next word. [vscode-inline]
- **Dismisses.** Escape (ghost text). For the terminal list: not found in the pages I read.
- **One or many.** `insertTrailingSpace` "insert a trailing space and re-trigger completions after accepting." [vscode-terminal]
- **Comes from.** "IntelliSense in the terminal enables you to receive suggestions for files, folders, commands, command arguments and options." [vscode-terminal] Providers can be turned off one by one: "provides the ability to disable specific providers, for example extensions may contribute completions you don't want." [vscode-terminal] It cooperates with the shell's own ghost text: "integrate with shell "ghost text" and how to present it." is a setting. [vscode-terminal]
- **A clash it lists.** "send up arrow to the shell instead of browsing completions, this is particularly useful on zsh where you can filter and then press up to do a history search with that prefix." [vscode-terminal]

### Warp

- **Asks.** "Get fuzzy-matched suggestions for commands, options, and paths by pressing Tab anywhere." [warp-completions] The same page lets you drop Tab, with a setting to open the menu as you type.
- **Shows.** A menu. "A menu will show all of your local branches." [warp-completions]
- **Accepts.** You pick from the menu with the mouse or the arrow keys. Ghost text: "Warp will automatically suggest commands as you type based on shell history and possible completions." [warp-autosuggestions] "There are several ways to accept autosuggestions, either completely or partially:" [warp-autosuggestions]
- **Dismisses.** Not found.
- **One or many.** Not found.
- **Comes from.** Completion specs shipped by Warp for a list of programs, each marked "Full" or "Partial" in a table. [warp-completions] "Completions feature fuzzy search capability" is the page's own phrase for how it matches. [warp-completions]
- **Tab has two jobs.** A setting moves ghost-text accept to Tab and then the menu goes to Ctrl+Space, as the page says in two places. [warp-autosuggestions]

### How a program declares its own completions

- **fish, `complete -c`.** "To specify a completion, use the complete command." [fish-completions] `-d` adds a description. [fish-complete] A command substitution gives the values: "Command substitutions found in ARGUMENTS should return a newline-separated list of arguments, and each argument may optionally have a tab character followed by the argument description." [fish-complete] A condition makes a candidate depend on what is already on the line (`--condition`). [fish-complete]
- **bash, `complete -F`.** A function fills `COMPREPLY`. [bash-progcomp] The same compspec can hold a word list, a glob pattern or a command.
- **Vim, `-complete=customlist,{func}`.** Gets `ArgLead`, `CmdLine`, `CursorPos`, returns words and optional `abbr`, `menu`, `info`. [vim-map]
- **WeeChat, completion templates.** Per argument, `%(name)` for a named list a plugin fills. [weechat-plugin]
- **Cobra.** "Cobra can generate shell completions for multiple shells." [cobra] "Cobra achieves dynamic completion through the use of a hidden command called by the completion script." [cobra] So `helm __complete status har` prints `harbor`, then a line `:4` for a directive (`NoFileComp`), and the shell reads it. [cobra] A directive can say no files, no space, keep the order. [cobra] Descriptions: "Cobra allows you to add descriptions to your own completions." [cobra] Active Help: "Active Help is a framework provided by Cobra which allows a program to define messages (hints, warnings, etc) that will be printed during program usage." [cobra-active-help] "A good place to use Active Help messages is when the normal completion system does not provide any suggestions." [cobra-active-help] "Active Help is currently only supported for the following shells:" Bash (bash completion V2 only, bash 4.4 or higher) and Zsh. [cobra-active-help]
- **clap_complete.** A value hint: "Provide shell with hint on how to complete an argument." The hints are `AnyPath`, `FilePath`, `DirPath`, `ExecutablePath`, `CommandName`, `Username`, `Hostname`, `Url`, `EmailAddress` and others. [clap-valuehint] The page has a table of which shell supports which hint. [clap-valuehint] Runtime completion is flagged unstable: "Available on crate feature unstable-dynamic only." and the program is the completer, `COMPLETE=$SHELL <bin> completion integration`. [clap-env] A candidate has help text: "Set the help message of the completion candidate". [clap-candidate]
- **Fig, now Amazon Q.** The README: "Start typing, and Amazon Q populates contextually relevant subcommands, options and arguments." [fig-readme] A spec is a TypeScript object: `name`, `description`, `args` with `template: ["filepaths", "folders"]` and `filterStrategy: "fuzzy"`, and `options`, each with a `description`. [fig-ls] A generator for live things is a script run at completion time with a function to shape the output: `script: ["git", "--no-optional-locks", "log", "--oneline"]` and a `postProcess` that returns `name`, `icon`, `description` and `priority` per item. [fig-git] So a spec has typed slots (a file, a branch), a ranking number and a way to ask the system now.
- **carapace.** "Command argument completion generator" for cobra programs, in ten shells. [carapace-readme] An action "indicates how to complete a flag or a positional argument." [carapace-action] A callback action runs at Tab time and can be cached: `.Cache(5 * time.Second)`. [carapace-cache] `MultiParts` "completes values splitted by given delimiter(s) separately." [carapace-multiparts] The binary has a hidden `_carapace` subcommand. [carapace-gen]
- **MCP, for a model.** "The Model Context Protocol (MCP) provides a standardized way for servers to offer argument autocompletion suggestions for prompts and resource URIs." [mcp-completion] "Servers return an array of completion values ranked by relevance" with "Maximum 100 items per response", an optional total and a flag that more exist. [mcp-completion] "clients should include previous completions in the context.arguments object to provide context for subsequent requests." [mcp-completion] Clients "Debounce rapid completion requests". [mcp-completion] Servers "Rate limit completion requests" and the page ends with: "Control access to sensitive suggestions" and "Prevent completion-based information disclosure". [mcp-completion]

### The ARIA combobox pattern and WCAG

What a screen reader needs from a completion list on the web. The fabsh screen is a terminal; see the carry-over section.
- **The pattern.** "A combobox is an input widget that has an associated popup." [apg-combobox] There are four ways to autocomplete, named by `aria-autocomplete`: `none`, `list`, `both` (a list plus "the portion of the selected suggestion that has not been typed by the user, known as the completion string, appears inline after the input cursor") and the manual or automatic selection forms. [apg-combobox]
- **Focus.** "DOM Focus is maintained on the combobox and the assistive technology focus is moved within the listbox using aria-activedescendant". [apg-combobox] The person keeps typing in the input while the screen reader reads the highlighted option.
- **Keys.** Down Arrow moves into the popup. "Escape: Dismisses the popup if it is visible." and optionally clears the box. "Enter: If the combobox is editable and an autocomplete suggestion is selected in the popup, accepts the suggestion". [apg-combobox] Typing while in the list returns "the focus to the combobox without closing the popup and types the character". [apg-combobox] "Alt + Down Arrow (Optional): If the popup is available but not displayed, displays the popup without moving focus." [apg-combobox]
- **Popup may come and go.** "If a combobox is editable and has any form of list autocomplete, the popup may appear and disappear as the user types." [apg-combobox]
- **State words.** The combobox has `aria-expanded`, `aria-controls` and `aria-autocomplete`. [apg-combobox]
- **WCAG 4.1.3 Status Messages (AA).** "status messages can be programmatically determined through role or properties such that they can be presented to the user by assistive technologies without receiving focus." [wcag22] Its purpose: "to make users aware of important changes in content that are not given focus, and to do so in a way that doesn't unnecessarily interrupt their work." [wcag-status-messages] A count of matches fits here.
- **WCAG 1.4.13 Content on Hover or Focus (AA).** Extra content must be "Dismissible", "Hoverable" and "Persistent". "A mechanism is available to dismiss the additional content without moving pointer hover or keyboard focus". [wcag22]
- **WCAG 2.1.1 Keyboard (A).** "All functionality of the content is operable through a keyboard interface without requiring specific timings for individual keystrokes". [wcag22]
- **WCAG 2.1.4 Character Key Shortcuts (A).** A shortcut made of one printable key must be possible to "Turn off", "Remap", or be "Active only on focus". [wcag22]
- **WCAG 3.2.2 On Input (A).** "Changing the setting of any user interface component does not automatically cause a change of context unless the user has been advised of the behavior before using the component." [wcag22]
- **WCAG 3.3.1 and 3.3.3 (A, AA).** "the item that is in error is identified and the error is described to the user in text." and "suggestions for correction are known, then the suggestions are provided". [wcag22]
- **WCAG 4.1.2 Name, Role, Value (A).** "the name and role can be programmatically determined" and "notification of changes to these items is available". [wcag22]
- **Color.** The pages above never say a faint guess is enough. The tools say the guess is faint: fish "a muted gray color" [fish-interactive], nushell "hints also need color" [nu-line-editor], PSReadLine "light grey text" [psreadline-predictors].

### Two tools from outside terminals and editors

I looked for two tools that solve the same problem for people who type fast all day and did not find a tool outside software with a page I could cite. Both below are software, outside the shell and editor world. The first was on the list.

**The iPhone keyboard's suggestion strip.**
- **What it does.** "As you type, suggested words, emoji, and information appear above the onscreen keyboard." and "Accept a suggestion: Tap a suggestion to apply it." [apple-predictive]
- **A separate ghost text.** "As you type, predictions that complete the word or phrase you're typing appear inline in gray text." and "Accept the prediction: Tap the Space bar." [apple-predictive] The accept key is the one you were about to press.
- **Your own word is a slot.** "Reject the suggestions: Tap your original word (shown as the option in quotation marks), or just continue to type." [apple-predictive] A refusal teaches it: "If you reject the same suggestion a few times, iPhone stops suggesting it." [apple-predictive]
- **Two switches.** "Stop (or start) seeing suggestions above the keyboard: Turn Predictive Text off (or on)." and "Stop (or start) seeing predicted text inline: Turn Show Predictions Inline off (or on)." [apple-predictive]
- **What teaches.** The strip is one fixed row above the keys, so it is the nearest thing in the wild to fabsh's one row. It shows few candidates, always puts your literal text in the strip, and learns from what you refuse.
- **What does not carry over.** It guesses prose from a language model and your habits, and a wrong guess costs a retype. A fabsh candidate is an exact name that costs money to get wrong. Touch targets are not keys. The learning is per person and hidden; the iPhone page does not say what it keeps.

**Excel's Formula AutoComplete.**
- **What it does.** "After you type an = (equal sign) and beginning letters or a display trigger, Microsoft Excel displays a dynamic drop-down list of valid functions, names, and text strings that match the letters or trigger." [excel-ac]
- **One list, mixed kinds.** The list holds function names, defined names and table names. "Icons represent the type of entry, such as a function or table reference." [excel-ac]
- **It knows the arguments.** Function arguments have their own triggers, and some functions have enumerated values that "automatically display in the drop-down list". [excel-ac] "If you aren't familiar with the arguments of a function, use the function ScreenTip that appears after you type the function name and an opening parenthesis." [excel-tips]
- **Accept.** "To insert the selected item into the formula and put the insertion point directly after it, press TAB, or double-click the item." [excel-ac] "Using the TAB key is recommended for compatibility with Windows versions of Excel." [excel-ac2] It does not close the bracket for you: "remember to type the closing parenthesis for a function". [excel-ac]
- **Work in the middle of a line.** "You can use Formula AutoComplete in the middle of an existing nested function or formula." [excel-ac]
- **What teaches.** A typed signature in a ScreenTip next to the cursor. Names of live things (a table, a column) in the same list as the language's own words, with an icon that says which kind. Escape hatch: you can always type the rest.
- **What does not carry over.** A mouse, a cell grid and a ScreenTip that floats. The ambiguity rule that guesses (see section 1, point 11) is exactly what fabsh must not copy.

## 4. What carries over to fabsh, and what does not

Our facts, from the fabsh page and the decisions in this repo. A line starts with a program word, a `@name`, a `#room` or one of six words [decision-0138]. A name must match exactly, never by prefix, "since a turn costs money". [fabsh-page] Tab "completes by what the cursor expects: a program or a verb, a setting the agent offers now, a name that exists, a room. A new name gets no completion, only a hint." [fabsh-page] Names "complete from the same index rows the palette reads". [fabsh-page] The prompt is the person's, and "An agent never types into it". [fabsh-page] fabsh is one process per open prompt. [decision-0138]

### The approved page's rules, tested one by one

The fabsh page was approved on 2026-12-06 and "Replaced in part, noted 2026-12-14. Not yet written again." [fabsh-page] Its own last section says "Nobody has typed a summon or a room line in fabsh; the grammar's roles and keywords are reasoned, not tried." [fabsh-page] So I treat each rule as a design to test against the makers, not as right or wrong. The 2026-12-14 note replaces the model and effort slots of `summon`, so "a setting the agent offers now" in the first rule may be stale. I read the keys page and the palette page too, because the shell must not disagree with them. Where either one meets a rule below, it is named.

**Rule 1. "Tab completes by what the cursor expects: a program or a verb, a setting the agent offers now, a name that exists, a room."** [fabsh-page]
- **Makers that agree.** Every maker that knows a program's arguments decides by the position under the cursor: cobra calls the program's function "after having parsed all flags and arguments" [cobra]; fish gives each candidate a condition [fish-complete]; WeeChat has a template per argument [weechat-plugin]; Fig gives a slot a `template` [fig-ls]; Discord marks the option being typed with `focused: true` [discord-commands]; nushell names a completer per parameter [nu-custom-completions].
- **Makers that differ.** On what counts as what the cursor expects. Shells ask a script per program; the page asks the grammar, which is the better start (point 1 above). Makers also complete flag names themselves (fish's `complete -l` declares a long flag [fish-complete]); the page lists four kinds and no flags.
- **Not covered yet.** Flag names (`--builder`) and flag values (a ticket number, a builder from a closed list) are not in the four kinds. Neither is the text after `@name`, which the page sends "exactly as typed". [fabsh-page] What Tab does when many candidates fit (common start, first candidate, cycle). One candidate (tmux adds a space; see the clash list). Shift-Tab. Whether the list opens unasked.

**Rule 2. "A new name gets no completion, only a hint."** [fabsh-page]
- **Agree.** Vertico lets you submit a name that is not in the list. [vertico] Excel lets you type the rest yourself. [excel-ac] ARIA keeps what you typed as the value unless you pick. [apg-combobox] Cobra's Active Help is the one maker with a hint for exactly this case: "A good place to use Active Help messages is when the normal completion system does not provide any suggestions." [cobra-active-help]
- **Differ.** Active Help works only on two shells, and every other maker shows nothing. None of them has a rule that a name must be new, as `summon ... as scout` needs. The page also says a taken name "is refused in words with what holds it", which is a refusal at submit, not a hint at Tab. [fabsh-page]
- **Not covered yet.** Where the hint is drawn (the row above the prompt, a status outside the terminal, a line in the scrollback). Whether it appears while typing or only on Tab. Whether it is also said to a screen reader, and when.

**Rule 3. "Names complete from the same index rows the palette reads, so the shell and the palette never disagree."** [fabsh-page]
- **Agree.** One source, many views, is how the makers who ship machine forms work: cobra's hidden command is read by every shell [cobra]; Neovim's `getcompletion()` returns what the command line would [nvim-vimfn]; Vertico is "fully compatible with Emacs default completion system" [vertico], so one table serves every UI.
- **Differ, with the palette page.** The palette ranks "by a match at a word start, then open work, then newest". [palette-page] A Tab needs something the palette does not: the longest start that every candidate shares, in the order the person will see. A name matched at a word start in its middle (`bug` in `fix-bug`) has no shared start with a name that begins with `bug`. Emacs's `partial-completion` handles `l-ode` for `emacs-lisp-mode` [emacs-styles]; the palette's rule is the nearest thing, so decide whether Tab narrows by word start (the palette's way) or by start of name (bash and fish).
- **Differ on what a row holds.** A palette row has "an id, a title, a hint and whether it is open work". [palette-page] So the index rows already carry a description per candidate. Makers show it in a column or a popup. The page does not say where fabsh shows it.
- **Carries over, free.** "An input that cannot run now is left out, never shown dead" [palette-page]. The same rule fits a process that has ended. Tmux's table is fixed and fails here; a live index does not.
- **Not covered yet.** The order of candidates in a Tab list, and the palette's "top 5" per group against a row that holds ten processes.

**Rule 4. "A name must match exactly, never by prefix, since a turn costs money: `@Scout` and `@scuot` are each refused with one guess."** [fabsh-page]
- **Agree.** The makers that warn about guessing at submit: irssi ("This will eventually bite you.") [irssi-settings], Excel's ambiguous member [excel-ac], MCP's rule to prevent disclosure [mcp-completion]. Discord writes an id on the wire, not the name you saw. [discord-reference] So the name you pick is the exact thing sent.
- **Differ.** Every maker completes by a start or looser. The rule is about submit, so Tab may still take a start, and the page does not say so in words. Reading the page as Tab filling the whole name and Enter taking only a whole name, one awkward case needs a rule: a name that is the start of another (`scout` and `scout2`). Typing `@scout` is then a whole, valid name, and also a start. tmux marks the whole name by adding a space after a single match [tmux-prompt]; irssi and WeeChat add a suffix after a nick. [irssi-settings] [weechat-user] That marker is what tells the person the name is finished.
- **Clash with the palette page.** The palette says "An id typed exactly, in any case, puts its row above everything". [palette-page] The fabsh page refuses `@Scout`, and says names are lower case. So the palette forgives case and fabsh does not. The two pages disagree about case; decide which way before anyone types into either.
- **Not covered yet.** What the guess in "one guess" is made from (Excel and irssi show the cost of a guess that is applied; the page's guess is shown, not applied). Whether a refusal at submit lists the candidates that do match.

**Rule 5. "The parse gives every span of a line a role". "Colors, Tab, the refusal's caret and the did-you-mean all read that one list".** [fabsh-page]
- **Agree.** Nushell is the one maker I read that says it: it already parses on each keystroke to color the line and its status line "reuses that parse". [nu-line-editor] Cobra's completion runs after the parse. [cobra] Nobody I read says the same for a refusal's caret or a did-you-mean; I did not find a did-you-mean in the pages I fetched.
- **Differ.** Shells split the work: a highlighter, a completer and a checker. I did not check whether fish's share code.
- **What a shared parse gets wrong, per nushell's page.** A name the parse was not given looks unknown ("the names it imports would look unknown"), and an error waits until it is not about the word you are still typing. [nu-line-editor] For fabsh: while a person types `@sc`, the span is not yet an unknown name, and a process that just started must be in the index the parse reads, or it is red for no reason. Color is also "never the only cue: an unknown name also gets a word". [fabsh-page]
- **Not covered yet.** The role of a span that is half typed. How fresh the index is when the parse runs. Who gets the role list when an agent asks: a model reads the same list as data.

**What the page does not cover yet, in one list.** A suggestion from history (ghost text), and whose history. Descriptions beside candidates. Where a list of candidates is shown in a plain terminal. How a person accepts part of a suggestion, and how they dismiss one. Whether the list opens unasked. One candidate against many. Flag names and values. What `help` returns to a model. A hint's place. All of these are in the makers' sections above.

**Keys and palette the shell must not disagree with.**
- The prefix key is `ctrl+b`, and "The prefix key twice sends it on to the pane." [keys-page] Any fabsh editing key on `ctrl+b` needs two presses. Ghost-text accept on `ctrl+f` or Right is free.
- "Escape leaves every mode". [keys-page] "A popover is not a mode." [keys-page] A list of candidates is a popover-like thing, so Esc closing it is not a mode exit. The order, when a mode is on and a list is open, is not stated: the keys page says one Escape leaves the window's mode first, then the pane's.
- `ctrl+c` "goes to the pane's program" [keys-page], so fabsh gets it. fish uses `ctrl-g` and Escape for cancel, and Vim uses `CTRL-E`, so a dismiss key already exists that does not need `ctrl+c`.
- The palette's `@` lists people and agents and `#` lists rooms [palette-page], the same symbols that start a fabsh line. They must offer the same names (Rule 3).
- In the palette, `@` and a name "then Tab, then text asks that agent". [palette-page] In fabsh, Tab after `@scout` would complete a name. Two meanings for Tab after `@name` in two places.
- "Rows that arrive late land below it or in their own group; only typing resets it to the top match." [palette-page] A list in fabsh that changes under the person (a process ends, a member joins) would follow the same rule. The makers I read say nothing on it (section 6).
- The palette's combobox is "done once", with `aria-activedescendant` and a count said "once after typing pauses". [palette-page] That is the ARIA pattern in this file, and the fabsh list should use the same one.
- "Pane bindings work only while that program's pane has focus, so two programs cannot clash on one key." [keys-page] fabsh's Tab is the pane's own content, the last step of the key order, unless a person binds it.

### What carries over

1. **Complete by the type under the cursor.** This is what clap's value hints, Fig's `template`, Nushell's per-parameter completers and Discord's option types all do. fabsh has the better start: the flags are a declared schema, so the type under the cursor is known without a script per shell. The makers had to build cobra, clap, carapace and Fig because the shell cannot read a program's arguments. We can skip that layer.
2. **The candidate source runs now and sees the line so far.** Cobra (after "having parsed all flags and arguments"), MCP (`context.arguments`) and Discord (`focused: true` with the filled options) all pass the earlier flags in. `--reviewer` in `land` may depend on `--builder`; the schema must say so. [cobra] [mcp-completion] [discord-commands]
3. **Two keys, two jobs.** Right arrow (or End) takes ghost text. Tab asks for the list. Every maker here that mixed them added a setting (Warp, VS Code, PSReadLine's F2).
4. **Common start first, then the list.** Tab fills what is sure. A second press shows. This is what fish, Emacs, PSReadLine, tmux and readline do, and it never puts a wrong whole name in the line.
5. **The first thing on the line sets the candidate set.** `@` lists running process names. `#` lists rooms. A first word lists the six words and the programs. This matches what the first-word rule in [decision-0138] already says a line is. WeeChat does the same with a template per argument.
6. **A hint when there is nothing to complete.** `land --ticket <Tab>` has no names to offer if the next thing is a number. Cobra's Active Help prints "You must choose a name for the repo you are adding." [cobra-active-help] That is the hint the fabsh page asks for: "A new name gets no completion, only a hint." [fabsh-page] It needs a place to print.
7. **Ordering live names by who spoke last.** irssi and WeeChat put recent speakers first. In a room, the process or member that spoke last is the likeliest one. The fabsh page says names come from "the same index rows the palette reads" [fabsh-page]; the order is not in the page.
8. **Ghost text from your own lines, from this room first.** nushell prefers the most recent matching line you ran "in the current directory". [nu-line-editor] The room is fabsh's directory. History is each person's own: one fabsh per open prompt.
9. **Show the literal.** The iPhone keyboard always keeps your own word in the strip. In fabsh, the way to keep it is Escape back to what you typed (Vim, fish, zsh all do), and never rewriting at submit.
10. **A shortcut letter in a list of live things.** tmux's `choose-tree` shows "A shortcut key is shown on the left in brackets allowing for immediate choice". [tmux-man] For a room with ten processes it is a way to pick without typing, in one line each.
11. **Make a completion a plain function with a limit.** MCP caps a reply at 100, ranked, with a total and "more" flag. Discord caps at 25. Neovim returns a list. For a model this is the only form that works.

### What does not carry over

1. **The floating menu.** Every graphical maker (VS Code, Warp, blink, Discord, Excel) draws a popup that floats above the text. The screen has one row above the prompt and no floating window. The makers that work in a plain terminal use three other places: the prompt row after the cursor (tmux), the same line (icomplete), a bar (WeeChat), the status line (Vim's `wildmenu`), or a block printed into scrollback (bash). Section 4 weighs them.
2. **Descriptions beside names, on one row.** There is no room. See finding 1.
3. **Matching by loose rules at submit.** irssi's `completion_auto` and Excel's guess are loose matches at submit. fabsh refuses a name unless it matches exactly, and `@Scout` and `@scuot` are each "refused with one guess". [fabsh-page]
4. **A shell per script.** Bash, zsh, fish, nushell, PowerShell each have a different way to declare completion. fabsh has one shell and one grammar, so no per-shell scripts.
5. **A static table of names.** tmux's table is fixed. A fabsh name is live: a process can end between Tab and Enter. The earlier REPL research found the same thing in Erlang, where a pid that has gone stale "fails silently". [repl-makers] The fix is the refusal at submit, as the fabsh page already has it.
6. **ARIA as written.** The pattern assumes an HTML input, a popup element and `aria-activedescendant`. A terminal drawn on a canvas has none of them. The idea carries (keep focus in the input, announce the highlighted option, announce a count as a status message, make Escape dismiss). The markup does not. The fabsh page already puts a turn's progress as "a polite status outside the terminal" [fabsh-page]; the same region could carry the highlighted candidate and the count. I did not check how fabsh's window is drawn.

### The caller is a model

An agent does not press Tab. It writes a whole line in one go. It cannot see a faint guess, a row, or a color. So for an agent, "completion" is two things, and neither is a screen.

- **Before it writes: what can I type here?** That is `help`. The existing answers are all machine forms: cobra's hidden `__complete status har` prints one candidate per line and a directive; readline's `export-completions` prints the count, the word, and one match per line; Neovim's `getcompletion()` returns a list; MCP's `completion/complete` takes a reference, the argument and the context so far, and returns up to 100 ranked values with a total. [cobra] [bash-readline-cmds] [nvim-vimfn] [mcp-completion]
- **After it fails: what was allowed?** Discord's closed `choices` list is the only set of valid values ("they are the only valid values for a user to pick"), so a refusal there has a list to name. [discord-commands] The fabsh page already has a bad model or effort "refused in words with its list". [fabsh-page] For a model that is the completion, delivered late.
- **What `help` should return for a model.** The program's schema as data (flag names, types, enums, required, defaults, one-line descriptions), and on request the candidates for one slot given the line so far. This is the same function Tab calls. Decision 0138 says the early check and the receiver's check "have to be one piece of code"; the same logic says Tab, `help` and the agent's query have to be one piece of code. [decision-0138]
- **A cap and a rank.** MCP caps at 100 and says to rank by relevance and to send a total. A model pays for every row it reads. A list of every member of a large room is the wrong reply; a ranked page with a total is right.
- **A candidate list is text from someone else.** Names and descriptions are written by people, programs and other agents. A model reads them as input. The repo's own example is decision [decision-0149], where "a ticket's text tells forge to add itself". [decision-0149] No maker covers this for a model that reads the list; MCP's security note covers a different risk (what the list may reveal).
- **Who may see a name.** MCP says "Control access to sensitive suggestions" and "Prevent completion-based information disclosure". [mcp-completion] For fabsh, the candidates for `@` and `#` should be only what the caller may address or see. 0149 says every act "carries everyone behind it and passes only if all of them may do it" [decision-0149]; I did not find in this pass what the read side of a room is. That is an open question.
- **A model has no ghost text.** There is nothing to take. Do not give it history suggestions.

### Several people and agents in one room

- Every maker's completion state is private to the one prompt. Discord, irssi and WeeChat complete from room membership and recent speakers, which is shared, but each person gets their own view and nobody sees another's half-typed Tab. That fits fabsh's one process per open prompt.
- Nothing in the pages I read says what to do when the candidate set changes under a person who has the list open (a process ends, a member joins). nushell's menu shows "NO RECORDS FOUND" and refills [nu-line-editor]; Vim's popup refreshes on typing. No maker marks a candidate as gone while it is shown.
- Nothing says who an ordering should favor in a shared room: your own recent lines, the room's, or whoever spoke last. WeeChat's `speakers` and `speakers_highlights` are the nearest, and they are per viewer.

### Leans, mine and not decided

Each lean says why, the cost, and a confidence.
1. **Complete from the program's schema, in one function.** Why: every maker that has a separate spec per program or per shell has drift and gaps (Warp's own table of programs has far more "Partial" cells than "Full" ones, by my count 433 to 31 [warp-completions]; tmux lost a feature once). Cost: the schema must carry types, enums, descriptions and depends on an earlier flag. Confidence 80%.
2. **Show candidates as words on one row, narrow by typing, show a count.** Why: tmux, icomplete and WeeChat show it works in a plain terminal, and a count (`abc(2)`, Vertico's index and total) says there is more. Cost: no descriptions in the row; no room for more than a handful of names; needs a rule for who owns the row while the list is open. Confidence 60%. The row above the prompt is for "what waits on the person"; a Vim-style rule (the list takes the row while open, the waiting items come back after) would hide an ask while someone types. The other option is the prompt line itself, after the cursor, as tmux does, which has no room for a long line. Untested. A third option that nushell shows is a one-row status that describes the slot under the cursor (the flag name, its type, whether required) and not each candidate. It reads the same parse as the colors. Cost: it must sit near the prompt, and the row above the prompt is already spoken for.
3. **Put one description in a second place, on demand.** Why: every maker that shows descriptions has a second place. fabsh's second place is the printed block (bash) or `help`. Cost: one extra key. Confidence 50%.
4. **No loose match at submit, ever.** Why: three makers warn about it, and the fabsh page already says so. Cost: none. Confidence 90%.
5. **Ghost text only from your own lines.** Why: every maker uses the person's own history; another person's line is not yours to take. Cost: a new person has none. Confidence 70%.

## 5. Where the makers clash, with each other or with a goal of ours

- **Unasked or asked.** VS Code's terminal, blink.cmp, Neovim's `autocomplete`, Vim's cmdline autocompletion and Warp (opt in) open the list as you type; fish, bash, zsh and tmux wait for Tab. Our goal: "The prompt is the person's". [fabsh-page] A list that opens unasked is a choice we have to make.
- **Tab takes the first candidate or the common start.** Vim's default `wildmode=full`, zsh `MENU_COMPLETE`, PSReadLine's Windows Tab and blink's command line insert the first match at once; bash, fish, Emacs and tmux insert the common start. The first can put a wrong whole name in the line.
- **Tab accepts ghost text or opens the list.** VS Code's Copilot, Emacs's preview and Warp (as a setting) use Tab for the guess; fish and nushell use Right. Warp has to move the menu to Ctrl+Space when it does.
- **Enter accepts or runs.** VS Code's editor accepts on Enter by default; nvim-cmp's example uses `confirm({ select = true })`; zsh's menu accept says "do not cause the command line to be accepted". [zsh-complist] In a terminal, accepting on Enter can run the wrong line, and the person's line goes to a shared room.
- **Arrow keys move the cursor and history, or the list.** VS Code has a setting that sends Up to the shell; Vim's wildmenu has Left and Right choose a match unless you remap them.
- **Description or one row.** Vim's popup and Vertico show it; Vim's row, tmux's prompt and icomplete do not.
- **Prefix or fuzzy.** bash and fish match the start; Emacs `flex`, Vim `fuzzy`, Warp and Fig's `filterStrategy: "fuzzy"` match loosely. Our goal: a name matches exactly at submit, so any loose match must end in an exact name.
- **Order.** tmux sorts with `strcmp`; irssi and WeeChat order by who spoke; Emacs can order by history; blink uses frecency; Fig gives each item a `priority`. Our fabsh page says names come from the palette's index rows, which does not say an order.
- **Who owns the list.** The shell owns it in bash, zsh and fish scripts. The program owns it in cobra, clap, Fig and carapace. The caller's app owns it in Discord's autocomplete, with a 3 second clock. fabsh is on the program's side if the schema is the program's.
- **Where the hint goes when nothing completes.** Cobra's Active Help works on bash (V2) and zsh only. Our fabsh page wants a hint for a new name on every screen.
- **Color.** Every ghost text is a muted color. Our fabsh page says "Color is never the only cue". [fabsh-page]
- **Prefix or word start (palette against Tab).** The palette ranks by a match at a word start [palette-page]; bash, fish, tmux and readline find a common start, which needs the start of a name. Emacs's `partial-completion` is the maker that does both.
- **Case.** The palette takes an id "in any case" [palette-page]; the fabsh page refuses `@Scout`. No maker I read settles it for names; Discord's ids are numbers.
- **Tab after `@name`.** The palette uses it to start an ask; fabsh would use it to finish a name. [palette-page]
- **One parse for every view, against makers that split.** The fabsh page has one parse for colors, Tab, caret and did-you-mean. [fabsh-page] Nushell is the one maker that says so. Every other maker I read documents completion and color as separate features.
- **A hint for a new name, against every maker but cobra.** The fabsh page wants a hint on every screen; cobra's Active Help works on bash (V2) and zsh only. [cobra-active-help]
- **Closed set or open set.** Discord separates the two on purpose (`choices` or `autocomplete`); fish and bash mix them. Our schema has both, and a flag with a closed list should refuse anything else.

## 6. What this file cannot tell us

- **Nobody has tried any of it in fabsh.** I read docs and one source file. I ran no tool, so how any of this feels (speed, flicker, how often a guess is right) is not here.
- **Descriptions on one row are untested.** Every claim about what fits in one row is from what the makers show, not from fabsh's width or a real list of names.
- **No screen reader was used.** The ARIA pattern and WCAG criteria are for web content. I did not check how fabsh's terminal is drawn, so I do not know that they apply to it.
- **Discord's own mention completion is unchecked.** The help-center pages returned HTTP 403 to automated clients (the "Slash Commands FAQ", "Mentions" and "Mention Suggestions FAQ" articles). The developer docs cover typed options and autocomplete interactions, but not how the client draws a list or completes a mention. I did not work around the block.
- **Pages that did not load, and what I did.** `https://fig.io/docs/` did not connect, so the Fig and Amazon Q section rests on two source files and the README. The Emacs manual's own "Completion Preview" page was a 404; the paragraph is on the Symbol Completion page, quoted above. An Apple page and a Gboard help page failed on their first address; I used the Apple iPhone guide page. I did not use the Gboard page for a claim. Neovim's UI protocol page returned a stub, so "Outside UIs" says not checked.
- **The fish docs are the 4.9.3 set.** The page says it documents an old version. Behavior could have changed.
- **bash's first Tab is inferred.** The manual says whether a list shows on the second press is a switch and gives the library's "called twice in succession" rule; it does not say in one line what the first Tab inserts.
- **tmux read from master.** `prompt.c` is master with a revision date of 2026-12-09, in the change list "FROM 3.8a TO 3.9". A release may differ. I found no key that steps through the inline matches.
- **PSReadLine's dismiss key** for predictions was not in the pages I read.
- **irssi's list display and WeeChat's dismiss key** were not in the pages I read.
- **Warp and Amazon Q** are known only from their own docs and README. I did not read their closed parts.
- **Phone keyboard and Excel stand in for outside tools.** I found no non-software tool with a page I could cite. The iPhone and Excel pages say what the tool does, not why.
- **How a model uses a completion list** is not tested anywhere I read. The model section is built from the machine forms the makers ship (cobra, readline, Neovim, MCP), not from watching a model use one.
- **The approved page against the makers is a reading, not a test.** The page was reasoned, and nobody has typed into it. I compared its text to the makers' pages. I did not run fabsh, the palette or any maker.
- **The 2026-12-14 replacement.** The page says parts of it are replaced and not yet written again. I did not read the issue comment it points to, so what the new `summon` and `@name` lines accept is not here.
- **Did-you-mean.** None of the pages I fetched describe a maker's did-you-mean, so I cannot say who shares a parse with it.
- **One reader.** A script checked every quote against my saved copy of each page. A person or second agent should reread any claim a design leans on. Page text was made from HTML by a script of mine, so tables lose some structure.

## Pages

Each tag above is a page. Quotes were checked against the page as fetched on 2026-12-15.

[apg-combobox]: https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
[apple-predictive]: https://support.apple.com/guide/iphone/use-predictive-text-iphd4ea90231/ios
[bash-progcomp]: https://www.gnu.org/software/bash/manual/html_node/Programmable-Completion.html
[bash-readline-cmds]: https://www.gnu.org/software/bash/manual/html_node/Commands-For-Completion.html
[bash-readline-vars]: https://www.gnu.org/software/bash/manual/html_node/Readline-Init-File-Syntax.html
[blink-cmdline]: https://cmp.saghen.dev/modes/cmdline
[blink-completion]: https://cmp.saghen.dev/configuration/completion
[blink-keymap]: https://cmp.saghen.dev/configuration/keymap
[blink-readme]: https://raw.githubusercontent.com/Saghen/blink.cmp/main/README.md
[blink-sources]: https://cmp.saghen.dev/configuration/sources
[carapace-action]: https://raw.githubusercontent.com/carapace-sh/carapace/master/docs/src/carapace/action.md
[carapace-cache]: https://raw.githubusercontent.com/carapace-sh/carapace/master/docs/src/carapace/action/cache.md
[carapace-gen]: https://raw.githubusercontent.com/carapace-sh/carapace/master/docs/src/carapace/gen.md
[carapace-multiparts]: https://raw.githubusercontent.com/carapace-sh/carapace/master/docs/src/carapace/action/multiParts.md
[carapace-readme]: https://raw.githubusercontent.com/carapace-sh/carapace/master/README.md
[clap-candidate]: https://docs.rs/clap_complete/latest/clap_complete/engine/struct.CompletionCandidate.html
[clap-env]: https://docs.rs/clap_complete/latest/clap_complete/env/index.html
[clap-valuehint]: https://docs.rs/clap/latest/clap/builder/enum.ValueHint.html
[cobra]: https://raw.githubusercontent.com/spf13/cobra/main/site/content/completions/_index.md
[cobra-active-help]: https://raw.githubusercontent.com/spf13/cobra/main/site/content/active_help.md
[decision-0138]: ../decisions/0138-fabsh-is-one-process-per-open-prompt-and-it-sends-one-input-per-line.md
[decision-0149]: ../decisions/0149-no-rule-in-fabsh-names-a-kind-of-member-the-four-things-closed-to-agents-become-permissions-that-start-off.md
[discord-commands]: https://docs.discord.com/developers/interactions/application-commands
[discord-interactions]: https://docs.discord.com/developers/interactions/receiving-and-responding
[discord-reference]: https://docs.discord.com/developers/reference
[elisp-programmed]: https://www.gnu.org/software/emacs/manual/html_node/elisp/Programmed-Completion.html
[emacs-completion-commands]: https://www.gnu.org/software/emacs/manual/html_node/emacs/Completion-Commands.html
[emacs-completion-options]: https://www.gnu.org/software/emacs/manual/html_node/emacs/Completion-Options.html
[emacs-icomplete]: https://www.gnu.org/software/emacs/manual/html_node/emacs/Icomplete.html
[emacs-styles]: https://www.gnu.org/software/emacs/manual/html_node/emacs/Completion-Styles.html
[emacs-symbol-completion]: https://www.gnu.org/software/emacs/manual/html_node/emacs/Symbol-Completion.html
[excel-ac]: https://support.microsoft.com/en-us/office/use-formula-autocomplete-6d13daa5-e003-4431-abab-9edef51fae6b
[excel-ac2]: https://support.microsoft.com/en-us/office/use-autocomplete-when-entering-formulas-d51ef125-60ff-438f-ba26-d9bd6b363bbe
[excel-tips]: https://support.microsoft.com/en-us/excel/formula-tips-and-tricks
[fabsh-page]: ../guidelines/programs/fabsh.md
[fig-git]: https://raw.githubusercontent.com/withfig/autocomplete/master/src/git.ts
[fig-ls]: https://raw.githubusercontent.com/withfig/autocomplete/master/src/ls.ts
[fig-readme]: https://raw.githubusercontent.com/withfig/autocomplete/master/README.md
[fish-complete]: https://fishshell.com/docs/current/cmds/complete.html
[fish-completions]: https://fishshell.com/docs/current/completions.html
[fish-interactive]: https://fishshell.com/docs/current/interactive.html
[irssi-settings]: https://irssi.org/documentation/settings/
[keys-page]: ../guidelines/foundations/keys.md
[mcp-completion]: https://modelcontextprotocol.io/specification/2025-06-18/server/utilities/completion
[nu-custom-completions]: https://www.nushell.sh/book/custom_completions.html
[nu-line-editor]: https://www.nushell.sh/book/line_editor.html
[nvim-cmp-doc]: https://raw.githubusercontent.com/hrsh7th/nvim-cmp/main/doc/cmp.txt
[nvim-cmp-readme]: https://raw.githubusercontent.com/hrsh7th/nvim-cmp/main/README.md
[nvim-insert]: https://neovim.io/doc/user/insert/
[nvim-lsp]: https://neovim.io/doc/user/lsp/
[nvim-news-012]: https://neovim.io/doc/user/news-0.12/
[nvim-options]: https://neovim.io/doc/user/options/
[nvim-vim-diff]: https://neovim.io/doc/user/vim_diff/
[nvim-vimfn]: https://neovim.io/doc/user/vimfn/
[palette-page]: ../guidelines/components/palette-and-picker.md
[psreadline-functions]: https://learn.microsoft.com/en-us/powershell/module/psreadline/about/about_psreadline_functions
[psreadline-option]: https://learn.microsoft.com/en-us/powershell/module/psreadline/set-psreadlineoption
[psreadline-predictors]: https://learn.microsoft.com/en-us/powershell/scripting/learn/shell/using-predictors
[readline-tech]: https://tiswww.case.edu/php/chet/readline/readline.html
[repl-makers]: ./fabsh-repl-makers.md
[tmux-changes]: https://raw.githubusercontent.com/tmux/tmux/master/CHANGES
[tmux-man]: https://raw.githubusercontent.com/tmux/tmux/master/tmux.1
[tmux-options]: https://raw.githubusercontent.com/tmux/tmux/master/options-table.c
[tmux-prompt]: https://raw.githubusercontent.com/tmux/tmux/master/prompt.c
[vertico]: https://raw.githubusercontent.com/minad/vertico/main/README.org
[vim-cmdline]: https://vimhelp.org/cmdline.txt.html
[vim-insert]: https://vimhelp.org/insert.txt.html
[vim-map]: https://vimhelp.org/map.txt.html
[vim-options]: https://vimhelp.org/options.txt.html
[vscode-inline]: https://code.visualstudio.com/docs/copilot/ai-powered-suggestions
[vscode-intellisense]: https://code.visualstudio.com/docs/editing/intellisense
[vscode-terminal]: https://code.visualstudio.com/docs/terminal/shell-integration
[vscode-ui]: https://code.visualstudio.com/docs/getstarted/userinterface
[warp-autosuggestions]: https://docs.warp.dev/terminal/command-completions/autosuggestions.md
[warp-completions]: https://docs.warp.dev/terminal/command-completions/completions.md
[wcag-status-messages]: https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html
[wcag22]: https://www.w3.org/TR/WCAG22/
[weechat-plugin]: https://weechat.org/files/doc/stable/weechat_plugin_api.en.html
[weechat-user]: https://weechat.org/files/doc/stable/weechat_user.en.html
[zsh-autosuggestions]: https://raw.githubusercontent.com/zsh-users/zsh-autosuggestions/master/README.md
[zsh-complist]: https://zsh.sourceforge.io/Doc/Release/Zsh-Modules.html
[zsh-compsys]: https://zsh.sourceforge.io/Doc/Release/Completion-System.html
[zsh-options]: https://zsh.sourceforge.io/Doc/Release/Options.html
