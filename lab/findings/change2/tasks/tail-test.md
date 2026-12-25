What must stay true:

- Everything the programs do today still works, apart from what the change asks for.
- People already have saved notes, made by the programs as they are now. The changed programs open that same saved data.
- If Notes has `undo` and `redo` here, they cover the new change as well, as they cover the changes of today.

How to work:

1. Work only inside this folder. Do not read files outside it, apart from this folder's `node_modules`.
2. Read what you need, then write the **whole** change before you run anything.
3. Then run `./check`. It checks the types, and runs `try.ts` and `programs/Notes.test.ts`. You may change `try.ts` to try out what you made.
   `./check` is the only command for running code here: do not run `tsc`, `node` or `npx` yourself.
4. Fix what it shows and run it again, until you believe that the change is right. Then stop.
5. Do not change the model itself (the kernel), the libraries in `lib/` or `libs/`, `world.ts` or `world-api.ts`.

End with a short answer of at most 120 words: what you changed, whether you believe that it is right, and what in the
README or in an error message was missing, unclear or misleading.
