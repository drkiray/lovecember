const REQUEST_TIMEOUT_MS = 12000;

export function isAccessKey(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
}

export function isPin(value) {
  return typeof value === 'string' && /^[0-9]{4}$/.test(value);
}

export function createCalendarClient({ url, publishableKey }) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)
    || !/^sb_publishable_[\w-]+$/.test(publishableKey)) return null;
  const endpoint = new URL('/rest/v1/rpc/lovecember_calendar', url).href;

  async function request(accessKey, action, targetDay, fields) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          access_key: accessKey?.toLowerCase() ?? null,
          action,
          target_day: targetDay,
          ...fields,
        }),
        cache: 'no-store',
        signal: controller.signal,
      });
      const body = await response.json().catch((error) => {
        if (controller.signal.aborted) throw error;
        return null;
      });
      if (!response.ok || body === null) {
        const error = new Error('Calendar request failed');
        error.code = body?.code ?? (response.status === 401 ? 'PT401' : 'NETWORK');
        throw error;
      }
      return body;
    } finally {
      clearTimeout(timeout);
    }
  }

  return {
    accessStatus: () => request(null, 'access_status'),
    setPin: (pin, previousKey) => request(previousKey, 'set_pin', undefined, { new_pin: pin }),
    list: (key) => request(key, 'list'),
    seal: (key, day, gift, author) => request(key, 'seal', day, { gift_text: gift.trim(), gift_author: author }),
    mine: (key, author) => request(key, 'mine', undefined, { gift_author: author }),
    assignAuthor: (key, day, giftId, author) => request(key, 'assign_author', day, { expected_gift_id: giftId, gift_author: author }),
    complete: (key, day, giftId) => request(key, 'complete', day, { expected_gift_id: giftId }),
    open: (key, day, giftId) => request(key, 'open', day, { expected_gift_id: giftId }),
    remove: (key, day, giftId) => request(key, 'delete', day, { expected_gift_id: giftId }),
  };
}
