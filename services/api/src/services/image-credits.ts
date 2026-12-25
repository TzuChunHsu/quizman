/**
 * 圖片授權: who made the published question pictures and under which licence. CC BY and CC BY-SA ask for the author, the
 * licence and a link; public-domain and CC0 pictures ask for nothing and are not listed. A plain page, opened from the
 * app's settings, so a store reviewer or an author can read it too. It never says which question a picture belongs to.
 */
import type { AnySql } from '@ka/db';

export const CREDITS_PER_PAGE = 500;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** `CC-BY-SA-4.0` → its deed. Anything that is not a plain CC BY licence name gives no link. */
export function licenceUrl(name: string): string | null {
  const m = /^CC-(BY|BY-SA)-(\d\.\d)$/.exec(name);
  return m ? `https://creativecommons.org/licenses/${m[1]!.toLowerCase()}/${m[2]}/` : null;
}

/** A rights record is `licence · author · source page` (ka-publish drafts.js rightsRef). An author may hold a ` · `. */
export function creditOf(rightsRef: string) {
  const parts = rightsRef.split(' · ');
  const last = parts.at(-1)!;
  const url = parts.length > 2 && last.startsWith('https://') ? last : null;
  return { licence: parts[0]!, author: parts.slice(1, url ? -1 : undefined).join(' · '), url };
}

const link = (url: string | null, text: string) =>
  url ? `<a href="${esc(url)}" rel="noopener nofollow">${esc(text)}</a>` : esc(text);

export async function imageCreditsPage(sql: AnySql, page: number): Promise<string> {
  const rows = await sql<{ rights_ref: string }[]>`
    SELECT DISTINCT rights_ref FROM content.media_versions WHERE rights_ref LIKE 'CC-BY%'
    ORDER BY rights_ref LIMIT ${CREDITS_PER_PAGE + 1} OFFSET ${(page - 1) * CREDITS_PER_PAGE}`;
  const list = rows.slice(0, CREDITS_PER_PAGE).map(({ rights_ref }) => {
    const c = creditOf(rights_ref);
    return `<li>${link(c.url, c.author || '作者')}（${link(licenceUrl(c.licence), c.licence)}）</li>`;
  });
  const pages = [
    page > 1 ? `<a href="?page=${page - 1}">上一頁</a>` : '',
    rows.length > CREDITS_PER_PAGE ? `<a href="?page=${page + 1}">下一頁</a>` : '',
  ];
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>圖片授權｜考考你</title><style>body{font:16px/1.7 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:1.5rem;overflow-wrap:anywhere}li{margin:.25rem 0}nav{display:flex;gap:1.5rem;padding:1rem 0}nav a{padding:.75rem 0}</style></head><body><h1>圖片授權</h1><p>題目圖片依創用 CC 授權使用，經過裁切與縮放。點作者可以看原圖，點授權名稱可以看條款。</p>${
    list.length ? `<ul>${list.join('')}</ul>` : '<p>目前沒有需要標示的圖片。</p>'
  }<nav>${pages.join('')}</nav></body></html>`;
}
