import { useApi } from '@directus/extensions-sdk';
import { h, ref, resolveComponent, onMounted } from 'vue';
import { bind, csv, move, validateAnswers } from './bank-core.js';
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
        message.value = e.response?.data?.errors?.[0]?.message || e.message;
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
    function garden() {
      const b = bank.value;
      return [
        box(
          btn('新增分類草稿', () => {
            const id = window.prompt('分類代碼（小寫英文、數字與連字號）');
            if (!id) return;
            if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || id.length > 48) throw Error('分類代碼錯誤');
            bank.value = {
              schemaVersion: 1,
              id,
              nameZhTW: '',
              nameEn: '',
              categoryType: 'OPEN',
              boundaryZhTW: '',
              ageRating: 'ALL',
              difficulty: 'EASY',
              sources: [{ text: '' }],
              license: '',
              origin: 'HUMAN',
              version: 0,
              answers: [],
            };
          }),
          '逛三園分類 JSON 編輯・下載後需另行驗證及載入',
          file('.json', (s) => {
            const data = JSON.parse(s);
            if (!data.sources?.[0]) throw Error('缺少來源');
            validateAnswers(data);
            bank.value = data;
          }),
        ),
        ...(b
          ? [
              box(
                field('分類', b, 'nameZhTW'),
                field('英文', b, 'nameEn'),
                field('範圍', b, 'boundaryZhTW'),
                field('難度', b, 'difficulty', levels),
                field('來源', b.sources[0], 'text'),
                field('授權', b, 'license'),
                field('作者', b, 'origin', ['HUMAN', 'AI_DRAFT', 'PLACEHOLDER']),
                btn('新增答案', () => {
                  const next = Math.max(0, ...b.answers.map((a) => Number(a.id.split('.')[1]))) + 1;
                  b.answers.push({ id: b.id + '.' + String(next).padStart(4, '0'), canonical: '' });
                }),
                btn('下載未審草稿', () => {
                  validateAnswers(b);
                  if (
                    !b.answers.length ||
                    ![b.nameZhTW, b.nameEn, b.boundaryZhTW, b.sources[0].text, b.license].every((x) => x?.trim())
                  )
                    throw Error('請補齊分類資訊和答案');
                  download(
                    b.id + '.json',
                    JSON.stringify(
                      {
                        ...b,
                        version: b.version + 1,
                        enabled: false,
                        publishStatus: 'DRAFT',
                        review: { status: 'UNREVIEWED', reviewer: null, reviewedAt: null },
                      },
                      null,
                      2,
                    ),
                  );
                }),
              ),
              ...b.answers.map((a) => {
                a.synonyms ??= [];
                a.aliases ??= [];
                a.variants ??= [];
                return box(
                  a.id,
                  field('答案', a, 'canonical'),
                  field('同義詞', a, 'synonyms'),
                  field('別名', a, 'aliases'),
                  field('異體字', a, 'variants'),
                );
              }),
            ]
          : []),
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
                btn('逛三園', () => (page.value = 'garden')),
                btn('重新載入', refresh),
                h('a', { style, href: '/admin/ka-candidate-review' }, '候選審核'),
              ),
              h('p', { role: 'status', style: { whiteSpace: 'pre-wrap' } }, busy.value ? '處理中…' : message.value),
              ...{ home, list, edit: editor, new: create, topic: create, garden }[page.value](),
            ]),
        },
      );
  },
};
