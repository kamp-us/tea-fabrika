---
summary: What the people who make highlighting themes, studies of highlighting, the language server protocol and terminal conventions say about a little color in text; and how air traffic strips, mission control voice loops, theater cue calling, railway block instruments and ward whiteboards show who owns what and who waits on whom; ends with five ideas for a room shared by people and agents.
---

# Color in text, and boards shared by many hands

Question: a screen design for fabsh (a shell where people and agents share one room's log) came out crowded. Every line
carried a sender, a mark, the text and a time, all in one color. The owner asked for a little color, one or two tones,
the way highlighting helps a terminal user, and for ideas from far outside software. Two parts. Part A: what do the
makers of color themes, the studies of highlighting, the language server protocol and the terminal world say about a
little color in text? Part B: how do shared live boards outside software show what each thing is doing, who owns it and
what waits on whom, with very little?

Read on 2026-12-14. Every quote below came from a page or paper that was fetched and saved as text, and each quote was
checked against that saved text (the count is in the last section, on what this cannot tell us). Where a
source could not be read, the section says so. A sentence that starts "My idea" is mine, not the source's.

This builds on two things already in the repo. The color page,
[color](../guidelines/foundations/color.md), decides how panes, pipes and states use Radix steps. The earlier research
note on the branch `origin/research/fabsh-screen-makers` (file `.kalfa/research/fabsh-screen-makers.md`) covers aviation
alert levels, the dark cockpit, kitchen ticket screens and sound desks. None of that is repeated here. This note adds
color in text lines, studies that measured it, and five other boards.

## The short answer

- **The people who made the best-known minimal themes agree on one rule: color only what a reader looks for, and few
  enough colors to remember.** Prokopov names four. Simurai names two hues. Pike says none.
- **The studies are weak and mixed.** One small study (10 people) found a faster answer with color, by about 8 seconds
  at the median, shrinking with experience. One study of 34 found no significant difference. One study of 390 novices
  found no evidence of a benefit. We found no study of a log of events, so nothing measured here speaks to fabsh itself.
- **Color by meaning, not by shape of the text, already has a standard.** The language server protocol marks each token
  with one type and any number of modifiers. A theme decides which of them get a color, and may ignore the rest.
- **Terminals never fixed the colors.** The sixteen ANSI colors are names, and each theme picks the shade. That is why
  themes remap them and why a program that wants to be readable cannot count on a shade.
- **The boards outside software use place, possession and spoken words far more than color.** A strip you hold is yours.
  A strip pushed out of line asks for a look. A "standby" is answered, then a single "go" starts the cue.

## Part A: color and type in text

### Nikita Prokopov, "I am sorry, but everyone is getting syntax highlighting wrong"

Page: https://tonsky.me/blog/syntax-highlighting/ (October 15, 2025). He is the maker of the Alabaster theme.

The one idea: a color only helps if you can look something up with it. Color to meaning, or meaning to color, from
memory.

What it shows and what it leaves out:

- He keeps four colors, and says what each is for: green for strings, purple for constants, yellow for comments, light
  blue for top-level definitions. Variables, function calls and keywords get none.
- He keeps color for things there are few of: "That’s why I don’t highlight variables or function calls" because code
  is mostly those. This is the rule that something rare stands out only if the common things stay plain.
- He turns off bold and italics too: "This goes into the same category as too many colors."
- He reserves red for errors: "We don’t use red here because you usually need it for squiggly lines and errors."
- He argues for lightness over hue: "Our eyes are way more sensitive to differences in lightness than in color, and we
  should use it, not try to negate it."

Quotes, exact:

- "If everything is highlighted, nothing is highlighted."
- "Highlighting everything is like assigning “top priority” to every task in Linear."
- "Limit the number of different colors to what you can remember."
- "Truth is, most people don’t do these lookups at all."
- "Highlight names and constants. Grey out punctuation. Don’t highlight language keywords."
- "Comments should be highlighted, not hidden away."

His own test is worth borrowing: close your eyes and say what color your theme uses for class names. If you cannot,
the theme "is not functional" in his words, and gives comfort only.

My idea: the log has the same problem. A sender name on every line is the "variable" of a log, there on all of it, so
it should be the quiet part. Color belongs on the rare lines: the ones that wait on a person, or that failed.

### Alabaster's own README

Page: https://github.com/tonsky/sublime-scheme-alabaster (the README on the default branch).

The one idea: only mark what you can mark reliably, or the reader learns to distrust the marks.

- "Alabaster only highlights things that parser could identify reliably."
- "When highlighting works reliably, your brain learns to rely on it. When it’s not reliable, your brain spends
  precious brain cycles to re-check everything it sees on the screen."
- It ships a variant that colors the background instead of the text: "The idea is that it is easier to read when all
  text is black rather than when it changes color every few words."
- It ships a no-color variant: "Alabaster Mono and Alabaster Dark Mono are monochromatic version, with only cursor and
  occasional errors/search results highlighted."

My idea: a log line knows its own kind, so a mark on it can be exact. Never color on a guess, such as a pattern in the
text that "looks like" a failure.

### DuoTone themes (simurai)

Page: https://simurai.com/projects/2016/01/01/duotone-themes (the maker's own project page, January 2016). A second
maker page, the theme's README, says the same: https://github.com/simurai/duotone-dark-syntax (marked deprecated).

The one idea: two hues, many shades. Only the important parts get the strong shade.

- "DuoTone themes use only 2 hues (7 shades in total). It tones down less important parts (like punctuation and
  brackets) and highlights only the important ones."
