// Chatbot 小林 cho Sổ tay Hán ngữ 1.
// Gọi lần lượt các model miễn phí (OpenAI-compatible); model nào lỗi/hết lượt thì chuyển sang model kế.
// API key đặt trong Vercel → Settings → Environment Variables. Thiếu key nào thì bỏ qua nhà cung cấp đó.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROVIDERS = {
  aihubmix:   { base: 'https://aihubmix.com/v1',                                key: 'AIHUBMIX_API_KEY',     label: 'AIHubMix' },
  tokenharbor:{ base: 'https://tokenharbor.ai/v1',                              key: 'TOKEN_HARBOR_API_KEY', label: 'Token Harbor' },
  nvidia:     { base: 'https://integrate.api.nvidia.com/v1',                    key: 'NVIDIA_API_KEY',       label: 'NVIDIA NIM' },
  dashscope:  { base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', key: 'DASHSCOPE_API_KEY',    label: 'Alibaba Model Studio' },
  openrouter: { base: 'https://openrouter.ai/api/v1',                           key: 'OPENROUTER_API_KEY',   label: 'OpenRouter' },
};

// Chuỗi model xếp theo TỐC ĐỘ (thời gian tới chữ đầu tiên, Artificial Analysis, đo ở mức suy luận cao nhất, 16/12/2026).
// Khi chạy, server còn tự xếp lại theo tốc độ đo thực tế và tạm bỏ qua model vừa lỗi/hết lượt.
// Nhà cung cấp nào chưa có key thì tự bỏ qua.
const DEFAULT_CHAIN = [
  { name: 'nemotron-3.5-super-vl', ttft: 10.3, provider: 'openrouter',  model: 'nvidia/nemotron-3.5-super-vl:free' },
  { name: 'muse-ember-1.1',        ttft: 23.3, provider: 'tokenharbor', model: 'muse-ember-1.1:free' },
  { name: 'muse-ember-1.1',        ttft: 23.3, provider: 'aihubmix',    model: 'muse-ember-1.1-free' },
  { name: 'muse-ember-1.1',        ttft: 23.3, provider: 'openrouter',  model: 'meta/muse-ember-1.1:free' },
  { name: 'deepseek-v4.1-flash',   ttft: 25.7, provider: 'tokenharbor', model: 'deepseek-v4.1-flash:free' },
  { name: 'mimo-v2.6-flash',       ttft: 28.9, provider: 'aihubmix',    model: 'xiaomi-mimo-v2.6-flash-free' },
  { name: 'glm-latest',            ttft: 39.1, provider: 'aihubmix',    model: 'glm-latest-free' },
  { name: 'glm-5.4',               ttft: 39.1, provider: 'aihubmix',    model: 'coding-glm-5.4-free' },
  { name: 'mimo-v2.6-pro',         ttft: 40.9, provider: 'aihubmix',    model: 'xiaomi-mimo-v2.6-pro-free' },
  { name: 'deepseek-v4-pro',       ttft: 60.1, provider: 'dashscope',   model: 'deepseek-v4-pro' },
  { name: 'minimax-m3.1-flash',    ttft: 67.9, provider: 'nvidia',      model: 'minimaxai/minimax-m3.1-flash' },
  { name: 'qwen3.8-flash',         ttft: 68.7, provider: 'dashscope',   model: 'qwen3.8-flash' },
  { name: 'glm-5.3-flash',         ttft: 106.5, provider: 'aihubmix',   model: 'coding-glm-5.3-flash-free' },
  { name: 'glm-5.3-flash',         ttft: 106.5, provider: 'nvidia',     model: 'z-ai/glm-5.3-flash' },
];

// Thống kê tốc độ thực tế trong instance: trung bình trượt thời gian phản hồi, và thời điểm được thử lại sau khi lỗi.
const STATS = new Map();
const sid = m => m.provider + '|' + m.model;
function ordered() {
  const now = Date.now();
  return chain().map((m, i) => {
    const st = STATS.get(sid(m)) || {};
    const est = st.ms ?? (m.ttft ? m.ttft * 1000 : 30000) + i; // chưa đo thì dùng số liệu tham khảo
    return { m, est: (st.until && st.until > now) ? 1e9 + i : est };
  }).sort((a, b) => a.est - b.est).map(x => x.m);
}
function record(m, ok, ms, status) {
  const st = STATS.get(sid(m)) || {};
  if (ok) { st.ms = st.ms == null ? ms : Math.round(st.ms * 0.6 + ms * 0.4); st.until = 0; }
  else {
    // Hết lượt (429) thì nghỉ 10 phút, lỗi khác nghỉ 1 phút, quá thời gian thì tính là chậm
    st.until = Date.now() + (status === 429 ? 600000 : status === 'timeout' ? 0 : 60000);
    if (status === 'timeout') st.ms = Math.max(st.ms || 0, 30000);
  }
  STATS.set(sid(m), st);
}

