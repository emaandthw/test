# Discord Reader

Trang web đọc tin nhắn Discord, dùng Node.js 22 trở lên và không cần cài thư viện. Có thể chạy trên điện thoại, host Node.js hoặc VPS.

## Mở trang web

```bash
cd /root/projects/discord-reader
npm start
```

Mở **http://127.0.0.1:3210** trên trình duyệt của điện thoại. Có thể đổi cổng bằng `PORT=3211 npm start`.

1. Bấm **Kết nối tài khoản**, nhập token tài khoản của chính bạn rồi bấm **Kết nối**.
2. Chọn biểu tượng server ở cột bên trái. Trên điện thoại, bấm **☰** để chọn kênh khác.
3. Bấm **Tải tin cũ hơn** để đọc lịch sử, **↻** để lấy tin mới nhất. Có thể bật **Tự tải mỗi 15 giây**; ứng dụng tạm dừng tự tải khi trang nằm trong nền.
4. Bấm biểu tượng tài khoản ở cuối cột bên trái, chọn **Ngắt kết nối tài khoản** để xóa phiên trên máy chủ.

Nút **Xem thử giao diện** dùng dữ liệu mẫu, không cần token và không gọi Discord.

## Đưa lên Render

1. Tạo repository trên GitHub rồi upload nội dung thư mục `discord-reader` vào gốc repository. `package.json`, `server.mjs` và thư mục `public` phải nằm ngay ở gốc repository.
2. Trên [Render Dashboard](https://dashboard.render.com), chọn **New → Web Service**, kết nối repository vừa tạo.
3. Chọn runtime **Node**, điền:

   | Mục | Giá trị |
   | --- | --- |
   | Build Command | `npm install --omit=dev` |
   | Start Command | `npm start` |
   | Biến môi trường `NODE_VERSION` | `24` |
   | Biến môi trường `HOST` | `0.0.0.0` |
   | Health Check Path | `/health` |

4. Chọn gói chạy phù hợp rồi deploy. Mở URL HTTPS do Render cấp, ví dụ `https://discord-reader-abc.onrender.com`. Ứng dụng tự lấy địa chỉ này từ biến `RENDER_EXTERNAL_URL` của Render; không cần điền `PORT` hoặc Discord token trong dashboard.
5. Nhập token trực tiếp trong trang web sau khi deploy xong.

Nếu gắn tên miền riêng, thêm `PUBLIC_ORIGIN=https://ten-mien-cua-ban` trong Environment rồi deploy lại. Giá trị phải đúng tên miền dùng để mở trang, không có đường dẫn phía sau. Ứng dụng chỉ chấp nhận một origin tại một thời điểm.

File `render.yaml` đã có sẵn để dùng với Render Blueprints nếu bạn chọn cách triển khai đó.

## Host Node.js khác hoặc VPS

Host cần chạy tiến trình Node.js liên tục. Các dịch vụ chỉ phục vụ HTML/CSS/JS như GitHub Pages không chạy được phần API của bản này.

Các biến môi trường:

| Biến | Ý nghĩa |
| --- | --- |
| `PUBLIC_ORIGIN` | URL HTTPS chính xác của web, ví dụ `https://reader.example.com` |
| `HOST` | Mặc định `127.0.0.1`; dùng `0.0.0.0` nếu nền tảng/container yêu cầu mở cổng |
| `PORT` | Mặc định `3210`; ưu tiên giá trị do nền tảng cung cấp |

Trên VPS có Node.js, có thể đặt web sau Caddy hoặc Nginx. Ví dụ chạy ứng dụng trên cổng nội bộ:

```bash
PUBLIC_ORIGIN=https://reader.example.com HOST=127.0.0.1 PORT=3210 npm start
```

Ví dụ Caddyfile khi DNS `reader.example.com` đã trỏ về VPS:

```caddyfile
reader.example.com {
    reverse_proxy 127.0.0.1:3210
}
```

Caddy tiếp nhận HTTPS và chuyển tiếp đến ứng dụng. Với Nginx, giữ nguyên header `Host` bằng `proxy_set_header Host $http_host;`. Ứng dụng xác định origin bằng cấu hình `PUBLIC_ORIGIN`, không dựa vào `X-Forwarded-*`. Dùng dịch vụ systemd hoặc trình quản lý tiến trình của host để giữ Node.js chạy sau khi đóng SSH.

### Chạy bằng Docker trên VPS

```bash
docker build -t discord-reader .
docker run -d --name discord-reader --restart unless-stopped \
  -p 127.0.0.1:3210:3210 \
  -e PUBLIC_ORIGIN=https://reader.example.com \
  discord-reader
```

Sau đó dùng Caddy/Nginx để phục vụ HTTPS như ví dụ trên. `Dockerfile` không cài thư viện vì ứng dụng không có dependencies.

Phiên và token nằm trong RAM của một tiến trình. Chạy một instance; khi host khởi động lại hoặc deploy lại, người dùng cần nhập token lại.

## Những gì trang này hỗ trợ

- Danh sách server, các kênh văn bản và kênh thông báo.
- 50 tin gần nhất mỗi lần tải, tải tiếp lịch sử bằng phân trang.
- Nội dung, người gửi, thời gian, ảnh, tệp đính kèm và trích dẫn trả lời.
- Sao chép nội dung/ID, mở tin gốc trong Discord, giao diện sáng/tối.
- Tìm kiếm trong tin nhắn đã tải; đây không phải tìm kiếm toàn bộ lịch sử Discord.

Ứng dụng chỉ gửi các yêu cầu GET đến API Discord để đọc dữ liệu. Nó không gửi tin, tham gia server hay đánh dấu kênh là đã đọc. Các kênh mà tài khoản không có quyền đọc sẽ báo lỗi từ Discord. Chưa hỗ trợ tin nhắn riêng, diễn đàn, thread, kênh thoại hoặc đầy đủ các định dạng Markdown của Discord.

## Token và phiên sử dụng

Token được gửi từ trình duyệt đến máy chủ chạy web, rồi được dùng trong header xác thực khi gọi `https://discord.com/api/v10`. Khi dùng hosting, token nằm trong RAM của host đó. Không lưu token vào tệp, log, URL hay bộ nhớ lưu trữ của trình duyệt. Trình duyệt chỉ nhận cookie phiên ngẫu nhiên với `HttpOnly` và `SameSite=Strict`; khi cấu hình HTTPS, cookie có thêm `Secure`.

Phiên hết hạn sau 8 giờ hoặc 2 giờ không dùng. Token được gỡ khỏi kho phiên khi ngắt kết nối, khi Discord trả lỗi xác thực hoặc ở lần xử lý yêu cầu tiếp theo sau khi hết hạn. Dừng tiến trình sẽ xóa toàn bộ phiên. Tùy chọn tự tải sẽ duy trì hoạt động của phiên trong giới hạn 8 giờ.

Mặc định máy chủ chỉ lắng nghe trên `127.0.0.1`. Khi đưa lên host, phải cấu hình địa chỉ HTTPS của web qua `PUBLIC_ORIGIN` (hoặc dùng URL có sẵn của Render). Máy chủ kiểm tra Host/Origin và không cung cấp CORS. Trình duyệt tải ảnh trực tiếp từ CDN Discord.

Discord không hỗ trợ chính thức việc tự động hóa bằng token tài khoản cá nhân và có thể khóa tài khoản. Tính năng kết nối thật phụ thuộc vào API Discord; nếu Discord từ chối yêu cầu, ứng dụng sẽ hiển thị lỗi và không cố vượt qua hạn chế đó.

## Kiểm tra

```bash
npm test
```

Các kiểm tra dùng API Discord giả lập, không cần token thật và không gửi yêu cầu đến Discord.
