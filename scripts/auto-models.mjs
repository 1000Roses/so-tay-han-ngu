// Tool tự động cập nhật chuỗi model miễn phí cho chatbot 小林. Chạy mỗi giờ bằng GitHub Actions.
//
// 1. Quét GitHub: repo có topic về free LLM API được cập nhật từ lần quét thành công trước (lần đầu: 3 ngày).
// 2. Model miễn phí được nhắc tới trong các repo đó, có thật trong /models của nhà cung cấp đã có key,
//    mà chưa có trong llm_models → thêm vào (tạm tắt). Nhà cung cấp chưa có key → ghi vào llm_candidates.
// 3. Đo tốc độ: model mới thử ngay; model ít người dùng thì tối đa 6 giờ thử một lần.
//    Qua bài thử (JSON đúng, trả lời tiếng Trung) → bật. Hết miễn phí → xoá hẳn.
// 4. Xếp lại priority theo thời gian trả lời 24 giờ qua (tính cả thời gian mất khi model lỗi).
//
// Biến môi trường: SUPABASE_SECRET_KEY (hoặc SUPABASE_SERVICE_ROLE_KEY), GITHUB_TOKEN, và key của từng nhà cung cấp.
// Tuỳ chọn: SINCE_HOURS (ép khoảng quét), DRY_RUN=1 (chỉ in ra, không ghi Supabase).
import { sb, hasSupabase } from '../api/_supabase.js';
import { systemPrompt, userContent, callModel, saveLogs } from '../api/chat.js';
import { randomUUID } from 'node:crypto';

const DRY = process.env.DRY_RUN === '1';
const GH = process.env.GITHUB_TOKEN || '';
const TOPICS = ['free-llm-api', 'free-llm', 'free-ai-api', 'free-llm-apis', 'free-ai-models'];
const MAX_REPOS = 60;
const MAX_ENABLED = 10;            // chuỗi bật tối đa 10 model, model chậm nhất bị tắt để tránh lag
const BENCH_EVERY_H = 6;           // model ít người dùng: tối đa 6 giờ đo lại một lần
const BENCH_TIMEOUT = 20000;       // giống chatbot: mỗi model chờ tối đa 20 giây
const SLOW_MS = 15000;             // trung vị trên 15 giây coi là chậm → xếp cuối
const MAX_BENCH = 15;              // tối đa 15 lượt đo mỗi lần chạy để không đốt hết lượt free
const BENCH_MSG = ['ni hao, wo jiao Lan, wo shi yuenanren', 'wo xihuan he cha, ni ne', 'jintian ni mang bu mang'];

// Dấu hiệu nhà cung cấp báo hết miễn phí (khác với quá tải tạm thời)
const EXPIRED_RE = /unavailable for free|no longer (free|available)|campaign[_ ]ended|free (offer|tier|promotion|period).{0,40}(ended|expired|over)|model.{0,30}(not found|does not exist|deprecated|decommissioned|has been removed|was removed)|not_found_error|model_not_found|payment required|insufficient (credit|balance|quota)|limit: 0\b/i;

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const changes = [];
const summary = { repos: [], added: [], removed: [], enabled: [], disabled: [], bench: [], candidates: [], providerErrors: {} };

async function db(path, opts = {}) {
  if (DRY && opts.method && opts.method !== 'GET') { log('[DRY]', opts.method, path, JSON.stringify(opts.body || '').slice(0, 200)); return null; }
  return sb(path, { timeout: 10000, ...opts });
}
const q = v => encodeURIComponent(v);

// ---------- GitHub ----------
async function gh(path, accept = 'application/vnd.github+json') {
  const r = await fetch(`${process.env.GITHUB_API || 'https://api.github.com'}${path}`, {
    headers: { Accept: accept, 'User-Agent': 'so-tay-han-ngu-auto-models', 'X-GitHub-Api-Version': '2022-11-28', ...(GH ? { Authorization: `Bearer ${GH}` } : {}) },
  });
  if (!r.ok) throw new Error(`GitHub ${r.status} ${path}: ${(await r.text()).slice(0, 200)}`);
  return accept.includes('raw') ? r.text() : r.json();
}