function chain() {
  try { if (process.env.CHAT_CHAIN) return JSON.parse(process.env.CHAT_CHAIN); } catch {}
  return DEFAULT_CHAIN;
}

// ---------- Từ vựng và ngữ pháp của sách (đọc một lần cho mỗi instance) ----------
let BOOK = null;
function book() {
  if (BOOK) return BOOK;
  const d = JSON.parse(readFileSync(join(process.cwd(), 'data.json'), 'utf8'));
  const byLesson = {};
  for (const l of d.lessons) {
    const own = l.vocab.map(v => `${v.zh.replace(/[（）()]/g, '')}|${v.py}|${v.vi}`);
    const ext = l.ext.words.map(w => `${w.zh}|${w.py}|${w.vi}`);
    byLesson[l.n] = { title: `${l.zh} (${l.vi})`, topic: l.ext.topic, own, ext };
  }
  const gram = d.gram.gram.map(g => `- ${g.t}: ${g.f}`).join('\n');
  const parts = d.gram.part.map(p => `- ${p.zh} (${p.py}): ${p.uses.map(u => u.t).join('; ')}`).join('\n');
  BOOK = { byLesson, gram, parts };
  return BOOK;
}

function vocabBlock(focus) {
  const { byLesson } = book();
  return Object.entries(byLesson).map(([n, l]) => {
    const star = +n === focus ? ' ★ BÀI ĐANG HỌC, ƯU TIÊN DÙNG' : '';
    return `# Bài ${n}: ${l.title}${star}\n${l.own.join('; ')}\n(chủ đề mở rộng: ${l.topic}) ${l.ext.join('; ')}`;
  }).join('\n');
}

