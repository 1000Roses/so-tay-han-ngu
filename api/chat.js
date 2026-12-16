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

// Chuỗi model xếp theo CHẤT LƯỢNG: Artificial Analysis Intelligence Index v5.0.2 (16/12/2026).
// Điểm bằng nhau thì ưu tiên model của lab Trung Quốc (tiếng Trung tự nhiên hơn).
// Model vừa lỗi/hết lượt thì tạm bỏ qua; nhà cung cấp nào chưa có key thì tự bỏ qua.
const DEFAULT_CHAIN = [
  { name: 'glm-5.4',               score: 41.7, provider: 'aihubmix',    model: 'coding-glm-5.4-free' },
  { name: 'glm-latest',            score: null, provider: 'aihubmix',    model: 'glm-latest-free' },
  { name: 'deepseek-v4.1-flash',   score: 41,   provider: 'tokenharbor', model: 'deepseek-v4.1-flash:free' },
  { name: 'muse-ember-1.1',        score: 41,   provider: 'tokenharbor', model: 'muse-ember-1.1:free' },
  { name: 'muse-ember-1.1',        score: 41,   provider: 'aihubmix',    model: 'muse-ember-1.1-free' },
  { name: 'muse-ember-1.1',        score: 41,   provider: 'openrouter',  model: 'meta/muse-ember-1.1:free' },
  { name: 'mimo-v2.6-pro',         score: 29.9, provider: 'aihubmix',    model: 'xiaomi-mimo-v2.6-pro-free' },
  { name: 'minimax-m3.1-flash',    score: 29.1, provider: 'nvidia',      model: 'minimaxai/minimax-m3.1-flash' },
  { name: 'qwen3.8-flash',         score: 28.5, provider: 'dashscope',   model: 'qwen3.8-flash' },
  { name: 'glm-5.3-flash',         score: 27.7, provider: 'aihubmix',    model: 'coding-glm-5.3-flash-free' },
  { name: 'glm-5.3-flash',         score: 27.7, provider: 'nvidia',      model: 'z-ai/glm-5.3-flash' },
  { name: 'mimo-v2.6-flash',       score: 26.8, provider: 'aihubmix',    model: 'xiaomi-mimo-v2.6-flash-free' },
  { name: 'deepseek-v4-pro',       score: 23.1, provider: 'dashscope',   model: 'deepseek-v4-pro' },
  { name: 'nemotron-3.5-super-vl', score: 13.6, provider: 'openrouter',  model: 'nvidia/nemotron-3.5-super-vl:free' },
];

