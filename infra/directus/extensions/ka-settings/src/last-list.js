// 內容管理 in the left bar opens the list that was open last, which Directus keeps in the browser. The list of
// ka_config_fields only leads on to 設定總覽, so once it was the last one, 內容管理 led to 設定總覽 every time and the rest of
// the content could not be reached from there. Another list takes its place. Forgetting it would not always do: Directus then
// opens the first list of the first unfolded folder, and that is the same list when only 遊戲設定 is unfolded.
const KEY = 'directus-last-accessed-collection';
const SETTINGS = 'ka_config_fields';
const HOME = 'ka_questions';

/** `lists`: the lists this person can open, in menu order. */
export function leaveSettingsList(lists = [HOME], storage = globalThis.localStorage) {
  try {
    if (storage.getItem(KEY) !== SETTINGS) return;
    const next = lists.includes(HOME) ? HOME : lists.find((c) => c !== SETTINGS);
    if (next) storage.setItem(KEY, next);
  } catch {
    // storage is blocked: nothing is remembered then
  }
}
