**A file of its own for `archive`.** `programs/Notes.ts` is getting long, and two people often change it at once.

- Move the code that handles `archive` out of `programs/Notes.ts` into a new file, `programs/archive.ts`, and use it from
  there. The other handlers stay where they are.
- Nothing that a person sees changes: the same inputs, events and saved data.
- Keep the types: no `any` in what you write, and no cast.
