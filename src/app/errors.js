// src/app/errors.js — Dịch mã lỗi Supabase / RPC / API sang tiếng Việt (API_THAM_CHIEU mục 9).

export const ERROR_MESSAGES = Object.freeze({
  not_authenticated: 'Bạn cần đăng nhập.',
  forbidden: 'Bạn không có quyền làm việc này.',
  banned: 'Tài khoản của bạn đang bị khóa.',
  not_found: 'Không tìm thấy dữ liệu.',
  profile_required: 'Bạn cần hoàn tất hồ sơ trước.',
  confirmation_required: 'Hãy nhập lại mật khẩu để tiếp tục.',
  quota_total_reached: 'Bạn đã đạt số bài tối đa. Xóa bớt bài cũ để đăng thêm.',
  quota_pending_reached: 'Bạn đang có quá nhiều bài chờ duyệt. Đợi duyệt xong rồi gửi tiếp.',
  quota_daily_reached: 'Bạn đã đạt giới hạn gửi bài trong ngày. Thử lại vào ngày mai.',
  quota_feedback_reached: 'Hôm nay bạn đã gửi đủ phản hồi.',
  quota_ai_reached: 'Hôm nay bạn đã dùng hết lượt chuyển nội dung bằng AI.',
  lesson_not_available: 'Bài học này hiện chưa nhận nội dung.',
  scope_not_allowed: 'Môn riêng của trường không đăng công khai được.',
  no_school: 'Bạn chưa thuộc trường nào.',
  no_class: 'Bạn chưa thuộc lớp nào.',
  bad_scope: 'Phạm vi hiển thị không hợp lệ.',
  grade_mismatch: 'Môn và lớp không cùng khối.',
  invalid_state: 'Không thể thực hiện thao tác này với bài viết hiện tại.',
  note_required: 'Cần ghi lý do khi từ chối.',
  self_review: 'Bạn không thể duyệt bài của chính mình.',
  contribution_inactive: 'Bài này đã bị ẩn hoặc xóa.',
  open_revision_exists: 'Bài này đang có một bản chưa hoàn tất.',
  nothing_published: 'Bài này chưa có bản đã duyệt để chỉnh sửa.',
  bad_validation: 'Dữ liệu bài chưa hợp lệ. Hãy kiểm tra lại.',
  bad_questions: 'Dữ liệu bài chưa hợp lệ. Hãy kiểm tra lại.',
  bad_answers: 'Dữ liệu bài chưa hợp lệ. Hãy kiểm tra lại.',
  unknown_question: 'Dữ liệu bài chưa hợp lệ. Hãy kiểm tra lại.',
  too_many_questions: 'Tối đa 200 câu hỏi cho một bộ đề.',
  questions_not_allowed: 'Loại nội dung này không có câu hỏi.',
  artifact_too_large: 'Tệp HTML quá lớn (tối đa 200.000 ký tự).',
  bad_stars: 'Không thể chấm sao bài này.',
  not_rateable: 'Không thể chấm sao bài này.',
  not_a_teacher: 'Người này chưa được cấp quyền giáo viên hoặc không thuộc trường.',
  in_other_school: 'Người này đang thuộc trường khác.',
  already_in_school: 'Bạn đã thuộc một trường rồi.',
  already_in_class: 'Học sinh này đã thuộc một lớp.',
  invalid_code: 'Mã mời không đúng hoặc đã tắt.',
  request_pending: 'Bạn đang có một yêu cầu vào trường chờ duyệt.',
  user_not_found: 'Không có tài khoản với email này.',
  user_banned: 'Tài khoản này đang bị khóa.',
  user_has_roles: 'Người này còn giữ vai trò trong trường. Hãy gỡ vai trò trước.',
  self_has_school_roles: 'Bạn đang giữ vai trò quản lý hoặc giáo viên trong trường. Hãy nhờ quản lý trường hoặc quản trị viên gỡ quyền trước khi rời trường.',
  no_pending_request: 'Không còn yêu cầu nào đang chờ duyệt.',
  class_archived: 'Lớp này đã lưu trữ.',
  class_name_taken: 'Tên hoặc mã này đã được dùng.',
  school_slug_taken: 'Tên hoặc mã này đã được dùng.',
  slug_taken: 'Tên hoặc mã này đã được dùng.',
  bad_slug: 'Tên hoặc mã không hợp lệ.',
  name_required: 'Tên hoặc mã không hợp lệ.',
  subject_has_content: 'Môn đã có bài đăng nên không xóa được. Hãy ẩn môn.',
  lesson_has_content: 'Bài học đã có bài đăng nên không xóa được.',
  cannot_ban_self: 'Không thể khóa tài khoản này.',
  cannot_ban_admin: 'Không thể khóa tài khoản này.',
  query_too_short: 'Nhập ít nhất 2 ký tự để tìm.',
  bad_limits: 'Giá trị hạn mức không hợp lệ.',
  bad_prefs: 'Cài đặt thông báo không hợp lệ.',
  bad_visibility: 'Chế độ chia sẻ không hợp lệ.',
  not_unlisted: 'Bài này không ở chế độ chia sẻ bằng mã.',
  already_viewer: 'Người này đã có quyền xem bài.',
  too_many_viewers: 'Đã đạt giới hạn 1.000 người xem cho bài này.',
  school_has_classes: 'Trường vẫn còn lớp học nên không thể xóa.',
  school_has_content: 'Trường đã có bài đăng nên không thể xóa.',
  class_has_content: 'Lớp đã có bài đăng nên không thể xóa. Hãy lưu trữ lớp thay vì xóa.',
  no_question: 'Báo lỗi này không gắn với câu hỏi nào.',
  bad_color: 'Mã màu không đúng định dạng (#RRGGBB).',
  bad_full_name: 'Tên đầy đủ của môn học không hợp lệ (tối đa 80 ký tự).',
  bad_visuals: 'Dữ liệu biểu tượng tự động của môn không hợp lệ.',
  subject_limit_reached: 'Khối này đã đạt giới hạn tối đa 23 môn học.',
  subject_not_in_class: 'Môn học này hiện chưa được bật cho lớp này.',
  admin_cannot_delete: 'Tài khoản quản trị viên không thể tự xóa theo cách này.',

  // Mã lỗi Edge Function confirm-action, delete-account & Vercel Function /api/convert
  password_not_set: 'Bạn chưa đặt mật khẩu. Hãy đặt mật khẩu trước.',
  auth_unavailable: 'Dịch vụ xác thực đang tạm bận. Hãy thử lại sau vài giây.',
  delete_failed: 'Chưa thể xóa tài khoản lúc này. Hãy thử lại.',
  wrong_password: 'Mật khẩu không đúng.',
  locked: 'Bạn nhập sai quá nhiều lần. Thử lại sau 15 phút.',
  bad_request: 'Yêu cầu chưa hợp lệ, hãy kiểm tra lại nội dung.',
  unauthorized: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
  too_large: 'Nội dung gửi lên vượt quá giới hạn cho phép.',
  ai_failed: 'Không thể chuyển đổi nội dung bằng AI. Hãy thử lại hoặc soạn thủ công.',
  ai_network_error: 'Không kết nối được tới máy chủ xử lý AI. Kiểm tra mạng rồi thử lại sau.',
  ai_overloaded: 'Dịch vụ AI đang quá tải. Thử lại sau giây lát.',
  timeout: 'Xử lý quá lâu, thử lại với đoạn ngắn hơn.',
  server_misconfigured: 'Máy chủ chưa được cấu hình đầy đủ. Hãy báo cho quản trị viên.',
  token_invalid: 'Liên kết duyệt bài không hợp lệ hoặc đã bị thay đổi.',
  token_used: 'Liên kết duyệt bài này đã được sử dụng trước đó.',
  token_expired: 'Liên kết duyệt bài đã hết hạn (quá 7 ngày). Mở mục Quản lý để xử lý.',
  already_reviewed: 'Bài đóng góp này đã được xử lý trước đó.',
  assignment_expired: 'Bài tập này đã hết hạn nộp.',
  max_attempts_reached: 'Bạn đã dùng hết số lượt làm bài cho phép.',
  reminder_cooldown: 'Bạn vừa gửi nhắc nhở gần đây. Đợi 30 phút trước khi gửi lại.',
});

