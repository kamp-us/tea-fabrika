---
summary: How the first shared machines and radio nets handled many voices, whose turn it is, who is here and what needs an answer now (SAGE, CTSS, Multics, ITS, NLS, PLATO, Unix, Zephyr, bulletin boards, CompuServe CB, radio voice procedure and message precedence), with checked quotes, five ideas worth stealing for a room shared by people and agents, and what we could not find.
---

# How the first shared machines let many people take turns

Question: how did early computing let many people, and their programs, share one machine, one screen or one channel, and how did they take turns? Each section says the problem, the fix, the cost, exact words, and one idea for a room shared by people and agents. The idea lines are labeled "My idea". Everything else is what the source says.

Read this before you draw a new screen for the shared room. It is the first-principles round: the same problems were solved from 1958 on, with teletypes, a few light bulbs and a radio. It builds on the checked list of modern makers in `.kalfa/research/fabsh-screen-makers.md` (branch `research/fabsh-screen-makers`) and does not repeat it. It also stays out of the teletype line discipline, scrollback, curses, tmux, acme, Emacs, notebooks, IRC and its kin, Zulip, Matrix, Discord, Slack, GitHub timelines, flight strips, mission control voice loops and theater cue calling. Other helpers hold those.

Method: one agent read first-party pages on 2026-12-14 and saved each as text. Every quote below was machine-checked against that saved text, after dropping line breaks and ignoring quote and apostrophe marks. First-party here means the original manual, paper, report or transcript, the system's own documentation, a first-person account by the person who wrote the feature, or a museum or archive holding the original. A page is marked when it is weaker than that. A few pages are scans read by text recognition, so I quote only the clean sentences from them.

Words. "Console" is a keyboard and printer or screen wired to the machine. "Proword" is a standard spoken word with one fixed meaning, such as "roger". "Net" is a group of radio stations on one channel, run by a "net control station". "Precedence" is a label on a message that says how fast it must move. "Absentee" is a program that runs for a user with no terminal attached (Multics). "Instance" is a sub-channel inside a Zephyr class.

## The five ideas most worth stealing (all mine, ranked)

1. **Let each person pick `take it now` or `hold it`, and let the sender add `only if they will see it now`.** Multics did both with `accept_messages`, `defer_messages` and the `-express` flag (docs from 1982 to 1987, from a 1960s design). Unix `mesg` and CTSS `ALLOW` and `FORBID` did the same. The default matters most: Unix started with writing allowed, and the mess that caused led programs like `roff` and `pr` to shut messages off while they print.
2. **Give the room a few turn words with one meaning each.** `over` (you go), `out` (no answer needed), `roger` (I got it), `wilco` (I got it and I will do it), `wait` (hold, with a clock), `say again`. The 1971 Unix `write` manual already asked people to type `(o)` and `(oo)`. The FAA adds the two that matter most for agents: `roger` must not answer a yes or no question, and `stand by` is not an approval or a denial.
3. **Let the sender label how urgent a message is, with a few levels, and charge for misuse.** The military has four (flash, immediate, priority, routine), each with a speed goal and a break-in rule. The manual says judicious assignment "cannot be over emphasized", and CTSS got its first mass-mailing abuse about 1971. The label belongs to the sender. The reply does not inherit it.
4. **Make "who is here" a list with kinds, and let people hide without it looking like absence.** Multics `who` listed interactive, absentee (no terminal) and daemon users, with a star on absentees. Zephyr's `zlocate` printed "Hidden or not logged-in", on purpose, for both cases. Unix `finger` put idle time and a write-allowed star on one row.
5. **Show live typing in one band per voice, let watchers watch without typing, and keep one hand on the controls.** Talkomatic (PLATO, 1973) gave each speaker a band, sent every key as typed, capped speakers at five and let any number watch. Engelbart's 1968 demo gave two people two pointers on one screen and reserved control for one of them. PLATO monitor mode could be started only by the person being watched.

## What the early systems agree on

### 1. Many voices

- **Give each voice its own place.** Talkomatic put one speaker in each band of the screen. SAGE gave each console its own air space. Zephyr gave each message a class and an instance. Radio gave each station a call sign.
- **Keep the sender's name out of the sender's hands.** CTSS MAIL stamped the sender from the system. PLATO Notes tagged each note with the user's ID. Zephyr signed notices through an authentication service. Early free-for-all files (the PLATO text file called "notes") lost to forgery and deletion.
- **A cap on speakers is a feature.** Talkomatic: five speakers per channel. Term-talk: two. The screen size set the limit and nobody fought it.

