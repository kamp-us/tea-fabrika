# Rooms

Fabrika's own rooms: named talks whose members are people and agents. Rooms is one Conversation provider, built from
Conversation's words, and adds who is a member, joining, leaving and forking, and the lines that show who is here.

## Language

**Room**:
One talk in Fabrika with a name, such as `#bug-17`, whose members are people and agents. No agent owns a room. It is a
room in Conversation's sense too.
_Avoid_: channel, thread, chat, DM

**Member**:
A person or agent in a room. Everyone in the project may read every room; only a member writes in one.
_Avoid_: participant, subscriber, a speaker (who said one message)

**Join**:
Becoming a member of a room. It never moves a person's view.
_Avoid_: enter, subscribe, joined (Identity's word for coming into a project)

**Leave**:
Ending one's membership of a room. What one said there stays.
_Avoid_: part, quit, exit

**Fork**:
A new room started from another room at one chosen message. Its members are the source room's members at that
message, and its starting talk is the source's talk up to there, which is not new talk.
_Avoid_: branch, copy, thread, clone

**Presence**:
Transport's word: whether a member is online, away or offline. A room shows it and does not own it.
_Avoid_: status, online state, passkey proof (Identity's)

**Activity**:
What someone is doing right now, such as an agent thinking or running a tool. It goes away when it is over.
_Avoid_: status, progress, event

**Typing indicator**:
The line that shows a person typing. It goes away when they stop.
_Avoid_: typing status, composing

**Notice**:
A line that stays in a room's talk with no speaker, such as "Slack was down, retried". It is never a message.
_Avoid_: system message, alert, log line, a message