export function extractErrorCode(err) {
  if (!err) return '';
  if (typeof err === 'string') return err.trim();
  const candidates = [err.error, err.code, err.message];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim();
    if (clean && ERROR_MESSAGES[clean]) return clean;
  }
  if (typeof err.message === 'string') {
    const msg = err.message.trim();
    const firstToken = msg.split(/[\s:()]+/)[0];
    if (firstToken && ERROR_MESSAGES[firstToken]) return firstToken;
    for (const key of Object.keys(ERROR_MESSAGES)) {
      if (msg === key || msg.includes(key)) return key;
    }
  }
  return '';
}

let lastAuthExpiryEmitAt = 0;

export function isExplicitAuthExpiredError(err) {
  if (!err || typeof err !== 'object') return false;
  const status = Number(err.status || err.statusCode || 0);
  const code = String(err.code || err.error_code || err.error || '').toLowerCase();
  const msg = String(err.message || err.details || '').toLowerCase();
  if (status === 401 && code !== 'wrong_password') return true;
  if (
    code === 'pgrst301' ||
    code === 'bad_jwt' ||
    code === 'session_expired' ||
    code === 'session_not_found' ||
    code === 'refresh_token_not_found' ||
    code === 'refresh_token_already_used'
  ) {
    return true;
  }
  return /jwt expired|invalid jwt|refresh_token_not_found|refresh_token_already_used|invalid refresh token|session_expired|session_not_found/i.test(
    msg
  );
}