### 2. Whose turn it is

- **Small words close a turn.** Unix `write` (1971) and radio (ACP 125) use the same pair: "over" and "out".
- **A pause has a length.** ACP 125 gives "wait" five seconds, at most three times in a row, then "wait out", which frees the channel.
- **Someone may own the floor.** A radio net is either free (stations talk without asking) or directed (the net control station gives permission). Flash messages skip the permission.

### 3. Who is here

- **A list is the first tool anyone built.** CTSS `WHO` (1969 sheet), Unix `who` (1971), Multics `who`, Zephyr `zlocate` and `znol`.
- **Hiding is a choice with levels.** Zephyr had six exposure levels. Unix `mesg` let you refuse writes while staying listed.
- **Absence is not proof.** The 1988 Zephyr paper says a location record cannot show that a user is still there, and a missing record cannot show that a user is gone.

### 4. What needs an answer now

- **Mail for later, a message for now.** CTSS had `MAIL` (files, 1965) and an inter-console message (instant) side by side. Multics split the same way. Unix split `mail` and `write`.
- **Urgency is a label by the sender, with a speed goal.** ACP 121 sets time goals from under ten minutes to the next working day.
- **An answer can be asked for from only some people.** ACP 121: requests to acknowledge "shall apply to the action addressee(s) only, unless otherwise stated".

## SAGE (1958 on): many operators, one air picture

