---
summary: How eight kinds of text room (IRC clients, MOOs, Zulip, Matrix and Element, Discord, Slack, the GitHub pull request timeline, Hubot) stay calm when people, bots and events share them; per maker the one idea, what it hides or groups, how it tells a person from a bot from an event, checked quotes, then the five ideas most worth stealing and what we could not find.
---

# How text rooms stay calm

Question: how do rooms made of text stay calm when many people, bots and events share them? A first round of fabsh screens came out crowded: every line carried a sender, a mark, the text and a time, all in one color. This is the first-principles round before the designers imagine freely.

Read this after [`fabsh-screen-makers.md`](./fabsh-screen-makers.md) on the branch `research/fabsh-screen-makers`. That file already covers ARIA roles, typing signs, private ("ephemeral") messages, Linear's agent sessions and GitLab and Buildkite blocked states. This file does not repeat them. It looks at the other half: the shape of one line, and what a room hides, groups and sorts so a reader can keep up.

Method: one agent read first-party pages on 2026-12-14: each maker's manual, spec, help page, developer docs, blog or source code. It saved each page as text and checked every quoted sentence below against that saved text by script. Search results were used to find URLs only. Discord's help center could not be read, and no page on Slack's APP label turned up (see the last part but one). Discord's developer docs were read from the Markdown copies the site serves (`discord.com/developers/docs/<page>.md`). Element's settings text and its collapse rule come from Element's own source code on GitHub, because its help site does not list them.

Words: a line is one row in a room's log. A buffer is WeeChat's word for one room or one server window. The hotlist is WeeChat's list of rooms with new activity. A state event is Matrix's word for a change to the room itself (a topic change, a person joining). The label My idea marks a sentence that is mine, not the maker's.

**Headline:** the calm rooms do not make each line smaller. They decide three things before a line is drawn: how loud the line is (a level), which kind it is (person, action, notice, event) and who is allowed to hide it (the reader, never the room). The log keeps everything. Each reader's view hides, groups and mutes. The places that tell a bot from a person do it in the data (a tag, a message type, a subtype), and what the screen does with that tag is left to the client.

## What the makers agree on

1. **The room keeps everything and each reader hides what they want.** WeeChat filters and Zulip mutes hide lines on screen only. LambdaMOO's `@gag` is a list on the reader. Discord's "compact" mode is a reader setting. Nobody deletes the line for everyone.
2. **Every line has a loudness.** WeeChat has four notify levels, irssi has about two dozen message levels, Discord has message flags, Slack tells app authors to use mentions "very few" times. Loudness decides what reaches the room list, not what the line looks like.
3. **Quiet events hide until the quiet actor speaks.** WeeChat's smart filter hides join, part and quit lines for a person who has not talked, and brings the join back if they talk later. Slack has an admin switch for join and leave lines, with a rule that names channels of more than 20 members.
4. **Runs collapse into one summary that opens.** Element folds membership lines into "A, B and 234 others left" once there are three or more. Discord and WeeChat fold a run of lines from one author under one name.
5. **A line's kind is in its data.** Matrix has `m.text`, `m.emote`, `m.notice`. IRC has `PRIVMSG`, `NOTICE` and, since IRCv3, a `bot` tag. Slack has subtypes. Discord has a message type number. The screen draws from that kind.
6. **A bot's line must never wake another bot.** IRC's `NOTICE` and Matrix's `m.notice` both carry a "must never be automatically responded to" rule, to stop two programs answering each other forever.
7. **A side talk gets its own place and the main room shows one line.** Zulip topics, Discord threads, Slack threads, GitHub's tabs.
8. **Who is responsible is a separate fact from who said it.** LambdaMOO is the only one that built a tool for this (`@paranoid`).

## One section per maker

### WeeChat (IRC client)

Pages: https://weechat.org/files/doc/stable/weechat_user.en.html (the user's guide, including its option list).

The one idea: **every line is tagged, and tags drive what you see and what rings the bell.** A line carries tags such as `irc_smart_filter`, `notify_message`, `nick_xxx`. Filters, the hotlist and logging all read tags. The line's look comes from a prefix column and a color, and both are options.

