// src/features/school/join-school.js — Luồng Tham gia Trường / Lớp (lúc đăng nhập & từ Profile / Phạm vi), chuẩn style Setting.
import { getMe, refreshSession, waitForMe } from '../../app/session.js';
import { reloadScopes } from '../../app/scope.js';
import { probeSchema05b } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { h, clearEl, svgEl, iconSchool, iconClass, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { iconArrowLeft } from '../../ui/select.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function iconGlobe() {
  return svgEl('0 0 24 24', [
    { tag: 'circle', cx: 12, cy: 12, r: 9.5 },
    { d: 'M2.6 12h18.8' },
    { d: 'M12 2.5a14.5 14.5 0 0 1 0 19 14.5 14.5 0 0 1 0-19z' },
  ]);
}

function promptKeyForUser(uid) {
  return `knowverse_school_prompt_done_${uid}`;
}

function hasPromptedUser(uid) {
  if (!uid) return true;
  try {
    return localStorage.getItem(promptKeyForUser(uid)) === '1';
  } catch {
    return false;
  }
}

function markPromptedUser(uid) {
  if (!uid) return;
  try {
    localStorage.setItem(promptKeyForUser(uid), '1');
  } catch {
    // Bỏ qua
  }
}

export function openJoinDialog(initialTab = 'school', options = {}) {
  const { isOnboarding = false, onFinish = null } = options;
  let activeTab = initialTab === 'class' ? 'class' : 'school';
  let finished = false;

  const complete = (joined = false) => {
    if (finished) return;
    finished = true;
    onFinish?.(joined);
  };

  const modal = openOverlay({
    id: 'kvJoinOrgOverlay',
    title: isOnboarding ? 'Chọn hình thức tham gia' : 'Trường & Lớp học',
    subtitle: isOnboarding ? '' : 'Xem và tham gia trường học hoặc lớp học của bạn',
    size: isOnboarding ? 'medium' : 'narrow',
    closeOnBackdrop: !isOnboarding,
    onClose: () => {
      const me = getMe();
      if (isOnboarding && me?.id) markPromptedUser(me.id);
      complete(false);
    },
    renderBody(body, handle) {
      let step = isOnboarding ? 'choice' : 'join';

      // Khung chọn 2 bên giống bảng chọn giao diện (Cộng đồng vs Trường học, ít chữ)
      const choiceView = h(
        'div',
        { className: 'kv-mode-grid', hidden: step !== 'choice' },
        h(
          'button',
          {
            type: 'button',
            className: 'kv-mode-card',
            'data-mode': 'lite',
            onClick: () => {
              const me = getMe();
              if (me?.id) markPromptedUser(me.id);
              complete(false);
              handle.close();
            },
          },
          h(
            'div',
            { className: 'kv-mode-top' },
            h(
              'div',
              { className: 'kv-mode-heading' },
              h('span', { className: 'kv-mode-icon', 'aria-hidden': 'true' }, iconGlobe()),
              h('h3', { className: 'kv-mode-name' }, 'Tham gia Cộng đồng')
            )
          ),
          h('p', { className: 'kv-mode-desc' }, 'Tự học và chia sẻ tài liệu chung.'),
          h('span', { className: 'kv-mode-cta' }, 'Vào Cộng đồng →')
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'kv-mode-card',
            'data-mode': '3d',
            onClick: () => openJoinStep(),
          },
          h(
            'div',
            { className: 'kv-mode-top' },
            h(
              'div',
              { className: 'kv-mode-heading' },
              h('span', { className: 'kv-mode-icon', 'aria-hidden': 'true' }, iconSchool()),
              h('h3', { className: 'kv-mode-name' }, 'Tham gia Trường học')
            )
          ),
          h('p', { className: 'kv-mode-desc' }, 'Kết nối trường và lớp học của bạn.'),
          h('span', { className: 'kv-mode-cta' }, 'Chọn trường / lớp →')
        )
      );

      const segWrap = h(
        'div',
        {
          className: 'kv-seg kv-full-seg',
          role: 'radiogroup',
          'aria-label': 'Chọn Trường học hoặc Lớp học',
          style: { '--seg-idx': activeTab === 'class' ? '1' : '0' },
        },
        h('span', { className: 'kv-seg-thumb', 'aria-hidden': 'true' })
      );

      const btnSchool = h(
        'button',
        {
          type: 'button',
          className: 'kv-seg-btn',
          role: 'radio',
          'aria-checked': String(activeTab === 'school'),
          onClick: () => switchTab('school'),
        },
        'Trường học'
      );

      const btnClass = h(
        'button',
        {
          type: 'button',
          className: 'kv-seg-btn',
          role: 'radio',
          'aria-checked': String(activeTab === 'class'),
          onClick: () => switchTab('class'),
        },
        'Lớp học'
      );

      segWrap.append(btnSchool, btnClass);

      const stage = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const content = h('div', { className: 'kv-app-stack', style: { paddingTop: '12px' } });
      stage.appendChild(content);

      const backChoiceBar = isOnboarding
        ? h(
            'div',
            { className: 'kv-mode-foot' },
            h(
              'button',
              {
                type: 'button',
                className: 'kv-back-pill',
                onClick: () => openChoiceStep(),
              },
              iconArrowLeft(),
              'Quay lại'
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'kv-link-btn',
                onClick: () => {
                  const me = getMe();
                  if (me?.id) markPromptedUser(me.id);
                  complete(false);
                  handle.close();
                },
              },
              'Vào Cộng đồng →'
            )
          )
        : null;

      const joinView = h(
        'div',
        {
          hidden: step !== 'join',
          style: {
            display: step === 'join' ? 'flex' : 'none',
            flexDirection: 'column',
            flex: 1,
            minHeight: 0,
            padding: '2px 4px 0 2px',
          },
        },
        segWrap,
        stage,
        backChoiceBar
      );

      body.append(choiceView, joinView);
      const lenisCtrl = attachScopedLenis(stage, content);
      handle.onCleanup(() => lenisCtrl?.destroy?.());

      handle.setBeforeClose(() => {
        if (isOnboarding && step === 'join') {
          openChoiceStep();
          return false;
        }
        return true;
      });

      function openChoiceStep() {
        step = 'choice';
        handle.setSize('medium');
        handle.setTitle('Chọn hình thức tham gia', '');
        choiceView.hidden = false;
        joinView.hidden = true;
        joinView.style.display = 'none';
      }

      function openJoinStep() {
        step = 'join';
        handle.setSize('narrow');
        handle.setTitle('Tham gia Trường & Lớp', '');
        choiceView.hidden = true;
        joinView.hidden = false;
        joinView.style.display = 'flex';
        switchTab(activeTab);
      }

      function switchTab(next) {
        activeTab = next === 'class' ? 'class' : 'school';
        segWrap.style.setProperty('--seg-idx', activeTab === 'class' ? '1' : '0');
        btnSchool.setAttribute('aria-checked', String(activeTab === 'school'));
        btnClass.setAttribute('aria-checked', String(activeTab === 'class'));
        if (activeTab === 'school') renderSchoolTab();
        else renderClassTab();
      }

      async function renderSchoolTab() {
        clearEl(content);
        const sb = window.KV_SB;
        const me = getMe();
        if (!sb || !me) {
          content.appendChild(renderStateBox('error', 'Bạn cần đăng nhập trước.'));
          return;
        }

        const has05b = await probeSchema05b(sb);
        if (!has05b) {
          content.appendChild(
            renderStateBox(
              'empty',
              'Tính năng Trường học hiện chưa mở trên máy chủ. Bạn vẫn có thể học bình thường ở Cộng đồng.'
            )
          );
          return;
        }

        if (me.schoolId) {
          content.appendChild(
            h(
              'div',
              { className: 'kv-setting-row is-primary-row' },
              h(
                'div',
                { className: 'kv-setting-left' },
                h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconSchool()),
                h(
                  'div',
                  { className: 'kv-setting-meta' },
                  h('h3', { className: 'kv-setting-name' }, me.schoolName || 'Đã tham gia trường'),
                  h('p', { className: 'kv-setting-desc' }, 'Tài khoản của bạn đã thuộc trường này.')
                )
              ),
              h('div', { className: 'kv-setting-right' }, h('span', { className: 'kv-row-pill' }, 'Đã tham gia'))
            )
          );
          return;
        }

        content.appendChild(renderStateBox('loading', 'Đang tải danh sách trường học...'));

        const [schoolsRes, reqRes] = await Promise.all([
          sb.from('schools').select('id, name, slug').order('name').range(0, 99),
          sb
            .from('school_join_requests')
            .select('id, school_id, status, created_at')
            .eq('user_id', me.id)
            .eq('status', 'pending')
            .maybeSingle(),
        ]);

        clearEl(content);

        // 1. Nhập mã mời trường (8 ký tự)
        const codeInput = h('input', {
          type: 'text',
          className: 'kv-app-input',
          maxLength: 12,
          placeholder: 'Nhập mã mời 8 ký tự (VD: AB12CD34)',
          style: { textTransform: 'uppercase' },
        });
        const codeBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-row-btn',
            onClick: async () => {
              const raw = codeInput.value.trim().toUpperCase();
              if (!raw) {
                codeInput.focus();
                return;
              }
              codeBtn.disabled = true;
              try {
                const { data, error } = await sb.rpc('join_school_by_code', { p_code: raw });
                if (error) throw error;
                markPromptedUser(me.id);
                await refreshSession();
                await reloadScopes();
                window.KnowVersePortal?.refreshAccountOverlay?.();
                showToast(`Đã tham gia ${data?.name || 'trường học'}!`);
                if (isOnboarding) {
                  complete(true);
                  handle.close();
                } else {
                  renderSchoolTab();
                }
              } catch (err) {
                showToast(translateError(err));
              } finally {
                codeBtn.disabled = false;
              }
            },
          },
          'Vào trường'
        );

        content.appendChild(
          h(
            'div',
            { className: 'kv-app-card' },
            h('h3', { className: 'kv-app-card-title' }, 'Cách 1: Nhập mã mời trường'),
            h('p', { className: 'kv-app-desc' }, 'Nhập mã 8 ký tự do giáo viên quản lý trường cung cấp để vào thẳng.'),
            h('div', { className: 'kv-inline-form', style: { marginTop: '10px' } }, codeInput, codeBtn)
          )
        );

        // 2. Tìm trường & Gửi yêu cầu tham gia
        const schools = Array.isArray(schoolsRes.data) ? schoolsRes.data : [];
        const pendingReq = reqRes.data || null;

        if (pendingReq) {
          const pendingSchool = schools.find((s) => s.id === pendingReq.school_id);
          content.appendChild(
            h(
              'div',
              { className: 'kv-setting-row is-primary-row' },
              h(
                'div',
                { className: 'kv-setting-left' },
                h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconSchool()),
                h(
                  'div',
                  { className: 'kv-setting-meta' },
                  h('h3', { className: 'kv-setting-name' }, pendingSchool?.name || 'Đã gửi yêu cầu vào trường'),
                  h('p', { className: 'kv-setting-desc' }, 'Đang chờ giáo viên quản lý trường phê duyệt.')
                )
              ),
              h('div', { className: 'kv-setting-right' }, h('span', { className: 'kv-row-pill' }, 'Đang chờ duyệt'))
            )
          );
        } else {
          const searchInput = h('input', {
            type: 'search',
            className: 'kv-app-input',
            placeholder: 'Tìm tên trường học...',
          });
          const schoolListEl = h('div', { className: 'kv-compact-list' });

          const drawSchools = () => {
            clearEl(schoolListEl);
            const q = searchInput.value.trim().toLowerCase();
            const filtered = q ? schools.filter((s) => s.name.toLowerCase().includes(q)) : schools;
            if (!filtered.length) {
              schoolListEl.appendChild(
                h('p', { className: 'kv-app-meta' }, schools.length ? 'Không tìm thấy trường phù hợp.' : 'Chưa có trường nào trên hệ thống.')
              );
              return;
            }
            for (const s of filtered.slice(0, 20)) {
              const reqBtn = h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: async () => {
                    reqBtn.disabled = true;
                    try {
                      const { error } = await sb.rpc('request_join_school', { p_school: s.id });
                      if (error) throw error;
                      markPromptedUser(me.id);
                      showToast(`Đã gửi yêu cầu tham gia ${s.name}`);
                      renderSchoolTab();
                    } catch (err) {
                      showToast(translateError(err));
                      reqBtn.disabled = false;
                    }
                  },
                },
                'Gửi yêu cầu'
              );
              schoolListEl.appendChild(
                h(
                  'div',
                  { className: 'kv-compact-row' },
                  h('span', { className: 'kv-compact-title' }, s.name),
                  reqBtn
                )
              );
            }
          };

          searchInput.addEventListener('input', drawSchools);
          drawSchools();

          content.appendChild(
            h(
              'div',
              { className: 'kv-app-card' },
              h('h3', { className: 'kv-app-card-title' }, 'Cách 2: Tìm trường & gửi yêu cầu'),
              h('div', { className: 'kv-app-stack', style: { marginTop: '8px' } }, searchInput, schoolListEl)
            )
          );
        }

        content.appendChild(
          h(
            'p',
            { className: 'kv-app-meta' },
            'Cách 3: Bạn cũng có thể gửi email hoặc tên hiển thị cho giáo viên quản lý trường / giáo viên chủ nhiệm để được thêm trực tiếp.'
          )
        );
      }

      async function renderClassTab() {
        clearEl(content);
        const sb = window.KV_SB;
        const me = getMe();
        if (!sb || !me) return;

        const has05b = await probeSchema05b(sb);
        if (!has05b) {
          content.appendChild(
            renderStateBox('empty', 'Tính năng Lớp học hiện chưa mở trên máy chủ.')
          );
          return;
        }

        // Chỉ hiển thị lớp mà tài khoản đang là HỌC SINH (my_role === 'student')
        const studentClasses = Array.isArray(me.studentClasses)
          ? me.studentClasses
          : Array.isArray(me.classes)
            ? me.classes.filter((c) => c && c.my_role === 'student')
            : [];

        if (studentClasses.length > 0) {
          for (const cls of studentClasses) {
            content.appendChild(
              h(
                'div',
                { className: 'kv-setting-row is-primary-row' },
                h(
                  'div',
                  { className: 'kv-setting-left' },
                  h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconClass()),
                  h(
                    'div',
                    { className: 'kv-setting-meta' },
                    h('h3', { className: 'kv-setting-name' }, `Lớp ${cls.name} (Khối ${cls.grade_id})`),
                    h(
                      'p',
                      { className: 'kv-setting-desc' },
                      cls.homeroom_name ? `GVCN: ${cls.homeroom_name}` : 'Đã tham gia lớp học'
                    )
                  )
                ),
                h('div', { className: 'kv-setting-right' }, h('span', { className: 'kv-row-pill' }, 'Học sinh'))
              )
            );
          }
          return;
        }

        // Chưa có lớp học sinh -> mọi tài khoản đều được nhập mã mời lớp hoặc chọn lớp gửi yêu cầu
        content.appendChild(renderStateBox('loading', 'Đang tải thông tin lớp học...'));

        const [pendingClsRes, schoolClsRes] = await Promise.all([
          sb
            .from('class_join_requests')
            .select('id, class_id, status, created_at, classes(name, grade_id)')
            .eq('user_id', me.id)
            .eq('status', 'pending')
            .maybeSingle(),
          me.schoolId ? sb.rpc('list_school_classes', { p_school: me.schoolId }) : Promise.resolve({ data: null, error: null }),
        ]);

        await swapLoadingToContent(content, () => {
          const hasPending = !pendingClsRes.error && Boolean(pendingClsRes.data);
          if (hasPending) {
            const clsInfo = pendingClsRes.data.classes;
            content.appendChild(
              h(
                'div',
                { className: 'kv-setting-row is-primary-row' },
                h(
                  'div',
                  { className: 'kv-setting-left' },
                  h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconClass()),
                  h(
                    'div',
                    { className: 'kv-setting-meta' },
                    h(
                      'h3',
                      { className: 'kv-setting-name' },
                      clsInfo ? `Lớp ${clsInfo.name} (Khối ${clsInfo.grade_id})` : 'Đã gửi yêu cầu vào lớp'
                    ),
                    h('p', { className: 'kv-setting-desc' }, 'Đang chờ giáo viên quản lý lớp hoặc quản lý trường duyệt.')
                  )
                ),
                h('div', { className: 'kv-setting-right' }, h('span', { className: 'kv-row-pill' }, 'Đang chờ duyệt'))
              )
            );
          }

          const codeInput = h('input', {
            type: 'text',
            className: 'kv-app-input',
            maxLength: 12,
            placeholder: 'Nhập mã mời lớp 8 ký tự',
            style: { textTransform: 'uppercase' },
          });
          const joinBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-row-btn',
              onClick: async () => {
                const code = codeInput.value.trim().toUpperCase();
                if (!code) {
                  codeInput.focus();
                  return;
                }
                joinBtn.disabled = true;
                try {
                  const { data, error } = await sb.rpc('join_class_by_code', { p_code: code });
                  if (error) throw error;
                  markPromptedUser(me.id);
                  await refreshSession();
                  await reloadScopes();
                  window.KnowVersePortal?.refreshAccountOverlay?.();
                  showToast(`Đã vào lớp ${data?.name || ''}!`);
                  if (isOnboarding) {
                    complete(true);
                    handle.close();
                  } else {
                    renderClassTab();
                  }
                } catch (err) {
                  showToast(translateError(err, 'Mã mời lớp chưa sẵn sàng hoặc không hợp lệ.'));
                } finally {
                  joinBtn.disabled = false;
                }
              },
            },
            'Vào lớp'
          );

          content.appendChild(
            h(
              'div',
              { className: 'kv-app-card' },
              h('h3', { className: 'kv-app-card-title' }, 'Cách 1: Nhập mã mời lớp'),
              h('p', { className: 'kv-app-desc' }, 'Nhập mã mời từ giáo viên quản lý lớp để vào thẳng lớp và trường.'),
              h('div', { className: 'kv-inline-form', style: { marginTop: '10px' } }, codeInput, joinBtn)
            )
          );

          if (!hasPending) {
            if (me.schoolId && !schoolClsRes.error && Array.isArray(schoolClsRes.data)) {
              const schoolClasses = schoolClsRes.data;
              const clsSearch = h('input', {
                type: 'search',
                className: 'kv-app-input',
                placeholder: 'Tìm tên lớp trong trường...',
              });
              const clsListEl = h('div', { className: 'kv-compact-list' });

              const drawSchoolClasses = () => {
                clearEl(clsListEl);
                const q = clsSearch.value.trim().toLowerCase();
                const filtered = q
                  ? schoolClasses.filter(
                      (c) =>
                        String(c.name || '').toLowerCase().includes(q) ||
                        String(c.homeroom_name || '').toLowerCase().includes(q)
                    )
                  : schoolClasses;

                if (!filtered.length) {
                  clsListEl.appendChild(
                    h(
                      'p',
                      { className: 'kv-app-meta' },
                      schoolClasses.length ? 'Không tìm thấy lớp phù hợp.' : 'Trường hiện chưa tạo lớp học nào.'
                    )
                  );
                  return;
                }

                for (const c of filtered.slice(0, 30)) {
                  const reqClsBtn = h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-app-btn is-ghost is-sm',
                      onClick: async () => {
                        reqClsBtn.disabled = true;
                        try {
                          const { error: rqErr } = await sb.rpc('request_join_class', { p_class: c.class_id });
                          if (rqErr) throw rqErr;
                          markPromptedUser(me.id);
                          showToast(`Đã gửi yêu cầu vào lớp ${c.name}.`);
                          renderClassTab();
                        } catch (err) {
                          showToast(translateError(err));
                          reqClsBtn.disabled = false;
                        }
                      },
                    },
                    'Gửi yêu cầu'
                  );

                  const meta = [
                    `Khối ${c.grade_id}`,
                    c.homeroom_name ? `QL lớp: ${c.homeroom_name}` : '',
                    `${c.member_count ?? 0} HS`,
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  clsListEl.appendChild(
                    h(
                      'div',
                      { className: 'kv-compact-row' },
                      h(
                        'div',
                        { style: { minWidth: 0, flex: 1 } },
                        h('div', { className: 'kv-compact-title' }, `Lớp ${c.name}`),
                        h('div', { className: 'kv-app-meta', style: { margin: 0 } }, meta)
                      ),
                      reqClsBtn
                    )
                  );
                }
              };

              clsSearch.addEventListener('input', drawSchoolClasses);
              drawSchoolClasses();

              content.appendChild(
                h(
                  'div',
                  { className: 'kv-app-card' },
                  h('h3', { className: 'kv-app-card-title' }, 'Cách 2: Chọn lớp trong trường và gửi yêu cầu'),
                  h('div', { className: 'kv-app-stack', style: { marginTop: '8px' } }, clsSearch, clsListEl)
                )
              );
            } else if (!me.schoolId) {
              content.appendChild(
                h(
                  'div',
                  { className: 'kv-app-card' },
                  h('h3', { className: 'kv-app-card-title' }, 'Cách 2: Gửi yêu cầu vào lớp'),
                  h(
                    'p',
                    { className: 'kv-app-desc' },
                    'Để tìm lớp và gửi yêu cầu, hãy tham gia trường ở mục "Trường học" trước (hoặc dùng mã mời lớp ở Cách 1 để vào thẳng).'
                  ),
                  h(
                    'div',
                    { style: { marginTop: '10px' } },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'kv-app-btn is-ghost is-sm',
                        onClick: () => switchTab('school'),
                      },
                      'Chuyển sang Trường học →'
                    )
                  )
                )
              );
            }
          }

          content.appendChild(
            h(
              'p',
              { className: 'kv-app-meta' },
              'Bạn cũng có thể gửi email hoặc tên hiển thị cho giáo viên quản lý lớp để được thêm trực tiếp.'
            )
          );
        });
      }

      if (!isOnboarding) {
        switchTab(activeTab);
      }
    },
  });

  return modal;
}

export async function beforeModeSelect(authUser) {
  if (!authUser?.id || !window.KV_SB) return;
  const sb = window.KV_SB;
  const has05b = await probeSchema05b(sb);
  if (!has05b) return;

  const me = await waitForMe();
  const hasStudentClass = Array.isArray(me?.studentClasses)
    ? me.studentClasses.length > 0
    : Array.isArray(me?.classes) && me.classes.some((c) => c && c.my_role === 'student');
  if (!me || me.schoolId || hasStudentClass) return;
  if (hasPromptedUser(me.id)) return;

  await new Promise((resolve) => {
    openJoinDialog('school', {
      isOnboarding: true,
      onFinish: () => resolve(),
    });
  });
}

export function initJoinSchool() {
  window.KV_ONBOARDING = {
    openJoinDialog,
    beforeModeSelect,
  };
}
