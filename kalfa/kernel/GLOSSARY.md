# Rooms

The talk in a [kalfa OS room](../os/GLOSSARY.md#language) has posts and members. The OS sets who may read and
write, and [Transport](../transport/GLOSSARY.md) supplies presence. [Conversation](../chat/GLOSSARY.md)
supplies channels in outside chat apps. These are the words for the talk and membership.

## Language

**Room**:
A room in kalfa OS's sense, seen as a talk: a named place in a project's tree, such as `/public/land-7`, where people and
agents post and read. No agent owns a room. It is not a channel, which is Conversation's word for a place in a chat
app someone else runs.
_Avoid_: channel (Conversation's), thread, chat, DM

**Post**:
One thing said in a room. It stays in the room, in order, with who said it, and its words can be deleted later.
_Avoid_: message (Program's word for what one process is sent), comment, chat line

**Unread post**:
A **Post** in a member's count of posts they have yet to mark read. Opening the room leaves the count alone, and two
posts can both be unread even when only one mentions the member.
_Avoid_: unseen post, flagged post

**Mark read**:
An explicit act that clears the reminder for a **Post** and keeps the post in the room. It answers no waiting
question and changes no permission to read the room.
_Avoid_: open, acknowledge a question, grant read access

**Member**:
A person or agent who joined a room and so gets its updates. A member follows the room: a post is kept once, in the
room, and no copy is sent to each member. Who may read or write there is the room's access, kalfa OS's word, not
membership.
_Avoid_: participant, subscriber, a speaker (who said one message)

**Join**:
Becoming a member of a room. It never moves a person's view.
_Avoid_: enter, subscribe, joined (Identity's word for coming into a project)

**Leave**:
Ending one's membership of a room. What one said there stays.
_Avoid_: part, quit, exit

**Fork**:
A new room made under the room a person is in. The person names it, and it starts empty and copies no members.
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
