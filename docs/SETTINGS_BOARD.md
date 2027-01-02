# 設定總覽: every setting on one page

The Owner asked for one back-office page that shows all settings (2027-01-01). Before, each of the 491 settings was a row
of `ka_config_fields` with an English key, opened, changed and given a reason one at a time, and publishing was a second
errand under 內容發布.

Open it from the sliders icon in the left bar of https://cms.codegi.org, from 遊戲設定 → 設定總覽, or at `/admin/ka-settings`.

## What the page does

- All settings in one list with Chinese names, grouped by what they are about, with an index, a search (name, explanation or
  key) and two filters: 改過的 (different from the default) and 待發布 (saved, but not what players have now).
- Each setting has the control that fits: a switch, a number in seconds, minutes or percent, a choice, a list, a table.
  Locked settings are shown with their value. The key shows when the pointer rests on the name.
- Changes are collected and saved together. The bar at the bottom says how many there are and lists old → new values.
- 儲存並發布 goes on to the publish on the same page: it prepares the review, shows what will change, and asks for the
  code on the screen (and the authenticator code for a high-risk release). The code is typed, never filled in, because it is
  the Owner's confirmation.

## How it works

| Part                                                   | Where                                                                                  |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Page (Directus app bundle, plain ES modules)           | `infra/directus/extensions/ka-settings/src/`: `page.js`, `controls.js`, `core.js`      |
| `GET` and `POST /quizman/settings` on the CMS          | `infra/directus/extensions/ka-publish/src/settings-board.js`                           |
| The config players have now, signed like the publish   | `GET /internal/config-live` in `services/api/src/routes/internal.ts`                   |
| Chinese names and headings                             | `packages/shared/src/config/field-labels.ts`; `pnpm config:coverage` fails without one |
| Order and grouping of the page, names of table columns | `AREAS` and `COLUMNS` in `core.js`                                                     |

Directus opens 內容管理 on the list that was open last. 遊戲設定 → 設定總覽 is such a list and only leads to this page, so
`last-list.js` puts the question list in its place; otherwise 內容管理 would lead back here every time.

Nothing new is stored. `ka_config` stays the only store, and a save keeps the rules of the one-by-one editor: it writes with
the signed-in user's own account, so a role that may not change a high-risk group is refused; locked and unknown settings are
refused; and the API checks the whole config. That check runs once for all changes together, so two settings that are only
right together can be saved in one go. A refused save changes nothing at all.

Publishing uses the same rows as the forms under 內容發布 (`ka_releases`, `ka_release_approvals`), so every check, approval
and record of that path applies.

## Adding a setting

Add it to the schema as before, give it a name in `field-labels.ts`, run `pnpm config:coverage` and
`pnpm --filter @ka/cms extension:embed`. It appears on the page by itself. A new group also needs an entry in `AREAS`; the
test "every setting is on the page" fails until it has one.

## Tests

`ka-publish/src/settings-board.test.js` covers both sides without a browser. `directus-liveops.cms.test.ts` runs the two
routes on a real Directus with the real API: role rules, a refused save, two settings that depend on each other.
