# Question bank tools

`pnpm qb:validate <file.json>` checks an authoring file before import into the CMS (structure, MC/TEXT keys with the
server's matcher, answer leaks, duplicates and near-duplicates, verification age, balance report).
`pnpm qb:import-csv` and `pnpm qb:export-csv` convert between the CSV sheet and authoring JSON; see
docs/QUESTION_IMPORT_SPEC.md.

`samples/sample-questions.json` contains **10 UNVERIFIED draft questions** to exercise the pipeline. They are not
fact-checked, have no reviewer and placeholder licences; they must not be approved or published as-is. The launch bank
(3,000+ verified questions per the plan) is human editorial work — see docs/TASKS.md.
