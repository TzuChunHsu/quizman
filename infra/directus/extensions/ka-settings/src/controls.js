import { h, onBeforeUnmount, ref, watch } from 'vue';
import {
  cellFrom,
  cellsOf,
  cellText,
  choiceName,
  columnChoices,
  columnName,
  controlOf,
  emptyRow,
  fromLocal,
  listText,
  parseList,
  parseNumber,
  rangeText,
  same,
  toLocal,
  toShown,
  tupleNames,
  unitOf,
  valueText,
  withCell,
} from './core.js';

const textOf = (f, v) => {
  const how = controlOf(f);
  if (how === 'number') return v === null || v === undefined ? '' : String(toShown(f, v));
  if (how === 'json') return v === null ? '' : JSON.stringify(v, null, 2);
  if (how === 'numbers' || how === 'words' || how === 'lines') return listText(f, v);
  return v ?? '';
};
const readText = (f, text) => {
  const how = controlOf(f);
  if (how === 'number') return parseNumber(f, text);
  if (how !== 'json') return how === 'string' ? { value: text } : parseList(f, text);
  if (!text.trim()) return { value: f.default };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { problem: '格式不正確（JSON）' };
  }
};

/** One setting's input. Emits `change` with the new value, or `problem` while what was typed is not a value yet. */
export const Control = {
  props: { field: { type: Object, required: true }, value: { type: null, default: null } },
  emits: ['change', 'problem'],
  setup(props, { emit }) {
    const text = ref(textOf(props.field, props.value));
    // typed text stays as typed; it follows the value only when something else changed it (reset, reload)
    watch(
      () => props.value,
      (v) => {
        const typed = readText(props.field, text.value);
        if (typed.problem || !same(typed.value, v)) text.value = textOf(props.field, v);
      },
    );
    const type = (e) => {
      text.value = e.target.value;
      const r = readText(props.field, text.value);
      wrong = !!r.problem;
      if (wrong) emit('problem', r.problem);
      else emit('change', r.value);
    };
    // typed text that is no value is gone with the input, and so is its complaint
    let wrong = false;
    onBeforeUnmount(() => wrong && emit('problem', ''));
    const name = () => ({ 'aria-label': props.field.label });
    const cell = (v, set, label) =>
      typeof v === 'number'
        ? h('input', {
            type: 'number',
            step: 'any',
            value: v,
            'aria-label': label,
            onChange: (e) => e.target.value !== '' && set(Number(e.target.value)),
          })
        : h('input', { type: 'text', value: v, 'aria-label': label, onChange: (e) => set(e.target.value.trim()) });
    const link = (label, onClick) => h('button', { type: 'button', class: 'kas-link', onClick }, label);
    const put = (rows, i, patch) => rows.map((r, j) => (j === i ? patch(r) : r));

    const kinds = {
      locked: () => h('div', { class: 'kas-num' }, valueText(props.field, props.value)),
      boolean: () =>
        h(
          'button',
          {
            type: 'button',
            role: 'switch',
            class: 'kas-switch',
            'aria-checked': String(props.value === true),
            ...name(),
            onClick: () => emit('change', !props.value),
          },
          [h('span', props.value ? '開' : '關'), h('i')],
        ),
      number: () =>
        h('div', { class: 'kas-num' }, [
          h('input', {
            type: 'number',
            step: 'any',
            value: text.value,
            title: rangeText(props.field) && `範圍 ${rangeText(props.field)}`,
            ...name(),
            onInput: type,
          }),
          h('span', unitOf(props.field)),
        ]),
      enum: () =>
        h(
          'select',
          { ...name(), onChange: (e) => emit('change', props.field.choices[e.target.selectedIndex]) },
          props.field.choices.map((c) =>
            h('option', { value: String(c), selected: c === props.value }, choiceName(props.field, c)),
          ),
        ),
      string: () => h('input', { type: 'text', value: text.value, ...name(), onInput: type }),
      numbers: () =>
        h('div', { class: 'kas-num' }, [
          h('input', { type: 'text', value: text.value, style: 'width:auto;flex:1', ...name(), onInput: type }),
          h('span', unitOf(props.field)),
        ]),
      words: () => h('textarea', { rows: 2, value: text.value, placeholder: '用、分開', ...name(), onInput: type }),
      lines: () =>
        h('textarea', {
          rows: Math.max(3, (props.value ?? []).length),
          value: text.value,
          placeholder: '一行一句',
          ...name(),
          onInput: type,
        }),
      json: () =>
        h('textarea', {
          rows: Math.min(12, text.value.split('\n').length + 1),
          value: text.value,
          spellcheck: 'false',
          style: 'font-family:var(--theme--fonts--monospace--font-family,monospace);font-size:13px',
          ...name(),
          onInput: type,
        }),
      weights: () =>
        h(
          'div',
          { class: 'kas-weights' },
          Object.entries(props.value ?? {}).map(([k, v]) =>
            h('label', { key: k }, [
              columnName(k),
              cell(v, (n) => emit('change', { ...props.value, [k]: n }), columnName(k)),
            ]),
          ),
        ),
      tuples: () => {
        const names = tupleNames(props.field);
        const rows = props.value ?? [];
        return h('div', { class: 'kas-scroll' }, [
          h('table', { class: 'kas-table' }, [
            h('tr', [names.rows ? h('th') : null, ...names.columns.map((c) => h('th', c))]),
            ...rows.map((r, i) =>
              h('tr', { key: i }, [
                names.rows ? h('td', { class: 'x' }, names.rows[i]) : null,
                ...r.map((v, j) =>
                  h(
                    'td',
                    cell(
                      v,
                      (n) =>
                        emit(
                          'change',
                          put(rows, i, (x) => x.map((y, k) => (k === j ? n : y))),
                        ),
                      `${names.rows?.[i] ?? `第 ${i + 1} 列`} ${names.columns[j]}`,
                    ),
                  ),
                ),
              ]),
            ),
          ]),
        ]);
      },
      datetime: () =>
        h('input', {
          type: 'datetime-local',
          value: toLocal(props.value),
          ...name(),
          onChange: (e) => emit('change', fromLocal(e.target.value)),
        }),
      rows: () => {
        const rows = props.value ?? [];
        const cells = [...rows, emptyRow(props.field, rows), ...(props.field.default ?? [])].map(cellsOf);
        // the first value seen of a column tells what it holds, for rows that leave it out
        const sample = Object.assign({}, ...cells.reverse());
        const columns = [...new Set(cells.reverse().flatMap((r) => Object.keys(r)))];
        const input = (i, c) => {
          const v = cells[i][c];
          const label = `第 ${i + 1} 列 ${columnName(c)}`;
          const set = (x) =>
            x !== undefined &&
            emit(
              'change',
              put(rows, i, (r) => withCell(r, c, x)),
            );
          const choices = columnChoices(c);
          if (choices)
            return h(
              'select',
              { 'aria-label': label, onChange: (e) => set(e.target.value) },
              Object.entries(choices).map(([id, zh]) => h('option', { value: id, selected: id === v }, zh)),
            );
          const number = typeof sample[c] === 'number';
          return h('input', {
            type: number ? 'number' : 'text',
            step: 'any',
            value: v === undefined ? '' : cellText(c, v),
            'aria-label': label,
            onChange: (e) => set(cellFrom(c, e.target.value, sample[c])),
          });
        };
        const remove = (i) =>
          link('刪除', () =>
            emit(
              'change',
              rows.filter((_, j) => j !== i),
            ),
          );
        // many columns do not fit next to each other: one box per row instead
        const boxes = columns.length > 7;
        return h('div', [
          boxes
            ? rows.map((r, i) =>
                h('div', { class: 'kas-item', key: i }, [
                  h('div', { class: 'kas-weights' }, [
                    ...columns.map((c) =>
                      h('label', { key: c, class: { long: typeof sample[c] !== 'number' && !columnChoices(c) } }, [
                        columnName(c),
                        input(i, c),
                      ]),
                    ),
                  ]),
                  remove(i),
                ]),
              )
            : rows.length
              ? h('div', { class: 'kas-scroll' }, [
                  h('table', { class: 'kas-table' }, [
                    h('tr', [...columns.map((c) => h('th', columnName(c))), h('th')]),
                    ...rows.map((r, i) =>
                      h('tr', { key: i }, [
                        ...columns.map((c) => h('td', input(i, c))),
                        h('td', { class: 'x' }, remove(i)),
                      ]),
                    ),
                  ]),
                ])
              : null,
          link('＋ 新增一列', () => emit('change', [...rows, emptyRow(props.field, rows)])),
        ]);
      },
    };
    return () => kinds[controlOf(props.field)]();
  },
};
