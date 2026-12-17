// Đo tốc độ model cho scheduled task (AI tự quản lý chuỗi model).
// Không có khoá bí mật trong URL: AI tạo "phiếu đo" trong bảng bench_requests (chỉ ai có quyền Supabase mới tạo được),
// rồi gọi GET /api/bench?id=<uuid>. Phiếu chỉ dùng 1 lần, hết hạn sau 15 phút. API key luôn nằm trên server.
//
// kind = 'bench':  models = [{ provider_id, model_id, params? }] (tối đa 6) → gọi thử từng model bằng prompt thật của 小林
// kind = 'models': provider_id → trả danh sách model từ /models của nhà cung cấp (dùng key trên server)
import { randomUUID } from 'node:crypto';
import { sb, hasSupabase } from './_supabase.js';
import { systemPrompt, userContent, callModel, saveLogs } from './chat.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MSGS = ['ni hao, wo jiao Lan, wo shi yuenanren', 'wo xihuan he cha, ni ne', 'jintian ni mang bu mang'];
// Dấu hiệu nhà cung cấp báo hết miễn phí (khác quá tải tạm thời)
const EXPIRED_RE = /unavailable for free|no longer (free|available)|campaign[_ ]ended|free (offer|tier|promotion|period).{0,40}(ended|expired|over)|model.{0,30}(not found|does not exist|deprecated|decommissioned|has been removed|was removed)|model_not_found|payment required|insufficient (credit|balance)|limit: 0\b/i;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const id = String(req.query?.id || '');
  if (!hasSupabase()) return res.status(503).json({ error: 'server chưa cấu hình Supabase' });
  if (!UUID.test(id)) return res.status(400).json({ error: 'thiếu hoặc sai id phiếu đo' });

  // Đánh dấu đã dùng ngay (chỉ thành công nếu phiếu còn mới và chưa dùng)
  const fresh = new Date(Date.now() - 15 * 60000).toISOString();
  let rows;
  try {
    rows = await sb(`bench_requests?id=eq.${id}&used_at=is.null&created_at=gte.${fresh}`, {
      method: 'PATCH', body: { used_at: new Date().toISOString() }, prefer: 'return=representation' });
  } catch (e) { return res.status(500).json({ error: 'không đọc được phiếu đo' }); }
  const job = rows?.[0];
  if (!job) return res.status(404).json({ error: 'phiếu không tồn tại, đã dùng hoặc quá 15 phút' });

  const providers = Object.fromEntries((await sb('llm_providers?select=*')).map(p => [p.id, p]));
  let results;

  if (job.kind === 'models') {
    const p = providers[job.provider_id];
    if (!p) results = { error: 'không có nhà cung cấp này' };
    else {
      const key = process.env[p.api_key_env];
      if (!key) results = { error: `server chưa có ${p.api_key_env}` };
      else {
        try {
          const r = await fetch(`${p.base_url.replace(/\/$/, '')}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000) });
          const body = await r.text();
          if (!r.ok) results = { error: `HTTP ${r.status} ${body.slice(0, 300)}` };
          else {
            const j = JSON.parse(body);
            results = { models: (j.data || j.models || []).map(m => ({ id: String(m.id || m.name || '').replace(/^models\//, ''), pricing: m.pricing || null, owned_by: m.owned_by || null, context: m.context_length || m.context_window || null })) };
          }
        } catch (e) { results = { error: e.message }; }
      }
    }
  } else {
    const list = (Array.isArray(job.models) ? job.models : []).slice(0, 6);
    const known = await sb('llm_models?select=provider_id,model_id,name,params');
    const deadline = Date.now() + 52000;
    results = [];
    for (const [i, item] of list.entries()) {
      const p = providers[item.provider_id];
      const row = known.find(k => k.provider_id === item.provider_id && k.model_id === item.model_id);
      if (!p) { results.push({ ...item, result: 'skip', error: 'không có nhà cung cấp này' }); continue; }
      const left = deadline - Date.now();
      if (left < 4000) { results.push({ ...item, result: 'skip', error: 'hết thời gian của lượt đo, tạo phiếu khác' }); continue; }
      const m = { name: row?.name || item.model_id, model: item.model_id, provider: p.id, label: p.label,
        base: p.base_url.replace(/\/$/, ''), keyEnv: p.api_key_env, params: item.params || row?.params || {} };
      const text = MSGS[i % MSGS.length];
      const messages = [
        { role: 'system', content: systemPrompt({ mode: 'general', lesson: 1, profile: [], compact: !!m.params.compact }) },
        { role: 'user', content: userContent(text) },
      ];
      const t0 = Date.now();
      let r;
      try { r = await callModel(m, messages, AbortSignal.timeout(Math.min(20000, left - 1000))); }
      catch (e) { const to = /abort|timeout/i.test(e.name + e.message); r = { error: to ? 'quá thời gian' : e.message, status: to ? 'timeout' : 'error' }; }
      const ms = Date.now() - t0;
      if (r.skip) { results.push({ ...item, result: 'skip', error: r.skip }); continue; }
      let result, status = r.status || 'ok', error = r.error || null;
      if (!r.error) {
        if (/[\u4e00-\u9fff]/.test(String(r.out?.reply || ''))) result = 'pass';
        else { result = 'fail'; status = 'bad_format'; error = 'trả lời không có chữ Hán'; }
      } else result = (EXPIRED_RE.test(r.error) || r.http === 402) ? 'expired' : 'fail';
      results.push({ ...item, result, ms, http: r.http ?? null, error: error ? String(error).slice(0, 300) : null, reply: r.out?.reply || null, usage: r.usage || null });
      await saveLogs([{ request_id: randomUUID(), attempt: 1, provider_id: p.id, model_id: item.model_id, model_name: m.name,
        status: result === 'pass' ? 'ok' : status, http_status: r.http ?? null, error: error ? String(error).slice(0, 300) : null,
        latency_ms: ms, ...(r.usage || {}), user_id: 'auto-bench', ip: 'scheduled-task', mode: 'bench', lesson: null,
        user_message: text, reply: r.out?.reply || null, raw_output: r.raw ? String(r.raw).slice(0, 4000) : null }]);
    }
  }

  try { await sb(`bench_requests?id=eq.${id}`, { method: 'PATCH', body: { results }, prefer: 'return=minimal' }); } catch {}
  return res.status(200).json({ id, kind: job.kind, results });
}
