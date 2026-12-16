import { defineModule, useApi } from '@directus/extensions-sdk';
import { h, onMounted, ref, resolveComponent } from 'vue';
import { createReviewClient } from './review-client.js';

const statuses = ['NEEDS_REVIEW', 'PENDING', 'APPROVED', 'REJECTED', 'MERGED', 'ARCHIVED', ''];
const decisions = ['APPROVED', 'REJECTED', 'MERGED', 'ARCHIVED'];
const label = (status) => status.replaceAll('_', ' ').toLowerCase();
const option = (status) => h('option', { value: status }, status ? label(status) : 'all statuses');

const ReviewPage = {
  setup() {
    const client = createReviewClient(useApi());
    const PrivateView = resolveComponent('private-view');
    const status = ref('NEEDS_REVIEW');
    const candidates = ref([]);
    const selected = ref(null);
    const decision = ref('');
    const canonical = ref('');
    const reason = ref('');
    const busy = ref(false);
    const message = ref('');
    const error = ref('');
    const section = { margin: '24px auto', padding: '0 24px', maxWidth: '68rem' };
    const control = { margin: '6px', padding: '8px' };
    function resetChoice() {
      selected.value = null;
      decision.value = '';
      canonical.value = '';
      reason.value = '';
    }
    async function refresh() {
      if (busy.value) return;
      busy.value = true;
      error.value = '';
      resetChoice();
      try {
        candidates.value = await client.list(status.value);
      } catch (e) {
        candidates.value = [];
        error.value = e.message;
      } finally {
        busy.value = false;
      }
    }
    async function save(event) {
      event.preventDefault();
      if (busy.value || !selected.value || !decision.value) return;
      busy.value = true;
      message.value = '';
      error.value = '';
      try {
        const result = await client.review(selected.value, {
          status: decision.value,
          canonicalAnswerId: canonical.value,
          reviewReason: reason.value,
        });
        candidates.value = candidates.value
          .map((row) => (row.candidateId === result.candidateId ? result : row))
          .filter((row) => !status.value || row.status === status.value);
        message.value = 'Decision saved. No answers were published.';
      } catch (e) {
        // Conflict and uncertain acknowledgment both invalidate the displayed revision. Never auto-resubmit.
        error.value = e.message;
        candidates.value = [];
      } finally {
        resetChoice();
        busy.value = false;
      }
    }
    onMounted(refresh);
    return () =>
      h(
        PrivateView,
        { title: 'Category Survival Moderation' },
        {
          default: () =>
            h('section', { style: section, 'aria-busy': busy.value }, [
              h('p', 'Review community answers. Decisions do not publish or modify any answer bank.'),
              h('label', [
                'Candidate status ',
                h(
                  'select',
                  {
                    style: control,
                    value: status.value,
                    disabled: busy.value,
                    onChange: (e) => {
                      status.value = e.target.value;
                      message.value = '';
                      void refresh();
                    },
                  },
                  statuses.map(option),
                ),
              ]),
              h(
                'button',
                { type: 'button', style: control, disabled: busy.value, onClick: refresh },
                'Refresh candidates',
              ),
              ...(error.value ? [h('p', { role: 'alert' }, error.value)] : []),
              ...(message.value ? [h('p', { role: 'status' }, message.value)] : []),
              ...(!busy.value && !error.value && !candidates.value.length
                ? [h('p', 'No candidates for this status.')]
                : []),
              h(
                'ul',
                candidates.value.map((row) =>
                  h('li', { key: row.candidateId }, [
                    h(
                      'button',
                      {
                        type: 'button',
                        style: control,
                        disabled: busy.value,
                        onClick: () => {
                          resetChoice();
                          selected.value = row;
                          message.value = '';
                        },
                      },
                      String(row.displayAnswer ?? row.normalizedAnswer ?? row.candidateId),
                    ),
                    h('span', ' · ' + String(row.categoryId ?? '') + ' · ' + label(row.status)),
                  ]),
                ),
              ),
              ...(selected.value
                ? [
                    h('form', { onSubmit: save }, [
                      h('h2', 'Review: ' + String(selected.value.displayAnswer ?? selected.value.candidateId)),
                      h(
                        'p',
                        'Accepted ' +
                          (selected.value.acceptedCount ?? 0) +
                          ' times in ' +
                          (selected.value.distinctMatchCount ?? 0) +
                          ' distinct rooms.',
                      ),
                      h('label', [
                        'Decision ',
                        h(
                          'select',
                          {
                            style: control,
                            required: true,
                            disabled: busy.value,
                            value: decision.value,
                            onChange: (e) => {
                              decision.value = e.target.value;
                            },
                          },
                          [h('option', { value: '' }, 'Select a decision'), ...decisions.map(option)],
                        ),
                      ]),
                      ...(decision.value === 'MERGED'
                        ? [
                            h('label', [
                              'Canonical answer ID ',
                              h('input', {
                                style: control,
                                maxlength: 128,
                                required: true,
                                disabled: busy.value,
                                value: canonical.value,
                                onInput: (e) => {
                                  canonical.value = e.target.value;
                                },
                              }),
                            ]),
                          ]
                        : []),
                      h('label', [
                        'Review note ',
                        h('input', {
                          style: control,
                          maxlength: 500,
                          disabled: busy.value,
                          value: reason.value,
                          onInput: (e) => {
                            reason.value = e.target.value;
                          },
                        }),
                      ]),
                      h(
                        'button',
                        { type: 'submit', style: control, disabled: busy.value || !decision.value },
                        'Save decision',
                      ),
                      h(
                        'button',
                        { type: 'button', style: control, disabled: busy.value, onClick: resetChoice },
                        'Cancel',
                      ),
                    ]),
                  ]
                : []),
            ]),
        },
      );
  },
};

export default defineModule({
  id: 'ka-candidate-review',
  name: 'Category Survival Moderation',
  icon: 'fact_check',
  routes: [{ path: '', component: ReviewPage }],
});