async function scanGitHub(since) {
  const repos = new Map();
  const iso = since.toISOString().replace(/\.\d+Z$/, 'Z');
  for (const t of TOPICS) {
    try {
      const j = await gh(`/search/repositories?q=${q(`topic:${t} pushed:>=${iso}`)}&sort=updated&order=desc&per_page=100`);
      for (const it of j.items || []) if (!repos.has(it.full_name)) repos.set(it.full_name, { name: it.full_name, url: it.html_url, pushed: it.pushed_at, stars: it.stargazers_count });
    } catch (e) { log('Lỗi tìm topic', t, e.message); }
  }
  const list = [...repos.values()].sort((a, b) => b.stars - a.stars).slice(0, MAX_REPOS);
  log(`GitHub: ${list.length} repo cập nhật từ ${iso}`);
  for (const r of list) {
    try { r.text = await gh(`/repos/${r.name}/readme`, 'application/vnd.github.raw'); }
    catch (e) { r.text = ''; }
    // Bộ dữ liệu JSON có cấu trúc (danh sách nhà cung cấp kèm base URL, model free)
    if (/free-llm-api-hub$/i.test(r.name)) {
      try { r.dataset = JSON.parse(await gh(`/repos/${r.name}/contents/data/providers.json`, 'application/vnd.github.raw')); } catch {}
    }
  }
  return list;
}

// ---------- Danh sách model của nhà cung cấp ----------
const NON_CHAT = /whisper|tts|speech|audio|embed|rerank|guard|moderation|image|vision-only|orpheus|playai|distil|ocr|transcri|live|aqa|veo|imagen|lyria|robotics|computer-use|-native-audio/i;

async function providerModels(p) {
  const key = process.env[p.api_key_env];
  if (!key) return null;
  const base = p.base_url.replace(/\/$/, '');
  const r = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 150)}`);
  const j = await r.json();
  return (j.data || j.models || []).map(m => ({ id: String(m.id || m.name || '').replace(/^models\//, ''), pricing: m.pricing })).filter(m => m.id);
}

// Model nào được coi là miễn phí theo từng nhà cung cấp
function isFreeByProvider(pid, m) {
  if (NON_CHAT.test(m.id)) return false;
  if (pid === 'openrouter') return m.id.endsWith(':free') || (m.pricing && +m.pricing.prompt === 0 && +m.pricing.completion === 0);
  if (pid === 'tokenharbor') return /[:-]free$/.test(m.id);
  if (pid === 'zai') return /flash/i.test(m.id) && !/flashx/i.test(m.id);
  if (pid === 'groq') return true;            // gói free của Groq dùng được mọi model chat
  if (pid === 'gemini') return /^gemini-|^gemma-/.test(m.id) && !/pro/.test(m.id); // free tier: Flash/Flash-Lite/Gemma (+ thử thật mới chắc)
  return /[:-]free$/.test(m.id) || (m.pricing && +m.pricing.prompt === 0 && +m.pricing.completion === 0);
}

async function openrouterHasEndpoint(id) {
  try {
    const r = await fetch(`https://openrouter.ai/api/v1/models/${id}/endpoints`, { signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    return (j?.data?.endpoints || []).length > 0;
  } catch { return false; }
}