What it hides or groups:
- The smart filter. "A smart filter is available to filter some messages when someone did not write anything in the channel during a configurable delay:" and the list is join, part, quit, account, chghost, mode, nick, setname. It is on but does nothing until you add a filter: "Smart filter is enabled by default, but you must add a filter to hide lines on buffers".
- It brings a join back when the person talks: "if a nick has joined max N minutes ago and then says something on channel (message, notice or update on topic), the join is unmasked, as well as nick changes after this join".
- Hidden lines are one key away: "and you can use key Alt+= (toggle filters) to see them."
- The prefix column is aligned: "prefix alignment (none, left, right (default))". A repeated nick can be hidden: "prefix displayed for a message with same nick as previous but not next message" (a space hides it).
- Loudness is four levels: "Four levels are possible in messages displayed in buffers, from lower to higher:" then "low: message with low importance (for example irc join/part/quit)", "message: message from a user", "private: message in a private buffer", "highlight: message with highlight".
- A room only joins the hotlist at its own level: "Each buffer has a notify level, which is used to decide what messages will add buffer in hotlist." A key jumps by loudness: "Switch to next buffer with activity (with priority: highlight, message, other)."
- A cap per person: "It is possible to set max hotlist level for some nicks, per buffer, or per group of buffers (like IRC servers)." A level of `-1` means "no hotlist changes for nick".
- Server noise goes to its own buffer, not the room: "irc server (displays messages from server)". A buffer is "composed by a number, a name, lines displayed (and some other data)."

Person, bot or event:
- Person: the nick, colored by a hash of the name: "hash algorithm used to find the color for a nick". Anagrams differ ("position of letters matters: anagrams of a nick have different color"). The palette is a list option: "text color for nicks (comma separated list of colors". Changing the salt "shuffles nick colors". You can force a color: "force color for some nicks".
- Event: not a nick. A short symbol sits in the nick column: join `-->`, quit `<--`, network `--`, error `=!=`, action ` *` (all defaults in the option list). The line also carries tags like `irc_smart_filter` and the level `low`.
- Bot: the user's guide shows no special look. The IRCv3 bot spec (below) lists WeeChat as software that supports bot mode.

My idea: give every fabsh line a level and a kind tag, and put the sender or the event mark in one aligned column so the eye reads down one edge. Let a reader cap one noisy agent at the lowest level, the way WeeChat caps one nick.

### irssi (IRC client)

Pages: https://irssi.org/documentation/help/levels/, https://irssi.org/documentation/settings/, https://irssi.org/documentation/qna/aligned-nicks/, https://irssi.org/documentation/help/hilight/, https://irssi.org/documentation/help/window_items/.

The one idea: **message levels are the whole filter language.** Each line has a level. A window, the activity bar, the highlight rule and the ignore list all take levels.

What it hides or groups:
- Levels describe the kind: "These are the message levels that are used throughout Irssi; they describe what kind of message is displayed." The common ones include `PUBLIC`, `MSGS`, `NOTICES`, `JOINS`, `PARTS`, `QUITS`, `NICKS`, `MODES`, `ACTIONS`, `SNOTES` and `CLIENTCRAP` ("Irssi's internal messages.").
- Special levels act on behavior. `NO_ACT`: "Doesn't trigger any activity in the statusbar." `HIDDEN`: "Hides the message when window HIDELEVEL includes HIDDEN."
- A window hides levels by default: "You can add other levels here to hide joins/parts/quits by default."
- What counts as activity is two settings: "Message levels that don't count towards channel activity. That is, channels won't be marked as active if messages of these types appear." and "Flag a channel as active when messages of this type are displayed there."
- A window you never care about: "Sometimes you don't care at all about a window's activity."
- Some levels count as extra important: "activity_hilight_level sets the kind of messages you think are extra important." The activity bar entry has its own color: "The color to use to highlight window activity in the status bar."
- Time stamps only when it matters: "Useful for people who think timestamps are noisy but would like timestamps for important conversations."
- Color noise can be turned off: "This can be used to eliminate angry fruit salad syndrome in some channels."

Person, bot or event: person is the nick in a themed column. Irssi's docs do not describe a color-per-nick rule or a bot look (see the last part). They do describe the aligned column: nicks "will be right-aligned and truncated to 9 characters" with a format modifier `[-9]`, and `show_nickmode_empty` "keeps nicknames of normal people aligned with those of voiced, half-opped, and opped people" (a blank space is printed so the column does not jump).

