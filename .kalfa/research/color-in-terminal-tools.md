---
summary: What jobs color does in terminal tools (irssi, WeeChat, tmux, Vim, fish, prompts, git, ls, htop, lazygit, k9s, Charm's libraries, Base16, NO_COLOR) and in a transit map, a mixing console and an aircraft alert rule, when each color appears and goes away, and which jobs fabsh's screen can take without breaking its approved color meanings; every quote checked against the page.
---

# Color in terminal tools: the jobs it does, and when it comes and goes

Question: when and how do the best terminal tools use color, and what should fabsh's screen take from them? fabsh is
the shell of a shared room where people and agents type lines and run flows. Its screen is a fixed-width log: a time
column, a name column, a one-character sign, the text, and a prompt at the bottom. Earlier rounds held color to one
accent and one red. The owner now says color was never ruled out. He wants it used smartly, at the right time, and he
wants the look to come from each person's own theme and config. So this note asks what jobs color can do, and when a
color should show up and go away.

Read on 2026-12-15. Every page below was downloaded as text, and each quote was checked against that saved text by a
script (spaces and curly quotes were evened out first; no word was changed). The count is in the last section. A
sentence that starts "My idea" is mine, not the source's. Where a page could not be read, the last section says so.

This builds on one earlier note, and does not repeat it: `.kalfa/research/color-and-live-boards.md` on the branch
`origin/research/color-and-live-boards` ("the earlier note"). It covers Prokopov's essay on syntax highlighting, the
Alabaster and DuoTone themes, three studies of highlighting, the language server's semantic tokens, the names of the
sixteen terminal colors, `LS_COLORS`, git's color slots and `NO_COLOR`. Here those are cited, with a few new quotes.
The rules this is read against are "Color meanings" and "Themes" in
[themes and design language](../guidelines/foundations/themes-and-design-language.md), plus
[color](../guidelines/foundations/color.md) and [fabsh](../guidelines/programs/fabsh.md).

**Short answer.** The makers use color as the name of a role, put it only on what differs, never let it carry a
meaning alone, and let it go when the state it shows goes. The person's own setup picks the shades. For fabsh that
means: take color for a step's current state, for the prompt after a refused line, for roles as you type, and for
nothing that arrives from outside, with a plain mode that still reads. Ask the owner before a name color on every row,
and before an accent on each open question, since both widen an approved rule (section 4).

## 1. What the makers agree on

Before any lean of ours. Six things. Five rest on three or more makers in section 3. The fourth rests on p10k's page
and on how prompts and fish work, which is my reading.

- **Color names a role. The person's setup picks the shade.** Vim, git, fish, Base16, k9s, eza and lazygit all give each
  part of the screen a name (a "slot": a part of the output that has its own color setting), and the user's file maps
  the name to a shade. Even tools that say "red" (tmux, starship, git) mean the terminal's red, and the person's theme
  decides what that looks like.
- **Plain is the default. Color marks what differs.** A status segment is not drawn until it has something to say
  (starship's exit-code module, Pure's host name). A process list is plain for your own processes and colored for
  others'. A window list is plain until an alert. The prompt character is the one exception: it always has a color, one
  at rest and another after a failure. Only tools whose whole job is to show the kind of each item (`ls`, syntax
  highlighting, a commit graph) color every item, and they let the user edit every color.
- **Color is never the only carrier.** tmux puts a symbol next to the color. starship can change the prompt's shape as
  well as its color. htop has a monochrome mode where the same meter segments use bold, normal and dim. WCAG 1.4.1 and
  the Okabe-Ito guide say the same thing for people who cannot tell two hues apart.
- **A state color tracks the thing's present state, and it leaves when the state does.** The prompt character is red
  only when the last command failed, so it is plain again after the next good one (my reading: the prompt is drawn
  fresh each time). fish colors the line as it is typed, so its red is gone once you fix the line. p10k shows git
  status in grey while it is stale and in color when it is fresh. tmux highlights only the windows that have an alert.
  None of the pages I read keeps a past failure red as history.
- **Few hues carry rank. Order, counts and weight carry the rest.** WeeChat has four levels of how much a new line
  matters, and the key that jumps to the next room goes in that order. The status bar shows counts. tmux's default
  alert look is inverted video, not a hue. Prokopov: limit the colors to what you can remember.
- **The tool asks the terminal, steps down, and lets the person turn it off.** Lip Gloss and colorprofile detect the
  color depth and drop to 256, 16 or none. bat and lazygit ask whether the background is light or dark. `NO_COLOR` turns
  color off in every program that honors it, and the user's own config for one program beats it.

Two things inside that agreement, said early because they matter below. First, for identity the makers hash a name into
a color list (irssi's script, WeeChat) or hand out a random readable color (lazygit), and all three let the user pin
one. Second, "new" is colored on the room list, not on single log lines: WeeChat and irssi color the entry for a room
with new lines. I found no page that colors log lines by how new they are. git blame colors lines by age, but from a
date, not from your last look.

## 2. The jobs color does, in a table

Six jobs from the brief, plus two I found: focus (where you are) and checked-as-you-type. "How many" counts hues
beyond the default text color, as the tool ships them.

| Job | Who does it | How many colors | What else carries the meaning | Appears when, goes when |
| --- | --- | --- | --- | --- |
| Identity (who) | WeeChat nick hash; irssi `nickcolor` script; lazygit author colors; fish host in `ssh`; k9s skin per cluster | WeeChat 37 in its default list; irssi script 11 in its example; lazygit one per author; fish and k9s one per place | The name is always printed. WeeChat lets you force one nick's color. | Appears with the first line from that name. Stays all session. The irssi script keeps it when someone renames. Never goes. |
| State: fine, failed, running | starship, Pure, p10k prompt character; fish error red; Neovim diagnostics; git `remote:` keywords; k9s status; tig status flags | Prompt 2 (starship green and red; Pure magenta and red). Neovim 5 levels. k9s 7. | Prompt shape (`❯` or `✖`), the word `error` itself, a sign-column symbol, a status flag letter | Appears when the event lands. Goes at the next prompt, when you fix the line, or when the sign is removed (Vim's sign column vanishes with its last sign). |
| Kind of thing | `ls` and eza; git slots (diff, status, branch, decorate); Vim groups; Base16/Base24 categories; Lawo console channels; lazygit branch patterns | `ls` 10 codes; eza many more; Base16 7 category hues; Lawo 5 | The name, extension, trailing marker, glyph, or position | Always on, with the item. Never goes. The user edits all of it. |
| Needs you | WeeChat private and highlight levels (and a colored name on a highlighted line); irssi hilight; tmux bell and activity; Base24 "urgent"; Vim `Todo`; Pure suspended jobs | 1 to 2 hues on top of the default. WeeChat 3 (yellow, green, magenta). | Counts in the bar (`H: 3:#abc(2,5)`), the list of names, a flag character (`#` `!` `~`), the jump key's order | Appears when a matching line arrives. Goes when you visit the room or clear it by hand (`/hotlist remove`). |
| New or old (time) | git blame by age; p10k grey-then-color git status; Pure red stale branch; k9s new and modify; fish gray suggestion; WeeChat offline nick | git blame 3 (blue, white, red by date). p10k 2 (grey, colored). | The date itself; the arrows; the word in the suggestion | git blame: set by thresholds on the line's date, static. p10k: grey while computing, colored when done, so it appears at completion. |
| Amount | btop gradients; htop CPU bar; eza size and date columns | btop 1 to 3 per meter (start, mid, end). eza 5 size bands. htop 8 kinds of time, 7 hues. | Bar length and the number. htop's monochrome mode uses bold, normal, dim. | Always, in step with the number. |
| Focus (where you are) | tmux active pane border and current window; tig title focus and blur; lazygit active border; Base24 "focus" and "inactive" | 1, or inverted video | Border or title weight, the cursor line | While focused. Moves with focus. |
| Checked as you type | fish syntax colors; the gray suggestion | fish 17 variables for the line; error 1 | A real command or path gets a color, a missing one gets error red | Updates every keystroke. Goes when the text is fixed. |

My idea, from the table: the "State" and "Needs you" rows are the only ones that are short-lived by design. Every other
row is permanent and tied to the item, which is why they can be many hues and the short-lived ones cannot.

## 3. What each maker says

Each block gives the page, the one idea, short quotes, and what the page leaves out. Quotes are exact.

### irssi

Pages: https://irssi.org/documentation/settings/ (settings), the `nickcolor` script at
https://raw.githubusercontent.com/irssi/scripts.irssi.org/master/scripts/nickcolor.pl, and the default theme at
https://raw.githubusercontent.com/irssi/irssi/master/themes/default.theme. The irssi pages I read have no nick color
setting. A community script adds it.

The one idea: color a name from the name, keep the alert color out of that list, and color the room list by how much
a new line matters.

- Settings page: "The color to use to highlight window activity in the status bar."
- Settings page: "activity_hilight_level sets the kind of messages you think are extra important."
- Settings page: "Hide mIRC and ANSI colors when turned on. This can be used to eliminate angry fruit salad syndrome in some channels."
- Script: "assign a different color for each nick"
- Script: "(avoid 8, as used for hilights in the default theme)."
- Script: "Prefix text for succesive messages."
- Script: "we'd like to keep the same color associated"
- Script: "Has the user assigned this nick a color?"

The default theme sets one color for each activity kind in the status bar: ordinary text, a public message, and a
highlight (`sb_act_text`, `sb_act_msg`, `sb_act_hilight`). Leaves out: no reason for any number of colors. The script's
hash is the sum of the letters of the name (`simple_hash`), and a comment in it says that gave a reasonable spread over
a word list.

### WeeChat

Pages: the user guide, https://weechat.org/files/doc/weechat/stable/weechat_user.en.html (options and keys), and its
source, https://raw.githubusercontent.com/weechat/weechat/main/doc/en/weechat_user.en.adoc.

The one idea: the same four levels drive three things at once: whether a room is listed, what color it gets, and which
room the jump key goes to first.

- "Four levels are possible in messages displayed in buffers, from lower to higher:"
- "Switch to next buffer with activity (with priority: highlight, message, other)."
- "List of buffers with activity (unread messages)"
- "text color for buffer with highlight (status bar)"
- "text color for buffer with private message (status bar)"
- "text color for buffer with new messages (status bar)"
- "text color for buffer with new data (not messages) (status bar)"
- "text color for highlighted prefix"
- "hash algorithm used to find the color for a nick"
- "djb2 = variant of djb2 (position of letters matters: anagrams of a nick have different color)"
- "force color for some nicks: hash computed with nickname to find color will not be used for these nicks"
- "salt for the hash algorithm used to find nick colors"
- "modifying this shuffles nick colors"
- "text color for offline nick (not in nicklist anymore)"

The levels, lowest first, are low (join and part), message, private and highlight. The default list has 37 nick colors
(`weechat.color.chat_nick_colors`). The defaults for the status bar are yellow for a message, light green for private,
light magenta for highlight, and the plain default for other data. Leaves out: nothing on color-blind readers.

### tmux

Page: the tmux manual page, from its source in the tmux repository,
https://raw.githubusercontent.com/tmux/tmux/master/tmux.1.

The one idea: an alert has three kinds (activity, bell, silence), each is a flag symbol plus a style, and the default
style is plain inverted video, not a hue.

- "Windows with activity are highlighted in the status line."
- "Windows with a bell are highlighted in the status line."
- "Windows that have been silent for the interval are highlighted in the status line."
- "Window activity is monitored and activity has been detected."
- "The window name is printed in inverted colours if an alert (bell, activity or silence) is present."
- "Set status line style for windows with an activity alert."
- "Set the pane border style for the currently active pane."
- "Attributes are ignored."

The flag table gives `*` current, `-` last, `#` activity, `!` bell, `~` silence, `M` marked pane and `Z` zoomed. The
style words are `fg=`, `bg=`, the eight named colors plus bright variants, the 256 colors, `default`, `terminal` and
hex, and attributes such as `bright`, `dim`, `reverse` and `italics`. Leaves out: when an alert flag clears. The page
does not say.

### Vim and Neovim

Pages: Vim's `syntax.txt` (https://raw.githubusercontent.com/vim/vim/master/runtime/doc/syntax.txt), its colors README
(https://raw.githubusercontent.com/vim/vim/master/runtime/colors/README.txt), `sign.txt`
(https://raw.githubusercontent.com/vim/vim/master/runtime/doc/sign.txt), and Neovim's `diagnostic.txt`
(https://raw.githubusercontent.com/neovim/neovim/master/runtime/doc/diagnostic.txt).

The one idea: the program names the kind of thing, and a color scheme only has to color the names. A color scheme need
not color all of them, and one `:highlight clear` covers groups added later.

- "A syntax group name doesn't specify any color or attributes itself."
- "To be able to allow each user to pick their favorite set of colors, there must be preferred names for highlight groups that are common for many languages."
- "The names marked with * are the preferred groups; the others are minor groups."
- "any erroneous construct"
- "anything that needs extra attention; mostly the keywords TODO FIXME and XXX"
- "You can use `:highlight clear` to reset everything to the defaults, and then change the groups that you want differently."
- "This will also work for groups that are added in later versions of Vim."
- "When signs are defined for a file, Vim will automatically add a column of two characters to display them in."
- "When the last sign is unplaced the column disappears again."
- "Used as the base highlight group."
- "Other Diagnostic highlights link to this by default (except Underline)"

A color scheme sets either its own `Normal` and `background`, or lets the defaults follow `background`. Neovim's
diagnostics come in five levels (Error, Warn, Info, Hint, Ok), and each shows up in the sign column, as an underline, as
virtual text and in a float, all linked to one base color per level (underline is the exception). Leaves out: how many
groups a scheme should color. The README gives only the two ways to start.

### fish

Page: https://fishshell.com/docs/current/interactive.html

The one idea: the shell checks the line as you type it and colors it by what it found. Errors are marked red.

- "The most important feedback is the detection of potential errors. By default, errors are marked red."
- "Non-existing commands."
- "in a muted gray color (which can be changed with the fish_color_autosuggestion variable)"
- "parameters and redirection targets that are filenames (if the file exists)"
- "builtin commands like cd and set - this falls back on the command color if unset"
- "the hostname in the default prompt for remote sessions (like ssh)"
- "the last command’s nonzero exit code in the default prompt"

The detected errors are non-existing commands, reading from or appending to a missing file, bad output redirects and
unmatched parentheses. Leaves out: any reason for the choice of red, and any second cue for the red.

### Prompts: starship, Pure, Powerlevel10k

Pages: https://starship.rs/config/, https://raw.githubusercontent.com/sindresorhus/pure/main/readme.md and
https://raw.githubusercontent.com/romkatv/powerlevel10k/master/README.md.

The one idea: the prompt character is the cheapest state light there is. It changes after a failed command, and a
segment that has nothing to say is not drawn.

- starship: "The character will tell you whether the last command was successful or not. It can do this in two ways:"
- starship: "changing color (red/green)"
- starship: "changing shape (❯/✖)"
- starship: "By default it only changes color."
- starship: "If $success_symbol is empty (default), the module will be shown only if the exit code is not 0."
- starship: "A conditional format string wrapped in ( and ) will not render if all variables inside are empty."
- starship: "Note that what styling looks like will be controlled by your terminal emulator."
- starship: "some color themes use the same values for the normal and bright colors"
- Pure: "Prompt character turns red if the last command didn't exit with"
- Pure: "Username and host only displayed when in an SSH session or a container."
- Pure: "The name of the current branch when the data isn't fresh."
- Pure: "but without using the first 16 colors, since their values can be modified by the user."
- p10k: "turns red on error"
- p10k: "When Git status in prompt is greyed out, it means Powerlevel10k is currently computing up-to-date Git status in the background."
- p10k: "When the computation completes, Powerlevel10k refreshes prompt with new information, this time with colored Git status."

Pure's list of its colors has 17 jobs, among them `prompt:error` red, `prompt:success` magenta, `git:branch:cached`
red, `git:action` yellow, `execution_time` yellow and `suspended_jobs` red. Pure and p10k both mark stale git
status with a color of its own (Pure red, p10k grey). Leaves out: whether a color-blind reader can tell the two prompt
characters apart. starship says it only changes color by default.

### git, delta and bat

Pages: git's color options, https://raw.githubusercontent.com/git/git/master/Documentation/config/color.adoc, git's
color syntax, https://raw.githubusercontent.com/git/git/master/Documentation/config.adoc, delta,
https://raw.githubusercontent.com/dandavison/delta/main/README.md, and bat,
https://raw.githubusercontent.com/sharkdp/bat/master/README.md.

The one idea: git gives each part of its output a slot, colors it only on a terminal by default, and uses color for
things that are neither failures nor kinds: age, and a line that was moved rather than changed. The pagers add
word-level marks and follow the terminal's background.

- git: "colors everything older than one year blue, recent changes between one month and one year old are kept white, and lines introduced within the last month are colored red."
- git: "If set, keywords at the start of the line are highlighted."
- git: "only when the output is to a terminal"
- git: "The first color given is the foreground; the second is the background."
- git: "Colors may also be given as numbers between 0 and 255; these use ANSI 256-color mode (but note that not all terminals may support this)."
- delta: "Word-level diff highlighting"
- delta: "Automatic detection of light/dark terminal background"
- delta: "Style strings (foreground color, background color, font attributes) are supported for >20 stylable elements, using the same color/style language as git"
- bat: "automatically picks a fitting theme depending on your terminal's background color"
- bat: "looks decent on any terminal"
- bat: "It uses 3-bit colors: black, red, green, yellow, blue, magenta, cyan, and white."
- bat: "It uses 4-bit colors (3-bit colors plus bright variants)"

The git remote keywords are `error`, `warning`, `hint` and `success`, and the keyword is the word the person reads.
bat's `base16` theme is built to follow the Base16 guide and uses 4-bit colors, which are the terminal's sixteen (my
reading: so the person's terminal theme recolors it). Leaves out: any limit on how many slots one command may color.

### ls and eza

Pages: eza's two man pages in its repository,
https://raw.githubusercontent.com/eza-community/eza/main/man/eza_colors.5.md and
https://raw.githubusercontent.com/eza-community/eza/main/man/eza_colors-explanation.5.md. For `LS_COLORS` itself, see
the earlier note (the Linux `dir_colors` page).

The one idea: color is the kind of the thing, and also the amount and who owns it, in separate columns, each with its
own code.

- "`LS_COLORS` can use these ten codes:"
- "a user that’s you"
- "a user that’s someone else"
- "the numbers of a file’s size if it is lower than 1 KB/Kib"
- "the numbers of a file’s size if it is between 1 KB/KiB and 1 MB/MiB"
- "a new flag in Git"
- "a modified flag in Git"
- "Disable the “current user” highlighting"
- "Temporary files (tmp, swp, ~) are dimmed default foreground color."
- "Build (Makefile, Cargo.toml, package.json) are yellow and underlined."

Leaves out: any second cue for the file kinds. The name and the extension are the cue.

### htop and btop

Pages: htop's manual page in its repository, https://raw.githubusercontent.com/htop-dev/htop/main/htop.1.in, btop's
default theme file and README, https://raw.githubusercontent.com/aristocratos/btop/main/themes/adwaita.theme and
https://raw.githubusercontent.com/aristocratos/btop/main/README.md.

The one idea: the number is the amount and the color is the kind, and the color is optional. htop shows it with a
monochrome mode that keeps every meaning.

- htop: "In monochrome mode the same segments use text attributes instead of hues:"
- htop: "Red; monochrome: bold. Kernel / system time."
- htop: "Exact hues depend on the selected color scheme; monochrome maps the same segments to bold / normal / dim as noted above."
- htop: "The interactive help always shows the live legend for your current scheme."
- htop: "Bold gray: processes owned by other users"
- htop: "White (default): processes owned by the current user"
- htop: "The basename is marked in red if the executable used to run the process has been replaced or deleted on disk since the process started."
- btop theme: "All graphs and meters can be gradients"
- btop README: "Use a darkening gradient in the process list."

htop's CPU bar has eight kinds of time in seven hues (low, normal, kernel, irq, soft-irq, steal, guest and io-wait;
steal and guest share cyan), and the bar's length is the total. btop's theme has `start`, `mid` and `end` colors per
meter: one color for a value near zero, one in the middle, one near the top. In btop's Adwaita theme `start` and `mid`
are the same blue and `end` is red.

### lazygit, tig and k9s

Pages: lazygit's config guide, https://raw.githubusercontent.com/jesseduffield/lazygit/master/docs/Config.md, tig's
`tigrc` manual, https://raw.githubusercontent.com/jonas/tig/master/doc/tigrc.5.adoc, and k9s's skins page,
https://k9scli.io/topics/skins/.

The one idea: in a list you scan all day, color is a small, named set of states and kinds, the person can rename every
one, and a person or a context can have their own skin.

- lazygit: "Lazygit will assign a random color for every commit author in the commits pane by default."
- lazygit: "These colors are picked to be readable against the background of your terminal"
- lazygit: "Lazygit asks the terminal whether its background is dark or light. If your terminal doesn't tell, lazygit assumes a dark background"
- lazygit: "If several patterns match a branch, the first one wins."
- lazygit: "Color for file with unstaged changes"
- tig: "If your terminal supports color and the NO_COLOR environment variable is unset or empty, these commands can be used to assign foreground and background combinations to certain areas."
- tig: "The title window for the current view."
- tig: "The title window of any backgrounded view."
- tig: "Status flag of staged files."
- tig: "latter allows custom color rules to be added for lines matching a quoted string"
- k9s: "Skin files live in $XDG_CONFIG_HOME/k9s/skins folder."
- k9s: "Additionally, you can also skin individual contexts by defining the same skin attribute in your context specific configuration block."
- k9s: "Resource status and update styles"
- k9s: "completedColor: gray"

k9s's `status` block names seven colors: `newColor`, `modifyColor`, `addColor`, `errorColor`, `highlightcolor`,
`killColor` and `completedColor`. In its example skin, `completedColor` is gray and `errorColor` is a muted red. The
page gives no colors by default and shows an example, so these are an example's choices, not the program's rules.
Leaves out: any second cue for those seven. The page does not say.

### Lip Gloss and colorprofile (Charm)

Pages: https://raw.githubusercontent.com/charmbracelet/lipgloss/master/README.md,
https://raw.githubusercontent.com/charmbracelet/colorprofile/main/README.md and the source file that reads the
environment, https://raw.githubusercontent.com/charmbracelet/colorprofile/main/env.go.

The one idea: write true color once. The library finds out what the terminal can show and steps down to 256, 16, or
none, and strips the codes if the output is not a terminal.

- Lip Gloss: "Some users don't have Truecolor terminals. Other times, output might not support color at all (for example, in logs). Lip Gloss was designed to handle this gracefully by automatically downsampling colors to the best available profile."
- Lip Gloss: "You can render different colors at runtime depending on whether the terminal has a light or dark background:"
- Lip Gloss: "stripping colors (and ANSI) entirely when output is not a TTY."
- colorprofile: "performing color (and CSI) degradation"
- colorprofile: "If output is not a TTY ANSI will be dropped entirely."
- colorprofile source: "NO_COLOR takes precedence over CLICOLOR/CLICOLOR_FORCE, and will disable"
- colorprofile source: "colors but not text decoration, i.e. bold, italic, faint, etc."
- colorprofile source: "TERM=dumb is always treated as NoTTY unless CLICOLOR_FORCE=1 is set."

The profiles are true color, 256 colors, 16 colors, ASCII (no color) and not-a-terminal. The two-color `lightDark`
helper picks one of two colors by background. Leaves out: how to choose a pair so that the stepped-down colors still
mean the same thing.

### Base16, Base24 and the terminal's sixteen colors

Pages: https://raw.githubusercontent.com/chriskempson/base16/main/styling.md,
https://raw.githubusercontent.com/tinted-theming/base24/main/styling.md, and Ghostty's config reference,
https://ghostty.org/docs/config/reference. The earlier note covers the terminal side (xterm, iTerm2, Windows Terminal,
Solarized).

The one idea: a theme is a list of named slots, each with a job. The first eight are grays for ground, ink and
bars. The next eight are hues for kinds. Base24 goes further and says which slot means normal, focus, inactive,
category, warning and alert.

- Base16: "Base16 aims to group similar language constructs with a single colour."
- Base16: "Colours base00 to base07 are typically variations of a shade and run from darkest to lightest."
- Base16: "Lighter Background (Used for status bars, line number and folding marks)"
- Base16: "Comments, Invisibles, Line Highlighting"
- Base24: "These colors indicate where the user is currently interacting."
- Base24: "is used to indicate that something is not active."
- Base24: "are used to distinguish between different kinds of elements."
- Base24: "is used for elements that provide a warning."
- Base24: "These colors indicate errors, alerts, and anything urgent."
- Base24: "Analysis apps (e.g., system monitors) use these colors in plots and charts to represent different variables."
- Ghostty: "Whether to automatically generate the extended 256 color palette (indices 16–255) from the base 16 ANSI colors."
- Ghostty: "many legacy programs using the 256-color palette hardcode assumptions about what these colors are"
- Ghostty: "The minimum contrast ratio between the foreground and background colors."
- Ghostty: "If you want to avoid text that is difficult to read, a value of 3 or higher is a good value."

Base24's table maps its slots onto the terminal's numbers: `base08` is ANSI 1 (red), `base0B` is ANSI 2 (green),
`base0A` is ANSI 3 (yellow), `base0D` is ANSI 4 (blue), `base0E` is ANSI 5 (magenta), `base0C` is ANSI 6 (cyan), and
`base03` is ANSI 8 (bright black, the "gray"). So a program that writes plain ANSI red gets the slot the person's theme
calls `base08`. Base24's roles: normal text `base05` on `base00`, focus is `base0D`, inactive is `base03`, alert is
`base08`, warning is `base0F`, and the seven hues `base08` to `base0E` are for kinds. Leaves out: how many of the seven
hues a program should use at once. Ghostty's `minimum-contrast` is a setting in the terminal, not in a program (my
reading: it works on every program's text), so it is the person's tool.

### NO_COLOR and CLICOLOR

Pages: https://no-color.org/, the CLICOLOR page https://bixense.com/clicolors/, and the FreeBSD `ls` manual,
https://man.freebsd.org/cgi/man.cgi?query=ls&sektion=1&format=html (where `CLICOLOR` is defined for a real program).
The earlier note already quotes the NO_COLOR rule. These quotes are new.

The one idea: the user's wish beats the program's taste, and it is about hue only. A program may still use bold,
underline and reverse.

- NO_COLOR: "Command-line software which adds ANSI color to its output by default should check for a NO_COLOR environment variable that, when present and not an empty string (regardless of its value), prevents the addition of ANSI color."
- NO_COLOR: "It should be up to the user whether color is used, not the software author."
- NO_COLOR: "User-level configuration files and per-instance command-line arguments should override the NO_COLOR environment variable."
- NO_COLOR: "It is reasonable to configure certain software such as a text editor to use color or other ANSI attributes sparingly (such as the reverse attribute for a status bar)"
- NO_COLOR: "Should the presence of NO_COLOR disable other styling such as bold, underline, and italic?" (the page answers: No.)
- NO_COLOR: "This standard only signals the user’s intention regarding adding ANSI color to text output."
- CLICOLOR page: "Note: This standard is deprecated."
- CLICOLOR page: "ANSI colors are supported and should be used when the program is writing to a terminal"
- FreeBSD ls: "Use ANSI color sequences to distinguish file types."

The CLICOLOR page now tells new programs to use the `force-color` and `no-color` standards instead. Leaves out: any rule
for a tool whose output a person reads on one screen but an agent reads as bytes. This is the fabsh case, and none of
these pages speaks to it.

### WCAG and a palette for color-blind readers

Pages: the standard, https://www.w3.org/TR/WCAG22/, its explainer for 1.4.1,
https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html, and Okabe and Ito's Color Universal Design guide,
https://jfly.uni-koeln.de/color/.

The one idea: 1.4.1 says color is never the only cue. 1.4.3 and 1.4.11 say how far apart the colors must be. The
Okabe-Ito guide says colors should differ in brightness and saturation, not only in hue.

- WCAG 1.4.1: "Color is not used as the only visual means of conveying information, indicating an action, prompting a response, or distinguishing a visual element."
- WCAG 1.4.3: "The visual presentation of text and images of text has a contrast ratio of at least 4.5:1, except for the following:"
- WCAG 1.4.11: "The visual presentation of the following have a contrast ratio of at least 3:1 against adjacent color(s):"
- WCAG 1.4.11: "Visual information required to identify user interface components and states, except for inactive components"
- Understanding 1.4.1: "This should not in any way discourage the use of color on a page, or even color coding if it is complemented by other visual indication."
- Understanding 1.4.1: "However, if content relies on the user's ability to accurately perceive or differentiate a particular color an additional visual indicator will be required regardless of the contrast ratio between those colors."
- Okabe-Ito: "Use not only different colors but also a combination of different shapes, positions, line types and coloring patterns, to ensure that information is conveyed to all users including those who cannot distinguish differences in color."
- Okabe-Ito: "Avoid the combination of colors that have the same brightness but different only in hue."
- Okabe-Ito: "For red, vermilion is used since it is recognizable also to protanopes."
- Okabe-Ito: "Colors between yellow and green are all avoided, since they are indistinguishable with yellow and orange."
- Okabe-Ito: "To compensate the low resolution in the recognition of hues, colorblind people tend to be more sensitive to the differences in brightness and saturation."
- Okabe-Ito: "One in twelve Caucasian (8%), one in 20 Asian (5%), and one in 25 African (4%) males are so-called"

Understanding 1.4.1 also says a light green and a dark red pass if they differ by 3:1 in lightness, since that counts as
a second cue, but an outline that is "green for valid or red for invalid" still needs a symbol. Leaves out: the figures
are for red-green color blindness in males, by group. I found nothing that says how many hues a log can hold. The
Okabe-Ito palette is for figures, where a reader matches color to a legend, which is not a log.

### One careful essay, and the studies

Pages: Nikita Prokopov, https://tonsky.me/blog/syntax-highlighting/ ; the Alabaster README,
https://raw.githubusercontent.com/tonsky/sublime-scheme-alabaster/master/README.md ; Sarkar (PPIG 2015),
https://advait.org/files/sarkar_2015_syntax_colouring.pdf ; Hannebauer, Hesenius and Gruhn (2018),
https://link.springer.com/article/10.1007/s10664-017-9579-0. The earlier note has the longer reading of these and of
Beelders and du Plessis. Hannebauer's abstract could not be opened then, and it opened now, so its quotes below are
checked.

The one idea: a color earns its place only if the reader looks something up with it, so color the few rare things.

- Prokopov: "Limit the number of different colors to what you can remember."
- Prokopov: "Truth is, most people don’t do these lookups at all."
- Prokopov: "your code is probably 75% variable names and function calls."
- Prokopov: "Our eyes are way more sensitive to differences in lightness than in color, and we should use it, not try to negate it."
- Alabaster: "Alabaster only highlights things that parser could identify reliably."
- Alabaster: "When highlighting works reliably, your brain learns to rely on it."
- Sarkar: "We observe that syntax highlighting significantly improves task completion time, and that this effect becomes weaker with an increase in programming experience."
- Hannebauer: "We conducted a controlled experiment with 390 undergraduate students in an introductory Java programming course."
- Hannebauer: "The data provided no evidence that syntax highlighting improves novices’ ability to comprehend source code."
- Hannebauer: "The results suggest that syntax highlighting squanders a feedback channel from the IDE to the programmer that can be used more effectively."

Leaves out: all of it is about source code, never a log or a room with many speakers. Sarkar's small study (10 people,
per the earlier note) and Hannebauer's 390 novices point opposite ways, so the studies do not settle whether color helps
reading.

### Outside software: a transit map, a mixing console, an aircraft alert rule

Pages: Transport for London's basic elements standard,
https://content.tfl.gov.uk/tfl-basic-elements-standards-issue-08.pdf and its Elizabeth line design idiom,
https://content.tfl.gov.uk/elizabeth-line-design-idiom.pdf ; Lawo's mc2 36 console manual,
https://docs.lawo.com/audio-production-mc-mixing-consoles/mc36/mc36-operation/mc36-signal-flow/mc36-channel-color ;
Apple's Logic Pro manual, https://help.apple.com/logicpro/mac/9.1.6/en/logicpro/usermanual/chapter_27_section_22.html ;
and 14 CFR 25.1322, as the Federal Register's e-CFR serves it,
https://www.ecfr.gov/api/versioner/v1/full/2026-12-01/title-14.xml?part=25&section=25.1322.

The medical alarm standard (IEC 60601-1-8) is paywalled, and the free previews end before the clause that holds the
colors, so I could not read its color table. 14 CFR 25.1322 is an aircraft rule, not a medical one, and it stands in as
a written alert-color standard that anyone can read.

**Transit map (TfL).** Color is which line. Each line has one color, and the strip at the top of each piece of
information uses it.

- TfL standard: "This page identifies the colours for each of the London Underground lines."
- TfL standard: "Text colour on a line identity strip is either white or Pantone 072 blue."
- TfL standard: "The coloured identity strip at the top of each information piece should use these colours."
- TfL idiom: "Transport for London uses colour as one of the primary signifiers and means of differentiation of individual modes."
- TfL idiom: "as overuse of any one of the core colours could create confusion in the customers mind and dilute the power and impact of the brand."

The standard lists eleven Underground lines, each with one Pantone color (Northern is black), and says the text on the
strip is always white or one blue. What it teaches: a color works as which-one when there are few to tell apart (here
eleven), each is fixed, a person can learn it for good, and the name is always written beside it. What does not carry
over: an authority sets the eleven once and nobody on the street brings their own palette, and the lines never change
by the hour. A room's flows come and go in minutes.

**Mixing console (Lawo, Logic).** Color is the kind of channel, with a default set that the engineer can overwrite.

- Lawo: "Each channel is color-coded for quick identification."
- Lawo: "By default, the following colors are applied: white = input channels; green = aux masters; yellow = groups; red = sums; blue = VCA masters."
- Lawo: "For example, to use red for all mic inputs, yellow for playbacks, etc."
- Logic: "These color assignments are also reflected by Arrange window regions"

What it teaches: five default colors by kind, one place to change them, and a reset button back to the default. The
user's own scheme (red for mics) is a first-class use. The page puts the color on the label background and on buttons in
their off state, and says nothing about alerts. What does not carry over: a console has a fixed set of channels on a
fixed surface, and nothing arrives mid-session that needs a new color.

**Aircraft alert colors (14 CFR 25.1322).** Three alert levels have three color rules, and the rest of the cockpit is
told to stay out of them.

- 14 CFR 25.1322: "Red for warning alert indications."
- 14 CFR 25.1322: "Amber or yellow for caution alert indications."
- 14 CFR 25.1322: "Any color except red or green for advisory alert indications."
- 14 CFR 25.1322: "Use of the colors red, amber, and yellow on the flight deck for functions other than flightcrew alerting must be limited and must not adversely affect flightcrew alerting."
- 14 CFR 25.1322: "Provide timely attention-getting cues through at least two different senses by a combination of aural, visual, or tactile indications."
- 14 CFR 25.1322: "The alert function must be designed to minimize the effects of false and nuisance alerts."

What it teaches: the alert colors are reserved. No other part of the display may use them in a way that blurs an alert,
warning and caution alerts must also reach a second sense, and the false-alert rule is part of the same section. What
does not carry over: pilots are trained for one fixed meaning, and a room has no trained crew. The earlier note says the
branch `origin/research/fabsh-screen-makers` covers aviation alert levels more fully; I did not read it.

## 4. What carries over to fabsh

The setting: a room shows rows of time, name, a one-character sign and text, and a prompt at the bottom. People and
agents type lines, and several flows run at once (a flow is a small pipeline of steps such as builder, ci, reviewer and
merger). The approved rules to test against, from [themes and design
language](../guidelines/foundations/themes-and-design-language.md) and [color](../guidelines/foundations/color.md):

- The accent says only "your turn", and at most one control per view wears it, only while something waits on the person.
- Done, running and stuck are the state colors. Closed has no hue.
- The six pipe colors mark pipes and nothing else.
- Each agent has a swatch color that sits only in its mark and its presence label.
- Text has two gray steps only. A token means one thing.
- A person's theme (Base16, Base24, Ghostty) is mapped once at import, and a repair nudge runs by default.

### Candidate jobs

Strongest support first. "Clash" is with the approved rules above.

| # | Candidate job in a room | From | Clash with the approved rules |
| --- | --- | --- | --- |
| 1 | The sign shows a flow step's state (running, done, stuck), in color, with the word beside it. The color holds only while that is the step's current state. | starship, Pure, p10k, fish, Neovim diagnostics, k9s status | None: these are the state colors. Two limits: keep three (k9s has seven, Neovim five), and let the color expire (see the trace). |
| 2 | The prompt character turns the stuck color for one prompt after a refused line. The makers color it at rest too (starship green, Pure magenta); plain at rest is my change, to keep the accent rule. | starship, Pure, p10k | Must not be the accent. A prompt is always the person's turn, so an accent at rest would be on all the time and break "only while something waits". |
| 3 | Roles as you type: a known verb, an agent name, an unknown name in the stuck color with its word, and the suggestion in the quiet gray. | fish | None. fabsh's page already says colors read the parse's roles and that an unknown name also gets a word. The gray suggestion adds no color. |
| 4 | Remove color from text that comes from outside: ANSI inside a line a sender typed or a program printed is stripped or shown plain in the room. | irssi `hide_colors`, bat, colorprofile | None. It protects the approved rule that a theme is the person's. |
| 5 | Write roles, not shades, and have a plain mode: the same lines read the same with color off. | Base24 roles, bat `base16`, htop monochrome, NO_COLOR, Lip Gloss | Two to settle: pipe colors are fixed Radix steps and the color page says "A brought theme never sets them.", the opposite of a look from the person's theme; and the default nudge moves a person's colors, where NO_COLOR's page says it should be up to the user, not the software author. |
| 6 | The name column takes a color from the name, out of a small swatch, with a way to pin one. Repeat senders show the name once. | WeeChat, irssi script, lazygit | Wider than approved: the agent color is "only inside the agent's mark and its presence label", and nothing says a person gets one. Lesson from the irssi script: keep the alert hue out of the list, which the swatch rule already does. |
| 7 | The room list: a room that waits on you, a room with a stuck flow, a room with new lines. | WeeChat hotlist, irssi activity bar, tmux window flags | WeeChat uses three hues. Here that would be accent, stuck, and no hue (weight and a count for "new"). That keeps to the rules, but "new lines" then has no color at all. |
| 8 | A line that asks a person gets the accent on its sign while it is open. | WeeChat `chat_highlight`, irssi hilight, tmux bell | Real clash. The accent is for a control, at most one per view, and a person may have two questions open. See the trace. |
| 9 | Which flow, when several run in one room: a letter, and perhaps a color. | TfL line colors | Pipe colors mark pipes "and nothing else", and flows are not pipes. TfL has eleven lines and always writes the name, so a letter first and color second fits. |
| 10 | New against old: the time column and the text step down to the quiet gray as a line ages. | p10k grey while stale, git blame by age | Breaks "two gray steps only" if it fades by steps. Pure's red for stale and git blame's red for new would reuse the stuck red for a second job. The weakest support here: no maker colors log lines this way. |
| 11 | Kind of line (a typed line, a system note, a flow event) by hue. | eza, git slots, Base16 categories, Lawo | Clash with "Gray is the default." and with one job per color. Use the sign and weight. |
| 12 | Amount (a cost, a run time, a queue size) as a gradient. | btop, htop, eza sizes | Reuses the state colors for a non-state job. Use the number and a short bar. |

My idea, in order: take 1, 2, 3, 4 and 5 now, since none of them clashes with the approved rules or needs a decision
beyond a word. Ask the owner on 6 and 8, since each widens an approved rule, and show the trace below when asking. Hold
7, 9 and 10 for a trial on the real room. Skip 11 and 12. Confidence about 70%: the makers are strong on 1 to 5 and
silent on a room with several speakers and several flows, so 6 to 10 rest on a thin read, mine.

### A room, traced

A paper test, not a screen. Signs are placeholders: `>` a typed line, `.` running, `+` done, `!` stuck, `?` waits on a
person. Ada and noor are people, scout is ada's reviewer agent, t7 is a flow.

```text
a room, traced (my candidate set, not the designed screen)
time   name   s  text                                        color at this moment
09:01  ada    >  @t7 start                                   name: ada's swatch. sign: plain.
09:01  t7     .  builder: running                            sign: running.
09:14  t7     +  builder: done                               sign: done. The 09:01 line drops to plain.
09:15  t7     .  ci: running                                 sign: running.
09:22  t7     !  ci: failed, 2 tests                         sign: stuck, and the word "failed".
09:22  t7     .  ci: running, try 2                          the 09:22 "!" line drops to plain.
09:31  t7     !  ci: failed, 2 tests                         sign: stuck again. The try 2 line drops to plain.
09:32  scout  >  @t7 look at ci                              name: scout's swatch.
09:40  t7     ?  reviewer asks ada: split the diff?          accent on the sign, while it is open.
09:41  t7     ?  merger asks ada: squash or merge?           also ada's. Accent: where?
(ada's laptop sleeps. At 11:00 she opens it and nine lines arrive at once.)
11:00  ada    >  yes to the first                            accent moves to the 09:41 line.
```

### What the trace broke

- **The stuck red had to expire.** If color follows the line, the 09:22 failure stays red at 09:31, and at 11:00 the
  screen has old red that is no longer true. The prompt makers and p10k all color the present. So a state color lives
  only while its step is in that state, and the line keeps its `!` sign and its word forever. The cost: an hour later
  the history is plain, and a person scans for `!`, not for red. Test: view the log in gray. It still reads, because the
  sign and the word carry the state.
- **Two questions for one person break "one accent".** The accent can sit on only one control. So the oldest open
  question wears it, and the other keeps its `?` sign and the words "waits on you". A count shaped like WeeChat's
  hotlist (`H: 2`) says there are two. When ada answers the first, the accent moves to the second. It never doubles.
  This only works if a question belongs to one person: the same question must not wear the accent on noor's screen. My
  assumption is that the question names who must answer.
- **Replay makes "new" meaningless.** Nine lines arrive at once, so a "new" color has nine lines to mark, which is no
  mark. WeeChat colors the room and shows a count, not lines. Candidate 10 should not be tried before that is solved.
- **Identity colors grow with the room.** With three members the name column adds three hues to the three state hues
  and the accent. With ten members it adds ten, which is more than a person can hold in mind (Prokopov's test). The
  swatch can repeat, as the approved color page already lets pipe colors repeat, and the name stays the real cue. The
  irssi script and WeeChat both leave pinning to the user for the collisions.
- **A line that repeats changes nothing.** A flow that prints `ci: running` every minute never changes a color, so
  nothing flashes. But it fills the log. The irssi script shows a repeated sender once. That idea is cheap here too.

## 5. Where the makers clash, or clash with a goal of ours

- Prokopov (color only what is rare) against irssi, WeeChat and lazygit (color the most common token on a chat line,
  the name): a hashed name color is the opposite of his rule, and (my reading) the biggest source of hues on a chat
  screen.
- WeeChat's three hotlist hues against our one accent: a room list can show its levels with hues, but our rules give
  the accent only to "your turn" and the state colors only to states.
- WeeChat and irssi (a hue for an alert) against tmux (inverted video by default): the first says hue, the second says
  no hue, and both work.
- starship's default (the prompt changes color only) against WCAG 1.4.1 and starship's own other option (shape): the
  tool ships the single cue by default.
- Pure (red for a stale branch) and git blame (red for the newest lines) against our stuck red: red means a
  stale branch in Pure, the newest lines in git blame and a stuck step here, and ours says one token one meaning.
- k9s (seven status colors) and Neovim (five levels) against our three state colors.
- Base24 (a program asks for `base08` and the person's theme decides) against our pipe colors (fixed steps on every
  theme): theirs follows the person, ours does not.
- NO_COLOR (it is up to the user, not the author) and Ghostty's `minimum-contrast` (a setting the person sets in the
  terminal) against our default nudge (the app repairs a theme unasked, and never rewrites the file): the makers keep
  the repair in the person's hands.
- TfL (one fixed color per line, set by an authority) against a room (flows start and end every few minutes, and nobody
  hands out the color): a transit map's lines are few and last for decades.
- The 1.4.1 explainer (color coding is fine if something else says it too) and Prokopov (most colors are never looked
  up) pull in different ways: the first is a floor for access, the second a ceiling for taste, and both can hold.

## 6. What this cannot tell us

- No page here studies color in a shared log with many speakers. The studies of highlighting (Sarkar, Beelders and du
  Plessis, Hannebauer) are all about reading code. Hannebauer's abstract is read here, and Beelders's page was not
  re-read.
- The tool pages give defaults and the knobs, not how often people change them or whether the default helped. I did not
  run any tool or look at any color on a screen. Hex values, contrast and hue distances are not measured.
- The color-blind read is one guide (Okabe and Ito) and WCAG. I did not fetch Wong's Nature Methods note, and no
  simulator ran on any palette here.
- I could not read the medical alarm standard (IEC 60601-1-8). Its free previews stop before the color table, so the
  alert-color rule here is an aircraft rule instead, and it is not a medical one.
- I did not read a primary source for how a transit map's color was first chosen, or for New York's trunk-line colors.
  TfL's table says which color each line has, and that text on a strip is white or one blue. It does not say why.
- tmux's page does not say when an alert flag clears. The WeeChat pages say what the hotlist lists and how to clear it
  by hand, and not what clears it on a visit. The claim that a prompt color goes at the next prompt is my reading of a
  prompt that is drawn fresh each time.
- The irssi pages I read have no nick color setting. The script is a community script from `scripts.irssi.org`.
- The k9s colors are an example skin, not a default I could confirm.
- The trace in section 4 is a paper test. Nobody read a built screen. A close question is already on the approved color
  page's list: whether one accent per view dulls the top bar's count of what waits.
- Ghostty's page does not state the default of `minimum-contrast` in the part I read.
- Pages that failed: TfL's digital colour standard blog (behind a login), the Joint Commission's alarm safety alert
  (blocked by the site's firewall), btop's themes README (404), and the CLICOLOR page at its first address (404; it
  lives at `/clicolors/`, which I read). The IEC 60601-1-8 table is above.
- The quote check is a script: each quote must appear in one of the pages named in its block, with spaces and curly
  quotes evened out. A second pass checked the 126 quotes that carry a label ("tig:", "Pure:") against that one page.
  Section 3 holds 177 quotes, and all 177 matched.
- Pages change. Every fetch was on 2026-12-15, and the tmux, Vim, WeeChat and htop pages are the main or stable
  branch of that day, not a pinned release.