// Trạng thái từng model trong instance: thời điểm được thử lại sau khi lỗi.
const STATS = new Map();
const sid = m => m.provider + '|' + m.model;
function ordered() {
  // Giữ nguyên thứ tự chất lượng; model đang bị tạm bỏ qua thì dời xuống cuối.
  const now = Date.now();
  const c = chain();
  return [...c.filter(m => !((STATS.get(sid(m)) || {}).until > now)), ...c.filter(m => (STATS.get(sid(m)) || {}).until > now)];
}
function record(m, ok, ms, status) {
  const st = STATS.get(sid(m)) || {};
  if (ok) st.until = 0;
  // Hết lượt (429) thì nghỉ 10 phút, quá thời gian nghỉ 2 phút, lỗi khác nghỉ 1 phút
  else st.until = Date.now() + (status === 429 ? 600000 : status === 'timeout' ? 120000 : 60000);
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
5. GÓP Ý (trường correction): kiểm tra kỹ từng âm tiết. Góp ý khi: pinyin sai chính tả (vd "xiexei" → xièxie 谢谢), sai thanh điệu khi họ CÓ gõ dấu hoặc số thanh (vd "hen4" → hěn 很, thanh 3), dùng sai từ, thiếu lượng từ, hoặc sai trật tự từ. Viết ngắn gọn bằng tiếng Việt, mỗi lỗi một ý: ✏️ "cái sai" → cách đúng (chữ Hán), lý do ngắn. Gõ KHÔNG dấu thì KHÔNG tính là lỗi thanh. Nếu tin nhắn có mục [Hệ thống tự kiểm tra pinyin], hãy dựa vào đó. Không có lỗi thì để chuỗi rỗng; đừng bịa lỗi.
6. Nếu người dùng nhắn tiếng Việt: vẫn trả lời bằng tiếng Trung đơn giản, và trong correction gợi ý họ cách nói câu đó bằng pinyin.
7. Nếu họ kể thông tin về bản thân (tên, tuổi, nơi ở, công việc, gia đình, sở thích, sức khỏe, kế hoạch, bất cứ điều gì), ghi vào profile_update để lần sau nhớ, mỗi ý 1 dòng ngắn tiếng Việt dạng "nhãn: nội dung". Không lặp lại ý đã có trong HỒ SƠ.
8. Dùng HỒ SƠ để hỏi han tự nhiên như bạn bè lâu năm (gọi tên, hỏi tiếp chuyện cũ), nhưng đừng nhắc hết mọi thứ một lúc.

CHỈ TRẢ VỀ MỘT OBJECT JSON, không markdown, không giải thích ngoài JSON:
{"understood":"câu chữ Hán bạn hiểu từ tin nhắn MỚI NHẤT của họ (không gộp tin cũ)","reply":"câu trả lời tiếng Trung kèm emoji","pinyin":"pinyin có dấu của reply (bỏ emoji)","vi":"bản dịch tiếng Việt của reply","correction":"","new_words":[{"zh":"","py":"","vi":""}],"profile_update":[]}

HỒ SƠ NGƯỜI DÙNG (bạn đã biết):
${profile.length ? profile.map(p => '- ' + p).join('\n') : '(chưa biết gì)'}

DANH SÁCH NGỮ PHÁP:
${gram}
Trợ từ:
${parts}

DANH SÁCH TỪ (chữ Hán|pinyin|nghĩa):
${vocabBlock(focus)}`;
}


// ---------- Tự kiểm tra pinyin người dùng gõ ----------
const SYL = new Set('a ai an ang ao ba bai ban bang bao bei ben beng bi bian biang biao bie bin bing bo bong bu ca cai can cang cao ce cei cen ceng cha chai chan chang chao che chen cheng chi chong chou chu chua chuai chuan chuang chui chun chuo ci cong cou cu cuan cui cun cuo da dai dan dang dao de dei den deng di dia dian diao die din ding diu dong dou du duan dui dun duo e ei en eng er fa fan fang fei fen feng fiao fo fou fu ga gai gan gang gao ge gei gen geng gong gou gu gua guai guan guang gui gun guo ha hai han hang hao he hei hen heng hong hou hu hua huai huan huang hui hun huo ji jia jian jiang jiao jie jin jing jiong jiu ju juan jue jun ka kai kan kang kao ke kei ken keng kong kou ku kua kuai kuan kuang kui kun kuo la lai lan lang lao le lei len leng li lia lian liang liao lie lin ling liu lo long lou lu luan lun luo lv lve ma mai man mang mao me mei men meng mi mian miao mie min ming miu mo mou mu na nai nan nang nao ne nei nen neng ni nia nian niang niao nie nin ning niu nong nou nu nuan nun nuo nv nve o ou pa pai pan pang pao pei pen peng pi pian piao pie pin ping po pou pu qi qia qian qiang qiao qie qin qing qiong qiu qu quan que qun ran rang rao re ren reng ri rong rou ru rua ruan rui run ruo sa sai san sang sao se sen seng sha shai shan shang shao she shei shen sheng shi shou shu shua shuai shuan shuang shui shun shuo si song sou su suan sui sun suo ta tai tan tang tao te tei teng ti tian tiao tie ting tong tou tu tuan tui tun tuo wa wai wan wang wei wen weng wo wong wu xi xia xian xiang xiao xie xin xing xiong xiu xu xuan xue xun ya yan yang yao ye yi yin ying yo yong you yu yuan yue yun za zai zan zang zao ze zei zen zeng zha zhai zhan zhang zhao zhe zhei zhen zheng zhi zhong zhou zhu zhua zhuai zhuan zhuang zhui zhun zhuo zi zong zou zu zuan zui zun zuo'.split(' '));
const TONE_MARKS = { 'ā':'a1','á':'a2','ǎ':'a3','à':'a4','ē':'e1','é':'e2','ě':'e3','è':'e4','ī':'i1','í':'i2','ǐ':'i3','ì':'i4','ō':'o1','ó':'o2','ǒ':'o3','ò':'o4','ū':'u1','ú':'u2','ǔ':'u3','ù':'u4','ǖ':'v1','ǘ':'v2','ǚ':'v3','ǜ':'v4','ü':'v0' };
// "hǎo" -> {base:'hao', tone:3}; "hao3" -> {base:'hao', tone:3}; "hao" -> {base:'hao', tone:0}
function sylInfo(raw) {
  let base = '', tone = 0;
  for (const ch of raw.normalize('NFC').toLowerCase()) {
    if (TONE_MARKS[ch]) { const t = TONE_MARKS[ch]; base += t[0]; if (+t[1]) tone = +t[1]; }
    else if (/[1-5]/.test(ch)) tone = +ch;
    else base += ch;
  }
  return { raw, base: base.replace(/u:/g, 'v'), tone: tone === 5 ? 0 : tone };
}
// Tách một cụm chữ cái (có thể dính liền như "nihao3", "xièxie") thành các âm tiết hợp lệ.
function splitChunk(chunk) {
  const parts = chunk.match(/[^0-9]+[1-5]?/g) || [];
  const out = [];
  for (const p of parts) {
    const info = sylInfo(p);
    const s = info.base;
    // DP: chia s thành ít âm tiết nhất; ký tự thanh của p giữ theo vị trí
    const n = s.length, best = Array(n + 1).fill(null); best[0] = [];
    for (let i = 0; i < n; i++) if (best[i]) for (let j = Math.min(n, i + 6); j > i; j--) {
      const x = s.slice(i, j);
      if ((SYL.has(x) || (x.length > 2 && x.endsWith('r') && SYL.has(x.slice(0, -1)))) && (!best[j] || best[j].length > best[i].length + 1)) best[j] = [...best[i], [i, j]];
    }
    if (!best[n]) { out.push({ raw: p, base: s, tone: info.tone, invalid: true }); continue; }
    // gán thanh: dấu thanh nằm trong đoạn nào thì thuộc âm tiết đó; số thanh ở cuối thuộc âm tiết cuối
    const marks = []; let k = 0;
    for (const ch of p.normalize('NFC').toLowerCase()) { if (/[1-5]/.test(ch)) continue; const t = TONE_MARKS[ch]; marks.push(t && +t[1] ? +t[1] : 0); k++; }
    best[n].forEach(([i, j], idx) => {
      let tone = Math.max(0, ...marks.slice(i, j));
      if (!tone && idx === best[n].length - 1 && /[1-5]$/.test(p)) tone = +p.slice(-1) % 5;
      out.push({ raw: p.slice(i, j), base: s.slice(i, j), tone });
    });
  }
  return out;
}
let PYIDX = null;
function pyIndex() {
  if (PYIDX) return PYIDX;
  const d = JSON.parse(readFileSync(join(process.cwd(), 'data.json'), 'utf8'));
  const idx = new Map();
  const add = (zh, py, pri) => {
    const syls = String(py).replace(/[（）()']/g, ' ').trim().split(/\s+/).flatMap(x => splitChunk(x));
    if (!syls.length || syls.some(x => x.invalid)) return;
    const key = syls.map(x => x.base).join(' ');
    const list = idx.get(key) || [];
    list.push({ zh, tones: syls.map(x => x.tone), pri });
    list.sort((a, b) => b.pri - a.pri);
    idx.set(key, list);
  };
  for (const [w, e] of Object.entries(d.words)) if (/^[\u4e00-\u9fff]+$/.test(w)) add(w, e.py, (e.lessons.length ? 3 : 1) + w.length * 0.1);
  for (const [c, e] of Object.entries(d.chars)) e.py.forEach((p, i) => add(c, p, i ? 0 : 0.5));
  PYIDX = idx;
  return idx;
}
const TONE_NAME = ['', 'thanh 1', 'thanh 2', 'thanh 3', 'thanh 4'];
function mark(base, tone) {
  if (!tone) return base.replace('v', 'ü');
  const M = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', v: 'ǖǘǚǜ' };
  const pos = /a|e/.test(base) ? base.search(/a|e/) : base.includes('ou') ? base.indexOf('o') : (() => { let p = -1; for (let i = 0; i < base.length; i++) if ('aeiouv'.includes(base[i])) p = i; return p; })();
  if (pos < 0) return base;
  return (base.slice(0, pos) + M[base[pos]][tone - 1] + base.slice(pos + 1)).replace('v', 'ü');
}
function checkPinyin(text) {
  if (/[\u4e00-\u9fff]/.test(text)) return [];
  const notes = [];
  const syls = [], invalid = [];
  let valid = 0;
  // Dấu câu ngắt câu; khoảng trắng thì không (người dùng hay gõ "ni hao" tách rời)
  for (const sentence of text.split(/[,.?!;，。？！；…]+/)) {
    const chunks = sentence.split(/[^A-Za-zÀ-ɏǖǘǚǜü0-9:]+/).filter(x => /[a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]/.test(x));
    for (const c of chunks) {
      // Bỏ qua từ viết hoa không dấu (tên riêng, tiếng Anh)
      if (/^[A-Z]/.test(c) && !/[1-5āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(c)) { syls.push(null); continue; }
      for (const p of splitChunk(c)) {
        if (p.invalid) { invalid.push(p.raw); syls.push(null); }
        else { valid++; syls.push(p); }
      }
    }
    syls.push(null);
  }
  // Phần lớn không phải pinyin (tiếng Việt, tiếng Anh) thì không báo lỗi chính tả
  if (invalid.length && valid >= invalid.length * 2) invalid.forEach(x => notes.push(`"${x}" không phải âm tiết pinyin hợp lệ`));
  // So thanh điệu với từ điển: ghép các âm tiết liên tiếp thành từ dài nhất có trong sách
  const idx = pyIndex();
  for (let i = 0; i < syls.length;) {
    if (!syls[i]) { i++; continue; }
    const fits = (cands, seg) => cands.some(c => seg.every((s, k) => {
      const want = c.tones[k];
      if (!s.tone || !want || s.tone === want) return true;
      return (c.zh[k] === '不' && s.tone === 2) || (c.zh[k] === '一' && (s.tone === 2 || s.tone === 4));
    }));
    let found = null, len = 0, firstFound = null, firstLen = 0;
    for (let L = 4; L >= 1; L--) {
      const seg = syls.slice(i, i + L);
      if (seg.length < L || seg.some(x => !x)) continue;
      const e = idx.get(seg.map(x => x.base).join(' '));
      if (!e) continue;
      if (!firstFound) { firstFound = e; firstLen = L; }
      // Từ nhiều âm tiết có trong bài học mà sai thanh: báo lỗi luôn, không tách thành chữ đơn
      if (L > 1 && e[0].pri >= 3 && !fits(e, seg)) break;
      // Chữ đơn chỉ tính cách đọc chính (tránh coi "hào" của 好 là đúng trong 你好)
      if (fits(L > 1 ? e : e.filter(c => c.pri > 0), seg)) { found = e; len = L; break; }
    }
    if (!found && !firstFound) { i++; continue; }
    if (!found) {
      // Không cách đọc nào khớp thanh: báo lỗi theo từ dài nhất tìm được
      const seg = syls.slice(i, i + firstLen), c = firstFound[0];
      seg.forEach((s, k) => {
        const want = c.tones[k];
        if (s.tone && want && s.tone !== want) notes.push(`"${mark(s.base, s.tone)}" sai thanh: trong "${c.zh}" phải đọc ${mark(s.base, want)} (${TONE_NAME[want]}), người dùng gõ ${TONE_NAME[s.tone]}`);
      });
      len = firstLen;
    }
    i += len;
  }
  return [...new Set(notes)].slice(0, 6);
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

function userContent(text) {
  const notes = checkPinyin(text);
  const hint = notes.length
    ? `\n\n[Hệ thống tự kiểm tra pinyin của tin nhắn này: ${notes.join('; ')}. Nếu đúng với ý người dùng, hãy góp ý các lỗi này trong correction.]`
    : '';
  return `${text}${hint}\n\n(Nhớ: understood chỉ dịch tin nhắn MỚI NHẤT này; chỉ trả về JSON đúng định dạng.)`;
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
    { role: 'user', content: userContent(text) },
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
        model: { name: m.name, score: m.score, provider: (PROVIDERS[m.provider] || { label: m.provider }).label, ms },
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
