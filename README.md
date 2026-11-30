# KnowVerse

KnowVerse là nền tảng học tập và chia sẻ học liệu bậc THPT (Khối 10, 11, 12) cho 5 môn Toán, Lý, Hóa, Sinh và Tin. Học sinh có thể tra cứu lý thuyết, làm bài tự luyện và đóng góp tài liệu theo từng môn; giáo viên và người quản lý sẽ kiểm duyệt trước khi bài hiển thị công khai.

Bản chạy thử trực tuyến: https://knowverse-rho.vercel.app/

## Hai chế độ hiển thị

Sau khi đăng nhập, hệ thống hỏi người dùng chọn một trong hai giao diện rồi ghi nhớ cho suốt phiên đó. Khi cần, bạn có thể đổi qua lại trong mục Cài đặt mà không phải đăng nhập lại.

- Không gian 3D (Hố đen) dựng bằng WebGL2 và Canvas 2D. Tâm hố đen dùng để chọn khối lớp (hoặc hiện tên lớp khi chuyển sang phạm vi Lớp), xung quanh là 5 cụm môn học quay theo quỹ đạo elip. Người dùng có thể kéo di chuyển, thu phóng và dùng bảng tìm nhanh môn học ở góc trái trên.
- Giao diện Nhẹ (2D) dùng bố cục thẻ phẳng, tải riêng phần CSS và JavaScript nhẹ hơn và không khởi tạo WebGL để chạy ổn trên máy cấu hình thấp. Trong phần Cài đặt có nút chọn mức chuyển động Đầy đủ hoặc Nhanh.

Tài nguyên của hai chế độ được `js/portal.js` nạp theo lựa chọn nên Giao diện Nhẹ không phải gánh mã nguồn 3D.

## Hiện đã có gì

- Đăng nhập bằng Google OAuth (PKCE) hoặc Email và mật khẩu qua Supabase Auth. Tài khoản đăng nhập lần đầu bằng Google phải chọn tên hiển thị và đặt thêm mật khẩu.
- Gửi email xác nhận đăng ký và đặt lại mật khẩu bằng tiếng Việt qua SMTP (cách thiết lập nằm trong `supabase/AUTH_SETUP.md`).
- Khung giao diện đầy đủ cho cả Không gian 3D và Giao diện Nhẹ trên máy tính lẫn điện thoại, gồm màn hình tổng quan 5 môn, màn hình phân hệ (Lý thuyết, Tự luyện, Tóm tắt và công thức), bảng danh sách chi tiết, hồ sơ tài khoản và cài đặt.
- Bộ chọn phạm vi xem theo Chung, Trường và Lớp trên cả hai giao diện, tự đồng bộ giữa 3D và Giao diện Nhẹ qua `localStorage`. Khi chọn phạm vi Lớp, chọn khối sẽ tạm tắt và hiển thị tên lớp. Phần này hiện dùng dữ liệu mẫu để kiểm thử giao diện trước khi nối bảng dữ liệu mới.
- Cơ sở dữ liệu lõi trên Supabase đã tạo 15 bảng, phân quyền RLS và khởi tạo sẵn 5 môn cho 3 khối (chi tiết lịch sử áp dụng nằm trong `supabase/MIGRATIONS.md`).

## Đang phát triển

Các phần dưới đây đã có thiết kế dữ liệu hoặc điểm chờ trong giao diện và đang được triển khai tiếp:

