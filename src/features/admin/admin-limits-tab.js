// src/features/admin/admin-limits-tab.js — Tab "Hạn mức" & hàng đợi email duyệt bài của Admin.
import { translateError } from '../../app/errors.js';
import { triggerMailOutbox } from '../../app/mail-trigger.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { h, clearEl } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

const LIMIT_FIELDS = [
  { key: 'student_total', label: 'Tổng bài tối đa (Học sinh)', desc: 'Số bài đóng góp tổng cộng tối đa 1 HS được giữ', def: 30 },
  { key: 'student_pending', label: 'Bài chờ duyệt tối đa (Học sinh)', desc: 'Số bài đang chờ duyệt cùng lúc của 1 HS', def: 5 },
  { key: 'teacher_total', label: 'Tổng bài tối đa (Giáo viên)', desc: 'Số bài đóng góp tổng cộng tối đa 1 GV được giữ', def: 100 },
  { key: 'teacher_pending', label: 'Bài chờ duyệt tối đa (Giáo viên)', desc: 'Số bài đang chờ duyệt cùng lúc của 1 GV', def: 20 },
  { key: 'daily_submits', label: 'Lượt gửi duyệt / ngày', desc: 'Giới hạn số lần gửi duyệt trong 1 ngày (giờ VN)', def: 10 },
  { key: 'feedback_per_day', label: 'Lượt gửi góp ý / ngày', desc: 'Giới hạn số phản hồi mỗi tài khoản / ngày', def: 5 },
  { key: 'ai_student_per_day', label: 'Lượt chuyển đổi AI / ngày (HS)', desc: 'Số lượt học sinh dùng AI chuyển nội dung mỗi ngày', def: 20 },
  { key: 'ai_teacher_per_day', label: 'Lượt chuyển đổi AI / ngày (GV)', desc: 'Số lượt giáo viên dùng AI chuyển nội dung mỗi ngày', def: 100 },
];

export async function renderAdminLimitsTab({ sb, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);
  ws.setTopBar({ title: 'Cấu hình hạn mức hệ thống' });

  const loadCtrl = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải cấu hình hạn mức...',
    errorTitle: 'Không tải được cấu hình hạn mức',
    onLoad: async () => {
      const { data, error } = await sb.from('app_settings').select('key, value').eq('key', 'limits').maybeSingle();
      if (error) throw error;
      return (data && typeof data.value === 'object' && data.value) || {};
    },
    onRender: (current) => {
      clearEl(bodyHost);
      const inputs = new Map();
      const form = h('form', { className: 'kv-app-card kv-app-stack' });

      LIMIT_FIELDS.forEach((f) => {
        const inp = h('input', {
          type: 'number',
          className: 'kv-app-input',
          min: 0,
          max: 9999,
          value: String(current[f.key] ?? f.def),
          style: { width: '96px', maxWidth: '108px', flexShrink: 0 },
        });
        inputs.set(f.key, inp);
        form.appendChild(
          h(
            'div',
            { className: 'kv-setting-row' },
            h(
              'div',
              { className: 'kv-setting-meta' },
              h('h4', { className: 'kv-setting-name' }, f.label),
              h('p', { className: 'kv-setting-desc' }, f.desc)
            ),
            inp
          )
        );
      });

      const saveBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary' }, 'Lưu hạn mức');
      form.appendChild(h('div', { className: 'kv-app-actions-end' }, saveBtn));

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {};
        for (const f of LIMIT_FIELDS) {
          const val = Number(inputs.get(f.key).value);
          if (!Number.isInteger(val) || val < 0 || val > 9999) {
            showToast(`Giá trị "${f.label}" phải là số nguyên từ 0 đến 9999.`);
            inputs.get(f.key).focus();
            return;
          }
          payload[f.key] = val;
        }
        saveBtn.disabled = true;
        try {
          const { error: sErr } = await sb.rpc('admin_set_limits', { p_limits: payload });
          if (sErr) throw sErr;
          showToast('Đã cập nhật hạn mức hệ thống.');
        } catch (err) {
          showToast(translateError(err));
        } finally {
          saveBtn.disabled = false;
        }
      });

      const mailStatusEl = h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        'Gửi tự động khi có bài gửi duyệt hoặc có kết quả duyệt.'
      );
      const flushMailBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: async () => {
            flushMailBtn.disabled = true;
            mailStatusEl.textContent = 'Đang xử lý hàng đợi email...';
            try {
              const res = await triggerMailOutbox({ force: true });
              if (!res?.ok) {
                const msg =
                  res?.error === 'server_misconfigured'
                    ? 'Thiếu cấu hình SUPABASE_SERVICE_ROLE_KEY hoặc SMTP/RESEND trên máy chủ.'
                    : `Không gửi được email (${res?.error || 'lỗi kết nối'}).`;
                mailStatusEl.textContent = msg;
                showToast(msg, 4200);
                return;
              }
              const sent = Number(res.sent || 0);
              const failed = Number(res.failed || 0);
              const skipped = Number(res.skipped || 0);
              const summary =
                sent > 0 || failed > 0
                  ? `Đã gửi ${sent} email, lỗi ${failed}, bỏ qua ${skipped}.`
                  : 'Hàng đợi hiện không có email chờ gửi.';
              mailStatusEl.textContent = summary;
              showToast(summary, 3600);
            } finally {
              flushMailBtn.disabled = false;
            }
          },
        },
        'Gửi hàng đợi email'
      );

      const mailCard = h(
        'div',
        { className: 'kv-app-card kv-app-stack' },
        h(
          'div',
          { className: 'kv-setting-row' },
          h(
            'div',
            { className: 'kv-setting-meta' },
            h('h4', { className: 'kv-setting-name' }, 'Hàng đợi email duyệt bài'),
            mailStatusEl
          ),
          flushMailBtn
        )
      );

      bodyHost.append(form, mailCard);
    },
  });

  setSubCleanup?.(() => loadCtrl.destroy());
  await loadCtrl.run();
}