- "This leads to a more calm color scheme, but still lets you find the stuff you’re looking for."
- The README counts 8 shades where the project page counts 7. The two pages disagree, so we give no shade count.
- What the pages leave out: no reason why two hues, and no test. The claim "lets you find the stuff" is not measured.

My idea: two hues plus a gray ramp is a size we could hold in our heads: one hue for what needs a person, one for
who, and gray for the rest. It is the same count the owner asked for.

### acme and Rob Pike

Rob Pike wrote acme. We found no page in which acme's own documents give a stance on highlighting. The paper "Acme: A
User Interface for Programmers" (https://usenix.org/legacy/publications/library/proceedings/sf94/full_papers/pike.pdf)
says nothing on color or highlighting (we searched the saved text for the words color, grey, shade, bold and font and
found none).

What we found is Pike's own words in a public mailing list thread, October 27, 2012:
https://groups.google.com/g/golang-nuts/c/hJHCAaiL0so

- "Syntax highlighting is juvenile."
- "I grew up and today I use monochromatic numerals."

A colleague, Russ Cox, describes how acme looks (https://research.swtch.com/acme, September 17, 2012): "it’s the
one with nothing but yellow windows and blue bars on the screen." That is a description by someone else, not the
author's stance.

What this tells us: the strongest first-party argument for no color is one sentence of opinion with no measure behind
it. My reading of the acme look: its two tones (yellow body, blue bars) mark the kind of region, not the meaning of
words.

My idea: acme's blue bar is a header that is always the same kind of thing. A room could keep one fixed bar color for
who and when, and leave the words alone.

### Studies that measured highlighting

Three studies. None used a log, and none used a room with more than one speaker.

**Sarkar, "The impact of syntax colouring on program comprehension" (PPIG 2015).**
https://advait.org/files/sarkar_2015_syntax_colouring.pdf (author's copy). What was measured: 10 people, an eye
tracker, a within-subjects design (each person did both highlighted and plain tasks), Python snippets, time to finish.

- "We observe that syntax highlighting significantly improves task completion time, and that this effect becomes weaker
  with an increase in programming experience."
- "Task completion times for highlighted versions of the tasks were significantly lower (WSRT: T = 136, p = 0.047). The
  difference in medians is 8.4s."
- "We did not find a significant effect of highlighting on fixation counts, fixation durations or prompt fixations."
- It warns about its own result: "However, this may be a consequence of the brevity of the tasks".
- It repeats older work on color and search: "Evidence suggests that colouring tokens in text has no effect on the
  speed of visual search when the colour of the target is unknown, but when the colour of the target is known, search
  times are considerably smaller". That is the same point Prokopov makes: color helps when you know what you want.

How big: p = 0.047 is just under the usual bar of 0.05, with 10 people. The gap is 8.4 seconds at the median. Treat it
as a hint, not a result.

**Beelders and du Plessis, "Syntax highlighting as an influencing factor when reading and comprehending source code"
(Journal of Eye Movement Research, 2016).** https://bop.unibe.ch/JEMR/article/download/2429/3623/8674. What was
measured: 34 student programmers, an eye tracker, black-and-white code against color code.

- "Number of fixations, fixation durations and regressions were all higher for black-and-white code than for colour
  code but not significantly so."
- "Subjectively students indicated that the colour code snippets were easier to read and more aesthetically pleasing."

How big: the numbers went the way color predicts but did not clear the bar. People liked color more than it helped them.

**Hannebauer, Hesenius and Gruhn, "Does syntax highlighting help programming novices?" (Empirical Software
Engineering 23, 2018, DOI 10.1007/s10664-017-9579-0).** We could not open the paper: the publisher's page and its PDF
sit behind a bot check, and we did not go around it. What follows comes from the abstract as printed in a search
result, so it is not checked against saved text, and the quotes are marked as unchecked in the last section.

- Reported: a controlled experiment with 390 undergraduates in an introductory Java course; "The data provided no
  evidence that syntax highlighting improves novices’ ability to comprehend source code."
- Reported: "The results suggest that syntax highlighting squanders a feedback channel from the IDE to the programmer
  that can be used more effectively."

How big: the biggest of the three, and the only one with no benefit at all. If the abstract is right, the "channel"
idea matches Prokopov: color is a scarce channel, and spending it on everything wastes it.

What the three do and do not say, taken together:

- The effect, where there is one, is a little faster work for people who are new, and it fades with practice.
- None tested few colors against many. Sarkar says so: "It was not within the scope of this study to investigate the
  impact of different colouring schemes".
- The studies tested reading code a person wrote. A log is read by scanning for the line that needs you.

My idea: the safest reading is that color costs little and helps a little, so a small, stable set is a fair bet. It is
not proof that color on a log helps. A short trial on the real room (time to find the line that waits on you, with and
without the tone) would settle it for us.

### Semantic highlighting: color by meaning

Pages: the protocol text,
https://github.com/microsoft/language-server-protocol/blob/gh-pages/_specifications/lsp/3.17/language/semanticTokens.md
(the language server protocol, version 3.17), and Visual Studio Code's guide,
https://code.visualstudio.com/api/language-extensions/semantic-highlight-guide

The one idea: a token has a type and some modifiers, and the program that knows the meaning says them. The editor does
not guess from the shape of the text.

- "Semantic tokens are used to add additional color information to a file that depends on language specific symbol
  information."
- "Tokens are represented using one token type combined with n token modifiers."
- "A token type is something like `class` or `function` and token modifiers are like `static` or `async`."
- Types and modifiers can grow: "clients are allowed to extend these and announce the values they support in the
  corresponding client capability."
- The built-in modifiers include `declaration`, `readonly`, `static`, `deprecated` and `defaultLibrary` (the file lists
  them in the `SemanticTokenModifiers` enum).
- It layers on top of the shape-based pass. VS Code: "TextMate grammars work on a single file as input and break it up
  based on lexical rules expressed in regular expressions."
- "Themes can opt in to use semantic tokens to improve and refine the syntax highlighting from grammars."
- "The editor applies the highlighting from semantic tokens on top of the highlighting from grammars."

What it leaves out: it says what a token is, not which color it gets. The theme chooses. The protocol gives no advice
on how many colors.

My idea: this is the model for a room line. Each line has one kind (message, question, step started, step failed) and
some modifiers (waiting on a person, mine, answered, replaced). The theme maps a few modifiers to a tone and ignores
the rest. A theme a person brings keeps working, since it only opts in to the tones it wants. The base layer stays plain
text, and the meaning layer sits on top, as in the editor.

### Terminal conventions

**The sixteen colors are names, not shades.**

- The xterm control sequences list the codes by name: "Ps = 3 1 ⇒ Set foreground color to Red." (page:
  https://invisible-island.net/xterm/ctlseqs/ctlseqs.html). Codes 30 to 37 name eight colors, and 40 to 47 name the same
  eight for the background.
- The same page says the first color terminals differ: "The DEC terminal's use of color is known to differ from xterm".
- Windows Terminal states it plainly: "Windows Terminal lets you define your own color schemes, either by using the
  built-in preset schemes, or by creating your own scheme from scratch." A scheme there is sixteen named slots, plus
  foreground, background and a few more
  (https://learn.microsoft.com/en-us/windows/terminal/customize-settings/color-schemes).
- iTerm2 says why this causes trouble: "Because ANSI colors are configurable, apps have a hard time avoiding this
  problem." The problem is text too close to the background. Its fix is a setting that "has the effect of shifting text
  colors that are similar to their background colors closer to black or white."
  (https://iterm2.com/documentation-preferences-profiles-colors.html)
- Solarized is a theme's own page about this: "Solarized is a sixteen color palette (eight monotones, eight accent
  colors) designed for use with terminal and gui applications." And: "Solarized reduces brightness contrast but, unlike
  many low contrast colorschemes, retains contrasting hues (based on colorwheel relations) for syntax highlighting
  readability." (https://ethanschoonover.com/solarized/)

So themes remap the sixteen because the programs ask for "red" and the person decides what red looks like on their
screen and in their light. A program that writes red gets the person's red.

**Colors name kinds of thing.**

- `ls` colors by what a file is: "The program ls(1) uses the environment variable LS_COLORS to determine the colors in
  which the filenames are to be displayed." The keys are kinds: NORMAL, FILE, DIR, LINK, ORPHAN, MISSING. The ORPHAN
  entry is a trouble case: "Specifies the color used for an orphaned symbolic link (one which points to a nonexistent
  file)." If it is not set, it falls back to the LINK color.
  (https://man7.org/linux/man-pages/man5/dir_colors.5.html, the Linux man-pages page; the GNU manual page timed out.)
- `git` keeps one setting per part, and each part is a role: "<slot> specifies which part of the patch to use the
  specified color". The diff slots include `old (removed lines), new (added lines)`, and the status slots include
  `untracked (files which are not tracked by Git)`. Git lets the user change each one.
  (https://git-scm.com/docs/git-config)

**The reader may turn color off.**

- "Command-line software which adds ANSI color to its output by default should check for a NO_COLOR environment
  variable that, when present and not an empty string (regardless of its value), prevents the addition of ANSI color."
  (https://no-color.org/) The page calls it an informal standard, proposed in 2017.

What this teaches, in short: a terminal program says what a thing is (an old line, a new line, a broken link) and the
reader's setup decides the shade and whether there is any shade. The color page of this repo already works the same way
for themes a person brings.

My idea: give each tone a job name (for example "waiting" and "who"), never a shade. Then a plain-text mode and a
brought theme both work, and the "second cue" rule on the color page still holds, since every tone keeps its word.

**Bloomberg.** The brief asked for Bloomberg's own writing on color in its terminal. We found its post on designing
the terminal for color accessibility (techatbloomberg.com) through search, but both of its servers refuse an automated
read (403 and a "Are you a robot?" page), and we did not go around that. So nothing from Bloomberg is quoted here.

## Part B: boards shared by many hands

### Air traffic flight progress strips

Pages: the FAA's controller order, JO 7110.65BB, chapter 2, section 3 (read as served on 2026-12-14):
https://www.faa.gov/air_traffic/publications/atpubs/atc_html/chap2_section_3.html. And a design paper hosted by NASA,
Doble and Hansman of MIT, "Preliminary design and evaluation of portable electronic flight progress strips"
https://ntrs.nasa.gov/citations/20030068998

The one idea: one strip per aircraft, kept by hand, and the strip's place is the status.

What the order requires:

- "Unless otherwise authorized in a facility directive, use flight progress strips to post current data on air traffic
  and clearances required for control and other air traffic control services."
- "Maintain only necessary current data and remove the strips from the flight progress boards when no longer required
  for control purposes."
- A fixed form with numbered spaces: "must be entered in the correspondingly numbered spaces".
- A strip is changed by crossing out, never by erasing: "Do not erase or overwrite any item." And: "Write the new
  altitude information immediately adjacent to it and within the same space."
- Clearance status is a short symbol and a dash: "Use an appropriate clearance symbol followed by a dash (-) and other
  pertinent information to clearly show the clearance status of an aircraft."
- The abbreviations include one for a missing step: N is "Clearance not delivered". Another says whose it is: Z is
  "Tower jurisdiction".
- "Control status of aircraft must always be current."

What the design paper adds, which the order does not say:

- "Possession of the FPS, either by holding it or placing it in a controller’s strip bay, conveys ownership of a
  flight." (FPS means flight progress strip.)
- "When a controller wants to draw attention to a particular flight, the position of the FPS in the strip bay can be
  offset".
- "the FPS acts as a surrogate to the aircraft as it moves through the air traffic control system and serves as a record
  of the control actions that were used for a particular flight."
- It lists a plain benefit: "The controller can move the strip to simultaneously observe traffic out the window and
  look at or annotate the FPS, which minimizes head-down time."

What it shows: who has the flight (the holder), the clearance, the order. What it leaves out: any color for urgency in
the order itself. The mark is a symbol, a place or an offset. One reading we cannot check here: this is one tower
design paper. We did not read Mackay's study of paper strips, because its host failed the secure connection check.

My idea: three things to steal. First, ownership by possession: a line or a step belongs to whoever holds it, and
passing it is a visible act. Second, a push out of line (offset) as a way to say "look here" with no new color. Third,
fix a line by adding next to it, and keep the old one visible but crossed out.

### NASA mission control voice loops

Pages: the paper by Patterson, Watts-Perotti and Woods, "Voice loops as coordination aids in Space Shuttle Mission
Control" (Computer Supported Cooperative Work 8, 1999). Author-hosted copy marked "in press":
https://www.interruptions.net/literature/Patterson-CSCW-JCC99.pdf. NASA's record of the printed version, with the same
abstract: https://ntrs.nasa.gov/citations/20040088098. We found no other NASA page that explains the loops, and we did
not look for audio recordings.

The one idea: many channels at once, each a loop, and a person can listen to many but talk on one.

- "Voice loops allow practitioners to listen in on relevant communications without disrupting their own activities or
  the activities of others."
- "Each controller typically monitors a minimum of four loops in parallel: the Flight Director loop, the Air-to-Ground
  loop, the Front-to-Back loop, and a conference loop."
- "Only one channel at a time can be set to the talk mode, although many channels can be monitored at the same time."
- Rights differ per loop: "By formal communication protocols in mission control, flight controllers have privileges
  to speak on only a subset of the loops they can listen in on."
- A loop is kept important by keeping it narrow: "Because of the importance of this loop, only issues of high
  significance are discussed on it, and communication is kept clear and concise."
- Each person tunes their own mix: "Controllers increase or decrease the salience of particular loops by using loop
  volume controls to adjust relative loudness."
- The tempo of talk is a signal: "it is possible for controllers to track the cascade of disturbances in shuttle
  systems by tracking the escalation of activities that occur in response to these disturbances."
- Passing a summary is the point: "Instead of passing raw data about related systems from one controller to another,
  voice loops allow controllers to pass integrated, event-level information between controllers monitoring
  interconnected systems."
- Listening is a skill of noticing a break from normal. The paper quotes a study of aircraft carriers, which found that
  "seasoned personnel do not listen so much as monitor for deviations, reacting to almost anything that does not fit
  their expectations."
- The way to ask for a moment is a protocol: "The person who is called should then respond with either Standby or Go
  ahead." (the person is named first, then the caller says who they are).
- A rare override exists: "The Break! Break! communication is an explicit protocol that is rarely used and would
  instantly gain the attention of mission controllers."

What it shows: who is on which loop, and how busy each is. What it leaves out: anything written. The loops are audio
only.

My idea: a room could keep a few lanes (one for the whole room, one per task, one per person and their agent), and let
each person set which to follow and how loudly (how much of it shows). Speaking would stay on one lane at a time.
"Standby" gives a busy person a way to say "not yet" without the other party hanging. An agent busy with a long step can
use it. The same note shows a risk: the loops work for trained, assigned staff. A room of strangers may need default
lanes.

### Theater cue calling

Pages (school guides, then one trade site):

- University of Central Florida, Theatre UCF Stage Management Handbook (2024):
  https://cah.ucf.edu/performingarts/wp-content/uploads/sites/46/2024/08/Stage-Management-Handbook.pdf
- Emerson College, stage management handbook (2013):
  https://websites.emerson.edu/emerson-stage-production/wp-content/uploads/sites/8/2014/07/SM-Handbook-2013_final.pdf
- Central Connecticut State University, stage management handbook (2025):
  https://www.ccsu.edu/sites/default/files/2025-08/Updated%20SM%20and%20ASM%20Handbook%202025%20mf.pdf
- Theatrecrafts, a trade glossary site and not a school or union guide (we found no union guide that was open to read):
  https://theatrecrafts.com/pages/home/topics/stage-management/calls-and-cans/

The one idea: a cue is two calls. "Standby" gets the person ready, and one word, "go", starts it.

- Emerson: "Standby: Typically given about 10 seconds (a line or two) prior to the cue." And: "This gives time for the
  technician to put their hands in position."
- Emerson: "GO: The execution of the cue." And a strict rule: "ALWAYS, avoid saying, “go” over headset unless you are
  calling a cue."
- Emerson sets a longer first notice for people who need to move, and only when needed: "Warnings are used after a
  specific department as gone a significant amount of time without having to execute a cue." (the spelling is the
  handbook's)
- Emerson on a light with no voice: "Cue Lights - Used to cue actors to enter. They are also used to cue special effects
  and scene changes. On = Standby, OFF = GO."
- CCSU: "Each cue should follow a verbal Standby over the headset."
- CCSU: "Ensure all Operators know they should respond to a standby call by saying “Standing.”" The sample exchange is:
  "Standby Light Cue 50", the board operator answers "Lights", then "Light Cue 50, Go".
- CCSU lets one call cover many: "Standby Light Cues 52 thru 55 and Sound Cues L and M."
- UCF, in its list for the props crew: "Never interrupt between a Standby and GO."
- Theatrecrafts: "Go is the only word that can be used to initiate a cue." And: "Every cue should have a standby."
  Also, it adds: "Avoid using the word “Go” in any conversations."

What it shows: who is ready, and exactly when the next thing happens. What it leaves out: why. A call names the
department, so many people can be on one headset, and only the named one answers.

My idea: this is the clearest picture of a human approval for an agent. The agent says "standby" with what it will do,
the person answers "standing by" and nothing happens, and later one fixed word releases it. A quiet window between the
two, and one reserved word that is never used in talk, keep it from firing by accident.

### A railway signal box: the block instrument and the bell

Pages: the Rail Accident Investigation Branch (RAIB, the UK's government accident investigator), "Fatal accident at
Moreton-on-Lugg, near Hereford, 16 January 2010", Report 04/2011:
https://assets.publishing.service.gov.uk/media/547c8ff3e5274a4290000191/R042011_110228_Moreton_on_Lugg_v2.pdf. A fatal
accident, so this note quotes only what the report says about the instruments.

The one idea: a stretch of line holds one train at a time, and the signaller who would receive the train says yes by
setting a three-state instrument. A bell carries the question.

- The rule: "A signalling principle that permits only one train in a block section at any time." (RAIB glossary,
  "absolute block principles")
- The question: "The signaller at Moreton-on-Lugg is offered a train from Leominster by means of bell-code
  communication."
- The answer is an act by the receiver: "If he can accept the train (because the previous train has cleared the block
  section), he sets his block instrument to ‘line clear’."
- The next states: "The signaller at Moreton-on-Lugg acknowledges this, and sets his block instrument to ‘train on
  line’." The third state, "normal", is where the instrument rests when nobody has asked.
- The bell: "A means of communication between adjacent signal boxes, in absolute block areas, using a Morse-type key
  and single-stroke bell." (glossary, "bell code")
- The report's finding, on two sources of status: the signaller looked at a computer and not at the instrument he had
  just set. The report says the instruments and the register book provide "a more reliable indication than TRUST of
  the status of approaching trains." (TRUST is "A computer system that processes reports of train operation and compares
  it with the scheduled timetable.") Why it lagged: "TRUST information is input manually." And: "the TRUST computer does
  not always give the most accurate indication of train location."
- The cost of looking at the wrong one: "the signaller was apparently drawn into consulting the TRUST computer and did
  not recall that he had just set his block instrument for train 1W85."

What it shows: a promise made by the receiver, in three states, with a written time for each bell. What it leaves out:
anything about why a train is late. We looked for a first-party page on the train describer (the board that shows the
train's code in each section) and did not find one that we could read. The one page that explains describer berths, a
community wiki, refused our fetch.

My idea: the useful part is where the state is set. A "line clear" is set at the moment of the promise, by the person
who made it, in front of them. A feed that reports later should never override it. In a room, the fact that agent-2 has
the lock on the build should be set by the act of taking it, and a later status feed should show next to it, not over
it.

### Hospital ward whiteboards

Pages: Hertzum and Simonsen, "Visual overview, oral detail: The use of an emergency-department whiteboard"
(International Journal of Human-Computer Studies 82, 2015), the peer-reviewed version from the university's open
archive: https://rucforsk.ruc.dk/ws/files/55679121/IJHCS2015_postprint.pdf. And a survey of patient whiteboards at a US
hospital (PMID 20394030), abstract read through the Europe PMC record:
https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:20394030%20AND%20SRC:MED&resultType=core&format=json
(PubMed itself refused an automated read).

The one idea: the board is a quick overview that anyone can read, and a person fills in the detail by talking.

The ED study watched a Danish emergency department for 116 hours over two four-week periods.

- The board is a table: "Both whiteboards gave one row of information about each patient." The fields: room, triage
  level, assigned nurse, assigned physician, lab status, next department, and porter status.
- The only color on the board is a rating: "triage level (a five-level color code indicating severity)". On the
  dry-erase board, "Information on the dry-erase whiteboard was handwritten, except the triage level which was
  indicated by colored magnets."
- The finding: "coordination is accomplished through a highly intertwined process of technologically mediated visual
  overview combined with orally communicated details."
- The oral part carries the weight: "The oral details serve to clarify and elaborate information at a more
  fine-grained level than the overview information on the whiteboard".
- A person tends to treat the board and its keeper as one thing: "the ED clinicians tend to perceive the whiteboard and
  the coordinating nurse as a unit, rather than as two separate entities." Changing the board counts as telling the
  nurse.
- A warning from the paper, citing earlier work: "in dynamic contexts recordings may quickly become outdated and, as a
  result, misinform action."
- It sets itself against a well-known rule: "Overview first, zoom and filter, then details-on-demand". Its claim is that
  the rule misses the people.

The survey asked 104 bedside nurses, 118 resident physicians and 31 hospital physicians at one hospital about patient
whiteboards.

- "Nurses were far more likely to use and read whiteboards than physicians."
- "Most respondents believed that nurses should be responsible for accurate and updated information on whiteboards".
- "unavailability of pens was the greatest barrier to use". Small things stop a board from being kept current.

What it shows: who is assigned, what is the state, one color for severity. What it leaves out: history, and the
reasons. We could not read Wears and others' paper on emergency department status boards (Cognition, Technology and
Work 2007), which the search turned up and which looks closer to our question; its publisher blocked automated reads.

My idea: keep the board to one row per thing, with one rating that uses color, and one keeper who is named. Add
how to ask for detail (a person or agent to ask). A single severity color on a table of plain rows is the closest
outside precedent for one or two tones.

## Five ideas most worth stealing

1. **Give each tone a job you can say from memory, and keep the count at two.** (Prokopov, Alabaster, DuoTone,
   Sarkar's note that a known target is found faster.) One tone for waiting on a person. One tone for who, used
   lightly. Gray for the rest, plain for the text. Name tones by job, not shade, so brought themes and plain mode work
   (xterm, iTerm2, `NO_COLOR`).
2. **Take the tone from the line's own kind and flags, never from guessing.** (LSP semantic tokens; Alabaster's
   "reliably" rule.) A line has a kind and a few modifiers. Only modifiers get a tone, and a theme may opt out.
3. **Use place and possession where you would use color.** (Flight progress strips.) Whoever holds a step owns it.
   Pushing a line out of order says "look here". A fix is added next to the old text, with the old text shown crossed
   out. A step leaves the board when it is not needed.
4. **Make an approval two calls: standby, then go.** (Theater, voice loops.) A named standby, an answer ("standing
   by"), a quiet window, and one reserved word to start it. The standby also lets a busy person say "not yet" without
   hanging the caller.
5. **Set the state at the moment of the promise, by the one who makes it, and let a feed only sit beside it.** (Railway
   block instrument and the RAIB finding; the ward board's warning about stale records.) Show a delayed or computed
   status next to the hand-set one. If the two disagree, show that.

A trace of ideas 1, 2 and 5 together, with the awkward case in it:

```text
09:02 sam     run the tests                       plain
09:02 agent-1  started tests                       plain, gray name
09:03 agent-1  12 passed, 1 failed                 plain
09:03 agent-1  asks: retry the failed one?         tone "waiting" (kind: question, flag: waiting on sam)
09:04 agent-2  started lint                        plain
09:04 agent-2  asks: delete build cache?           tone "waiting" (flag: waiting on sam)
09:05 sam     yes retry                           plain; answers 09:03, so its tone is dropped
09:05 agent-1  retry passed                        plain
09:06 agent-2  asks: delete build cache?           same question again after a restart
```

Tone follows the state, not the line's birth: at 09:05 the 09:03 line goes plain. Two questions at once is fine, since
the count is the signal. The 09:06 line is the one that breaks it. Is it a new question, or the old one repeated? If
the room tones it, the person sees two waiting lines for one question. If the room replaces the old one, the person
loses the first line's place in the log. A rule is needed: a repeat of an unanswered question moves the tone to the new
line and crosses out the old, the way a strip is corrected. And a question aimed at someone else must not tone the line
for sam. None of the sources shows how to show a question waiting on a different person. The ward board comes closest
(a column for "assigned").

## Not found

Each item was looked for on a first-party page and not found there, so it is not stated as fact above.

- **Bloomberg's own writing on color in its terminal.** Its servers refuse an automated read. Nothing is quoted.
- **Hannebauer and others' paper itself.** The publisher's page is behind a bot check. Only the abstract as shown in a
  search result is used. The details (the tasks, the size of any difference) are missing.
- **Acme's own stance on highlighting.** Pike's paper on acme does not mention it. Pike's stance is one mailing list
  message. No acme manual page says no highlighting.
- **A reason for DuoTone's two hues.** The maker's pages do not give one, and give no test. The pages also disagree on
  the shade count (7 and 8).
- **A study of color in a log or chat stream.** All three studies are about reading code. We did not search for studies
  of color in logs.
- **Mackay's study of paper strips.** Its host failed the secure connection check, and we did not read it.
- **A union stage management guide.** We read three school handbooks and one trade site.
- **A train describer from a first-party page.** The one page we found that explains describer berths is a community
  wiki, and it refused automated reads.
- **Wears and others on emergency department status boards.** The abstract is not open to read, and the publisher
  blocks automated reads.
- **An ls color description from GNU's own manual.** The GNU server timed out. We used the Linux man-pages page.
- **How strips or boards fare with a software agent in the loop.** Nothing here has one.

## What this cannot tell us

- **Whether any of this helps a fabsh log.** The studies are about code. The boards are run by trained people in fixed
  roles. A room has strangers, agents and a log that is read after the fact.
- **Size of any effect.** The studies are small or have no measurable benefit. The one result under 0.05 has 10 people.
- **How it feels.** These are papers, manuals and handbooks, not tests with users in a room. A short trial on the real
  screen is the cheap way to know.
- **Whether handbooks match practice.** A school handbook says what the school teaches. A professional stage manager
  may call a show differently.
- **Quotes.** 107 quotes were checked against the saved page text: 105 by a script, and 2 by hand, because a hyphen
  broke a word across lines in one PDF (Sarkar) and a glossary sat in two columns in another (the RAIB report). Two
  quotes were not checked: both come from the Hannebauer abstract, which we saw only in a search result. The script
  ignored quote marks, hyphens at line ends and ligatures, and changed no words. We did not view any page in a
  browser. Patterson's copy is a pre-print marked "in press", so its wording may differ a little from the printed paper.
  The survey abstract came through the Europe PMC record, as its section says.
- **Anything after 2026-12-14.** Pages change.
