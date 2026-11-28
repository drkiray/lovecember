import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCalendarClient, isAccessKey, isPin } from '../site/api.mjs';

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

test('PINs accept four ASCII digits including leading zeroes', () => {
  assert.equal(isPin('0042'), true);
  assert.equal(isPin('042'), false);
  assert.equal(isPin('00422'), false);
  assert.equal(isPin('００４２'), false);
  assert.equal(isPin('0042\n'), false);
  assert.equal(isPin(42), false);
});

test('checking setup state does not send a credential', async (t) => {
  t.after(intercept(async (url, request) => {
    assert.deepEqual(JSON.parse(request.body), { access_key: null, action: 'access_status' });
    return Response.json({ mode: 'setup' });
  }));

  assert.deepEqual(await createCalendarClient(config).accessStatus(), { mode: 'setup' });
});

test('setting a PIN sends it separately from the existing key', async (t) => {
  t.after(intercept(async (url, request) => {
    assert.deepEqual(JSON.parse(request.body), {
      access_key: accessKey,
      action: 'set_pin',
      new_pin: '0042',
    });
    return Response.json([]);
  }));

  assert.deepEqual(await createCalendarClient(config).setPin('0042', accessKey.toUpperCase()), []);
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

test('opening targets the gift shown in the selected day', async (t) => {
  const giftId = '817390ee-ecd8-4fb8-be4c-2ca34f25c18b';
  t.after(intercept(async (url, request) => {
    assert.deepEqual(JSON.parse(request.body), {
      access_key: '0042',
      action: 'open',
      target_day: 7,
      expected_gift_id: giftId,
    });
    return Response.json({ day: 7, status: 'opened', gift: 'Какао', gift_id: giftId });
  }));

  assert.deepEqual(await createCalendarClient(config).open('0042', 7, giftId), {
    day: 7, status: 'opened', gift: 'Какао', gift_id: giftId,
  });
});

test('removal targets the gift shown in the selected day', async (t) => {
  const giftId = '817390ee-ecd8-4fb8-be4c-2ca34f25c18b';
  t.after(intercept(async (url, request) => {
    assert.equal(url, 'https://project.supabase.co/rest/v1/rpc/lovecember_calendar');
    assert.deepEqual(JSON.parse(request.body), {
      access_key: accessKey,
      action: 'delete',
      target_day: 7,
      expected_gift_id: giftId,
    });
    return Response.json({ day: 7, status: 'empty', gift: null });
  }));

  assert.deepEqual(await createCalendarClient(config).remove(accessKey, 7, giftId), {
    day: 7, status: 'empty', gift: null,
  });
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
