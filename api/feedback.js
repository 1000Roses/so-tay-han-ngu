// Nhận góp ý từ trang web và lưu vào bảng feedback trên Supabase.
// Chống spam: tối đa 5 góp ý mỗi giờ cho mỗi IP hoặc mỗi người dùng, ô bẫy bot, kiểm tra dữ liệu.
import { sb, hasSupabase, clientIp, q } from './_supabase.js';

const CATEGORIES = ['de_xuat', 'bao_loi', 'noi_dung_sai', 'khac'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const LIMIT_PER_HOUR = 5;

export default async function handler(req, res) {
  if (req.method === 'GET') return res.status(200).json({ ready: hasSupabase() });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!hasSupabase()) return res.status(503).json({ error: 'Chức năng góp ý chưa được cấu hình.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  // Ô bẫy bot: người thật không nhìn thấy nên không điền. Bot điền thì giả vờ thành công.
  if (body.website) return res.status(200).json({ ok: true });

  const email = String(body.email || '').trim().slice(0, 254);
  const content = String(body.content || '').trim();
  const category = CATEGORIES.includes(body.category) ? body.category : 'de_xuat';
  const page = String(body.page || '').slice(0, 200) || null;
  const userId = String(body.user_id || body.uid || '').slice(0, 64) || null;
  const ip = clientIp(req);
  const userAgent = String(req.headers['user-agent'] || '').slice(0, 300) || null;

  if (!EMAIL.test(email)) return res.status(400).json({ error: 'Email chưa đúng định dạng.', field: 'email' });
  if (content.length < 10) return res.status(400).json({ error: 'Nội dung góp ý cần ít nhất 10 ký tự.', field: 'content' });
  if (content.length > 2000) return res.status(400).json({ error: 'Nội dung góp ý tối đa 2.000 ký tự.', field: 'content' });

  try {
    // Đếm góp ý trong 1 giờ qua của cùng IP hoặc cùng người dùng
    const since = new Date(Date.now() - 3600_000).toISOString();
    const who = [ip && `ip.eq.${q(ip)}`, userId && `user_id.eq.${q(userId)}`].filter(Boolean).join(',');
    if (who) {
      const recent = await sb(`feedback?select=id&created_at=gt.${encodeURIComponent(since)}&or=${encodeURIComponent(`(${who})`)}&limit=${LIMIT_PER_HOUR}`);
      if ((recent || []).length >= LIMIT_PER_HOUR) {
        return res.status(429).json({ error: `Bạn đã gửi ${LIMIT_PER_HOUR} góp ý trong 1 giờ qua. Vui lòng thử lại sau nhé.` });
      }
    }
    await sb('feedback', {
      method: 'POST', prefer: 'return=minimal',
      body: { email, content, category, page, user_agent: userAgent, user_id: userId, ip },
    });
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('Lỗi lưu góp ý:', e.message);
    return res.status(500).json({ error: 'Chưa gửi được góp ý. Bạn thử lại sau ít phút nhé.' });
  }
}
