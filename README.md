# Sổ tay Hán ngữ 1

Trang tra cứu bài khóa, từ mới, hội thoại mở rộng và ngữ pháp của 15 bài Giáo trình Hán ngữ 1 (quyển thượng), kèm chatbot 小林 luyện nói bằng pinyin.

Trang web: https://quaocuaso.cv (tự deploy từ nhánh main qua Vercel).

## Chatbot 小林

- Code: `api/chat.js` (Vercel Function). Giao diện nằm trong `index.html`.
- Gọi lần lượt top 9 model miễn phí (theo github.com/mvalentsev/awesome-free-ai-coding); model nào lỗi hoặc hết lượt thì chuyển sang model kế. Thiếu key của nhà cung cấp nào thì bỏ qua nhà cung cấp đó.
- Giới hạn 5 tin/giây cho mỗi người dùng.
- Lịch sử 20 tin gần nhất và hồ sơ người dùng lưu trong trình duyệt (localStorage).

### API key (Vercel → Settings → Environment Variables)

| Biến | Nhà cung cấp | Model dùng |
|---|---|---|
| `AIHUBMIX_API_KEY` | aihubmix.com | glm-5.4, mimo-v2.6-pro, glm-5.3-flash, mimo-v2.6-flash |
| `TOKEN_HARBOR_API_KEY` | tokenharbor.ai | deepseek-v4.1-flash, mimo-v2.6-flash (phải bật route :free trong dashboard) |
| `NVIDIA_API_KEY` | build.nvidia.com | minimax-m3.1-flash, glm-5.3-flash, nemotron-3.5-super-vl |
| `DASHSCOPE_API_KEY` | Alibaba Cloud Model Studio (Singapore) | qwen3.8-flash, deepseek-v4-pro (bật "Free Quota Only" cho từng model) |
| `OPENROUTER_API_KEY` | openrouter.ai | nemotron-3.5-super-vl:free |

Có thể đổi chuỗi model bằng biến `CHAT_CHAIN` (JSON, cùng dạng `DEFAULT_CHAIN` trong `api/chat.js`).

## File

- `index.html`: trang web
- `data.js` / `data.json`: bài khóa, từ vựng, thông tin chữ, ngữ pháp
- `strokes.js` / `strokes.json`: dữ liệu nét chữ (Make Me a Hanzi)
