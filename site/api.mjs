const REQUEST_TIMEOUT_MS = 12000;

export function isAccessKey(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
}

export function createCalendarClient({ url, publishableKey }) {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)
    || !/^sb_publishable_[\w-]+$/.test(publishableKey)) return null;
  const endpoint = new URL('/rest/v1/rpc/lovecember_calendar', url).href;

  async function request(accessKey, action, targetDay, giftText) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { apikey: publishableKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          access_key: accessKey.toLowerCase(),
          action,
          target_day: targetDay,
          gift_text: giftText,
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
    list: (key) => request(key, 'list'),
    seal: (key, day, gift) => request(key, 'seal', day, gift.trim()),
    open: (key, day) => request(key, 'open', day),
  };
}