- Đổ danh sách bài học và bài đóng góp thật từ Supabase lên giao diện theo đúng khối và phạm vi đang chọn.
- Trang đọc bài có mục lục tự động, hỗ trợ hình ảnh và công thức Toán, Lý (phân số, căn, tích phân, mũ và chỉ số dưới).
- Trình soạn thảo kết hợp giữa soạn trực quan và Markdown để người dùng tự chỉnh bài trước khi gửi duyệt; hỗ trợ nhập từ `.md`, `.json`, `.docx`, `.html` hoặc dán văn bản (bỏ `.txt` và `.pdf`), kèm bộ quét lỗi dữ liệu và bước chuyển đổi sang `.json` bằng khung prompt thủ công hoặc Gemini phía máy chủ.
- Hệ thống tự luyện cho phép chọn một bộ đề cụ thể hoặc trộn ngẫu nhiên từ ngân hàng câu hỏi của bài, lưu lịch sử làm bài và tổng hợp câu sai để ôn lại.
- Mở rộng cơ sở dữ liệu và trang quản lý cho mô hình Trường, Lớp, giáo viên quản lý trường, người quản lý môn và giáo viên lớp; bổ sung mục Bài tập lớp, duyệt bài trên web hoặc qua liên kết trong email, chấm điểm 1 đến 5 sao cho bản đóng góp và mục phản hồi trong Cài đặt.

## Công nghệ

| Phần | Sử dụng |
|---|---|
| Giao diện và đồ họa | HTML5, CSS3, Vanilla JavaScript, WebGL2 (GLSL), Canvas 2D |
| Chuyển động và cuộn trang | GSAP (`gsap.min.js`, `CustomEase`, `Draggable`, `InertiaPlugin`, `ScrollTrigger`), Lenis |
| Backend và xác thực | Supabase (`@supabase/supabase-js`: Auth, PostgreSQL RLS, Storage) |
| Đóng gói và triển khai | Vite, Vercel |

Thư mục `js/`, `styles/` và `vendor/` giữ dạng classic script và được `vite.config.js` chép nguyên vào `dist/` khi build. Phần kết nối Supabase nằm ở `src/main.js` dưới dạng ES module.

## Chạy thử trên máy

Yêu cầu máy đã cài Node.js (khuyến nghị bản LTS).

1. Cài các gói phụ thuộc:

```bash
npm install
```

2. Sao chép `.env.example` thành `.env.local` rồi điền khóa của dự án Supabase:

```env
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<publishable-key>

# Chỉ dùng phía máy chủ (Edge Function / serverless), không thêm tiền tố VITE_
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.8-flash
```

3. Khởi chạy máy chủ phát triển hoặc build bản phát hành:

```bash
npm run dev
npm run build
npm run preview
```

Khi cần xem nhanh phần giao diện mẫu không qua đăng nhập Supabase, bạn có thể mở trực tiếp `index.html` bằng trình duyệt. Để dùng đăng nhập thật, xác nhận email và dữ liệu từ Supabase, hãy chạy qua `npm run dev`.

## Cấu trúc thư mục

```text
KnowVerse/
├── index.html          Khung HTML dùng chung cho đăng nhập, chế độ 3D và Giao diện Nhẹ
├── package.json        Khai báo thư viện và lệnh npm
├── vite.config.js      Cấu hình build Vite và chép nguyên js/, styles/, vendor/ sang dist/
├── .env.example        Mẫu biến môi trường cần khai báo vào .env.local
├── src/
│   └── main.js         Xác thực Supabase (Google OAuth, Email/mật khẩu, hồ sơ profiles)
├── js/
│   ├── portal.js       Điều phối đăng nhập, chọn/đổi chế độ 3D và Nhẹ, hồ sơ, cài đặt
│   ├── subjects-data.js Dữ liệu khối, môn, phân hệ và bộ hook cập nhật môn động
│   ├── app.js          Điều phối trạng thái ở chế độ Không gian 3D
│   ├── engine/         Lõi 3D WebGL2 và Canvas 2D (sky, accretion, lens, blackhole)
│   ├── ui/             Các lớp UI bám tọa độ 3D (hubs, grade-core, subject-finder, subject-system, panel, detail-modal)
│   └── lite/           Toàn bộ logic, màu chủ đề và icon của Giao diện Nhẹ 2D
├── styles/             Stylesheet tách riêng cho nền chung, portal, 3D và Giao diện Nhẹ
├── vendor/             Các thư viện chuyển động đóng gói sẵn (GSAP, Lenis)
└── supabase/           Hợp đồng dữ liệu (schema.sql, seed.sql, MIGRATIONS.md) và hướng dẫn email (AUTH_SETUP.md, email-templates/)
```
