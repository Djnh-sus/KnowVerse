# KnowVerse

KnowVerse là nền tảng học tập và chia sẻ học liệu bậc THPT (Khối 10, 11, 12) cho các môn Toán, Lý, Hóa, Sinh, Tin cùng các môn riêng do từng trường mở thêm. Học sinh có thể đọc lý thuyết, xem tài liệu tóm tắt hoặc trang HTML tương tác, làm bài tự luyện và đóng góp học liệu. Giáo viên và người quản lý kiểm duyệt bài đóng góp theo phạm vi Cộng đồng, Trường hoặc Lớp trước khi hiển thị công khai.

Bản chạy thử trực tuyến: https://knowverse-rho.vercel.app/

## Hai chế độ hiển thị

Sau khi đăng nhập, hệ thống hỏi người dùng chọn một trong hai giao diện rồi ghi nhớ trong phiên làm việc đó. Bạn có thể chuyển đổi qua lại trong mục Cài đặt mà không cần đăng nhập lại.

- Không gian 3D (Hố đen) dựng bằng WebGL2 và Canvas 2D. Tâm hố đen dùng để chọn khối lớp (hoặc hiện tên lớp khi chuyển sang phạm vi Lớp), xung quanh là các cụm môn học quay theo quỹ đạo elip. Người dùng có thể kéo di chuyển, thu phóng và dùng bảng tìm nhanh môn học ở góc trái trên.
- Giao diện Nhẹ (2D) dùng bố cục thẻ phẳng, tải riêng CSS và JavaScript gọn hơn và không khởi tạo WebGL để chạy ổn trên máy cấu hình thấp. Trong mục Cài đặt có tùy chọn mức chuyển động Đầy đủ hoặc Nhanh.

Tài nguyên của hai chế độ được `js/portal.js` nạp theo lựa chọn nên Giao diện Nhẹ không phải tải mã nguồn 3D.

## Các tính năng đã hoạt động

- Xác thực qua Supabase Auth bằng Google OAuth (PKCE) hoặc Email và mật khẩu. Tài khoản đăng nhập lần đầu bằng Google cần đặt tên hiển thị, mật khẩu và chọn hướng tham gia Cộng đồng hoặc Trường học. Hệ thống gửi email xác nhận đăng ký, đặt lại mật khẩu và duyệt bài bằng tiếng Việt qua SMTP (xem `supabase/AUTH_SETUP.md`).
- Bộ chọn phạm vi Chung, Trường và Lớp đồng bộ hai chiều giữa 3D và Giao diện Nhẹ qua `localStorage`, hỗ trợ chọn nhiều trường hoặc nhiều lớp ngay trong menu thả xuống. Khi chuyển sang phạm vi Lớp, phần chọn khối tạm tắt, hiển thị tên lớp và mở thêm tab nguồn Giáo viên trong từng phân hệ.
- Bảng chi tiết 3 phân hệ (Lý thuyết, Tự luyện, Tóm tắt và công thức) lấy trực tiếp bài đăng đã duyệt từ Supabase theo đúng khối, môn và phạm vi. Mục Tự luyện đặt sẵn hai nút thao tác nhanh Ngân hàng đề và Ôn câu sai ở hàng tiêu đề.
- Trang đọc bài (`/bai/<id>`) và trang làm đề (`/de/<id>`) mở toàn màn hình theo nền màu của môn học, hỗ trợ truy cập trực tiếp bằng đường dẫn và quay lại bằng nút Back của trình duyệt. Bài viết hỗ trợ mục lục tự động, hình ảnh và công thức KaTeX. Các trang HTML tương tác (`artifact`) chạy trong iframe cô lập `sandbox="allow-scripts"`, phủ màn chờ đen cho tới khi nội dung tải xong để tránh nháy màn hình và có nút ẩn/hiện thanh công cụ.
- Trình soạn thảo hai chiều giữa chế độ trực quan (TipTap), Markdown và xem trước, cho phép đăng bài gắn theo bài học cụ thể hoặc chung của môn. Hỗ trợ nhập từ `.md`, `.txt`, `.html`, `.docx` (giữ nguyên cấu trúc bảng), `.json` hoặc dán văn bản trực tiếp, kèm bước chuyển đổi bằng Gemini ở phía máy chủ (`/api/convert`) và bộ quét lỗi dữ liệu trước khi gửi duyệt.
- Hệ thống tự luyện gồm 3 dạng câu hỏi (trắc nghiệm nhiều lựa chọn, đúng/sai, trả lời ngắn), cho phép làm theo bộ đề riêng hoặc trộn ngẫu nhiên từ ngân hàng câu hỏi của môn, chọn thời gian làm bài, lưu lịch sử và tổng hợp câu sai để ôn lại.
- Tương tác và chia sẻ: chấm 1 đến 5 sao, lưu mục yêu thích, báo lỗi bài viết hoặc câu hỏi, chia sẻ bài không công khai bằng mã 8 ký tự (`?code=`) hoặc giữ ở chế độ chỉ mình tôi.
- Phân quyền và quản lý 5 cấp (Admin Web, Quản lý trường, Quản lý môn của trường, Giáo viên chủ nhiệm và Giáo viên bộ môn của lớp) dùng chung khung quản lý 2 cột trên máy tính và menu gọn trên điện thoại. Hỗ trợ duyệt bài trực tiếp trên web hoặc qua liên kết trong email (`/api/send-mail`, `/api/email-review`).
- Cài đặt như ứng dụng web (PWA) thông qua `manifest.webmanifest`, `sw.js` và nút Cài app trong menu tài khoản.