My idea: levels give a cheap, shared vocabulary for what a line is and whether it should ring a bell. Fabsh can start with a short fixed list (say, person, agent, event, notice, error) and let any view, filter or room-list badge ask for a level.

### IRC itself: `NOTICE` and the IRCv3 `bot` tag

Pages: https://www.rfc-editor.org/rfc/rfc2812 (IRC client protocol), https://ircv3.net/specs/extensions/bot-mode.

The one idea: **the bot says it is a bot, in the protocol, and its lines are marked as lines to not answer.**

- Old rule: "The difference between NOTICE and PRIVMSG is that automatic replies MUST NEVER be sent in response to a NOTICE message." The reason: "The object of this rule is to avoid loops between clients automatically sending something in response to something it received."
- New rule: "This specification defines a standardised mechanism to allow clients to mark themselves as bots." The server adds a tag: "The bot tag indicates that the given user is a bot." Why: the old way varied by server ("independent ways using fixed mode letters and conflicting WHOIS numerics") and the new tag was added "for increased visibility of bot status".
- The tag lives on every line the bot sends, the spec says it goes on "all commands sent by a bot (e.g. PRIVMSG, JOIN, MODE, NOTICE, and all others)". The tag only goes to clients that asked for message tags, and it has no value. What the client then shows is left to the client.

My idea: copy the shape. A fabsh line carries who sent it (a person, an agent, the system) as a fact on the line. The screen decides how loud that is. A reader can choose to draw agent lines smaller without anyone changing the log.

### LambdaMOO and LambdaCore (MOO)

Pages: https://www.hayseed.net/MOO/manuals/ProgrammersManual.html (server's manual), https://www.hayseed.net/MOO/manuals/LambdaCoreUserMan.html (commands a player types), https://www.hayseed.net/MOO/manuals/LambdaCoreProgMan.html (the shipped database: rooms, `:tell`, gag).

The one idea: **the room is an object, every line goes through the room, and every object in the room, person or program, can hear it and can have verbs.** The reader's own `:tell` is the last gate, so each reader filters for themselves.

How a line is made:
- A typed line is parsed by its first mark: "that character is replaced by the corresponding command below, followed by a space:" and the marks map `"` to say, `:` to emote, `;` to eval.
- Say shows a different line to you and to the room. "Says anything out loud, so that everyone in the same room hears it." You see `You say, ...` and others see `blip says, ...`.
- Emote: "Announces anything to everyone in the same room, prepending your name." The look is the actor's name then free text.
- Whisper: "This is used to send a private message to a another player in the room." and "The message is passed to player only."
- The room is the router: "This verb is a general purpose verb used to send a message to every object in the room except the player that invoked it." and `announce_all_but` lets a verb "present one view to the world in general, and another view to a particular object".
- Anything in the room can listen: "The text spoken is passed to all the objects in a room, not just the players, through the :tell verbs on the objects in the room." and "One simple example is that of an object that listens to everything that happens in a room."

Objects with verbs (programs in the room):
- Rooms, people and things are all objects: "They are used to represent objects in the virtual reality, like people, rooms, exits, and other concrete things."
- Verbs hang on objects: "Most verbs implement commands that a player might type".
- A command looks for its verb in a fixed order: "each of the verbs defined on each of the following four objects, in order:" and the list is the player, the room, the direct object, the indirect object. So a command can be handled by the room or by a thing in it.
- You find a thing's commands by looking at it: `examine` prints "the obvious verbs defined on it", and "The obvious verbs are those that are readable and that can be invoked as commands." A verb can be kept off the list with an argument pattern: "give it args of `this none this'".
- A room is read with `look`: "shows you the name and description of the room you're in, along with a list of the other objects that are there."
- Events are lines too. The manual says that when a player connects, the server starts a task that prints `Munchkin has connected` to every player in the same room. That line is an event, not speech.

