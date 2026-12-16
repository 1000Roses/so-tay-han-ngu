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
npx vercel env add AIHUBMIX_API_KEY production
```

| Biến | Nhà cung cấp | Model dùng (theo thứ tự trong chuỗi) |
|---|---|---|
| `AIHUBMIX_API_KEY` | aihubmix.com | glm-latest-free, muse-ember-1.1-free; dự phòng: coding-glm-5.4-free, mimo, glm-5.3-flash |
| `TOKEN_HARBOR_API_KEY` | tokenharbor.ai | deepseek-v4.1-flash:free, muse-ember-1.1:free (phải bật route :free trong dashboard) |
| `OPENROUTER_API_KEY` | openrouter.ai | meta/muse-ember-1.1:free, nemotron-3.5-super-vl:free |
| `NVIDIA_API_KEY` | build.nvidia.com | (tùy chọn) minimax-m3.1-flash, glm-5.3-flash |
| `DASHSCOPE_API_KEY` | Alibaba Model Studio | (tùy chọn) qwen3.8-flash, deepseek-v4-pro |

Có thể đổi chuỗi model bằng biến `CHAT_CHAIN` (JSON, cùng dạng `DEFAULT_CHAIN` trong `api/chat.js`).

## File

- `index.html`: trang web
- `data.js` / `data.json`: bài khóa, từ vựng, thông tin chữ, ngữ pháp
- `strokes.js` / `strokes.json`: dữ liệu nét chữ (Make Me a Hanzi)