## Dự kiến làm tiếp

- Bộ lọc bài đăng theo từng bài học ngay trong bảng danh sách của môn.
- Khung mẫu prompt để người dùng tự sao chép sang các công cụ AI bên ngoài.
- Phần phân tích kết quả tự luyện và gợi ý ôn tập cá nhân hóa.

## Công nghệ

| Thành phần | Công cụ sử dụng |
|---|---|
| Giao diện và đồ họa | HTML5, CSS3, Vanilla JavaScript, WebGL2 (GLSL), Canvas 2D |
| Chuyển động và cuộn trang | GSAP (`gsap.min.js`, `CustomEase`, `Draggable`, `InertiaPlugin`, `ScrollTrigger`), Lenis |
| Soạn thảo và hiển thị học liệu | TipTap, KaTeX, mammoth (đọc `.docx`) |
| Backend, xác thực và email | Supabase (`@supabase/supabase-js`: Auth, PostgreSQL RLS, Storage, Edge Functions), Nodemailer (SMTP) |
| Chuyển đổi tài liệu phía máy chủ | Vercel Serverless Functions, Gemini API |
| Đóng gói và triển khai | Vite 6, Vercel, PWA (`manifest.webmanifest`, Service Worker) |

Thư mục `js/`, `styles/` và `vendor/` giữ dạng classic script và được `vite.config.js` chép nguyên vào `dist/` khi build. Toàn bộ phần ứng dụng kết nối Supabase nằm trong `src/` dưới dạng ES module.

## Chạy thử trên máy

Yêu cầu máy đã cài Node.js (khuyến nghị bản LTS).

1. Cài các gói phụ thuộc:

```bash
npm install
```

2. Sao chép `.env.example` thành `.env.local` rồi điền thông số dự án Supabase (và các khóa phía máy chủ nếu chạy serverless API trên Vercel):

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable-key>

# Chỉ dùng phía máy chủ Vercel, không thêm tiền tố VITE_
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_PUBLISHABLE_KEY=<publishable-key>
SUPABASE_SERVICE_ROLE_KEY=

GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.8-flash

SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
SITE_URL=https://knowverse-rho.vercel.app
MAIL_CRON_SECRET=
```

3. Khởi chạy máy chủ phát triển hoặc build bản phát hành:

```bash
npm run dev
npm run build
npm run preview
```

4. Kiểm tra nhanh bộ render tài liệu chống XSS:

```bash
node scripts/test-doc-xss.mjs
```

Khi chỉ muốn xem nhanh phần khung giao diện mẫu không qua đăng nhập Supabase, bạn có thể mở trực tiếp `index.html` bằng trình duyệt. Để dùng đăng nhập thật, xác nhận email và dữ liệu từ Supabase, hãy chạy qua `npm run dev`.

## Cấu trúc thư mục

```text
KnowVerse/
├── index.html          Khung HTML hợp nhất cho đăng nhập, chế độ 3D, Giao diện Nhẹ và PWA
├── package.json        Khai báo thư viện và lệnh npm
├── vite.config.js      Cấu hình build Vite và chép nguyên js/, styles/, vendor/ sang dist/
├── vercel.json         Rewrite đường dẫn /bai/:id, /de/:id và cấu hình cache cho PWA
├── .env.example        Mẫu biến môi trường cần khai báo vào .env.local
├── public/             Tài nguyên tĩnh PWA (manifest.webmanifest, sw.js, favicon.png, icons/)
├── api/                Vercel Serverless Functions (convert, send-mail, email-review, delete-account)
├── scripts/            Bộ kiểm thử tự động (test-doc-xss.mjs)
├── src/
│   ├── main.js         Xác thực Supabase (Google OAuth, Email/mật khẩu, hồ sơ profiles)
│   ├── app/            Phiên đăng nhập, phạm vi, cầu nối dữ liệu môn, định tuyến /bai và /de, nền môn học
│   ├── ui/             Khung modal/trang toàn màn hình, thanh quản lý 2 cột, custom select và style dùng chung
│   └── features/       Các phân hệ: đọc bài, tự luyện, soạn thảo, tải file, duyệt bài, cá nhân, cài đặt, quản lý 5 cấp, PWA
├── js/
│   ├── portal.js       Điều phối đăng nhập, chọn/đổi chế độ 3D và Nhẹ, hồ sơ, cài đặt
│   ├── subjects-data.js Dữ liệu khối, môn, bảng màu 2 tông và bộ hook cập nhật môn động
│   ├── app.js          Điều phối trạng thái ở chế độ Không gian 3D
│   ├── engine/         Lõi 3D WebGL2 và Canvas 2D (sky, accretion, lens, blackhole)
│   ├── ui/             Các lớp UI bám tọa độ 3D (hubs, grade-core, subject-finder, subject-system, panel, detail-modal)
│   └── lite/           Toàn bộ logic, màu chủ đề và icon của Giao diện Nhẹ 2D
├── styles/             Stylesheet tách riêng cho nền chung, portal, 3D và Giao diện Nhẹ
├── vendor/             Các thư viện chuyển động đóng gói sẵn (GSAP, Lenis)
└── supabase/           Lược đồ dữ liệu (schema.sql, seed.sql, MIGRATIONS.md, migrations/), Edge Functions và hướng dẫn email
```
