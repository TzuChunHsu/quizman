import { useApi } from '@directus/extensions-sdk';
import {
  computed,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  resolveComponent,
  shallowReactive,
  shallowRef,
  watch,
} from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { createClient, messageOf } from './client.js';
import { Control } from './controls.js';
import { arrange, changesOf, controlOf, groupName, matches, same, valueText } from './core.js';
import { CSS } from './style.js';

const WIDE = ['rows', 'tuples', 'weights', 'json', 'lines', 'words'];
const LEAVE = '還有沒儲存的修改，確定要離開嗎？';

export const SettingsPage = {
  setup() {
    const client = createClient(useApi());
    const PrivateView = resolveComponent('private-view');
    const fields = shallowRef([]);
    const liveKnown = ref(false);
    const loading = ref(true);
    const error = ref('');
    const notice = ref('');
    const query = ref('');
    const only = ref('all');
    const edits = shallowReactive({});
    const problems = reactive({});
    const saving = ref(false);
    const showChanges = ref(false);
    // null, or { step: 'review' | 'confirm' | 'sending' | 'done' | 'failed', id, text, code, risky }
    const publish = ref(null);
    const typed = reactive({ code: '', otp: '', busy: false, error: '' });
    let alive = true;

    const byKey = computed(() => new Map(fields.value.map((f) => [f.key, f])));
    const now = (f) => (f.key in edits ? edits[f.key] : f.value);
    const edited = computed(() => Object.keys(edits));
    const waiting = computed(() => fields.value.filter((f) => f.unpublished));
    const whole = computed(() => !query.value.trim() && only.value === 'all');
    const areas = computed(() =>
      arrange(
        fields.value,
        (f) =>
          (!query.value.trim() || matches(f, query.value.trim())) &&
          (only.value !== 'changed' || f.changed || f.key in edits) &&
          (only.value !== 'waiting' || f.unpublished || f.key in edits),
        whole.value,
      ),
    );

    // a new list starts at its top, wherever the page was scrolled to
    watch([query, only], () => document.querySelector('.kas')?.scrollIntoView({ block: 'start' }), { flush: 'post' });

    async function load() {
      try {
        const d = await client.load();
        fields.value = d.fields;
        liveKnown.value = !!d.live;
        error.value = '';
      } catch (e) {
        error.value = messageOf(e);
      } finally {
        loading.value = false;
      }
    }
    function change(f, value) {
      delete problems[f.key];
      notice.value = '';
      if (same(value, f.value)) delete edits[f.key];
      else edits[f.key] = value;
    }
    function forget() {
      for (const k of Object.keys(edits)) delete edits[k];
      for (const k of Object.keys(problems)) delete problems[k];
      showChanges.value = false;
    }
    async function save() {
      if (saving.value || !edited.value.length || Object.keys(problems).length) return false;
      saving.value = true;
      error.value = '';
      try {
        const n = edited.value.length;
        await client.save(changesOf(edits));
        forget();
        await load();
        notice.value = `已儲存 ${n} 項。`;
        return true;
      } catch (e) {
        error.value = messageOf(e);
        return false;
      } finally {
        saving.value = false;
      }
    }

    const opts = { alive: () => alive };
    async function startPublish() {
      if (edited.value.length && !(await save())) return;
      Object.assign(typed, { code: '', otp: '', error: '', busy: false });
      notice.value = '';
      const names = waiting.value.map((f) => f.label).join('、');
      publish.value = { step: 'review' };
      await nextTick();
      document.querySelector('.kas-box')?.scrollIntoView({ block: 'center' });
      try {
        const r = await client.review(`設定總覽：${names || '重新發布'}`.slice(0, 250), opts);
        if (!r) return;
        publish.value = r.ok
          ? {
              step: 'confirm',
              id: r.release.id,
              text: r.release.review_text,
              code: r.release.confirm_phrase,
              risky: !!r.release.solo_preview?.highRisk,
            }
          : { step: 'failed', text: r.release.review_text };
      } catch (e) {
        publish.value = { step: 'failed', text: messageOf(e) };
      }
    }
    async function follow(id) {
      publish.value = { step: 'sending', id };
      try {
        const r = await client.finished(id, opts);
        if (!r) return;
        publish.value = { step: r.status === 'published' ? 'done' : 'failed', text: r.result_text };
        await load();
      } catch (e) {
        publish.value = { step: 'failed', text: messageOf(e) };
      }
    }
    async function confirm(event) {
      event.preventDefault();
      if (typed.busy) return;
      typed.busy = true;
      typed.error = '';
      try {
        await client.confirm(publish.value.id, typed.code, publish.value.risky ? typed.otp : '');
        void follow(publish.value.id);
      } catch (e) {
        typed.error = messageOf(e);
      } finally {
        typed.busy = false;
      }
    }

    const warn = (e) => {
      if (edited.value.length) e.preventDefault();
    };
    onMounted(async () => {
      window.addEventListener('beforeunload', warn);
      await load();
      const id = await client.running().catch(() => null);
      if (id && alive) void follow(id);
    });
    onBeforeUnmount(() => {
      alive = false;
      window.removeEventListener('beforeunload', warn);
    });
    onBeforeRouteLeave(() => !edited.value.length || window.confirm(LEAVE));

    const go = (id) => {
      query.value = '';
      only.value = 'all';
      // on a phone the index lies over the page: a press beside it closes it
      document.querySelector('.container.left .v-overlay.active .overlay')?.click();
      void nextTick(() => document.getElementById(`kas-${id}`)?.scrollIntoView({ block: 'start' }));
    };
    const button = (label, onClick, extra = {}) =>
      h('button', { type: 'button', class: 'kas-btn', onClick, ...extra }, label);

    const row = (f, area) => {
      const v = now(f);
      const how = controlOf(f);
      const bad = problems[f.key];
      const locked = how === 'locked';
      return h(
        'div',
        { class: ['kas-row', { wide: WIDE.includes(how), flip: how === 'boolean' }], key: `${area}-${f.key}` },
        [
          h('div', [
            h('div', { class: 'kas-name', title: f.key }, [
              f.label,
              f.key in edits ? h('span', { class: 'kas-tag edit' }, '未儲存') : null,
              f.unpublished ? h('span', { class: 'kas-tag wait' }, '待發布') : null,
            ]),
            f.help ? h('div', { class: 'kas-help' }, f.help) : null,
            locked ? h('div', { class: 'kas-help' }, f.fixed ? '固定，不能改' : '遊戲還沒用到，先不開放修改') : null,
          ]),
          h('div', { class: 'kas-ctl' }, [
            h(Control, {
              field: f,
              value: v,
              onChange: (x) => change(f, x),
              onProblem: (p) => {
                if (p) problems[f.key] = p;
                else delete problems[f.key];
              },
            }),
            bad ? h('div', { class: 'kas-bad', role: 'alert' }, bad) : null,
            locked || (same(v, f.default) && !f.unpublished)
              ? null
              : h('div', { class: 'kas-note' }, [
                  f.unpublished ? h('span', `玩家現在：${valueText(f, f.live)}`) : null,
                  same(v, f.default)
                    ? null
                    : h('button', { type: 'button', class: 'kas-link', onClick: () => change(f, f.default) }, [
                        `還原預設（${valueText(f, f.default)}）`,
                      ]),
                ]),
          ]),
        ],
      );
    };

    const panel = () => {
      const p = publish.value;
      if (!p) return null;
      const close = () => (publish.value = null);
      if (p.step === 'review')
        return h('div', { class: 'kas-box', role: 'status' }, [
          h('h2', '正在整理要發布的內容…'),
          h('p', '題庫很大，通常要 1–3 分鐘。這個頁面請先開著。'),
        ]);
      if (p.step === 'confirm')
        return h('form', { class: 'kas-box', onSubmit: confirm }, [
          h('h2', '確認後，玩家就會看到'),
          h('pre', p.text),
          h('div', { class: 'kas-form' }, [
            h('label', [
              '輸入確認碼 ',
              h('span', { class: 'kas-code' }, p.code),
              h('br'),
              h('input', {
                value: typed.code,
                autocomplete: 'off',
                onInput: (e) => (typed.code = e.target.value),
              }),
            ]),
            p.risky
              ? h('label', [
                  '驗證器 App 的 6 位數字',
                  h('br'),
                  h('input', {
                    value: typed.otp,
                    inputmode: 'numeric',
                    autocomplete: 'one-time-code',
                    onInput: (e) => (typed.otp = e.target.value),
                  }),
                ])
              : null,
            h('button', { class: 'kas-btn', disabled: typed.busy || !typed.code.trim() }, '發布給玩家'),
            button('先不發布', close, { class: 'kas-btn plain' }),
          ]),
          typed.error ? h('p', { class: 'kas-bad', role: 'alert' }, typed.error) : null,
        ]);
      if (p.step === 'sending')
        return h('div', { class: 'kas-box', role: 'status' }, [
          h('h2', '發布中…'),
          h('p', '通常要幾分鐘。關掉這個頁面也會繼續。'),
        ]);
      return h('div', { class: 'kas-box', role: 'status' }, [
        h('h2', p.step === 'done' ? '發布成功' : '沒有發布'),
        h('pre', p.text),
        button('知道了', close, { class: 'kas-btn plain' }),
      ]);
    };

    const foot = () => {
      const n = edited.value.length;
      const w = waiting.value.length;
      const busy = publish.value && ['review', 'confirm', 'sending'].includes(publish.value.step);
      const wrong = Object.keys(problems).length;
      if (!n && !w && !wrong) return null;
      return h('div', { class: 'kas-foot' }, [
        showChanges.value && n
          ? h(
              'ul',
              { class: 'kas-diff', style: 'flex:1 0 100%' },
              edited.value.map((k) => {
                const f = byKey.value.get(k);
                return h('li', { key: k }, [
                  h('b', `${groupName(f)}・${f.label}`),
                  `：${valueText(f, f.value)} → ${valueText(f, edits[k])}`,
                ]);
              }),
            )
          : null,
        h('div', { class: 'grow' }, [
          wrong
            ? h(
                'span',
                { class: 'kas-bad' },
                `「${byKey.value.get(Object.keys(problems)[0]).label}」${Object.values(problems)[0]}，改好才能儲存`,
              )
            : n
              ? [
                  h('b', `改了 ${n} 項，還沒儲存`),
                  ' ',
                  h(
                    'button',
                    { type: 'button', class: 'kas-link', onClick: () => (showChanges.value = !showChanges.value) },
                    showChanges.value ? '收起' : '看改了什麼',
                  ),
                ]
              : h('b', `${w} 項已儲存，玩家還看不到`),
        ]),
        n || wrong ? button('放棄修改', forget, { class: 'kas-btn plain', disabled: saving.value }) : null,
        n || wrong
          ? button(saving.value ? '儲存中…' : '只儲存', save, {
              class: 'kas-btn plain',
              disabled: saving.value || !!wrong,
            })
          : null,
        button(n ? '儲存並發布' : '發布給玩家', startPublish, { disabled: saving.value || !!busy || !!wrong }),
      ]);
    };

    const chip = (id, label) =>
      h(
        'button',
        {
          type: 'button',
          class: 'kas-chip',
          'aria-pressed': String(only.value === id),
          onClick: () => (only.value = id),
        },
        label,
      );

    return () =>
      h(
        PrivateView,
        { title: '設定總覽' },
        {
          navigation: () =>
            h(
              'nav',
              { class: 'kas-nav', 'aria-label': '設定分類' },
              arrange(fields.value).flatMap((a) => [
                h(
                  'a',
                  { key: a.id, role: 'button', tabindex: 0, onClick: () => go(a.id), onKeydown: enter(() => go(a.id)) },
                  a.name,
                ),
                ...a.blocks
                  .filter((b) => b.name)
                  .map((b) => {
                    const n = b.parts.flatMap((p) => p.rows).filter((f) => f.key in edits || f.unpublished).length;
                    return h(
                      'a',
                      {
                        key: b.id,
                        class: 'sub',
                        role: 'button',
                        tabindex: 0,
                        onClick: () => go(b.id),
                        onKeydown: enter(() => go(b.id)),
                      },
                      [b.name, n ? h('em', n) : null],
                    );
                  }),
              ]),
            ),
          default: () =>
            h('div', { class: 'kas' }, [
              h('style', CSS),
              h('div', { class: 'kas-bar' }, [
                h('div', { class: 'kas-find' }, [
                  h('input', {
                    type: 'search',
                    value: query.value,
                    placeholder: '找設定，例如：Email、復活、廣告',
                    'aria-label': '找設定',
                    onInput: (e) => (query.value = e.target.value),
                  }),
                ]),
                h('div', { class: 'kas-chips' }, [
                  chip('all', `全部 ${fields.value.length}`),
                  chip('changed', `改過的 ${fields.value.filter((f) => f.changed).length}`),
                  liveKnown.value ? chip('waiting', `待發布 ${waiting.value.length}`) : null,
                ]),
              ]),
              error.value
                ? h('p', { class: 'kas-bad', role: 'alert', style: 'white-space:pre-wrap' }, error.value)
                : null,
              notice.value ? h('p', { role: 'status' }, notice.value) : null,
              panel(),
              loading.value
                ? h('div', { class: 'kas-empty' }, '讀取設定中…')
                : areas.value.length
                  ? areas.value.map((a) =>
                      h('section', { key: a.id }, [
                        h('h2', { id: `kas-${a.id}` }, a.name),
                        ...a.blocks.flatMap((b) => [
                          b.name ? h('h3', { id: `kas-${b.id}`, key: `h-${b.id}` }, b.name) : null,
                          ...b.parts.flatMap((p) => [
                            p.name ? h('h4', { key: `p-${b.id}-${p.name}` }, p.name) : null,
                            ...p.rows.map((f) => row(f, a.id)),
                          ]),
                        ]),
                      ]),
                    )
                  : error.value
                    ? null
                    : h(
                        'div',
                        { class: 'kas-empty' },
                        only.value === 'waiting' ? '沒有待發布的設定。' : '找不到符合的設定。',
                      ),
              foot(),
            ]),
        },
      );
  },
};
const enter = (fn) => (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fn();
  }
};
