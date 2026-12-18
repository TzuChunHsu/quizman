import { useApi } from '@directus/extensions-sdk';
import { h, ref, resolveComponent, onMounted } from 'vue';
import {
  bind,
  csv,
  move,
  validateAnswers,
  appendAnswers,
  nextAnswerId,
  draftRow,
  answerHeader,
  approvedBank,
} from './bank-core.js';
const cats = ['life', 'geography', 'science', 'history_culture', 'entertainment', 'sports', 'technology'];
const levels = ['EASY', 'NORMAL', 'HARD'];
const modes = ['MULTIPLE_CHOICE', 'TEXT_ENTRY'];
const split = (s) =>
  s
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean);
const style = {
  padding: '8px',
  margin: '4px',
  border: '1px solid var(--theme--border-color, #aaa)',
  borderRadius: '6px',
};
const box = (...children) =>
  h('div', { style: { ...style, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' } }, children);
function field(label, obj, key, choices) {
  const list = Array.isArray(obj[key]);
  return h('label', [
    label,
    h(
      choices ? 'select' : 'input',
      {
        style,
        value: list ? obj[key].join('|') : (obj[key] ?? ''),
        [list ? 'onChange' : 'onInput']: (e) => (obj[key] = list ? split(e.target.value) : e.target.value),
      },
      choices?.map((x) => h('option', { value: x }, x)),
    ),
  ]);
}
function download(name, data) {
  const url = URL.createObjectURL(new Blob([data]));
  const a = document.createElement('a');
  a.download = name;
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const Bank = {
  setup() {
    const api = useApi(),
      view = resolveComponent('private-view');
    const topics = ref([]),
      questions = ref([]),
      topic = ref(null),
      page = ref('home'),
      edit = ref(null),
      message = ref(''),
      busy = ref(false),
      selected = ref([]),
      filters = ref({}),
      offset = ref(0),
      bank = ref(null),
      stats = ref([]),
      draft = ref(null);
    async function run(fn) {
      if (busy.value) return;
      busy.value = true;
      message.value = '';
      try {
        await fn();
      } catch (e) {
        message.value =
          e.response?.data?.errors?.[0]?.extensions?.reason || e.response?.data?.errors?.[0]?.message || e.message;
      } finally {
        busy.value = false;
      }
    }
    const btn = (label, fn) => h('button', { style, disabled: busy.value, onClick: () => run(fn) }, label);
    const link = (label, path) => h('a', { style, href: '/admin/content/' + path }, label);
    async function read(name, params) {
      return (await api.get('/items/ka_' + name, { params })).data.data;
    }
    async function all(name, fields) {
      let result = [];
      for (;;) {
        const rows = await read(name, { fields, sort: 'id', limit: 100, offset: result.length });
        if (!rows.length) return result;
        result = result.concat(rows);
      }
    }
    async function refresh() {
      topics.value = await all('topics', 'id,name,category,slug,status');
      questions.value = await all(
        'questions',
        'id,topics,status,category,prompt_preview,variants.answer_mode,variants.difficulty,variants.answer_preview',
      );
      selected.value = [];
      offset.value = 0;
    }
    onMounted(() => run(refresh));
    function open(t, status = '') {
      topic.value = t;
      filters.value = { status };
      page.value = 'list';
      selected.value = [];
      offset.value = 0;
    }
    function home() {
      return [
        btn('新增主題', () => {
          draft.value = { name: '', slug: '', category: cats[0], status: 'draft' };
          page.value = 'topic';
        }),
        ...topics.value.map((t) => {
          const qs = questions.value.filter((q) => q.topics?.includes(t.id));
          return box(
            h('strong', t.name),
            t.category,
            t.status,
            ...modes.map(
              (m, i) => (i ? '填空 ' : '選擇 ') + qs.filter((q) => q.variants.some((v) => v.answer_mode === m)).length,
            ),
            '待審 ' + qs.filter((q) => q.status === 'in_review').length,
            btn('管理題目', () => open(t)),
            link('設定・封面・排序・停用', 'ka_topics/' + t.id),
          );
        }),
      ];
    }
    async function submit(input) {
      const data = bind(input, topic.value);
      const {
        data: { data: item },
      } = await api.post('/items/ka_question_imports', { csv: data, title: topic.value?.name || '題庫管理' });
      for (let i = 0; i < 12; i++) {
        const r = await read('question_imports/' + item.id, { fields: 'status,report' });
        if (r.report) {
          message.value = r.report;
          await refresh();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
      message.value = '處理中，請至匯入紀錄查看，勿重送';
    }
    function file(accept, fn) {
      return h('input', {
        type: 'file',
        accept,
        disabled: busy.value,
        onChange: (e) => {
          const f = e.target.files[0];
          e.target.value = '';
          if (f) run(async () => fn(await f.text()));
        },
      });
    }
    function list() {
      const f = filters.value,
        t = topic.value;
      const rows = questions.value.filter(
        (q) =>
          (!t || q.topics?.includes(t.id)) &&
          (!f.status || q.status === f.status) &&
          ((!f.mode && !f.level) ||
            q.variants.some((v) => (!f.mode || v.answer_mode === f.mode) && (!f.level || v.difficulty === f.level))) &&
          [q.prompt_preview, ...q.variants.map((v) => v.answer_preview)]
            .join(' ')
            .toLowerCase()
            .includes((f.search || '').toLowerCase()),
      );
      const start = offset.value >= rows.length ? 0 : offset.value;
      const ids = rows.filter((q) => selected.value.includes(q.id)).map((q) => q.id);
      async function batch(status) {
        if (!ids.length || !window.confirm('確認處理 ' + ids.length + ' 題？')) return;
        if (status) await api.patch('/items/ka_questions', { keys: ids, data: { status } });
        else {
          const dest = topics.value.find((x) => x.slug === f.dest);
          if (!dest) throw Error('請選擇目標');
          await api.patch(
            '/items/ka_questions',
            rows.filter((q) => ids.includes(q.id)).map((q) => ({ id: q.id, topics: move(q.topics, t?.id, dest.id) })),
          );
        }
        await refresh();
      }
      return [
        box(
          h('strong', t?.name || '全部題目'),
          btn('新增題目', () => {
            draft.value = {
              category: t?.category || cats[0],
              difficulty: levels[0],
              mc_correct: '1',
              license: '',
              origin: 'HUMAN',
            };
            page.value = 'new';
          }),
          '匯入 CSV',
          file('.csv', submit),
          link('匯入紀錄', 'ka_question_imports'),
          btn('匯出篩選清單', () =>
            download(
              'questions.csv',
              '\ufeff' +
                csv([
                  ['id', '題目預覽', '狀態', '題型', '難度', '答案預覽'],
                  ...rows.flatMap((q) =>
                    q.variants.map((v) => [
                      q.id,
                      q.prompt_preview,
                      q.status,
                      v.answer_mode,
                      v.difficulty,
                      v.answer_preview,
                    ]),
                  ),
                ]),
            ),
          ),
        ),
        box(
          field('搜尋題目或正解', f, 'search'),
          field('難度', f, 'level', ['', ...levels]),
          field('題型', f, 'mode', ['', ...modes]),
          field('狀態', f, 'status', ['', 'draft', 'in_review', 'approved', 'retired']),
          rows.length + ' 題',
          btn('上一頁', () => (offset.value = Math.max(0, start - 40))),
          btn('下一頁', () => {
            if (start + 40 < rows.length) offset.value = start + 40;
          }),
        ),
        box(
          '選取 ' + ids.length,
          field('目標主題', f, 'dest', ['', ...topics.value.map((x) => x.slug)]),
          btn(t ? '移動' : '加入', () => batch()),
          ...['in_review', 'approved', 'retired'].map((s, i) => btn(['送審', '核准', '停用'][i], () => batch(s))),
        ),
        ...rows.slice(start, start + 40).map((q) =>
          box(
            h('input', {
              type: 'checkbox',
              checked: ids.includes(q.id),
              onChange: (e) =>
                (selected.value = e.target.checked
                  ? [...selected.value, q.id]
                  : selected.value.filter((x) => x !== q.id)),
            }),
            btn(q.prompt_preview || '查看題目', () => loadQuestion(q.id)),
            q.status,
            ...q.variants.map((v) => [v.answer_preview, v.difficulty, v.answer_mode].join(' / ')),
          ),
        ),
      ];
    }
    async function loadQuestion(id) {
      edit.value = await read('questions/' + id, { fields: '*,prompts.*,variants.*,variants.options.*' });
      stats.value = [];
      page.value = 'edit';
    }

    function editor() {
      const q = edit.value,
        locked = ['approved', 'retired'].includes(q.status);
      async function save() {
        const { category, explanation, source_text, source_url, license, classic_eligible, topics: memberships } = q;
        await api.patch('/items/ka_questions/' + q.id, {
          category,
          explanation,
          source_text,
          source_url,
          license,
          classic_eligible,
          topics: memberships,
          prompts: { update: q.prompts.map(({ id, text }) => ({ id, text })) },
          variants: {
            update: q.variants.map(
              ({ id, difficulty, ranked_eligible, canonical, aliases, negatives, answer_mode, options }) => ({
                id,
                difficulty,
                ranked_eligible,
                ...(answer_mode === modes[1]
                  ? { canonical, aliases, negatives }
                  : { options: { update: options.map(({ id, text, correct }) => ({ id, text, correct })) } }),
              }),
            ),
          },
        });
        await refresh();
        page.value = 'list';
      }
      function check(label, o, k) {
        return h('label', [
          h('input', { type: 'checkbox', checked: o[k], onChange: (e) => (o[k] = e.target.checked) }),
          label,
        ]);
      }
      return [
        box(
          '版本 ' + q.version,
          q.status,
          link('圖片、審核與歷史', 'ka_questions/' + q.id),
          btn('曝光與答對率', async () => {
            stats.value = (
              await api.get('/items/ana_question_stats', {
                params: { filter: { question: { _eq: q.id } }, fields: 'window,shown,accuracy,answer_mode', limit: 25 },
              })
            ).data.data;
            if (!stats.value.length) message.value = '尚無統計';
          }),
          ...stats.value.map(
            (s) => s.window + ' ' + s.answer_mode + ' 曝光 ' + s.shown + ' 答對率 ' + (s.accuracy ?? '—'),
          ),
        ),
        locked
          ? btn('建立修訂草稿', async () => {
              if (window.confirm('建立新版本並清除審核紀錄？')) {
                await api.post('/items/ka_question_revisions', { question: q.id, note: '題庫管理修訂' });
                await refresh();
                page.value = 'list';
              }
            })
          : null,
        h('fieldset', { disabled: locked }, [
          box(
            '所屬主題',
            ...topics.value.map((t) =>
              h('label', [
                h('input', {
                  type: 'checkbox',
                  checked: q.topics?.includes(t.id),
                  onChange: (e) =>
                    (q.topics = e.target.checked ? [...(q.topics || []), t.id] : q.topics.filter((x) => x !== t.id)),
                }),
                t.name,
              ]),
            ),
          ),
          box(
            field('大類', q, 'category', cats),
            check('經典候選', q, 'classic_eligible'),
            ...q.prompts.map((p) => field('題幹', p, 'text')),
          ),
          ...q.variants.map((v) => {
            if (v.answer_mode === modes[1]) {
              v.aliases ??= [];
              v.negatives ??= [];
            }
            return box(
              v.answer_mode,
              field('難度', v, 'difficulty', levels),
              check('排位候選', v, 'ranked_eligible'),
              ...(v.answer_mode === modes[1]
                ? [field('正解', v, 'canonical'), field('別名（|）', v, 'aliases'), field('拒絕（|）', v, 'negatives')]
                : v.options.map((o) =>
                    box(
                      field(o.option_key, o, 'text'),
                      h('label', [
                        h('input', {
                          type: 'radio',
                          name: v.id,
                          checked: o.correct,
                          onChange: () => v.options.forEach((x) => (x.correct = x.id === o.id)),
                        }),
                        '正解',
                      ]),
                    ),
                  )),
            );
          }),
          box(
            field('解析', q, 'explanation'),
            field('來源', q, 'source_text'),
            field('網址', q, 'source_url'),
            field('授權', q, 'license'),
          ),
          btn('儲存', save),
        ]),
      ];
    }

    const history = ref([]),
      revision = ref(0),
      query = ref({ term: '' }),
      start = ref(0);
    async function showGarden() {
      page.value = 'garden';
      history.value = (await all('survival_drafts', 'id,slug,name,total,revision,sequence')).sort(
        (a, b) => b.revision - a.revision,
      );
    }
    function take(data, n) {
      if (!Array.isArray(data.answers) || !data.sources?.[0] || !data.id || data.schemaVersion !== 1)
        throw Error('請使用逛三園分類 JSON');
      validateAnswers(data);
      if (bank.value && !window.confirm('替換編輯中的內容？未儲存變更會遺失。')) return;
      bank.value = data;
      revision.value = n;
      query.value.term = '';
      start.value = 0;
    }
    async function saveBank() {
      const row = draftRow(bank.value, revision.value + 1);
      await api.post('/items/ka_survival_drafts', row);
      bank.value = { ...row.bank, sequence: row.sequence };
      revision.value = row.revision;
      message.value = '已儲存 ' + row.name + '（' + row.total + ' 筆），尚未發布';
      await showGarden();
    }
    function garden() {
      const b = bank.value,
        latest = history.value.filter((r, i, rows) => rows.findIndex((x) => x.slug === r.slug) === i);
      const visible =
        b?.answers.filter(
          (a) =>
            !query.value.term ||
            [a.canonical, ...(a.synonyms ?? []), ...(a.aliases ?? []), ...(a.variants ?? [])]
              .join(' ')
              .toLowerCase()
              .includes(query.value.term.toLowerCase()),
        ) ?? [];
      const pos = start.value >= visible.length ? 0 : start.value;
      return [
        box(
          h('strong', '逛三園 · 後台草稿'),
          btn('新增分類', () => {
            const id = window.prompt('輸入唯一分類代碼，例如 fruits');
            if (!id) return;
            if (
              !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) ||
              id.length > 48 ||
              ['random', 'custom'].includes(id) ||
              latest.some((r) => r.slug === id)
            )
              throw Error('分類代碼不合法或已存在');
            take(
              {
                schemaVersion: 1,
                id,
                nameZhTW: '',
                nameEn: '',
                boundaryZhTW: '',
                difficulty: 'EASY',
                ageRating: 'ALL',
                sources: [{ text: '' }],
                license: '',
                origin: 'HUMAN',
                version: 0,
                answers: [],
              },
              0,
            );
          }),
          '匯入完整分類 JSON',
          file('.json', (s) => {
            const data = JSON.parse(s.replace(/^\uFEFF/, ''));
            const existing = latest.find((r) => r.slug === data.id);
            if (existing) throw Error('分類已存在，請開啟該分類編輯或追加 CSV');
            take(data, 0);
          }),
          btn('下載答案 CSV 範本', () => download('answers.csv', '\ufeff' + csv([answerHeader]) + '\r\n')),
        ),
        ...latest.map((r) =>
          box(
            r.name + ' · ' + r.slug + ' · ' + r.total + ' 筆 · 第 ' + r.revision + ' 版',
            btn('管理答案', async () =>
              take(
                { ...(await read('survival_drafts/' + r.id, { fields: 'bank' })).bank, sequence: r.sequence },
                r.revision,
              ),
            ),
          ),
        ),
        ...(!b
          ? []
          : [
              box(
                h('strong', b.id + ' · ' + b.answers.length + ' 筆'),
                btn('儲存分類與答案', saveBank),
                btn('匯出 JSON', () =>
                  download(
                    b.id + '.json',
                    JSON.stringify(
                      revision.value
                        ? { ...draftRow(b, revision.value).bank, version: b.version }
                        : draftRow(b, 1).bank,
                      null,
                      2,
                    ),
                  ),
                ),
                btn('核准已儲存版本並匯出上架檔', async () => {
                  const [saved] = await read('survival_drafts', {
                    filter: { slug: { _eq: b.id } },
                    sort: '-revision',
                    limit: 1,
                    fields: 'revision,bank',
                  });
                  if (!saved) throw Error('請先儲存分類，再核准');
                  if (saved.revision !== revision.value) throw Error('後台有更新的版本，請重新開啟分類');
                  if (
                    !window.confirm(
                      '確認已逐筆看過「' + saved.bank.nameZhTW + '」的 ' + saved.bank.answers.length + ' 筆答案？',
                    )
                  )
                    return;
                  const me = (await api.get('/users/me', { params: { fields: 'first_name,last_name,email' } })).data
                    .data;
                  const reviewer = [me.first_name, me.last_name].filter(Boolean).join(' ') || me.email;
                  const file = approvedBank(saved.bank, reviewer, new Date().toISOString().slice(0, 10));
                  download(b.id + '.approved.json', JSON.stringify(file, null, 2));
                  message.value = '已下載核准檔。上架步驟見 docs/CATEGORY_SURVIVAL_IMPORT.md';
                }),
                btn('匯出答案 CSV', () =>
                  download(
                    b.id + '.csv',
                    '\ufeff' +
                      csv([
                        answerHeader,
                        ...b.answers.map((a) => answerHeader.map((k) => (Array.isArray(a[k]) ? a[k].join('|') : a[k]))),
                      ]),
                  ),
                ),
              ),
              box(
                field('分類', b, 'nameZhTW'),
                field('英文', b, 'nameEn'),
                field('範圍', b, 'boundaryZhTW'),
                field('難度', b, 'difficulty', levels),
                field('來源', b.sources[0], 'text'),
                field('授權', b, 'license'),
                field('作者', b, 'origin', ['HUMAN', 'AI_DRAFT', 'PLACEHOLDER']),
                h('label', [
                  h('input', {
                    type: 'checkbox',
                    checked: !!b.closedSet,
                    onChange: (e) =>
                      (b.closedSet = e.target.checked
                        ? { expectedTotal: Math.max(2, b.answers.length), asOf: new Date().toISOString().slice(0, 10) }
                        : null),
                  }),
                  '封閉集合',
                ]),
                b.closedSet
                  ? h('label', [
                      '應有筆數',
                      h('input', {
                        style,
                        type: 'number',
                        min: 2,
                        max: 2000,
                        value: b.closedSet.expectedTotal,
                        onChange: (e) => (b.closedSet.expectedTotal = Number(e.target.value)),
                      }),
                    ])
                  : null,
              ),
              box(
                '追加答案 CSV，多值用 | 分隔',
                file('.csv', (s) => {
                  bank.value = appendAnswers(b, s);
                  message.value = '已加入編輯區，請儲存分類與答案';
                }),
                btn('新增答案', () => {
                  b.answers.push({ id: nextAnswerId(b), canonical: '' });
                  query.value.term = '';
                  start.value = Math.floor((b.answers.length - 1) / 40) * 40;
                }),
                field('搜尋', query.value, 'term'),
                btn('上一頁', () => (start.value = Math.max(0, pos - 40))),
                btn('下一頁', () => {
                  if (pos + 40 < visible.length) start.value = pos + 40;
                }),
                visible.length + ' 筆',
              ),
              ...visible.slice(pos, pos + 40).map((a) => {
                a.synonyms ??= [];
                a.aliases ??= [];
                a.variants ??= [];
                return box(
                  a.id,
                  field('答案', a, 'canonical'),
                  field('同義詞', a, 'synonyms'),
                  field('別名', a, 'aliases'),
                  field('異體字', a, 'variants'),
                  btn('移除', () => {
                    if (window.confirm('從草稿移除此答案？')) {
                      b.sequence = Number(nextAnswerId(b).split('.')[1]) - 1;
                      b.answers = b.answers.filter((x) => x.id !== a.id);
                    }
                  }),
                );
              }),
            ]),
      ];
    }
    function create() {
      const d = draft.value;
      if (page.value === 'topic')
        return [
          box(
            field('主題', d, 'name'),
            field('slug', d, 'slug'),
            field('大類', d, 'category', cats),
            btn('建立草稿', async () => {
              if (!d.name.trim() || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(d.slug)) throw Error('請填名稱與小寫英文代碼');
              await api.post('/items/ka_topics', d);
              await refresh();
              page.value = 'home';
            }),
          ),
        ];
      return [
        box(
          field('大類', d, 'category', cats),
          field('難度', d, 'difficulty', levels),
          field('題幹', d, 'prompt'),
          field('來源類型', d, 'origin', ['HUMAN', 'AI_DRAFT']),
        ),
        box(
          ...[1, 2, 3, 4].map((i) => field('選項 ' + i, d, 'mc_option_' + i)),
          field('正解', d, 'mc_correct', ['1', '2', '3', '4']),
        ),
        box(
          field('填空正解', d, 'text_canonical'),
          field('別名（|）', d, 'text_aliases'),
          field('解析', d, 'explanation'),
          field('來源', d, 'source_text'),
          field('網址', d, 'source_url'),
          field('授權', d, 'license'),
          btn('建立草稿', async () => {
            const key = crypto.randomUUID(),
              row = { ...d, key, fact_family: key, mc_correct: d.mc_option_1 ? d.mc_correct : '' };
            await submit(csv([Object.keys(row), Object.values(row)]));
            page.value = 'list';
          }),
        ),
      ];
    }
    return () =>
      h(
        view,
        { title: '題庫管理' },
        {
          default: () =>
            h('section', { style: { padding: '18px' } }, [
              box(
                btn('主題', () => (page.value = 'home')),
                btn('全部題目', () => open(null)),
                btn('待審核', () => open(null, 'in_review')),
                btn('逛三園', showGarden),
                btn('重新載入', () => (page.value === 'garden' ? showGarden() : refresh())),
                h('a', { style, href: '/admin/ka-candidate-review' }, '候選審核'),
              ),
              h('p', { role: 'status', style: { whiteSpace: 'pre-wrap' } }, busy.value ? '處理中…' : message.value),
              ...{ home, list, edit: editor, new: create, topic: create, garden }[page.value](),
            ]),
        },
      );
  },
};
