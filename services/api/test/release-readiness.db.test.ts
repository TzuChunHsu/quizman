import { expect, it } from 'vitest';
import { call, publishSynthetic, setup, uid, token } from './helpers';

it('reports an empty deployment explicitly and recovers on first activation without opening undersized queues', async () => {
  const h = await setup('release_readiness');
  try {
    const empty = await h.app.request('/v1/config');
    expect(empty.status).toBe(503);
    expect(empty.headers.get('X-QuizMan-Status')).toBe('NO_ACTIVE_RELEASE');
    expect(await empty.json()).toMatchObject({ error: { details: { reason: 'NO_ACTIVE_RELEASE' } } });
    await publishSynthetic(h, { releaseId: 'rel-readiness-1', seq: 1 });
    expect((await h.app.request('/v1/config')).status).toBe(200);
    const response = await call(h, 'GET', '/v1/ranked/availability', { token: await token(h, uid()) });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ MULTIPLE_CHOICE: false, TEXT_ENTRY: false });
  } finally {
    await h.close();
  }
});