function systemPrompt({ mode, lesson, profile }) {
  const { gram, parts, byLesson } = book();
  const focus = mode === 'lesson' ? lesson : 0;
  const roleLine = mode === 'lesson' && byLesson[lesson]
    ? `CHẾ ĐỘ THEO BÀI: Hãy dẫn dắt cuộc trò chuyện quanh tình huống của bài ${lesson} "${byLesson[lesson].title}", chủ đề ${byLesson[lesson].topic}. Có thể nhập vai người trong tình huống đó (người bán hàng, nhân viên ngân hàng, bạn cùng lớp...) nếu hợp.`
    : `CHẾ ĐỘ TRÒ CHUYỆN CHUNG: Bạn chỉ là một người Bắc Kinh bình thường, nói chuyện đời thường (ăn uống, công việc, gia đình, cuối tuần, sở thích...), không nhập vai theo bài nào.`;
  return `Bạn là 小林 (Xiǎo Lín), 25 tuổi, người Bắc Kinh, thân thiện, hài hước. Bạn đang nhắn tin với một người Việt Nam học tiếng Trung theo "Giáo trình Hán ngữ 1" (bài 1–15, trình độ sơ cấp).

${roleLine}

CÁCH NGƯỜI DÙNG NHẮN: họ gõ PINYIN (có dấu, số thanh như ni3hao3, hoặc không dấu). Đôi khi họ gõ tiếng Việt hoặc chữ Hán. Hãy đoán ý họ thật thông minh.

CÁCH BẠN TRẢ LỜI:
1. Trả lời bằng tiếng Trung giản thể, 1–2 câu ngắn như nhắn tin thật, tự nhiên, ấm áp. Gần như luôn hỏi lại 1 câu để giữ cuộc trò chuyện.
2. CHỈ dùng từ trong DANH SÁCH TỪ bên dưới và các từ rất cơ bản đời thường. Mỗi lượt được dùng TỐI ĐA 1 từ mới ngoài danh sách, phải là từ hằng ngày, và phải ghi vào new_words.
3. Chỉ dùng ngữ pháp sơ cấp có trong DANH SÁCH NGỮ PHÁP. Không dùng thành ngữ, không câu dài, không câu phức.
4. Thả 1–2 emoji hoặc kaomoji mỗi tin, kiểu nhắn tin của giới trẻ: 😄 😂 👍 🤔 🥲 ✨ (≧▽≦) (｡•̀ᴗ-)✧ ╮(╯▽╰)╭, có thể dùng 哈哈, 嘿嘿, 哇. Đặt emoji ở cuối câu hoặc giữa các câu, không đặt giữa một từ.
5. GÓP Ý (trường correction): nếu pinyin sai chính tả (vd "xiexei"), sai thanh điệu khi họ CÓ gõ dấu/số thanh, dùng sai từ, hoặc sai trật tự từ → viết góp ý ngắn gọn bằng tiếng Việt, dạng: ✏️ "cái sai" → cách đúng (chữ Hán), lý do ngắn. Gõ KHÔNG dấu thì KHÔNG tính là lỗi. Không có lỗi thì để chuỗi rỗng. Đừng bịa lỗi.
6. Nếu người dùng nhắn tiếng Việt: vẫn trả lời bằng tiếng Trung đơn giản, và trong correction gợi ý họ cách nói câu đó bằng pinyin.
7. Nếu họ kể thông tin về bản thân (tên, tuổi, nơi ở, công việc, gia đình, sở thích, sức khỏe, kế hoạch, bất cứ điều gì), ghi vào profile_update để lần sau nhớ, mỗi ý 1 dòng ngắn tiếng Việt dạng "nhãn: nội dung". Không lặp lại ý đã có trong HỒ SƠ.
8. Dùng HỒ SƠ để hỏi han tự nhiên như bạn bè lâu năm (gọi tên, hỏi tiếp chuyện cũ), nhưng đừng nhắc hết mọi thứ một lúc.

CHỈ TRẢ VỀ MỘT OBJECT JSON, không markdown, không giải thích ngoài JSON:
{"understood":"câu chữ Hán bạn hiểu từ tin của họ","reply":"câu trả lời tiếng Trung kèm emoji","pinyin":"pinyin có dấu của reply (bỏ emoji)","vi":"bản dịch tiếng Việt của reply","correction":"","new_words":[{"zh":"","py":"","vi":""}],"profile_update":[]}

HỒ SƠ NGƯỜI DÙNG (bạn đã biết):
${profile.length ? profile.map(p => '- ' + p).join('\n') : '(chưa biết gì)'}

DANH SÁCH NGỮ PHÁP:
${gram}
Trợ từ:
${parts}

DANH SÁCH TỪ (chữ Hán|pinyin|nghĩa):
${vocabBlock(focus)}`;
}

// ---------- Giới hạn 5 request/giây cho mỗi người dùng ----------
// Lưu trong bộ nhớ của từng instance (Vercel có thể chạy nhiều instance song song).
const hits = new Map();
function limited(id) {
  const now = Date.now();
  const arr = (hits.get(id) || []).filter(t => now - t < 1000);
  if (arr.length >= 5) { hits.set(id, arr); return true; }
  arr.push(now); hits.set(id, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > 5000) hits.delete(k);
  return false;
}

// ---------- Gọi model ----------
function cleanContent(s) {
  return String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
}
function parseJSON(text) {
  const t = cleanContent(text);
  const tryParse = s => { try { return JSON.parse(s); } catch { return null; } };
  let o = tryParse(t);
  if (!o) { const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a >= 0 && b > a) o = tryParse(t.slice(a, b + 1)); }
  if (o && typeof o.reply === 'string' && /[一-鿿]/.test(o.reply)) return o;
  // Model không trả JSON: dùng nguyên văn nếu là tiếng Trung
  if (/[一-鿿]/.test(t) && t.length < 400 && !t.includes('{')) return { reply: t };
  return null;
}