export function isPostgresPermissionDeniedError(err) {
  if (!err || typeof err !== 'object') return false;
  const code = String(err.code || '');
  const msg = String(err.message || '');
  return (
    code === '42501' ||
    /permission denied for (table|function|relation|schema|sequence)/i.test(msg)
  );
}

function notifyPossibleAuthExpiry(err) {
  if (typeof window === 'undefined' || !window.KV_ME) return;
  const now = Date.now();
  if (now - lastAuthExpiryEmitAt < 4000) return;
  lastAuthExpiryEmitAt = now;
  window.dispatchEvent(
    new CustomEvent('kv:auth-expired', {
      detail: { code: err?.code || '', message: err?.message || '' },
    })
  );
}

// Khớp mã lỗi / thông báo của Supabase Auth sang tiếng Việt (dùng chung cho translateAuthError & translateError).
function matchAuthError(err) {
  const msg = (typeof err === 'string' ? err : err?.message) || '';
  const code = (err && typeof err === 'object' && err.code) || '';
  const wait = msg.match(/after (\d+) seconds?/i);

  if (code === 'invalid_credentials' || /invalid login/i.test(msg)) return 'Sai email hoặc mật khẩu.';
  if (code === 'email_not_confirmed' || /not confirmed/i.test(msg)) {
    return 'Email chưa được xác nhận. Hãy mở thư xác nhận (kiểm tra cả mục Spam).';
  }
  if (code === 'user_already_exists' || code === 'email_exists' || /already (been )?registered/i.test(msg)) {
    return 'Email này đã có tài khoản.';
  }
  if (code === 'same_password' || /different from the old/i.test(msg)) return 'Mật khẩu mới phải khác mật khẩu cũ.';
  if (code === 'otp_expired' || /(email link|token).*(expired|invalid)/i.test(msg)) {
    return 'Liên kết đã hết hạn hoặc đã được dùng rồi.';
  }
  if (code === 'over_email_send_rate_limit' || wait) {
    return wait
      ? `Vừa gửi thư xong, đợi ${wait[1]} giây rồi thử lại.`
      : 'Gửi email quá nhiều lần, đợi ít phút rồi thử lại.';
  }
  if (code === 'email_address_not_authorized') return 'Máy chủ chưa được phép gửi thư tới email này.';
  if (code === 'weak_password' || /at least|weak/i.test(msg)) return 'Mật khẩu quá ngắn hoặc quá yếu.';
  if (/rate limit|too many/i.test(msg)) return 'Thao tác quá nhiều lần. Đợi ít phút rồi thử lại.';
  return '';
}

export function translateAuthError(err) {
  const matched = matchAuthError(err);
  if (matched) return matched;
  const msg = (typeof err === 'string' ? err : err?.message) || '';
  if (/fetch|network/i.test(msg)) return 'Không kết nối được máy chủ dữ liệu.';
  return `Có lỗi: ${msg}`;
}

export function translateError(err, fallback = 'Đã xảy ra lỗi. Hãy thử lại sau.') {
  const code = extractErrorCode(err);
  if (code && ERROR_MESSAGES[code]) {
    if (code === 'unauthorized') notifyPossibleAuthExpiry(err);
    if (
      code === 'ai_network_error' &&
      typeof window !== 'undefined' &&
      /^(localhost|127\.0\.0\.1)$/i.test(String(window.location?.hostname || ''))
    ) {
      return 'Không kết nối được tới máy chủ xử lý AI cục bộ. Kiểm tra máy chủ phát triển rồi thử lại.';
    }
    return ERROR_MESSAGES[code];
  }
  const authMsg = matchAuthError(err);
  if (authMsg) return authMsg;
  if (err && typeof err === 'object') {
    if (isExplicitAuthExpiredError(err)) {
      notifyPossibleAuthExpiry(err);
      return ERROR_MESSAGES.unauthorized;
    }
    if (isPostgresPermissionDeniedError(err)) {
      notifyPossibleAuthExpiry(err);
      return 'Phiên đăng nhập đã hết hạn hoặc bạn không có quyền truy cập. Hãy đăng nhập lại.';
    }
    if (err.code === '23505') return 'Dữ liệu này đã tồn tại.';
    if (/failed to fetch|networkerror|load failed/i.test(String(err.message || ''))) {
      return 'Không kết nối được tới máy chủ. Kiểm tra mạng rồi thử lại.';
    }
  }
  console.error('[KnowVerse] Unmapped error:', err);
  return fallback;
}