# Is the host's door one function?

**Yes. One function for each API, with no name of any application in it, serves three applications: every hidden
start check, each client's whole script, and both reservations maintainers' changed programs. 258 tests pass. The
two doors are 96 lines against 286 lines in the six host files the authors wrote. So the door is a piece the API
lacks, and each author wrote it again.** Run from `lab/`: `npx vitest run findings/v1/study/door/`.

Eight authors in the matched study each wrote a host file that turns the port
([`../port.ts`](../port.ts)) into calls on their program. They all do the same four jobs by hand:

1. Send an input by its name, with a payload nobody typed.
2. Ask a question by its name.
3. Turn a failure into its name and its fields.
4. Read the announcements from the saved record.

## The numbers

| Thing                                                          | Candidate 2                | The rival                    |
| -------------------------------------------------------------- | -------------------------- | ---------------------------- |
| The one door                                                   | [`c2.ts`](./c2.ts), 56     | [`rival.ts`](./rival.ts), 40 |
| The authors' host files: reservations, inbox, outline          | 40, 56, 38 (134)           | 44, 57, 51 (152)             |
| Authors who cast the call of a question (`as any`, `as never`) | 3 of 3 (4 of 4 with Notes) | 0 of 3                       |
| Authors who kept a list of failure names by hand               | 1 of 3                     | 1 of 3 (and 1 Notes host)    |
| Hidden start checks and client scripts through the door        | all pass, 3 applications   | all pass, 3 applications     |
| The maintainers' changed reservations programs, change checks  | 10 of 10, both maintainers | 10 of 10, both maintainers   |
| Type claims in the door (`any`, `as`)                          | 4                          | 1                            |

The first run passed all 218 tests that were there then. One type error stood in the door for candidate 2: a
payload of type `unknown` is not taken by `send`, and one more `as never` mended it. Vitest does not type check, so
the run was green before the mend.

## What the door shows about each API

- **Candidate 2 has no way to send or ask by a name known only at run time.** Its `send` and `view` are typed by
  the contract, which is right for an author and wrong for a host that gets a name off a wire. Every author cast.
  A question is reached as the string `"read:" + name`, which is a detail of the wiring that every host had to
  know. Upstream's `RpcServer` is the typed answer for inputs ([`../../w-rpc/`](../../w-rpc/REPORT.md)). The
  authors were not allowed to read that folder, and it does not serve questions.
- **The rival answers a question outside the process.** The door reads the whole model and calls the machine's
  own `read`. No cast, and no step. It also means a question's argument is not checked: one author wrote the
  argument's schema a second time by hand to check it, and the door does not.
- **Neither API says what a caller is told for a wrong name or a wrong payload.** The authors chose `Refused`,
  `UnknownInput`, `BadArgument`, a dump of the schema problem, or a throw. The specs leave it open, so no check
  saw it. The door says `Refused` for all of them.
- **The announcements are read through the test kit on both.** Neither API gives a host the list of what was said
  as a plain call. All eight used the kit's reader of the saved record.
- **A maintainer's edit of the host goes away.** The second reservations maintainer had to extend a list of
  failure names in candidate 2's host. Through the door the changed program needs no host file.

## Against my guess

One function for each API that passes everything: **right**. Under 40 lines each: **wrong** for candidate 2 (56
with its comments, since it also holds the shared failure mapping), and 40 exactly for the rival.

## The smallest counterexample

Notes is not served by this door: it is two programs, and its host also feeds one from the other. That part is the
`listen` library's work ([`../../x/listen/`](../../x/listen/REPORT.md)). A failure whose field is named `name`,
`message`, `stack` or `cause` would lose that field in the door, since an `Error` carries those. None of the three
specs has one. Not run.

## What this cannot tell us

Three small applications and one port of my own making. A real host has a wire, a caller's identity and many
programs, and none of that is here. The door leans on the test kit to open a program and to read announcements, so
its 96 lines are not the size of a real piece. Whether the door belongs in the API or in a host library is the
engineering chief's call.
