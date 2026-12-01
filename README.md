# 🎵 TikTok LIVE Song Request Studio

Bot nhận yêu cầu bài hát trực tiếp từ bình luận & quà tặng trên **TikTok LIVE**, tích hợp **trình phát YouTube miễn phí** (không cần Spotify Premium), hỗ trợ **Spotify Premium**, **Ưu tiên quà tặng VIP**, **Vote Skip**, **Bộ lọc Blacklist**, và **Overlay Liquid Glass** chuẩn cho **OBS Studio** & **TikTok LIVE Studio**.

---

## ✨ Tính năng nổi bật

- ▶ **2 chế độ phát nhạc linh hoạt**:
  - **YouTube Web Player (Mặc định — Miễn phí 100%)**: Tìm & phát nhạc trực tiếp trên Dashboard, tự động chuyển bài, hỗ trợ dán link YouTube (`youtube.com`, `youtu.be`, `music.youtube.com`) mà **không cần API key hay Spotify Premium**.
  - **Spotify Premium (Tùy chọn)**: Đẩy bài trực tiếp vào hàng chờ Spotify, hỗ trợ tìm theo tên hoặc dán link `open.spotify.com/track/...`.
- 👑 **Ưu tiên tặng quà (VIP Gift Priority)**: Người xem tặng quà đạt mức xu tối thiểu sẽ nhận lượt VIP hoặc tự động đẩy bài hát đang chờ của họ lên đầu hàng chờ kèm huy hiệu `👑 VIP`.
- 🗳️ **Skip & Vote-Skip thông minh**: Chủ kênh & Mod gõ `!skip` để bỏ qua ngay; người xem gõ `!skip` / `!voteskip` để bỏ phiếu (đủ số phiếu tự động qua bài).
- ✨ **Overlay Liquid Glass siêu trong suốt**: 5 theme có sẵn (`liquid`, `glass`, `neon`, `dark`, `light`), hiện ảnh bìa, sóng nhạc động, thanh tiến trình mượt, tên người order, huy hiệu VIP và thông báo popup real-time.
- 🌐 **Hỗ trợ sẵn TikTok LIVE Studio (HTTPS 1 chạm)**: Tích hợp Cloudflare Quick Tunnel ngay trong Dashboard để tạo link `https://...trycloudflare.com/overlay` dán thẳng vào mục **Thêm liên kết** của TikTok LIVE Studio (không bị báo lỗi URL `localhost`).
- 🛡️ **Quản lý đầy đủ trên Dashboard**: Thêm/xóa/đẩy VIP từng bài, chặn từ khóa/ca sĩ/user spam (Blacklist), giới hạn thời lượng bài hát, xem & phát lại lịch sử bài hát.

---

## 🚀 Cài đặt & Chạy nhanh (3 bước)

Yêu cầu: **Node.js 18+**

```bash
git clone https://github.com/TunAnh0711/Tiktok-song-request.git
cd Tiktok-song-request
npm install
npm start
```

> **Trên Windows:** Sau khi clone, bạn cũng có thể nháy đúp trực tiếp file `start.bat` — script sẽ tự cài thư viện, biên dịch và khởi chạy bot!

Lần đầu khởi động, trình duyệt sẽ tự mở trang cài đặt **`http://127.0.0.1:8888/setup`**:
1. Chọn **YouTube Player (Miễn phí)** hoặc **Spotify Premium**.
2. Nhập **TikTok Username** của bạn → bấm **Lưu cài đặt & Khởi động Bot**.
3. Dashboard mở tại **`http://127.0.0.1:8888/`** — sẵn sàng nhận lệnh `!sr <tên bài hát>`!

---

## 📺 Thêm Overlay vào OBS & TikTok LIVE Studio

- **OBS Studio**: Thêm **Browser Source** → dán link từ Dashboard (ví dụ `http://127.0.0.1:8888/overlay?theme=liquid&max=8&width=480&scale=1`).
- **TikTok LIVE Studio**: Trên Dashboard bấm nút **🌐 Bật HTTPS (TikTok LIVE Studio)** → bấm **📋 Copy Link** → vào TikTok LIVE Studio chọn **Thêm nguồn → Liên kết** và dán vào.

### Tùy biến nhanh qua tham số URL Overlay

| Tham số | Giá trị | Mặc định | Mô tả |
| :--- | :--- | :--- | :--- |
| `theme` | `liquid`, `glass`, `neon`, `dark`, `light` | `liquid` | Giao diện overlay |
| `max` | `1` – `25` | `8` | Số bài chờ hiển thị tối đa |
| `width` | `320` – `900` | `480` | Chiều rộng khung (px) |
| `scale` | `0.6` – `2.0` | `1` | Tỷ lệ phóng to / thu nhỏ |
| `title` | Chuỗi bất kỳ | `HÀNG CHỜ BÀI HÁT` | Tiêu đề bảng |
| `hideEmpty` | `1` hoặc `0` | `0` | Tự ẩn overlay khi không có nhạc |
| `demo` | `1` hoặc `0` | `0` | Hiện danh sách bài mẫu để căn khung |

---

## 💬 Lệnh cho người xem trên TikTok LIVE

| Lệnh | Quyền | Chức năng |
| :--- | :--- | :--- |
| `!sr <tên bài hoặc link>` | Mọi người | Thêm bài hát vào hàng chờ (hỗ trợ link YouTube / Spotify) |
| `!skip` / `!voteskip` | Viewer / Mod / Chủ kênh | Chủ kênh & Mod skip ngay; Viewer cộng phiếu vote skip |
| *Tặng quà TikTok* | Mọi người | Tự động đẩy bài đang chờ lên **👑 VIP** (hoặc tặng 1 lượt VIP cho lệnh `!sr` kế tiếp) |

---

## 📂 Cấu trúc dự án

```text
Tiktok-song-request/
├── src/
│   ├── config/          # Đọc .env (Zod) & lưu cấu hình từ web /setup
│   ├── tiktok/          # Kết nối chat + quà tặng TikTok LIVE (tự reconnect)
│   ├── youtube/         # Tìm kiếm YouTube & đọc URL không cần API key
│   ├── spotify/         # OAuth + tìm kiếm + queue + skip cho Spotify Premium
│   ├── commands/        # Parser lệnh & giới hạn cooldown theo user
│   ├── queue/           # Hàng chờ ưu tiên VIP (Gift Priority)
│   ├── store/           # Lưu trữ Blacklist & lịch sử phát (.bot-data.json)
│   ├── server/          # Express + Socket.IO + Cloudflare HTTPS Tunnel
│   └── main.ts          # Điều phối toàn bộ bot
├── public/
│   ├── dashboard.html   # Dashboard điều khiển + YouTube Player tích hợp
│   ├── overlay.html     # Overlay Liquid Glass & 4 theme tùy chọn
│   └── setup.html       # Trình cài đặt 1 trang trên trình duyệt
├── .env.example
├── start.bat
└── package.json
```

---

## 📄 License

MIT