// Tên model có được nhắc trong README không (so cả tên đầy đủ và tên ngắn bỏ tiền tố/hậu tố)
function mentionedIn(texts, id) {
  const full = id.toLowerCase();
  const core = full.replace(/^[^/]+\//, '').replace(/[:-]free$/, '');
  const variants = [full, core].filter(v => v.length >= 6);
  for (const t of texts) for (const v of variants) if (t.includes(v)) return true;
  return false;
}

// Params mặc định cho model mới theo nhà cung cấp (giống cách đã chỉnh tay)
function defaultParams(pid, id) {
  if (pid === 'gemini') return { temperature: null, max_tokens: 4096 };
  if (pid === 'groq') return /gpt-oss|reason|r1|qwq/i.test(id) ? { compact: true, max_tokens: 1500 } : { compact: true };
  if (pid === 'zai') return { reasoning: false, thinking: { type: 'disabled' } };
  return {};
}

// ---------- Đo tốc độ ----------
const toModel = (row, prov) => ({
  name: row.name, model: row.model_id, provider: prov.id, label: prov.label,
  base: prov.base_url.replace(/\/$/, ''), keyEnv: prov.api_key_env, params: row.params || {},
});

async function bench(row, prov, i) {
  const m = toModel(row, prov);
  const text = BENCH_MSG[i % BENCH_MSG.length];
  const messages = [
    { role: 'system', content: systemPrompt({ mode: 'general', lesson: 1, profile: [], compact: !!m.params.compact }) },
    { role: 'user', content: userContent(text) },
  ];
  const t0 = Date.now();
  let r;
  try { r = await callModel(m, messages, AbortSignal.timeout(BENCH_TIMEOUT)); }
  catch (e) { r = { error: /abort|timeout/i.test(e.name + e.message) ? 'quá thời gian' : e.message, status: /abort|timeout/i.test(e.name + e.message) ? 'timeout' : 'error' }; }
  const ms = Date.now() - t0;
  if (r.skip) return { result: 'skip', ms, error: r.skip };
  let result, status = r.status || 'ok', error = r.error || null;
  if (!r.error) {
    const reply = String(r.out?.reply || '');
    if (/[\u4e00-\u9fff]/.test(reply)) result = 'pass';
    else { result = 'fail'; status = 'bad_format'; error = 'trả lời không có chữ Hán'; }
  } else if (EXPIRED_RE.test(r.error) || r.http === 402) result = 'expired';
  else result = 'fail';
  if (!DRY) await saveLogs([{
    request_id: randomUUID(), attempt: 1, provider_id: m.provider, model_id: m.model, model_name: m.name,
    status: result === 'pass' ? 'ok' : status, http_status: r.http ?? null, error: error ? String(error).slice(0, 300) : null,
    latency_ms: ms, ...(r.usage || {}), user_id: 'auto-bench', ip: 'github-actions', mode: 'bench', lesson: null,
    user_message: text, reply: r.out?.reply || null, raw_output: r.raw ? String(r.raw).slice(0, 4000) : null,
  }]);
  log(`  đo ${m.provider}/${m.model}: ${result} ${ms}ms${error ? ' – ' + String(error).slice(0, 120) : ''}`);
  summary.bench.push({ model: `${m.provider}/${m.model}`, result, ms, error: error ? String(error).slice(0, 160) : null });
  return { result, ms, error };
}

// ---------- Ghi thay đổi ----------
async function change(runId, action, row, detail, before = null, after = null) {
  changes.push({ run_id: runId, action, provider_id: row.provider_id, model_id: row.model_id, detail, before, after });
}

async function removeModel(runId, row, why) {
  log(`XOÁ ${row.provider_id}/${row.model_id}: ${why}`);
  await db(`llm_models?id=eq.${row.id}`, { method: 'DELETE', prefer: 'return=minimal' });
  await change(runId, 'xoa', row, why, { priority: row.priority, enabled: row.enabled, source: row.source });
  summary.removed.push(`${row.provider_id}/${row.model_id}`);
}

// ---------- Chạy ----------
async function main() {
  if (!hasSupabase()) throw new Error('Thiếu SUPABASE_SECRET_KEY');
  const started = new Date();

  // Mốc quét: lần chạy thành công gần nhất lùi 10 phút; lần đầu: 3 ngày
  const last = await db('auto_runs?select=started_at&status=eq.ok&order=started_at.desc&limit=1');
  let since = last?.[0] ? new Date(new Date(last[0].started_at).getTime() - 10 * 60000) : new Date(Date.now() - 3 * 86400000);
  if (process.env.SINCE_HOURS) since = new Date(Date.now() - +process.env.SINCE_HOURS * 3600000);

  const run = DRY ? [{ id: null }] : await db('auto_runs', { method: 'POST', body: { since: since.toISOString() }, prefer: 'return=representation' });
  const runId = run?.[0]?.id ?? null;
  log(`Bắt đầu lượt chạy #${runId}, quét từ ${since.toISOString()}`);

  try {
    // 1. Quét GitHub
    const repos = await scanGitHub(since);
    summary.repos = repos.map(r => r.name);
    const texts = repos.map(r => (r.text || '').toLowerCase()).filter(Boolean);
    const repoOf = id => repos.find(r => mentionedIn([(r.text || '').toLowerCase()], id))?.url || null;

    // 2. Đối chiếu với nhà cung cấp đã có key
    const providers = await db('llm_providers?select=*&enabled=eq.true');
    const byId = Object.fromEntries(providers.map(p => [p.id, p]));
    let models = await db('llm_models?select=*&order=priority.asc,id.asc');
    const have = new Set(models.map(m => `${m.provider_id}|${m.model_id}`));
    const newRows = [];
    const suspect = new Map();   // id model → lý do nghi hết miễn phí

    for (const p of providers) {
      let list;
      try { list = await providerModels(p); }
      catch (e) { summary.providerErrors[p.id] = e.message; log(`Không lấy được /models của ${p.id}: ${e.message}`); continue; }
      if (!list) { summary.providerErrors[p.id] = 'chưa có key'; continue; }
      const ids = new Set(list.map(m => m.id));

      // Model đang có mà biến mất khỏi /models (hoặc OpenRouter không còn nơi chạy bản :free) → nghi hết.
      // Không xoá ngay: đo thử trong lượt này, lỗi 404/hết free thì mới xoá.
      for (const row of models.filter(m => m.provider_id === p.id && !m.locked)) {
        if (list.length > 5 && !ids.has(row.model_id)) suspect.set(row.id, `không còn trong /models của ${p.label}`);
        else if (p.id === 'openrouter' && row.model_id.endsWith(':free') && !(await openrouterHasEndpoint(row.model_id)))
          suspect.set(row.id, 'OpenRouter không còn nơi nào chạy bản :free');
      }

      for (const m of list) {
        if (have.has(`${p.id}|${m.id}`) || !isFreeByProvider(p.id, m) || !mentionedIn(texts, m.id)) continue;
        if (p.id === 'openrouter' && !(await openrouterHasEndpoint(m.id))) continue;
        have.add(`${p.id}|${m.id}`);
        newRows.push({ priority: 500, name: m.id.replace(/^[^/]+\//, '').replace(/[:-]free$/, ''), provider_id: p.id, model_id: m.id,
          enabled: false, params: defaultParams(p.id, m.id), source: 'auto', discovered_from: repoOf(m.id), note: 'Tool tự thêm, đang chờ đo thử' });
      }
    }

    // Nhà cung cấp mới (chưa có key) từ bộ dữ liệu JSON → danh sách chờ
    const knownHosts = new Set(providers.map(p => { try { return new URL(p.base_url).host; } catch { return ''; } }));
    for (const r of repos.filter(r => r.dataset)) {
      for (const p of r.dataset.providers || []) {
        if (!p.is_text_llm || !p.openai_compatible || !p.openai_base_url || p.category !== 'ongoing') continue;
        if (p.commercial_ok === false) continue;
        let host = ''; try { host = new URL(p.openai_base_url.replace('{account_id}', 'x')).host; } catch {}
        if (!host || knownHosts.has(host)) continue;
        summary.candidates.push(p.name);
        await db('llm_candidates?on_conflict=provider_name', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
          body: { provider_name: p.name, base_url: p.openai_base_url, models: (p.models_free || []).slice(0, 20), source_repo: r.url,
            note: [p.free_tier, p.rate_limits].filter(Boolean).join(' | ').slice(0, 900) } });
      }
    }

    if (newRows.length) {
      const ins = await db('llm_models', { method: 'POST', body: newRows, prefer: 'return=representation' });
      for (const row of ins || newRows) { await change(runId, 'them', row, `tìm thấy trong ${row.discovered_from || 'GitHub'}`); summary.added.push(`${row.provider_id}/${row.model_id}`); }
      log(`Thêm ${newRows.length} model mới`);
    }

    // 3. Đo tốc độ
    models = DRY ? [...models, ...newRows.map((r, i) => ({ ...r, id: -1 - i }))] : await db('llm_models?select=*&order=priority.asc,id.asc');
    const day = new Date(Date.now() - 86400000).toISOString();
    const logs = await db(`llm_logs?select=provider_id,model_id,status,latency_ms,error,http_status,mode,created_at&created_at=gte.${day}&order=created_at.desc&limit=5000`) || [];
    const statsOf = row => {
      const l = logs.filter(x => x.provider_id === row.provider_id && x.model_id === row.model_id);
      const ok = l.filter(x => x.status === 'ok').map(x => x.latency_ms).sort((a, b) => a - b);
      const fail = l.filter(x => x.status !== 'ok');
      return { n: l.length, real: l.filter(x => x.mode !== 'bench').length, ok, fail, p50: ok.length ? ok[Math.floor((ok.length - 1) / 2)] : null };
    };

    // Lỗi "hết miễn phí" xuất hiện trong tin nhắn thật 24 giờ qua → xoá
    for (const row of models.filter(m => !m.locked)) {
      const s = statsOf(row);
      const recent = s.fail.find(x => EXPIRED_RE.test(x.error || '') || x.http_status === 402);
      if (recent && !s.ok.length) { await removeModel(runId, row, `nhà cung cấp báo hết miễn phí: ${String(recent.error).slice(0, 160)}`); row._gone = true; }
    }
    models = models.filter(m => !m._gone);

    const due = models.filter(row => {
      if (row.locked || !byId[row.provider_id] || !process.env[byId[row.provider_id].api_key_env]) return false;
      if (!row.enabled && row.source !== 'auto') return false;                                     // model bạn tắt tay thì không đụng
      if (suspect.has(row.id)) return true;                                                      // nghi hết miễn phí
      if (row.source === 'auto' && !row.enabled && !row.last_bench_at) return true;               // model mới
      const s = statsOf(row);
      const stale = !row.last_bench_at || Date.now() - new Date(row.last_bench_at) > BENCH_EVERY_H * 3600000;
      return stale && s.real < 3;                                                                 // ít người dùng
    }).sort((a, b) => (suspect.has(b.id) - suspect.has(a.id)) || ((a.last_bench_at ? 1 : 0) - (b.last_bench_at ? 1 : 0))).slice(0, MAX_BENCH);

    let i = 0;
    for (const row of due) {
      const b = await bench(row, byId[row.provider_id], i++);
      if (b.result === 'skip') continue;
      if (b.result === 'expired' || (suspect.has(row.id) && b.result === 'fail' && /HTTP (404|410)\b/.test(String(b.error)))) {
        await removeModel(runId, row, `${suspect.get(row.id) ? suspect.get(row.id) + '; ' : ''}đo thử báo: ${String(b.error).slice(0, 160)}`); row._gone = true; continue;
      }
      const patch = { last_bench_at: new Date().toISOString() };
      if (b.result === 'pass' && !row.enabled && row.source === 'auto') {
        patch.enabled = true; patch.note = `Tool tự bật sau khi đo thử đạt (${b.ms}ms)`;
        await change(runId, 'bat', row, `đo thử đạt ${b.ms}ms`);
        summary.enabled.push(`${row.provider_id}/${row.model_id}`);
      }
      if (b.result !== 'pass' && row.source === 'auto' && !row.enabled) {
        // Model mới đo 3 lần liền (trong 3 lượt chạy) đều không đạt → xoá
        const tries = logs.filter(x => x.mode === 'bench' && x.provider_id === row.provider_id && x.model_id === row.model_id).length + 1;
        const everOk = logs.some(x => x.provider_id === row.provider_id && x.model_id === row.model_id && x.status === 'ok');
        if (tries >= 3 && !everOk) { await removeModel(runId, row, `đo thử ${tries} lần đều không đạt: ${String(b.error).slice(0, 120)}`); row._gone = true; continue; }
      }
      Object.assign(row, patch);
      await db(`llm_models?id=eq.${row.id}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
    }
    models = models.filter(m => !m._gone);

    // 4. Xếp lại theo tốc độ (cần đọc lại log vì vừa có thêm kết quả đo)
    const logs2 = DRY ? logs : (await db(`llm_logs?select=provider_id,model_id,status,latency_ms,error,http_status,mode,created_at&created_at=gte.${day}&order=created_at.desc&limit=5000`) || []);
    logs.length = 0; logs.push(...logs2);
    // Điểm = thời gian chờ trung bình để model này cho ra câu trả lời:
    // trung vị khi thành công + (số lần lỗi / số lần thành công) × thời gian trung bình mất khi lỗi.
    // Groq hết lượt trả lỗi trong 50ms nên gần như không bị phạt; model hay quá 20 giây thì bị phạt nặng.
    const ranked = models.filter(m => m.enabled || m.source === 'auto').map(row => {
      const s = statsOf(row);
      const failMs = s.fail.length ? s.fail.reduce((a, x) => a + (x.latency_ms || 0), 0) / s.fail.length : 0;
      let score, tier = 0;
      if (!s.ok.length) { score = s.n ? Infinity : (row.bench_p50_ms ?? 8000); tier = s.n ? 2 : 0; }
      else {
        score = s.p50 + (s.fail.length / s.ok.length) * failMs;
        const rate = s.ok.length / s.n;
        if (rate < 0.5 || s.p50 > SLOW_MS) tier = 1;
      }
      return { row, s, score, tier, rate: s.n ? s.ok.length / s.n : null };
    }).filter(x => x.row.enabled || x.s.ok.length);   // model tự thêm mà chưa đạt thì chưa xếp vào chuỗi

    const locked = models.filter(m => m.locked && m.enabled);
    const order = ranked.filter(x => !x.row.locked).sort((a, b) => a.tier - b.tier || (a.score === b.score ? 0 : a.score - b.score));
    const before = models.filter(m => m.enabled).map(m => `${m.priority}:${m.provider_id}/${m.model_id}`);
    let reordered = 0, pr = 0;
    const lockedPr = new Set(locked.map(m => m.priority));
    for (const [idx, x] of order.entries()) {
      do { pr += 10; } while (lockedPr.has(pr));
      const enabled = idx + locked.length < MAX_ENABLED;
      const patch = {
        priority: pr, enabled,
        bench_p50_ms: x.s.p50 ?? x.row.bench_p50_ms ?? null,
        bench_success_rate: x.rate == null ? null : Math.round(x.rate * 10000) / 100,
        bench_samples: x.s.n,
      };
      if (patch.priority !== x.row.priority || patch.enabled !== x.row.enabled || patch.bench_p50_ms !== x.row.bench_p50_ms
          || +patch.bench_success_rate !== +x.row.bench_success_rate || patch.bench_samples !== x.row.bench_samples) {
        if (patch.priority !== x.row.priority) reordered++;
        if (x.row.enabled && !enabled) { await change(runId, 'tat', x.row, `ngoài top ${MAX_ENABLED} (chậm), tạm tắt`); summary.disabled.push(`${x.row.provider_id}/${x.row.model_id}`); }
        if (!x.row.enabled && enabled) { await change(runId, 'bat', x.row, `vào top ${MAX_ENABLED} nhờ tốc độ`); summary.enabled.push(`${x.row.provider_id}/${x.row.model_id}`); }
        await db(`llm_models?id=eq.${x.row.id}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
        Object.assign(x.row, patch);
      }
    }
    const after = models.filter(m => m.enabled).sort((a, b) => a.priority - b.priority).map(m => `${m.priority}:${m.provider_id}/${m.model_id}`);
    if (reordered) changes.push({ run_id: runId, action: 'doi_thu_tu', detail: `xếp lại ${reordered} model theo tốc độ`, before, after });
    log('Chuỗi mới:\n  ' + order.map(x => `${x.row.enabled ? '✓' : '✗'} ${x.row.priority} ${x.row.provider_id}/${x.row.model_id} p50=${x.s.p50 ?? '-'}ms ok=${x.s.ok.length}/${x.s.n} điểm=${Math.round(x.score)}`).join('\n  '));

    if (changes.length) await db('llm_changes', { method: 'POST', body: changes.map(c => ({ before: null, after: null, provider_id: null, model_id: null, detail: null, ...c })), prefer: 'return=minimal' });
    if (!DRY) await db(`auto_runs?id=eq.${runId}`, { method: 'PATCH', prefer: 'return=minimal', body: {
      status: 'ok', finished_at: new Date().toISOString(), repos_scanned: repos.length, models_added: summary.added.length,
      models_removed: summary.removed.length, models_reordered: reordered, summary } });
    log(`Xong sau ${Math.round((Date.now() - started) / 1000)} giây: thêm ${summary.added.length}, xoá ${summary.removed.length}, bật ${summary.enabled.length}, tắt ${summary.disabled.length}, đổi thứ tự ${reordered}`);
  } catch (e) {
    console.error(e);
    if (changes.length) { try { await db('llm_changes', { method: 'POST', body: changes.map(c => ({ before: null, after: null, provider_id: null, model_id: null, detail: null, ...c })), prefer: 'return=minimal' }); } catch {} }
    if (!DRY && runId) await db(`auto_runs?id=eq.${runId}`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'error', finished_at: new Date().toISOString(), error: String(e.message).slice(0, 1000), summary } });
    process.exitCode = 1;
  }
}

main();