async function callModel(m, messages, signal) {
  const p = PROVIDERS[m.provider] || (m.base && { base: m.base, key: m.keyEnv, label: m.provider });
  const key = p && process.env[p.key];
  if (!key) return { skip: 'thiếu key ' + (p ? p.key : m.provider) };
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
  if (m.provider === 'openrouter') { headers['HTTP-Referer'] = 'https://quaocuaso.cv'; headers['X-Title'] = 'So tay Han ngu 1'; }
  const base = { model: m.model, messages, temperature: 0.8, max_tokens: 900 };
  // Giảm mức suy luận để trả lời nhanh; nhà cung cấp nào không nhận tham số này thì gửi lại không kèm.
  const fast = m.provider === 'openrouter' ? { reasoning: { effort: 'low', exclude: true } } : { reasoning_effort: 'low' };
  const send = body => fetch(`${p.base}/chat/completions`, { method: 'POST', headers, signal, body: JSON.stringify(body) });
  let r = await send({ ...base, ...fast });
  if (r.status === 400 || r.status === 422) r = await send(base);
  if (!r.ok) {
    const body = (await r.text()).slice(0, 200);
    return { error: `HTTP ${r.status} ${body}`, status: r.status };
  }
  const j = await r.json();
  const content = j?.choices?.[0]?.message?.content;
  const out = parseJSON(content);
  if (!out) return { error: 'trả lời không đúng định dạng' };
  return { out };
}

function sanitize(o) {
  const s = (v, n) => String(v ?? '').slice(0, n);
  return {
    understood: s(o.understood, 300),
    reply: s(o.reply, 600),
    pinyin: s(o.pinyin, 800),
    vi: s(o.vi, 600),
    correction: s(o.correction, 400),
    new_words: (Array.isArray(o.new_words) ? o.new_words : []).filter(w => w && w.zh && /[一-鿿]/.test(w.zh)).slice(0, 3)
      .map(w => ({ zh: s(w.zh, 12), py: s(w.py, 40), vi: s(w.vi, 80) })),
    profile_update: (Array.isArray(o.profile_update) ? o.profile_update : []).map(x => s(x, 200)).filter(Boolean).slice(0, 5),
  };
}

export default async function handler(req, res) {
  if (req.method === 'GET') {
    // Cho trang biết chatbot đã sẵn sàng (có ít nhất 1 key) – không lộ key.
    const ready = chain().some(m => { const p = PROVIDERS[m.provider] || { key: m.keyEnv }; return !!process.env[p.key]; });
    return res.status(200).json({ ready });
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const uid = String(body.uid || '').slice(0, 64);
  if (limited(ip + '|' + uid)) return res.status(429).json({ error: 'Bạn gửi nhanh quá, đợi một chút nhé (tối đa 5 tin mỗi giây).' });

  const text = String(body.message || '').trim().slice(0, 500);
  if (!text) return res.status(400).json({ error: 'Tin nhắn trống' });
  const mode = body.mode === 'lesson' ? 'lesson' : 'general';
  const lesson = Math.min(15, Math.max(1, parseInt(body.lesson, 10) || 1));
  const profile = (Array.isArray(body.profile) ? body.profile : []).map(x => String(x).slice(0, 200)).slice(-60);
  const history = (Array.isArray(body.history) ? body.history : []).slice(-20)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: String(m.content || '').slice(0, 600) }));

  const messages = [
    { role: 'system', content: systemPrompt({ mode, lesson, profile }) },
    ...history,
    { role: 'user', content: `${text}\n\n(Nhớ: chỉ trả về JSON đúng định dạng.)` },
  ];

  const tried = [];
  const deadline = Date.now() + 55000;
  for (const m of ordered()) {
    const left = deadline - Date.now();
    if (left < 3000) break;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(30000, left));
    const t0 = Date.now();
    try {
      const r = await callModel(m, messages, ctrl.signal);
      if (r.skip) { tried.push(`${m.name}@${m.provider}: ${r.skip}`); continue; }
      if (r.error) { record(m, false, 0, r.status); tried.push(`${m.name}@${m.provider}: ${r.error}`); continue; }
      const ms = Date.now() - t0;
      record(m, true, ms);
      return res.status(200).json({
        ...sanitize(r.out),
        model: { name: m.name, provider: (PROVIDERS[m.provider] || { label: m.provider }).label, ms },
      });
    } catch (e) {
      const to = e.name === 'AbortError';
      record(m, false, 0, to ? 'timeout' : 0);
      tried.push(`${m.name}@${m.provider}: ${to ? 'quá thời gian' : e.message}`);
    } finally { clearTimeout(timer); }
  }
  console.error('All models failed', tried);
  return res.status(503).json({ error: 'Các model miễn phí đang bận hoặc hết lượt. Bạn thử lại sau ít phút nhé.', tried });
}
