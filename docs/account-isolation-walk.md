# The two-account walk: proof that one account cannot see another's book

The dashboard leak of 15 December was fixed and deployed as 44ea5a9, and the rule
is held by `test/account-isolation.mjs`. That test proves the rule and the books.
It cannot prove the browser, because a browser needs two real sign-ins.

This is the walk to run once, with two real accounts, when credentials are
available. It takes ten minutes and it produces the screenshot that stands as the
record.

## What is needed

- Account A: a Sangati account with a licence key and something in its book.
- Account B: a second Sangati account, with nothing in its book.
- One browser profile, so the second sign-in happens in the same storage as the
  first. That is the condition the leak needed.

## The walk

1. **Put something only A could have into A's book.** Sign in as A, open
   `/account`, and use the connect instructions to call two tools: one that writes
   a record with a distinctive name (for example a renewal called
   `A ONLY water filter`), and one that makes a file. Note the row count and the
   file name the dashboard shows.
2. **Photograph A.** Screenshot `/account` as A: the header with A's email, the
   records count, the file list with A's file name.
3. **Sign out as A.** In devtools, check that `sangati_book_<A's clerk id>` is gone
   from localStorage. Note whether `sangati_key` is still there: if it is, that is
   the exact condition the leak needed, and the next step is the real test.
4. **Sign in as B in the same profile.** Do not paste any key.
5. **Open `/account` as B.** Expected: an empty state. No row counts, no files, no
   area cards that belong to A. Screenshot it.
6. **Recreate the reported case on purpose.** While still signed in as B, set
   `localStorage.sangati_key` to A's licence key in devtools and reload
   `/account`. Expected: still B's own book, which is empty. A's records and files
   must not appear. Screenshot it. This is the regression case, and it is the one
   that matters: before the fix this showed A's book.
7. **Read the page, not just the picture.** In the console, run
   `document.body.innerText.includes('A ONLY water filter')` as B. It must be
   `false` in both step 5 and step 6.
8. **Check the areas and the price follow the session**, not the key: as B with A's
   key still in storage, the area cards and the price must be B's.

## The MCP half, no browser needed

With A's key as a bearer token, call the area endpoint and ask for the record only
B has: it must not be found, because the call runs in A's book. With no key, the
endpoint answers 401; with a made-up key, 403; with a key for another area, 403.
All four are already asserted in `test/account-isolation.mjs`.

## What would mean it is still broken

- Any of A's file names or row counts appearing on B's page.
- `payload.stored` on B's response naming A's account.
- A licence key in B's browser changing which book B reads.
