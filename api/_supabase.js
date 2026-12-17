// Gọi Supabase REST (PostgREST) từ server bằng secret/service role key.
// File bắt đầu bằng "_" nên Vercel không coi là một API route.
export const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://ytvbxdgeixmjzysbsawc.supabase.co').replace(/\/$/, '');
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';

export const hasSupabase = () => !!KEY();

export async function sb(path, { method = 'GET', body, prefer, timeout = 3000 } = {}) {
  const key = KEY();
  if (!key) throw new Error('Thiếu SUPABASE_SERVICE_ROLE_KEY');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method, signal: ctrl.signal,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`Supabase ${r.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  } finally { clearTimeout(t); }
}

export function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || '').split(',')[0].trim() || null;
}

// Giá trị dùng trong bộ lọc or=(...) của PostgREST: bọc trong ngoặc kép
export const q = v => `"${String(v).replace(/["\\]/g, '')}"`;