Hiding noise:
- `@gag` is reader-side and works on programs: "You can also gag a specific object, if you want to hear what the owner of that object says, but not the output from their noisy robot." and "If you specify an object, then any text originating from that object will not be printed." In code: "If any output is sent to you from that object, using it's :tell verb, then it is ignored, and not printed on your terminal screen."
- Output is dropped for you and counted, when you are too slow: the server "starts throwing away the oldest lines in the queue" and later prints a line saying how many were lost (the line is `>> Network buffer overflow: X lines of output to you have been lost <<`).

Who is responsible:
- `@paranoid` exists because a thing in the room can pretend to be a person: "In immediate mode, the monitor prepends everything you hear with the name of the character it considers responsible for the message." and `@check` is "Used when you are suspicious about the origin of some of the messages your character has just heard." Its columns are the object, the verb, whose permissions it ran with, and the start of the message.

Person, bot or event: the person is a player object (only characters have the player flag). Say, emote and whisper are three shapes for a person. A program in the room is another object with its own name. An event is a line the room announces. There is no label; the name and the shape tell you.

My idea: this is the closest match to fabsh. Make the room route every line to everyone in it, give programs a name and verbs that show on `look` and `examine`, and put each reader's gag list (hide this program, hide this kind) on the reader. Add a view of who is responsible for a line an agent sent for a person.

### Zulip

Pages: https://zulip.com/why-zulip/, https://zulip.com/help/introduction-to-topics, https://zulip.com/help/mute-a-topic, https://zulip.com/help/follow-a-topic, https://zulip.com/help/resolve-a-topic, https://zulip.com/help/inbox, https://zulip.com/help/bots-overview.

The one idea: **a room (Zulip calls it a channel) says who gets a message, and a short label (a topic) says which conversation it belongs to.** Every message must have a topic, so many conversations share one room without talking over each other.

What it hides or groups:
- "In Zulip, channels determine who gets a message. Each conversation within a channel is labeled with a topic, which keeps everything organized."
- "You can read Zulip one conversation at a time, seeing each message in context, no matter how many other conversations are going on."
- A topic costs one short phrase: "Starting a topic is like a lighter weight version of giving your email a subject." and "Topic names should be brief but specific".
- Mute a topic: "Messages in muted topics do not generate notifications (including alert word notifications), unless you are mentioned." Muted topics sit low: "In the desktop/web app, muted topics are sorted to the bottom of their channel".
- Follow a topic: "Zulip lets you follow topics you are interested in, which helps you see when you have unread messages you care about." You follow by taking part: topics you start, send to, react in, or are mentioned in.
- A home view of what is unread: "Inbox provides an overview of your conversations with unread messages."
- Resolve a topic: it "Puts a ✔ at the beginning of the topic name". The topic's state lives in its name, so every view shows it with no extra column.

Person, bot or event:
- A bot is a user with fewer rights: "You can think of a bot as a special kind of user, with limited permissions." The page tells owners to choose the least power: "Use the most limited bot type that supports your integration."
- Events from the system are notices from a named bot. Resolving "Triggers an automated notice from Notification Bot indicating that you resolved the topic." A person can decide how loud those are: "Configure whether resolved topic notices are marked as read".

My idea: for fabsh, treat each process (or each run of work) as a topic. The main room shows one line when it starts and one when it ends or needs you. The detail lives in the topic. "Resolved" is a mark on the name, and system notices from the shell are written by a named actor so they can be muted as a group.

### Matrix and Element

Pages: https://spec.matrix.org/latest/client-server-api/ (the spec), https://github.com/element-hq/element-web (Element's source: `apps/web/src/i18n/strings/en_EN.json`, `apps/web/src/components/views/elements/EventListSummary.tsx`, `GenericEventListSummary.tsx`).

The one idea: **the protocol splits things said from things that changed the room, and messages carry a type that says whether a person, an action or a program wrote them.**

- Two kinds of room event. "State events: These are events which update the metadata state of the room (e.g. room topic, room membership etc)." Message events describe "typically communication such as sending an instant message or setting up a VoIP call."
- State is keyed, so a newer one replaces an older one: "State in the room with the same key-tuple will be overwritten."
- Message types: `m.text`, `m.emote`, `m.notice`. For emote: "This message should be prefixed by the name of the sender. This message could also be represented in a different colour to distinguish it from regular m.text messages."
- For a program: "The m.notice type is primarily intended for responses from automated clients." and the rules: "clients should present m.notice messages to users in a distinct manner" and "m.notice messages must never be automatically responded to." The spec gives the reason: it "helps to prevent infinite-loop situations where two automated clients continuously exchange messages."
- A client can skip the cost of joins: "Membership events often take significant resources for clients to track." and with lazy loading "servers will attempt to only send membership events which are relevant to the client."

