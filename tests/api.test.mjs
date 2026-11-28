import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCalendarClient, isAccessKey } from '../site/api.mjs';

const accessKey = 'efb3901f7c022578d498f726ee15bafbfb919ae1322a589823693b1b87394d10';
const config = {
  url: 'https://project.supabase.co/',
  publishableKey: 'sb_publishable_example',
};

function intercept(run) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = run;
  return () => { globalThis.fetch = originalFetch; };
}

test('access keys accept exactly 64 hexadecimal characters', () => {
  assert.equal(isAccessKey(accessKey), true);
  assert.equal(isAccessKey(accessKey.toUpperCase()), true);
  assert.equal(isAccessKey(accessKey.slice(1)), false);
  assert.equal(isAccessKey('x'.repeat(64)), false);
});

test('a seal sends a single gift to the private calendar RPC', async (t) => {
  t.after(intercept(async (url, request) => {
    assert.equal(url, 'https://project.supabase.co/rest/v1/rpc/lovecember_calendar');
    assert.equal(request.method, 'POST');
    assert.equal(request.headers.apikey, 'sb_publishable_example');
    assert.deepEqual(JSON.parse(request.body), {
      access_key: accessKey,
      action: 'seal',
      target_day: 7,
      gift_text: 'Ужин при свечах',
    });
    return Response.json({ day: 7, status: 'sealed', gift: null });
  }));

  const result = await createCalendarClient(config).seal(accessKey, 7, '  Ужин при свечах  ');
  assert.deepEqual(result, { day: 7, status: 'sealed', gift: null });
});

test('an access denial survives the API boundary as an access error', async (t) => {
  t.after(intercept(async () => Response.json({ code: 'PT401' }, { status: 401 })));
  await assert.rejects(createCalendarClient(config).list(accessKey), { code: 'PT401' });
});

test('an occupied day survives the API boundary as a conflict', async (t) => {
  t.after(intercept(async () => Response.json({ code: 'PT409' }, { status: 409 })));
  await assert.rejects(createCalendarClient(config).seal(accessKey, 7, 'Какао'), { code: 'PT409' });
});

for (const stalledStage of ['fetch', 'body']) {
  test(`the request times out when the ${stalledStage} stalls`, async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.after(intercept((url, { signal }) => {
      const waitForAbort = () => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      if (stalledStage === 'fetch') return waitForAbort();
      return Promise.resolve({ ok: true, json: waitForAbort });
    }));

    const failure = assert.rejects(createCalendarClient(config).list(accessKey), { name: 'AbortError' });
    await Promise.resolve();
    t.mock.timers.tick(12000);
    await failure;
  });
}
