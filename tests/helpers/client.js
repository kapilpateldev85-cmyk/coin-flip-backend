/**
 * Tiny API client with a per-user cookie jar. fetch() does not persist cookies,
 * and the whole auth model is cookie-based, so each test "player" needs its own
 * jar to behave like a separate browser.
 */
const BASE_URL = process.env.TEST_API_URL ?? 'http://127.0.0.1:5000/api/v1';

export const createClient = () => {
  const jar = new Map();

  const storeCookies = (res) => {
    const raw = res.headers.getSetCookie?.() ?? [];
    for (const cookie of raw) {
      const [pair] = cookie.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (value === '' ) jar.delete(name);
      else jar.set(name, value);
    }
  };

  const cookieHeader = () =>
    [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

  const request = async (method, path, body) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(jar.size ? { Cookie: cookieHeader() } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    storeCookies(res);
    const payload = await res.json().catch(() => null);
    return { status: res.status, body: payload };
  };

  return {
    get: (path) => request('GET', path),
    post: (path, body) => request('POST', path, body),
    hasCookie: (name) => jar.has(name),
  };
};

/** Registers a fresh player with a unique email so runs never collide. */
export const createPlayer = async (label) => {
  const client = createClient();
  const email = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`;
  const res = await client.post('/auth/register', {
    name: label,
    email,
    password: 'Password1!',
  });

  if (res.status !== 201) {
    throw new Error(`Failed to register ${label}: ${JSON.stringify(res.body)}`);
  }

  return { client, email, user: res.body.data.user };
};

export const balanceOf = async (player) => {
  const res = await player.client.get('/wallet/balance');
  return res.body.data.balance;
};

export const currentRoundId = async (player) => {
  const res = await player.client.get('/game/rounds/current');
  return res.body.data.round.id;
};
