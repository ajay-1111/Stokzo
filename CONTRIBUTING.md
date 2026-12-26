# How a change goes from idea to live

1. **Write the rule.** Say what should happen in one sentence, including when it should refuse.
2. **Branch.** `main` is always ready to run, so nobody pushes to it.
3. **Write the test first.** Put the rule in its name. A fault found later also starts with a test, so it cannot come back.
4. **Write the code.** Use the shared classes in `src/shared`. Build screens from the shared controls in `web/src/ui`, and never give a control its own height: sizes live at the top of `web/src/style.css`. Put a one-line comment above every class, method and function. Put numbers, dates and limits in `config/default.json`.
5. **Update the documents.** Change `docs/source`, then run `npm run docs`. It stops if an address, a table, a feature file or a refusal is not described. `npm test` stops if the document no longer matches the code. If a guide in `docs` or the README says something different now, change it in the same pull request.
6. **Run `npm run test:all`.** Then open the app and try it on a computer and a phone.
7. **Open a pull request.** GitHub tests, audits and scans it. The owner reviews it.
8. **Merge.** Google Cloud gets the new tables first, then the new version. The old one keeps running until the new one answers.

## Kinds of test

| Kind | Where | When to add one |
| --- | --- | --- |
| Unit | `test/unit` | A sum, a rule or a check |
| Feature | `test/features` | Anything a person can do |
| Advice | `test/advice` (Python) | A new tip or sum |
| Browser | `test/browser` (Python) | A new piece of work on the screens. New screens and pop-ups are measured by themselves |
| Security | `test/security` | A new address, a new role or a new kind of input |
| At the same moment | inside feature tests | Anything with money, stock or a limit: send it twice at once |
| Load | `npm run load` | Before a big release |

## Database changes

Add a new file, `migrations/003_name.sql`. One that has already run is refused if it is edited. Add new columns first and remove old ones in a later release, so the old version still works while the new one starts. Any new table that holds shop data needs a row-level security policy; a test checks this. If advice needs a new column, give `stokzo_advice` the right to read that column only. Any new encrypted column needs a line in `scripts/rotate-key.js`.

## Settings to turn on in GitHub

Settings > Branches > add a rule for `main`: require a pull request, require the **test**, **python**, **browser** and **docker** checks, and block force pushes.