What Element does on screen (Element's own code and strings):
- A setting hides joins and leaves: "Show join/leave messages (invites/removes/bans unaffected)". Invites, removes and bans are not hidden by it.
- Hidden events can come back: "Show hidden events in timeline". A deleted message can leave a mark: "Show a placeholder for removed messages".
- Runs fold into a sentence. The summary component has `threshold: 3` (fewer than three lines show as they are), shows "An array of EventTiles to render when expanded", and its code comment gives the shape of the summary: "A, B and 234 others left". The strings count repeats: "%(severalUsers)sjoined and left %(count)s times".

My idea: do what Matrix does and keep the two streams separate in the data: what people and agents said, and what changed in the room (who joined, what started, what stopped). A view may fold the second stream into one summary line per run, such as `3 jobs started, 2 finished, 1 failed`, and the count of failures must stay in that line. Give program lines their own message type with a never-answer-this rule.

### Discord

Pages: https://discord.com/developers/docs/resources/message.md, https://discord.com/developers/docs/components/overview.md, https://docs.discord.com/developers/topics/threads, https://blog.discord.com/connect-the-conversation-with-threads-on-discord-3f5fa8b0f6b, https://discord.com/blog/making-discord-on-desktop-look-just-right-display-settings-to-ease-the-eyes, https://discord.com/blog/slash-commands-are-here, https://discord.com/blog/welcome-to-the-new-era-of-discord-apps.

The one idea: **a message is one object with an author, a type number and flags, and the client draws groups, system rows and bot marks from those.** What the client groups is a reader setting.

How it tells person, bot, system, command:
- Author: "The author object follows the structure of the user object, but is only a valid user in the case where the message is generated by a user or bot user." For webhooks: "You can tell if a message is generated by a webhook by checking for the webhook_id on the message object."
- Type: a number. `DEFAULT` is 0 and `REPLY` is 19. A used slash command is its own type, `CHAT_INPUT_COMMAND` (20). System rows have their own types: `USER_JOIN` (7), `CHANNEL_PINNED_MESSAGE` (6), `THREAD_CREATED` (18), `THREAD_STARTER_MESSAGE` (21), `AUTO_MODERATION_ACTION` (24), `STAGE_START` (27), `POLL_RESULT` (46). The table has about forty rows. Each has a "Deletable" column, and the system rows that describe the room's own history (`RECIPIENT_ADD`, `CHANNEL_NAME_CHANGE`, `THREAD_STARTER_MESSAGE`) are not deletable.
- A reply to a command carries who ran it: the message has an `interaction_metadata` field when it is sent as a result of an interaction, and the field holds the "User who triggered the interaction". A button press on a bot message is tied back to the message it came from: "ID of the message that contained the interactive component".
- Flags change how it is delivered: "this message will not trigger push and desktop notifications" and "this message is only visible to the user who invoked the Interaction".
- A bot cannot ping at will. "Setting the allowed_mentions field lets you determine whether users will receive notifications when you include mentions in the message content" and "To mention @everyone and @here, the bot must have the MENTION_EVERYONE permission".
- Rich bot output has size limits: "To facilitate showing rich content, rich embeds do not follow the traditional limits of message content." The limits are title 256 characters, description 4096, up to 25 fields.
- Components are the way a bot asks for a click: "Components allow you to add interactive elements to modals and the messages your app sends."

What it groups:
- By author: compact mode "forgoes avatars, decreases the amount of spacing between messages, and even starts someone's message on the same line as their display name." The spacing control is named for the group: "you can add or remove space between individual people's posts by adjusting the Space Between Message Groups slider."
- By thread: "Threads can be thought of as temporary sub-channels inside an existing channel, to help better organize conversation in a busy channel." The launch post: "A Thread is a quick way to branch a conversation off of a channel's main feed without removing it from the channel itself." "When a Thread is posted, every response after the first post appears in a separate feed which allows everyone in the Thread to discuss a topic in more detail without interrupting the main conversation."
- Threads leave: "Threads automatically archive after a period of inactivity." and "Besides helping to de-clutter the UI for users, archiving exists to limit the working set of threads that need to be kept around."
- The problem threads fix: "Keeping up with the back-and-forth @s can get overwhelming, both for the people having the conversation and for those trying to follow up later."

Slash commands:
- The command is picked from a list, not guessed. The launch post says "Because bots receive Slash Commands as specific events and not by reading chat messages, you and your users can take the guesswork out of what bot a command is supposed to be." For verified apps: "For verified apps (bots that have a checkmark displayed), Slash Commands are the new standard for interacting with them."
- How a used command looks in the log (the line `X used /cmd` and the app's name next to the reply): the developer docs give the data (type 20 and `interaction_metadata`) but no page I could read describes the picture. Discord's help center returned 403 (see the last part).

My idea: split every fabsh line into author, kind and flags the way Discord does, so a view can group runs by author and fold system kinds without parsing text. A used command would be a line of its own kind that names who ran it, with the program's reply tied to it. Make the right to wake people a permission, as `allowed_mentions` is, so a loud agent is not a design problem.

### Slack

Pages: https://docs.slack.dev/reference/events/message/, https://docs.slack.dev/surfaces/app-design/, https://docs.slack.dev/block-kit/, https://docs.slack.dev/reference/methods/chat.postMessage/, https://slack.com/help/articles/115002695043-Manage-join-and-leave-messages-.

The one idea: **an app's message is a message with blocks, in the same list as a person's, and Slack's advice to app makers is about restraint.**

How it tells person, bot, event:
- Subtype on the message: the page lists `bot_message` ("A message was posted by an integration"), `channel_join` ("A member joined a channel"), `channel_topic`, `file_share`, `me_message`, `message_changed` and about three dozen more. Plain person messages have no subtype.
- Slack says why subtypes exist: "They are structured in this way so that clients can either support them fully by having distinct behavior for each different subtype, or they can fallback to just displaying the text of the message."
- Blocks: "Blocks are visual components that can be arranged to create app layouts." and "Block elements are usually interactive components, such as buttons and menus." A message holds up to 50 blocks.
- Agents have a newer surface: "Code channels are dedicated channels for agent-user collaboration." with a context bar ("Display agent-supplied items like repository, branch, PR status"), view tabs ("Attach diffs, HTML, Block Kit, or canvases as tabs") and "Streaming messages: Real-time updates as agents process".

What it hides or groups:
- Join and leave lines: "By default, messages are shown when someone joins, is added to, or leaves a channel. Smaller groups might find these messages helpful, but larger groups might prefer to hide them." An owner or admin sets it for the whole workspace. The page then lists what shows and what does not, under a heading that reads as if it covers the switch being off: it shows "When someone joins or is added to a public or private channel" and does not show "When someone joins or is added to a public channel with more than 20 members". The page is not clear about which case the list is for, so treat the 20-member rule as a hint.
- Threads: a reply goes under its parent with `thread_ts`. A reply reaches the channel only by choice: "Sparingly, set reply_broadcast to true if your reply is important enough for everyone in the channel to receive."

Advice to app makers (first party, and the closest thing to a rulebook for bot manners):
- "Many Slack apps exist primarily to pipe notifications from external services into relevant channels. Here are some specific considerations that can help ensure the messages your users want don't turn into noise."
- "There are very few cases where your app should send broad mentions like @channel, @here, or @everyone."
- "When it makes sense, offer the user an option to get a digest of these messages rather than being alerted for individual events."
- "you can make the Slack notification experience even better by giving people the option to pipe different message types into different channels."
- "If the response only needs to be displayed to the user, it's a better idea to use an ephemeral message than it is to generate a DM."

My idea: the digest is the missing piece in most room designs. If an agent produces ten small events, the room should be able to show them as one line that opens. Let the agent say which of its lines may stand alone and which fold.

### The GitHub pull request page (timeline)

Pages: https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/proposing-changes-to-your-work-with-pull-requests/about-pull-requests, https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/commenting-on-a-pull-request, https://docs.github.com/en/communities/moderating-comments-and-conversations/managing-disruptive-comments, https://docs.github.com/en/rest/using-the-rest-api/issue-event-types, https://docs.github.com/en/rest/issues/timeline, https://docs.github.com/en/graphql/reference/pulls.

The one idea: **one list holds comments and events, every item says what type it is and who did it, and the rest of a pull request's life is split into tabs.**

- The page's own split: "A pull request brings together the context reviewers need to understand a change. This context is organized into tabs:" "The Conversation tab shows the description, timeline, comments, and reviews." "The Commits tab shows how the pull request branch changed over time." "The Checks tab shows automated tests, builds, and other validations."
- Blockers are not in the timeline: "Separately from the tabs, the merge status highlights blockers, missing approvals, and other requirements before merging."
- The list is mixed on purpose: "A list of events, comments, commits, etc. associated with the pull request."
- Every event has the same few fields: `actor` ("The person who generated the event."), `event` ("Identifies the actual type of event that occurred.") and `created_at`. The event types include `commented` ("A comment was added to the issue or pull request."), `committed` ("A commit was added to the pull request's HEAD branch."), `head_ref_force_pushed` ("The pull request's HEAD branch was force pushed."), `labeled`, `review_requested`, `reviewed`, `merged`, `ready_for_review`, `convert_to_draft`.
- A reader or a program can leave events out: the REST call takes `exclude` ("A comma-separated list of timeline event names to exclude from the response.") and GraphQL says "Filter timeline items by type." and "Filter timeline items by a since timestamp."
- Resolve and hide are the collapse tools: "The entire conversation will collapse and be marked as resolved. This makes it easier to find conversations that still need to be addressed." and "If a comment is off-topic, outdated, or resolved, you may want to hide a comment to keep a discussion focused or make a pull request easier to navigate and review. Hidden comments are minimized but people with read access to the repository can expand them."
- Review state is shown as a list by state: "In this view, you can see which conversations are unresolved, resolved, and outdated."

Person, bot or event: the data has the same shape for all three (an actor plus a type). The docs describe the actor as "The person who generated the event." and do not say how an app's event differs. What the page draws for a bot (the small `bot` badge) and how it folds a run of commits or labels is not described on any first-party page I could read (see the last part).

My idea: the pull request is the model for a room that has a work side and a talk side. Keep one mixed log, but show the blockers (things waiting on a person) in a fixed bar apart from the log, so they never scroll away. Give every event the same three fields so a filter by type or by time is trivial.

### Hubot (chat ops)

Pages: https://github.com/hubotio/hubot/blob/main/docs/scripting.md (read as `raw.githubusercontent.com/hubotio/hubot/main/docs/scripting.md`).

The one idea: **a bot answers in one of three shapes (send to the room, reply to the person, emote), and it only hears you if you address it or it is listening on purpose.**

- Hearing vs being addressed: "Hubot can hear messages said in a room or respond to messages directly addressed at it." and "The robot.respond(/open the pod bay doors/i) callback is only called for messages that are immediately preceded by the robot's name or alias."
- Three ways out: "With it, you can send a message back to the room the res came from, emote a message to a room (If the given adapter supports it), or reply to the person that sent the message."
- A reply names the asker in the text: when Dave says `HAL: open the pod bay doors`, the reply starts `Dave: I'm afraid I can't let you do that.` The link between ask and answer is a name at the front of the line.
- Private answers: "using the response object a private message can be sent to the original sender."
- The docs say nothing about how a bot's line looks next to a person's. That is the adapter's job (Slack, IRC, and so on), so Hubot has no label of its own.

My idea: fabsh already has the three shapes in its bones. Name the asker in the first words of an agent's answer. Let addressing a bot be a rule of the room (a name or a prefix), so an agent is never answering a line that was not for it.

## The five ideas most worth stealing

Ranked by how much calm each buys for a room of people, agents and events, and how cheap it is to try.

1. **Every line has a level, and the reader can cap one actor.** WeeChat's four levels (low, message, private, highlight) and its per-nick cap, plus irssi's levels as the filter language. The room list shows only the loudest unread level, so a room of ten agents can still show one dot. Why first: it fixes the crowded look and the bell at once. Cost: one small field on each line. Confidence: high (about 85%).
2. **Quiet events hide until their actor speaks, and come back when it matters.** WeeChat's smart filter: hide join, part and quit for someone silent; unmask the join if they speak; show it all with one key. For fabsh: hide a process's start and normal exit unless it said something, failed, or needs you. Confidence: high (about 80%). Risk: a hide rule that hides a failure. Mark errors as never hidden.
3. **One column for who or what, and the shape of the line tells the kind.** Irssi and WeeChat align the nick column. WeeChat puts a symbol (`-->`, `<--`, `=!=`, ` *`) in that same column for events. MOO uses say, emote and whisper as three shapes. Matrix gives `m.notice` its own look. For fabsh: one narrow column holds a person's name, an agent's name or an event mark, and the sender repeats only when it changes (WeeChat's `prefix_same_nick`, Discord's message groups). Confidence: medium (about 65%): it needs a real mockup to check it is not just another crowded row.
4. **Fold runs into one line that opens, with a count.** Element's "A, B and 234 others left" (threshold of three, opens on click) and Slack's advice to offer a digest. For fabsh: ten tool calls from one agent become one line like `agent ran 10 steps, 1 failed` with a way to open. Confidence: medium-high (about 75%). Risk: folding hides which step failed, so a failure must break the fold.
5. **Put side talk in its own place, and let the room show only a summary line.** Zulip's topic (a short label on every message, mute, follow, resolve with a mark in the name) and Discord's thread, which lets people talk "without interrupting the main conversation". GitHub adds the best part for us: a blocked-on-you bar apart from the log. For fabsh: each process is a topic, and what needs a person pins to a bar. Confidence: medium (about 65%): topics need a cheap way to create one, or people skip them.

Close behind: LambdaMOO's reader-side `@gag` that works on programs ("not the output from their noisy robot") and its `@paranoid` view of who is responsible for a line. Fabsh has lines an agent sent for a person, and no other maker built this view.

## What we could not find on a first-party page

- **Discord, how the app shows a used slash command** (the `X used /cmd` row, the app's name, the APP tag). Discord's help center (`support.discord.com`, `support-apps.discord.com`, `support-dev.discord.com`) returned 403 to every fetch, so the Slash Commands FAQ, Command Badges and Threads FAQ were not read. The developer docs give the data only.
- **Slack's APP label.** No Slack help page or developer page I could find says what the label is or when it shows. Searches returned the app-design page and the Slack Connect guide, neither of which describes it. Slack's join and leave page and the message-subtype list were read.
- **Discord, how consecutive messages from one author are grouped.** Only the compact-mode post and the "Space Between Message Groups" slider name it. No page states the rule (same author within some time).
- **GitHub, how the pull request page folds its timeline** (commit groups by day, a `N hidden items` row, the `bot` badge on app comments). The docs list the event types, the tabs, hide and resolve. They do not describe the folding. The GraphQL page for bots (`Bot` as an actor type) was not reachable in this run.
- **irssi, a color per nick, and anything about bots.** The docs describe highlights by mask and a themed aligned column. Colored nicks come from scripts, which are not first-party docs.
- **WeeChat, how a bot-tagged line is shown.** The IRCv3 page says WeeChat supports bot mode, but WeeChat's guide does not describe the look.
- **Element, a help page for the join/leave setting and the collapse rule.** Only the source code and the strings file say it, and a code threshold is not a promise.
- **LambdaMOO, `help` texts as they print in the live game.** I read the manuals the community still hosts (`hayseed.net`), which are the manuals of the server and the shipped database, not a running MOO's `help` command.
- **Hubot, any mention of how a bot's line looks.** The docs say how it answers, not how it is drawn.

## What this cannot tell us

- It cannot say what looks calm. Every maker above is a mix of data and screen, and I read data and docs, not screens. A screenshot of each client, side by side, would settle what the quotes cannot.
- Most of these rooms are mostly people. None describes a room where agents out-talk people ten to one, so the numbers (a threshold of three, "20 members") are hints and not answers.
- The My idea lines are mine. No maker said any of them.
- Some pages are moving: Discord and Slack docs changed names (`docs.discord.com`, `docs.slack.dev`) in the last year, and Slack's agent features were new in these pages. Check dates before relying on them.