**Problem.** Hundreds of operators had to watch one moving picture of the sky and hand work to each other without talking over each other. [Museum] "Hundreds of people used SAGE simultaneously, interacting through groundbreaking graphical consoles." (Computer History Museum, https://www.computerhistory.org/revolution/real-time-computing/6/120, read 2026.)

**What each person saw.** A console had two screens and a phone. The big screen was the picture, redrawn all the time. The small screen was a table for slow data. IBM's own manual: "All SD messages are rewritten on the face of the CRT at short, regular intervals." And: "If the basic data has not changed or been superseded, the display is continually repeated in the same position." The table screen: "Supplementary data that is either too voluminous or too slow-changing to warrant its presentation on the larger pictorial SD screen is presented on the DD screen." (IBM, Introduction to AN/FSQ-7, edition dates 1959 to 1965, typed copy at https://www.ed-thelen.org/SageIntro.html. The typist warns that his copy can have errors.)

**What each person did.** The light gun picked a track on the screen. The museum: "This user console showed all activity in the air space assigned to it. Operators could request information about objects that appeared and use the light gun to assign identification numbers to displayed aircraft." (https://www.computerhistory.org/revolution/real-time-computing/6/120/505, 1958 console.) Handing work over was built in: "He may instruct the equipment to transfer a message to the console of another operator." And the phone sat beside the screen: "Telephone facilities located at the console are also available to the operator for communication with other personnel within the Center".

**Who hears a message.** Between whole sites it was a party line with an address: "an all-parties address which directs the message to all Centrals on the line". Each site's input "automatically checks the address, accepting only those messages that are addressed to its Central or to all Centrals."

**Never down.** Each site had two computers (the museum page says so, for redundancy). IBM says the standby was kept warm: "the standby equipment is kept as up to date as possible with the operations of the active equipment."

**What it cost.** Two giant computers per site, a light gun and special tubes. I found no free-text channel between operators in the IBM overview, only the transfer message and the phone.

**My idea.** Split the room's screen in two on purpose: a picture that is always redrawn from current state, and a short table for slow facts. A person can pick a thing with a pointer and send it to another person's console in one move. Keep the human phone line next to it: a voice or text side channel for what the machine cannot say. Keep a warm standby for any agent whose work cannot stop.

## CTSS (1961 on, MIT): a message for now, a file for later

**Problem.** Up to 30 people at a time shared each of two IBM 7094s (Van Vleck's count, from his history page). They needed to know who was on, to tell each other things, and not to ruin each other's printed output.

**Who is on.** The `WHO` command, on a sheet dated December 1969: "To determine who is using CTSS at any given time." It lists, for each logged-in user, the problem and programmer number, the console, time used and login time. With a number it sleeps that many minutes and prints again, which is a poor man's live list. (CTSS Programmer's Guide, second edition 1966 with sheets to 1969, https://people.csail.mit.edu/saltzer/CTSS/CTSS-Documents/CTSS_ProgrammersGuide_1966.pdf, section AH.11.03. The scan is rough; I paraphrase it.)

**Message now.** The first edition (1963) already had messages between consoles: "Any user console can send a message to another user console by subroutine calls to the supervisor." The sender's number comes with the message. Silence was read as a choice (the first edition says a receiver that fails to read or acknowledge a message is assumed to have meant that; the scan breaks the word, so I paraphrase). The 1966 edition has "Privacy screens have been provided" so you could name who may send to you. In the user commands it is `WRITE`, `FORBID` and `ALLOW`. Van Vleck, who wrote the user tool in 1965: it "managed deferring and allowing communication so that program output would not be interrupted by messages." (Tom Van Vleck, first-person history of mail and messaging, https://www.multicians.org/thvv/mail-history.html, page dated 2026-01-17.)

**Message later.** `MAIL`, August 1965, wrote a file named MAIL BOX in the recipient's directory. At login the system printed a nag. The 1966 guide: "YOU HAVE URGENT MAIL" for system mail. Van Vleck on trust: "Because MAIL was privileged, users could trust that messages were sent by the person named in the header, unless their password had been compromised." On scope: "Our idea being to get it working, and put features in later after community discussion."

**What it cost.** Management first called mail a waste of resources. Messages broke up typesetting and editing, so the guide has a rule: a console takes messages only while it waits for input or sleeps, and refuses them once a command line runs. About 1971 a team member used the all-users address: "to discover that one of my team had abused his privilege to send a long anti-war message to every user of CTSS". The excuse he gave: "but this is important!" (Van Vleck, same page.) Sending to all users was limited to a few people whose numbers were baked into the program (Van Vleck, same page).

**My idea.** Two lanes, with the same sender stamp: a file-like inbox that waits, and a push that only lands when the receiver is idle or has said yes. Put a cheap guard on the send-to-everyone address from day one, because the first user who finds it will think their message is important.

## Multics (design from 1965, docs read here from 1982 to 1987): accept or defer

**Problem.** The same two lanes, but now with a clear switch for the receiver.

**How it worked.** From the tutorial text (an example dated 1982): "If you prefer that they not be printed as they arrive, you issue the defer_messages command." Accepting means they print as they come. A message can land on top of your typing: "The message may wipe out something you've already typed", though the text is still there. Messages sent while you are away or deferring wait in a mailbox.

The sender has a say too. `send_message` has `-express`: "sends the message only if the recipient is likely to see it immediately, that is, is currently accepting messages." It has an ack that fires only in the awkward case: "requests that the recipient's process return an acknowledgement message when the message is read only if the recipient is not accepting or has deferred messages." And it works as a chat: "You can receive messages while in the input loop, so this is a way to hold conversations." (send_message info segment 1985, https://web.mit.edu/multics-history/source/Multics/doc/info_segments/send_message.info; tutorial https://web.mit.edu/multics-history/source/Multics/doc/facilities_data_dir/tut_accepting_messages. Both are the Bull donation of the Multics docs, copyright 1972 and 2006.)

**Who is on, with kinds.** `who` "lists the number, identification, and status of all users of the system". Its flags list `-interactive`, `-absentee` and `-daemon`, and "Absentee users are denoted in the list by an asterisk following Person_id.Project_id." (who info segment 1985, https://web.mit.edu/multics-history/source/Multics/doc/info_segments/who.info.) A program running for a person with no terminal was a first-class entry on the list.

**What it cost.** Only one process could take messages from a mailbox. The `accept_messages` page (1987, https://web.mit.edu/multics-history/source/Multics/doc/info_segments/accept_messages.info) warns: "The first process receives no indication that messages are being routed to the second process." It also says to keep absentee processes off: "Generally don't accept messages in absentee processes". There is a nag option, `-time`, which prints "You have X messages" every N minutes.

**My idea.** Give every member of the room, human or agent, a plain switch: "take it now" or "hold it". Give the sender an "only if they will see it now" flag. Pick one process per person as the one that takes pushes, and tell the one that lost it, because Multics did not. Keep a place on the who list for agents that run with nobody attached.

## ITS (MIT AI Lab, 1969 on): jobs that outlive you, and shared terminals

I found less of ITS's own words than I hoped (see Not found).

**Jobs that outlive the user.** The 1969 reference manual (Eastlake and others, AI Memo 161A, https://hack.org/~mc/texts/its-reference-1.5.txt) describes a user's programs as a tree: "The user of ITS normally commands a hierarchy of programs in machine storage organized in an inverted tree." A parent can let go of a child: the `.DISOWN` call "causes this open procedure to become the top procedure of a disowned tree". Another job can later open it and take it over, and ITS renames it so no two jobs share a name: it will "make it unique by incrementing the JNAME part if necessary."

**See who and what is running.** The manual's sample session runs the `PEEK` program. Its header is "I= U-JNAME STATUS TTY CORE %TIM" and one row reads "10 MS EOAMIC RUN DISOWN 20 91%". So the process list showed owner, job name, state, console and a DISOWN mark in 1969.

**Shared terminals.** The ITS project's own doc on "com links" (written today by the volunteers who keep ITS running, so a weaker source for 1970s practice, https://github.com/PDP-10/its/blob/master/doc/comlink.md): "Com links allow terminal sharing between users." When you join, "Initially, input and output to programs is disabled, so users can type text to each other." Later you can turn program output on, and one terminal can feed keys to another ("slaving").

**My idea.** Let any process be let go ("disowned") and later picked up by a new session, and always show the state in the process list. Make the first minute of a shared view talk-only, with program output switched on by an explicit step.

## NLS and the 1968 demo (Engelbart, SRI): two people, one screen, two pointers

**Problem.** Two people far apart had to work on the same text and see each other.

**How it worked.** In the December 1968 demo, Engelbart linked his screen to a colleague's terminal in Menlo Park. He asked by intercom first: "I have to ask for somebody to connect me to him audibly". Then: "I'd like to have him see my text". (Draft transcript, Doug Engelbart Institute, https://dougengelbart.org/pubs/video/fjcc68/Englebart's-1968-Transcription.html. The institute marks it a draft.)

Both sides had a pointer, called a bug: "he is sitting in Menlo Park, looking at this text and he can point to it, but we've carefully reserved for me the right to control and operate on this." The joke that followed: "So my bug is more powerful than yours." Control could move: "I can hand you the chalk". Two voices, one text: "we're both looking at the same display". Then a camera view: "Now we're connected audio, you can see my work, you can point out at it and I can see your face, we can talk."

**Messages in a shared file.** Before that, he showed the team's habit of leaving notes in one file with sender marks, and a filter to see only yours: "we developed a message technique so we could leave messages for each other under various user conventions". And "you can have a joint file and go leave a message and get a response, in a matter of minutes".

**What it cost.** Special displays, a television camera and a microwave video link. It needed a person to set up the call by voice.

**My idea.** In a shared view, give each member a pointer in their own color, and say out loud, in the room's log, who holds control. Control passes by a plain act, like handing over chalk. Keep a side channel for talk that does not touch the text.

## PLATO (Illinois, 1973 on): notes, live typing, and consent to be watched

All of this is from David Woolley, who wrote Notes and worked on Talkomatic: "PLATO: The Emergence of On-Line Community" (1994, an earlier version in the January 1994 Matrix News), https://w2.eff.org/Net_culture/Virtual_community/plato_history.article.

**Problem Notes solved.** Before Notes, bug reports went into an open text file. "only one person could edit the file at a time." And: "It was impossible to know for sure who had written a note." The fix: "a user would type a problem report into a special-purpose program, which would automatically tag it with the date and the user's ID and store it safely in a tamper-proof file." Notes shipped on 7 August 1973. Cost: "each posting was limited to 20 lines of text so as to fit on one screen." Gain: "the note title, date, time, and author's name always appeared in the same place". Growth made it noisy, so staff made categories: "people began to ask for a way to filter out notes they weren't interested in."

**Talkomatic (fall 1973).** Chat as a group, with every key sent at once: "The real magic of Talkomatic was that it transmitted characters instantly as they were typed, instead of waiting for a complete line of text." And: "This let all the participants type at once without their messages becoming a confusing jumble." The screen had one band per person. Limits: "Each channel supported up to five active participants and any number of monitors, who could watch but couldn't type anything." Anyone in a channel could close it to watchers: "This prevented anyone from monitoring the channel, and the participants could then decide who else to admit." It had a cost for who was there: "There was no way to contact a specific person to let them know you wanted to talk, so it was more like a virtual water cooler than a telephone substitute."

**Term-talk (the official chat).** It could be reached from any lesson. You could page a person: "A person receiving a page would see a flashing message at the bottom of the screen identifying the pager". The reply side could say no with a word or let it lapse: "or simply ignored until the pager gave up". The talk took the bottom two lines of the screen, so work went on above it.

**Monitor mode.** One person could watch the other's screen: "The person being monitored was free to move about the system normally, editing files, running programs, etc." The consent rule: "To ensure privacy, monitor mode could be initiated only by the person whose screen was to be monitored."

**What it cost.** The screen set the limit on speakers. Notes had no way to reach someone in a hurry, which Term-talk fixed.

**My idea.** For people and agents typing in one room, show each voice's text growing live in its own band, and cap the number of live speakers; the rest watch. A person who asks an agent for help should be the one who can open their screen to it, never the reverse. Page first, then talk.

## Unix (Bell Labs, 1971 on): `who`, `write`, `mesg`, `wall`, `talk`, `finger`

Pages: the first edition (3 November 1971), the sixth edition (1972 to 1975) and the 4.2BSD manual (1983), all from the Unix Heritage Society tree, https://www.tuhs.org/cgi-bin/utree.pl?file=V1/man/man1/write.1 and the same site's V6 and 4.2BSD paths.

**Who is on.** `who`: "who lists the name, typewriter channel, and login time for each current UNIX user." One file does the work: "/tmp/utmp contains the necessary information; it is maintained by init". In 4.2BSD `finger` adds the two facts you need before you speak: "lists the login name, full name, terminal name and write status (as a '*' before the terminal name if write permission is denied), idle time, login time".

**Say something to one person.** `write` (1971): "write copies lines from your typewriter to that of another user." It announces itself with a header ("message from yourname..."), and the receiver is supposed to write back. Turn-taking is in the manual itself: "The following protocol is suggested for using write: When you first write to another user, wait for him to write back before starting to send." And: "Each party should end each message with a distinctive signal" and the manual names them, `(o)` for "over" and `(oo)` for "over and out". The 1971 text calls `(oo)` "suggested when conversation is about to be terminated."

**Say no.** "Permission to write may be denied or granted by use of the mesg command. At the outset writing is allowed." Programs that draw the screen turn it off for themselves: "Certain commands, in particular roff and pr, disallow messages in order to prevent messy output."

**Say something to everyone.** `wall` (sixth edition, 1975): "It is used to warn all users, typically prior to shutting down the system." And: "The sender should be super-user to override any protections the users may have invoked." So a broadcast has a price: only the system's owner can break through a refusal.

**Letter by letter.** `talk` (4.2BSD, 1983): "is a visual communication program which copies lines from your terminal to that of another user." The ring: "talk: connection requested by your_name@your_machine." Then: "Once communication is established, the two parties may type simultaneously, with their output appearing in separate windows." It honors `mesg`.

**Mail.** First edition: "When a user logs in he is informed of the presence of mail."

**What it cost.** The switch was opt-out: writing was allowed until you said no. My reading of the manuals: a message was a plain string sent to a terminal, so the receiver had only the login name to go on and the sender had no sign that it was read.

**My idea.** Copy the order: header, wait for the other side's first words, then send; end each turn with a word. Make do-not-disturb a normal state shown in the who row (finger's star), not a secret. Let agents turn messages off while they draw a result, as `roff` and `pr` did.

## Zephyr (MIT Project Athena, 1987 to 1989): notices, classes and who gets them

**Problem.** A large campus of workstations; services and people need to send small, time-sensitive notes to whoever cares, without knowing where they are. The paper: "A notification service provides network-based services and their clients with immediate, reliable, and rapid communication for small quantities of time-sensitive information." (DellaFera and five others, "The Zephyr Notification Service", USENIX Winter 1988, copy at https://www.rfrench.org/static/papers/usenix.pdf.)

**How a message finds its readers.** A notice has a class, an instance and a recipient. The server reads only the routing header: "By examining the attributes in a notice's routing header, a Zephyr Server computes the list of recipients of a notice." and "Servers do not examine a notice's client data". The default for a person-to-person message: "The default class for messages is MESSAGE, the default instance is PERSONAL". With a class and instance, the recipient is `*`, which means everyone subscribed. From the zwrite manual (1989, https://github.com/zephyr-im/zephyr/blob/master/clients/zwrite/zwrite.1): "This allows a message to be sent to a large group of people (e.g. a development group) just by having the members subscribe to messages of class MESSAGE, the specified instance, and recipient *." (An MIT student group's guide, 2009, explains it in plain words: "Zephyr classes have sub-channels called instances." https://web.mit.edu/sipb/doc/working/izephyr/html/node20.html. Weaker than the 1989 pages.)

**Private-ish groups.** The server can lock a class: "Certain notice classes are restricted by the Zephyr server. Each such class has access control lists enumerating who may transmit (xmt-*.acl) or subscribe to that particular class." (zephyrd manual, https://github.com/zephyr-im/zephyr/blob/master/server/zephyrd.8.in.)

**Did anyone hear it?** `zwrite` first sends a test notice with the opcode PING. If the server says nobody is subscribed, `zwrite` exits without sending, so you do not talk into an empty room. (The manual's wording is split by markup, so I paraphrase it.) It does not promise more than it can: "our zwrite application (which allows users to exchange write-like messages) only guarantees that the message was sent, not that it will actually arrive or how many copies will arrive."

**Who is here, with levels.** The paper: "This variable controls how much information about an individual user Zephyr will store and make available to requesting clients." There are six settings from `none` to `net-announced`. The default is `realm-visible`. And it admits what a list cannot know: "User location information present in the database cannot be assumed to indicate that a user is still logged in, because there is no way to guarantee an orderly user logout." And the other way: "The absence of user location information in the database cannot be assumed to indicate that a user has not logged in, because a user can choose to not make his or her login information publicly available." The lookup tool says the same in one phrase: `zlocate` prints "Hidden or not logged-in". (zlocate manual 1990, https://github.com/zephyr-im/zephyr/blob/master/clients/zlocate/zlocate.1.)

**Watch for people.** `znol` "provides a way for you to be notified when "interesting" people log in or out", from a list in your own file. (znol manual 1988, https://github.com/zephyr-im/zephyr/blob/master/clients/znol/znol.1.) `zaway` replies for you while you are gone: its name line is "tell other people via Zephyr that you aren't around". (zaway manual, 1988.)

**Other uses the paper named for the same pipe.** File server shutdown notices, mail arrival, meeting transactions, print job status, message of the day, consulting rendezvous, and "emergency notices" that go to every user on a host with the sender proved. One transport, many kinds of "notice".

**What it cost.** A server farm, a host manager per workstation and a window client per user. It ran on UDP, so the paper lists duplicate, out-of-order and lost notices as the application's problem. A class name was a weak secret ("you must know the name of a Zephyr class", says the student guide).

**My idea.** One transport with one routing header of class, instance and recipient, and a "PING first" so a sender learns that nobody is listening. Let each member pick a visibility level for their presence, and let the lookup say `hidden or not here` so hiding is safe. Give a person an "away" robot that answers for them, and mark its replies so nobody mistakes them for the person.

## Bulletin boards and CompuServe CB (1978 to 1981): one line, then forty channels

**CBBS (Chicago, 1978).** Problem: let people leave and find messages when the host machine is one home computer on one phone line. The authors: "People with terminals or computers equipped with modems call in to leave and retrieve messages." Turn-taking was the phone line: one caller at a time, and the authors only wished for more: "We might add date and time, or if we get ambitious, a second telephone line". Who was there was a log the operator kept: "When you first get on the system, it asks you for your first and last name." Announcements were operator-only: "Bulletins can only be put on the system by the system operators. Individual users may not access this function." Feedback loop: "That is why the goodbye function allows you to leave comments." People found each other through the board, not through live chat: "People who left messages saying they had some information of interest and those who said they needed information discovered that other people using the system contacted them." (Christensen and Suess, "Hobbyist Computerized Bulletin Board", BYTE, November 1978, scan text at https://archive.org/details/byte-magazine-1978-11-rescan.) Cost: one caller at a time, and the machine had to survive power loss unattended.

**CompuServe CB Simulator (1981 guide).** The 1981 user's guide, in the museum's holdings (catalog 102805861, dated April 1981, https://archive.computerhistory.org/resources/access/text/2024/06/102805861-05-01-acc.pdf), says only this about it, but it says the design out loud: "CB - Citizens' Band radio simulator where you can interact directly with one or more persons." And: "CompuServe puts the whole country "on channel." You are equipped with a multiple channel transceiver and a scanning monitor." It put mail on a separate line: "EMAIL - person-to-person message delivery system where you can privately communicate with other users of the CompuServe Information Service." So a public channel and a private mailbox were two products. I could not find the command list, handle rules or who-is-on-this-channel text from a first-party page (see Not found).

**My idea.** Borrow the metaphor first, as CompuServe did: a room is a channel, joining is "tuning", and the user can scan several at once with a monitor. Keep public talk and private mail as different things. Let the operator, not users, post notices that must be seen.

## Radio voice procedure (ACP 125, FAA): the turn words

The Allied manual ACP 125(G) is the rules for voice nets of the five allied nations. I read a copy dated 28 November 2016 hosted by a university page, https://web.cs.dal.ca/~jamie/Words/Notes/ACP%20125%20(G)%20Radio%20Telephone%20Procedures%20NOV%202016.pdf. It is marked UNCLASSIFIED, but I did not find it on an official site (see Not found). The FAA Pilot/Controller Glossary and Aeronautical Information Manual are first-party and current as read.

**Why prowords.** ACP 125, 317: "To keep voice transmissions as brief and clear as possible standard prowords are used in place of whole sentences."

**The words that end a turn.**
- ACP 125: `ROGER` is "I have received your last transmission satisfactorily". `OUT` is "This is the end of my transmission to you and no answer is required or expected."
- FAA glossary: "OVER- My transmission is ended; I expect a response." And "OUT- The conversation is ended and no response is expected."
- Unix `write` used the same two in 1971. That looks like radio habit, but I found no source that says so.

**Roger is not yes.** FAA glossary: "ROGER- I have received all of your last transmission. It should not be used to answer a question requiring a yes or a no answer."

**Wilco is a promise.** FAA glossary: "WILCO- I have received your message, understand it, and will comply with it." ACP 125 (662): "An addressee reporting agreed compliance with an instruction or order is to use the proword WILCO." And: "The proword ROGER is not be used in conjunction with the proword WILCO as the meaning of WILCO incorporates that of ROGER." Receipt is a gate: "No message is considered delivered until receipt is obtained".

**Wait, with a clock.** ACP 125 (636): "WAIT. Advises the receiving stations that a brief pause (up to five seconds) is required during which time other stations are not to interrupt." And: "WAIT may be used up to three times consecutively at which point the Proword WAIT OUT must be used." Then "WAIT OUT. Advises the receiving station(s) that when the transmitting station is ready to continue or respond, they will establish a new call." The FAA word for the long version: "STAND BY- Means the controller or pilot must pause for a few seconds, usually to attend to other duties of a higher priority." Two warnings: ""Stand by" is not an approval or denial." and "The caller should reestablish contact if a delay is lengthy."

**Correct yourself on the air.** ACP 125 has `CORRECTION`, `DISREGARD THIS TRANSMISSION`, `SAY AGAIN`, `READ BACK`, `VERIFY`, and `I SAY AGAIN`. FAA: "SAY AGAIN- Used to request a repeat of the last transmission."

**Real or practice.** ACP 125 (227): "In order to highlight the differences between real and other messages, the proword NO PLAY is used."

**Free net and directed net.** ACP 125 (625): "Free Net. In this type of net, the net control station (NCS) authorises member stations to transmit traffic to other stations in the net without obtaining prior permission from the NCS." And: "Directed Net. In this type of net, stations obtain permission from the NCS prior to communicating with other stations in the net. Permission is not required for the transmission of FLASH messages". A free net is the default: "A net is deemed to be a free net unless otherwise ordered." The control station can hand over: "It may be necessary for net control to be delegated to a subordinate station when effective net control cannot be maintained by the NCS or when the NCS has to leave the net for any reason."

**Listen first.** FAA AIM 4-2 (https://www.faa.gov/air_traffic/publications/atpubs/aim_html/chap4_section_2.html): "if you hear someone else talking, the keying of your transmitter will be futile and you will probably jam their receivers causing them to repeat their call." And the failure of a held-open channel: "Frequency blockage can, and has, occurred for extended periods of time due to unintentional transmitter operation." (That is the "stuck mike".) On acknowledging: "You should acknowledge all callups or clearances unless the controller or FSS specialist advises otherwise." And the reason: "If you select the new frequency without an acknowledgement, the controller's workload is increased because there is no way of knowing whether you received the instruction or have had radio communications failure."

**What it cost.** Training, discipline, and a net control station per net. The words only work if everyone uses them the same way, so the manual spends pages on drills and examples.

**My idea.** Put a small set of turn words into the room's message type, shown as a mark in the log: `over` (reply expected), `out` (no reply), `roger` (got it, no promise), `wilco` (got it and will do it), `wait` with a timeout that turns into `wait out`, and `no play` for a dry run that changes nothing. Let `stand by` never count as an answer to a question that needs one.

## Radio message precedence (ACP 121, ACP 125): four speeds and a way to break in

I read ACP 121(I) of October 2010 from a copy of the standard (the file is stamped as downloaded from everyspec.com; the host is a communicators' blog, https://rnzncomms.wordpress.com/wp-content/uploads/2016/10/acp121_i_2010.pdf). It is marked UNCLASSIFIED. ACP 121 is for people who write and route messages.

**Four levels, one owner of the label.** ACP 121 (364): "The assignment of precedence to a message is the responsibility of the releasing officer." The sender owns the label, and overuse is named as the main sin: "The importance of judicious assignment (avoidance of the use of a higher precedence than necessary) cannot be over emphasized." And: "Misuse of the precedence system defeats its purpose". Not all important things are urgent: "Importance does not necessarily imply urgency."

**What the label means to each person.** (365) It tells the sender the "required speed of delivery", the staff "The relative order of message processing, transmission and delivery", and the reader "The relative order in which to note the message."

**Speed goals.** (367) The goals run from flash ("Handled as fast as humanly possible", under ten minutes) through immediate (30 minutes to an hour) and priority (one to six hours) to routine (three hours up to the start of business the next working day). The time counts from when the message is accepted to when it is delivered.

**The label does not carry over to the answer.** (364) "The precedence assigned to a message by the releasing officer does not necessarily indicate the action to be taken by the addressee or the precedence designation, which should be assigned to the reply."

**Action and information.** A message can name some people to act and others only to know, and give them different levels: (368) "or they may be assigned two precedence's, one for all action addressees and a lower precedence for all information addressees." And acknowledgments follow the same split: (383) "Requests to acknowledge a message shall apply to the action addressee(s) only, unless otherwise stated." The radio word is `INFO`, which marks the addressees that follow as there for information only (ACP 125, annex A).

**Breaking in.** ACP 125 (669): "FLASH. Break in at once and transmit the message in accordance with para. 671." "IMMEDIATE. May break in at once and pass the message. A preliminary call may be made before transmitting the message, if necessary. On a directed net, approval to transmit the message must be obtained." "PRIORITY. As for IMMEDIATE except that only long ROUTINE messages should be interrupted." And (671): "The precedence spoken three times means, "Cease transmissions immediately. Silence will be maintained until the station breaking in has passed the message."" A long message can warn the net so others may cut in: the proword `LONG MESSAGE` tells stations with higher precedence traffic that they may break in (annex A).

**What it cost.** Every level needs people who know the rules and an agreed list of what counts. The manual spends pages of examples on what is flash (first enemy contact) and what is routine (supply requests). Misuse defeats the system, the manual says, and my reading is that this is why the sender, not the receiver, answers for the label.

**My idea.** Give the room four named levels with a speed goal each, set by the sender, not by the message. Let a higher level cut into a lower one, and say so in the log. Let a message name who must act and who only needs to know, with a lower level for the second group, and ask for an answer from the first group only. Give the room a `silence` word that stops all agent output at once and a `silence lifted` word that ends it.

## What this cannot tell us

- Every system here served people who all knew each other and were trained, and often shared a building. Nothing here tests a room where agents talk fast, never tire and may be many.
- Quotes show what a manual asked for, not what people did. The `write` protocol, the "over" habit and the five-second wait are asks. I did not find first-party evidence of how often people followed them.
- Costs are from the sources' own words or my reading of them. I did not measure any of it.
- A text-recognition scan can hide a word. I quoted only clean sentences from the CTSS scans, and I name each place where I paraphrased instead.

## Not found on a first-party page

- **CompuServe CB Simulator commands.** No first-party text on handles, `/` commands, who-is-here or squelch. The 1981 guide gives the idea only. A 1986 CompuServe booklet is cited by others but I found no scan.
- **ITS's own words on watching or joining a terminal.** The only text is the volunteers' `comlink.md` page. I found no 1970s memo on it, on `:TELL`, `:USERS` or the output spy. The 1969 manual covers jobs and the `PEEK` list only.
- **ACP 125 and ACP 121 on an official site.** Both copies are on other hosts, stamped UNCLASSIFIED. I did not check them against a government copy.
- **Light gun and console manuals for SAGE.** The IBM overview is first-party, but I found no operator's procedure that says who sees which sector, or how an operator was told it was their turn.
- **The CTSS `WRITE` command writeup in clean text.** The scan is noisy, and Van Vleck's history gives the user-level detail instead.
- **Doug Brown's own Talkomatic notes, and any PLATO page showing a who-is-online list.** Woolley's article is the author's account. Talkomatic's channel list as a screen was not described in it.
- **One Athena page that defines class and instance in plain words.** The zwrite manual uses both words. The plain explanation I found is the 2009 student guide, which is weaker.
- **CompuServe CB launch date.** I did not find a first-party page for the 1980 launch that others report.
- **A 1960s MIT or SDC memo on the Q32 `DIAL`, `LINK` and `JOIN` commands.** Van Vleck names them. I did not open the memo he cites.
