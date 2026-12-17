# Sổ tay Hán ngữ 1

Trang tra cứu bài khóa, từ mới, hội thoại mở rộng và ngữ pháp của 15 bài Giáo trình Hán ngữ 1 (quyển thượng), kèm chatbot 小林 luyện nói bằng pinyin.

Trang web: https://quaocuaso.cv (tự deploy từ nhánh main qua Vercel).

## Chatbot 小林

- Code: `api/chat.js` (Vercel Function). Giao diện nằm trong `index.html`.
- Gọi lần lượt các model miễn phí, xếp theo chất lượng (Artificial Analysis Intelligence Index v5.0.2); model vừa lỗi hoặc hết lượt thì tạm bỏ qua. Thiếu key của nhà cung cấp nào thì bỏ qua nhà cung cấp đó.
- Giới hạn 5 tin/giây cho mỗi người dùng.
- Lịch sử 20 tin gần nhất và hồ sơ người dùng lưu trong trình duyệt (localStorage).

### API key

Thêm ở **Project** so-tay-han-ngu → Settings → Environment Variables (gói Hobby dùng được), hoặc bằng CLI:

```bash
npx vercel link        # chọn project so-tay-han-ngu
```

| Biến | Nhà cung cấp | Model dùng (theo thứ tự trong chuỗi) |
|---|---|---|
| `TOKEN_HARBOR_API_KEY` | tokenharbor.ai | deepseek-v4.1-flash:free, muse-ember-1.1:free (phải bật route :free trong dashboard) |
| `OPENROUTER_API_KEY` | openrouter.ai | meta/muse-ember-1.1:free, nemotron-3.5-super-vl:free |
| `GEMINI_API_KEY` | aistudio.google.com/app/apikey (không gắn thẻ thanh toán) | gemini-4-hydrogen, gemini-3.8-flash (free tier, lượt/ngày ít) |
| `GROQ_API_KEY` | console.groq.com/keys | qwen3.8-27b, gpt-oss-120b |
| `ZAI_API_KEY` | z.ai (mục API Keys) | glm-4.7-flash, glm-4.5-flash |

Có thể đổi chuỗi model bằng biến `CHAT_CHAIN` (JSON, cùng dạng `DEFAULT_CHAIN` trong `api/chat.js`).

## Supabase (project Han-Ngu)

| Bảng | Dùng để |
|---|---|
| `llm_providers` | Nhà cung cấp: base_url, tên biến chứa API key trên Vercel, bật/tắt |
| `llm_models` | Chuỗi model: `priority` nhỏ gọi trước, `enabled` bật/tắt, `params` (JSON) tùy chỉnh temperature, max_tokens, `{"reasoning": false}` để tắt giảm suy luận. Chatbot nạp lại sau khoảng 1 phút |
| `llm_logs` | Mỗi lần gọi model: trạng thái, thời gian phản hồi, token vào/ra, IP, user_id, tin nhắn, câu trả lời |
| `llm_stats` (view) | Thống kê theo ngày, nhà cung cấp, model: số lượt, tỷ lệ thành công, thời gian trung bình và p90, token |
| `feedback` | Góp ý từ trang: email, loại, nội dung, trang đang xem, `status` (moi / da_xem / da_xu_ly) |

Tất cả bảng bật Row Level Security, không có policy công khai: chỉ server (Vercel) đọc ghi được bằng secret key.
Biến môi trường cần thêm trên Vercel: `SUPABASE_SERVICE_ROLE_KEY` (hoặc `SUPABASE_SECRET_KEY`); `SUPABASE_URL` mặc định là https://ytvbxdgeixmjzysbsawc.supabase.co.
Nếu Supabase lỗi, chatbot dùng chuỗi model ghi sẵn trong `api/chat.js`.

## Tự cập nhật model miễn phí (GitHub Actions, mỗi giờ)

`scripts/auto-models.mjs` chạy ở phút 17 mỗi giờ (`.github/workflows/auto-models.yml`):

1. Tìm repo GitHub có topic `free-llm-api`, `free-llm`, `free-ai-api`, `free-llm-apis`, `free-ai-models` cập nhật từ lần chạy thành công trước (lần đầu: 3 ngày).
2. Model miễn phí được nhắc trong các repo đó và có thật trong `/models` của nhà cung cấp đã có key → thêm vào `llm_models` (tắt), đo thử, đạt thì tự bật. Nhà cung cấp chưa có key → ghi vào `llm_candidates` để tự đăng ký.
3. Model hết miễn phí (nhà cung cấp báo 404 hết free, `campaign_ended`, 402...) → xoá hẳn. Quá tải tạm thời (429, 503, quá giờ) thì không xoá.
4. Xếp lại `priority` theo thời gian trả lời 24 giờ qua, tính cả thời gian mất khi lỗi. Chậm (trung vị trên 15 giây) hoặc thành công dưới 50% → xuống cuối. Chỉ bật tối đa 10 model.

Muốn giữ nguyên một model (không bị tool xoá, tắt hay đổi thứ tự): đặt `locked = true`. Model bạn tắt tay (`source = manual`, `enabled = false`) tool không bật lại.

Xem kết quả: bảng `auto_runs` (mỗi lượt chạy), `llm_changes` (tool đã thêm/xoá/bật/tắt/đổi thứ tự gì), `llm_candidates`, view `llm_stats` (cột `nguon`: `thu_tu_dong` là lượt đo của tool).

Secrets cần trong GitHub (Settings → Secrets and variables → Actions, hoặc `gh secret set TEN`):
`SUPABASE_SECRET_KEY`, `GROQ_API_KEY`, `ZAI_API_KEY`, `GEMINI_API_KEY`, `TOKEN_HARBOR_API_KEY`, `OPENROUTER_API_KEY`.
Chạy tay: tab Actions → "Tự cập nhật model miễn phí" → Run workflow (có tuỳ chọn chạy thử không ghi).

## File

- `index.html`: trang web
- `data.js` / `data.json`: bài khóa, từ vựng, thông tin chữ, ngữ pháp
- `strokes.js` / `strokes.json`: dữ liệu nét chữ (Make Me a Hanzi)
