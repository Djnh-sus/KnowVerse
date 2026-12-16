/* js/portal/account-menu.js
 * Quản lý avatar góc phải, popover #menu và giữ tương thích đầy đủ #accountOverlay / #settingsOverlay cho chế độ file:///.
 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);

  function formatShortDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function firstGraphemeChar(name) {
    const clean = String(name || 'B').trim();
    if (!clean) return 'B';
    const chars = Array.from(clean);
    return (chars[0] || 'B').toUpperCase();
  }

  function buildEmptyStageEl(title, desc) {
    const box = document.createElement('div');
    box.className = 'kv-empty-stage';
    const t = document.createElement('p');
    t.className = 'kv-empty-title';
    t.textContent = title;
    const d = document.createElement('p');
    d.className = 'kv-empty-desc';
    d.textContent = desc;
    box.append(t, d);
    return box;
  }

  function chevronMarkup() {
    return `
      <span class="kv-setting-chev" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="6 9 12 15 18 9"/>
        </svg>
      </span>
    `;
  }

  function createAccountMenu(deps) {
    const {
      state,
      assetManifest,
      getEffectiveMotion,
      getLiteMotionPref,
      getModeModals,
      toast,
      logout,
    } = deps;

    const MODE_LABELS = assetManifest.MODE_LABELS;
    const LITE_MOTION_CHOICES = assetManifest.LITE_MOTION_CHOICES;

    // ---------- Modal 1: Thông tin tài khoản & Bài đăng của bản thân (#accountOverlay) ----------
    function renderAccountTabContent(overlay) {
      if (!overlay) return;
      const bodyEl = overlay.querySelector('#kvAccountTabBody');
      const titleEl = overlay.querySelector('#kvAccountSecTitle');
      const countEl = overlay.querySelector('#kvPostsCount');
      if (!bodyEl) return;
      bodyEl.replaceChildren();

      const user = state.user;
      if (titleEl) titleEl.textContent = 'Bài đăng của bản thân';
      if (!user || !user.id) {
        if (countEl) countEl.textContent = '0';
        bodyEl.appendChild(buildEmptyStageEl('Chưa có bài đăng nào', 'Bài bạn đăng sẽ hiện ở đây.'));
        return;
      }

      const loading = document.createElement('p');
      loading.className = 'kv-empty-desc';
      loading.textContent = 'Đang tải danh sách bài đăng...';
      bodyEl.appendChild(loading);

      const loadPosts = window.KV_MY_POSTS?.fetchBriefList
        ? window.KV_MY_POSTS.fetchBriefList()
        : window.KV_AUTH?.fetchMyContributions
          ? window.KV_AUTH.fetchMyContributions(user.id)
          : Promise.resolve([]);

      Promise.resolve(loadPosts)
        .then((rows) => {
          if (!bodyEl.isConnected) return;
          bodyEl.replaceChildren();
          const list = Array.isArray(rows) ? rows : [];
          if (countEl) countEl.textContent = String(list.length);
          if (!list.length) {
            bodyEl.appendChild(buildEmptyStageEl('Chưa có bài đăng nào', 'Bấm "+ Tạo bài" để soạn kiến thức, bộ đề hoặc tóm tắt.'));
            return;
          }
          const wrap = document.createElement('div');
          wrap.className = 'kv-account-list';
          list.slice(0, 30).forEach((item) => {
            const row = document.createElement('button');
            row.type = 'button';
            row.className = 'kv-account-row';

            const main = document.createElement('div');
            main.className = 'kv-account-row-main';
            const rTitle = document.createElement('p');
            rTitle.className = 'kv-account-row-title';
            rTitle.textContent = item.title || 'Bài đóng góp';
            const rMeta = document.createElement('p');
            rMeta.className = 'kv-account-row-meta';
            const metaParts = [item.kindLabel || item.kind || 'Nội dung'];
            if (item.statusLabel) metaParts.push(item.statusLabel);
            if (item.created_at) metaParts.push(formatShortDate(item.created_at));
            rMeta.textContent = metaParts.join(' · ');
            main.append(rTitle, rMeta);

            const chip = document.createElement('span');
            chip.className = 'kv-chip';
            chip.textContent = item.statusLabel || (item.published_revision_id ? 'Đã duyệt' : 'Nháp / Chờ');

            row.append(main, chip);
            row.addEventListener('click', () => {
              if (window.KV_MY_POSTS?.openModal) {
                getModeModals().closePortalModal(overlay, { immediate: true });
                window.KV_MY_POSTS.openModal(item.id);
              }
            });
            wrap.appendChild(row);
          });
          bodyEl.appendChild(wrap);
        })
        .catch(() => {
          if (!bodyEl.isConnected) return;
          bodyEl.replaceChildren();
          bodyEl.appendChild(buildEmptyStageEl('Chưa tải được bài đăng', 'Thử mở lại sau giây lát.'));
        });
    }

    function ensureAccountOverlay() {
      let overlay = $('#accountOverlay');
      if (overlay) return overlay;

      const modals = getModeModals();
      overlay = document.createElement('div');
      overlay.id = 'accountOverlay';
      overlay.className = 'kv-portal-overlay';
      overlay.hidden = true;
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'kvAccountTitle');

      overlay.innerHTML = `
        <div class="kv-modal-panel is-narrow">
          <div class="kv-sheet-top">
            <div>
              <h2 id="kvAccountTitle" class="kv-modal-title">Thông tin tài khoản</h2>
            </div>
            <button type="button" class="kv-close-btn" data-close-modal aria-label="Đóng bảng tài khoản">
              ${modals.closeIconMarkup()}
            </button>
          </div>

          <div class="kv-profile-card">
            <div class="kv-profile-head">
              <div class="kv-profile-avatar-wrap">
                <div id="kvProfileAvatar" class="kv-profile-avatar">B</div>
                <button type="button" id="kvEditProfileBtn" class="kv-avatar-edit-badge" title="Chỉnh sửa hồ sơ" aria-label="Chỉnh sửa hồ sơ">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>
                  </svg>
                </button>
              </div>

              <div class="kv-profile-identity">
                <h3 id="kvProfileName" class="kv-profile-name">Bạn</h3>
                <p id="kvProfileEmail" class="kv-profile-email">Chưa liên kết email</p>
              </div>

              <button type="button" id="kvProfileInfoBtn" class="kv-profile-info-btn" aria-expanded="false" aria-controls="kvProfileInfoDrawer" title="Chi tiết tài khoản, Trường & Lớp" aria-label="Chi tiết tài khoản">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9.5"/>
                  <line x1="12" y1="8" x2="12" y2="12.5"/>
                  <circle cx="12" cy="16" r="0.6" fill="currentColor"/>
                </svg>
              </button>
            </div>

            <p id="kvProfileBio" class="kv-profile-bio" hidden></p>

            <div id="kvProfileInfoDrawer" class="kv-profile-info-drawer">
              <div class="kv-profile-info-inner">
                <div class="kv-profile-footer">
                  <div class="kv-profile-org-actions">
                    <button type="button" id="kvProfileSchoolBtn" class="kv-profile-org-btn">
                      <span class="kv-profile-btn-ico" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M3 10l9-5 9 5-9 5-9-5z"/>
                          <path d="M6 12v5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-5"/>
                        </svg>
                      </span>
                      <span id="kvProfileSchoolLabel" class="kv-profile-org-label">Trường học</span>
                    </button>
                    <button type="button" id="kvProfileClassBtn" class="kv-profile-org-btn">
                      <span class="kv-profile-btn-ico" aria-hidden="true">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                          <circle cx="9" cy="7" r="4"/>
                          <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                          <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                        </svg>
                      </span>
                      <span id="kvProfileClassLabel" class="kv-profile-org-label">Lớp học</span>
                    </button>
                  </div>

                  <div class="kv-profile-meta-tags" aria-label="Thông tin tài khoản">
                    <span id="kvProfileProvider" class="kv-meta-tag">Email</span>
                    <span id="kvProfileRole" class="kv-meta-tag is-role" hidden>Thành viên</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="kv-section">
            <div class="kv-section-head">
              <div class="kv-section-title-wrap">
                <h3 id="kvAccountSecTitle" class="kv-section-title">Bài đăng của bản thân</h3>
                <span id="kvPostsCount" class="kv-chip">0</span>
              </div>
              <div class="kv-section-head-right">
                <button type="button" id="kvManageMyPostsBtn" class="kv-action-btn">Quản lý</button>
                <button type="button" id="kvNewPostStub" class="kv-action-btn">+ Tạo bài</button>
                <div id="kvAccountStarsBox" class="kv-profile-stars" title="Điểm đánh giá trung bình (0-5) và số lượt đánh giá" aria-label="Điểm đánh giá trung bình">
                  <svg class="kv-star-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z"/>
                  </svg>
                  <span id="kvProfileStarsAvg" class="kv-star-avg">0.0</span>
                  <span id="kvProfileStarsCount" class="kv-star-count">(0)</span>
                </div>
              </div>
            </div>

            <div id="kvAccountTabBody" class="kv-account-tab-body" data-lenis-prevent></div>
          </div>
        </div>
      `;

      document.body.appendChild(overlay);

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay || e.target.closest('[data-close-modal]')) {
          modals.closePortalModal(overlay);
        }
      });

      const infoBtn = overlay.querySelector('#kvProfileInfoBtn');
      const infoDrawer = overlay.querySelector('#kvProfileInfoDrawer');
      infoBtn?.addEventListener('click', () => {
        const nextOpen = !infoDrawer?.classList.contains('is-open');
        infoDrawer?.classList.toggle('is-open', nextOpen);
        infoBtn.classList.toggle('is-active', nextOpen);
        infoBtn.setAttribute('aria-expanded', String(nextOpen));
      });

      overlay.querySelector('#kvProfileSchoolBtn')?.addEventListener('click', () => {
        modals.closePortalModal(overlay, { immediate: true });
        window.KV_ONBOARDING?.openJoinDialog?.('school');
      });

      overlay.querySelector('#kvProfileClassBtn')?.addEventListener('click', () => {
        modals.closePortalModal(overlay, { immediate: true });
        window.KV_ONBOARDING?.openJoinDialog?.('class');
      });

      overlay.querySelector('#kvEditProfileBtn')?.addEventListener('click', () => {
        modals.closePortalModal(overlay, { immediate: true });
        if (window.KV_SETTINGS?.runAction) {
          window.KV_SETTINGS.runAction('edit-profile');
        } else if (window.KV_PROFILE?.openEditDialog) {
          window.KV_PROFILE.openEditDialog({ returnToSettings: true });
        }
      });

      overlay.querySelector('#kvManageMyPostsBtn')?.addEventListener('click', () => {
        if (window.KV_MY_POSTS?.openModal) {
          modals.closePortalModal(overlay, { immediate: true });
          window.KV_MY_POSTS.openModal();
        } else {
          toast('Đang tải trình quản lý bài viết, vui lòng thử lại sau giây lát.');
        }
      });

      overlay.querySelector('#kvNewPostStub')?.addEventListener('click', () => {
        if (window.KV_EDITOR?.openCreate) {
          modals.closePortalModal(overlay, { immediate: true });
          window.KV_EDITOR.openCreate({});
        } else {
          toast('Đang tải trình soạn bài, vui lòng thử lại sau giây lát.');
        }
      });

      return overlay;
    }

    function refreshAccountOverlay() {
      const overlay = $('#accountOverlay');
      if (!overlay) return;
      const user = state.user || { name: 'Bạn', email: '', provider: 'email' };
      const me = window.KV_ME || null;

      const avatarEl = overlay.querySelector('#kvProfileAvatar');
      const nameEl = overlay.querySelector('#kvProfileName');
      const emailEl = overlay.querySelector('#kvProfileEmail');
      const bioEl = overlay.querySelector('#kvProfileBio');
      const providerEl = overlay.querySelector('#kvProfileProvider');
      const roleEl = overlay.querySelector('#kvProfileRole');
      const schoolBtn = overlay.querySelector('#kvProfileSchoolBtn');
      const schoolLabelEl = overlay.querySelector('#kvProfileSchoolLabel');
      const classBtn = overlay.querySelector('#kvProfileClassBtn');
      const classLabelEl = overlay.querySelector('#kvProfileClassLabel');
      const starsAvgEl = overlay.querySelector('#kvProfileStarsAvg');
      const starsCountEl = overlay.querySelector('#kvProfileStarsCount');

      const displayName = me?.name || user.name || 'Bạn';
      const initialChar = firstGraphemeChar(displayName);
      const avtPath = me?.avatarPath || user.avatarPath || null;
      if (avatarEl) {
        const mountAvtImg = (url) => {
          const img = document.createElement('img');
          img.src = url;
          img.alt = displayName;
          img.onerror = () => {
            if (avatarEl.isConnected) {
              avatarEl.replaceChildren();
              avatarEl.textContent = initialChar;
            }
          };
          avatarEl.replaceChildren(img);
        };
        const syncUrl = avtPath && window.KV_PROFILE?.getCachedAvatarUrlSync?.(avtPath);
        if (syncUrl) {
          mountAvtImg(syncUrl);
        } else {
          avatarEl.replaceChildren();
          avatarEl.textContent = initialChar;
          if (avtPath && window.KV_PROFILE?.resolveAvatarUrl) {
            window.KV_PROFILE.resolveAvatarUrl(avtPath)
              .then((url) => {
                if (!url || !avatarEl.isConnected) return;
                mountAvtImg(url);
              })
              .catch(() => {});
          }
        }
      }
      if (nameEl) {
        nameEl.textContent = displayName;
        nameEl.title = displayName;
      }
      if (emailEl) {
        const emailText = user.email || (user.id ? 'Đăng nhập bằng Google' : 'Chưa liên kết email (chế độ mẫu)');
        emailEl.textContent = emailText;
        emailEl.title = emailText;
      }
      if (bioEl) {
        const bioText = me?.bio || '';
        bioEl.textContent = bioText;
        bioEl.title = bioText;
        bioEl.hidden = !bioText;
      }
      if (providerEl) {
        providerEl.textContent = user.provider === 'google' ? 'Google' : user.id ? 'Email' : 'Email mẫu';
      }
      if (roleEl) {
        if (user.id) {
          roleEl.hidden = false;
          const primaryBadge =
            Array.isArray(me?.roleBadges) && me.roleBadges.length > 0 ? me.roleBadges[0].label : null;
          roleEl.textContent =
            primaryBadge ||
            (me?.isAdmin || user.role === 'admin'
              ? 'Admin Web'
              : me?.isTeacher
                ? me?.schoolName
                  ? `Giáo viên · ${me.schoolName}`
                  : 'Giáo viên'
                : 'Thành viên');
        } else {
          roleEl.hidden = true;
        }
      }
      if (schoolBtn && schoolLabelEl) {
        const schoolFull = me?.schoolName ? `Trường: ${me.schoolName}` : '+ Tham gia trường';
        schoolLabelEl.textContent = schoolFull;
        schoolBtn.title = schoolFull;
        schoolBtn.classList.toggle('is-joined', Boolean(me?.schoolName));
      }
      if (classBtn && classLabelEl) {
        const studentClasses = Array.isArray(me?.studentClasses)
          ? me.studentClasses
          : Array.isArray(me?.classes)
            ? me.classes.filter((c) => c && c.my_role === 'student')
            : [];
        const firstCls = studentClasses.length ? studentClasses[0] : null;
        const classFull = firstCls
          ? `Lớp: ${firstCls.name}${studentClasses.length > 1 ? ` (+${studentClasses.length - 1})` : ''}`
          : '+ Tham gia lớp';
        classLabelEl.textContent = classFull;
        classBtn.title = classFull;
        classBtn.classList.toggle('is-joined', Boolean(firstCls));
      }

      if (starsAvgEl) starsAvgEl.textContent = '0.0';
      if (starsCountEl) starsCountEl.textContent = '(0)';

      if (user.id && window.KV_AUTH && typeof window.KV_AUTH.fetchMyStarStats === 'function') {
        window.KV_AUTH.fetchMyStarStats(user.id)
          .then((stats) => {
            if (!stats || typeof stats !== 'object') return;
            const rawAvg = Number(stats.avg);
            const rawCount = Number(stats.count);
            if (starsAvgEl && Number.isFinite(rawAvg)) {
              starsAvgEl.textContent = Math.max(0, Math.min(5, rawAvg)).toFixed(1);
            }
            if (starsCountEl && Number.isFinite(rawCount) && rawCount >= 0) {
              starsCountEl.textContent = `(${Math.floor(rawCount)})`;
            }
          })
          .catch(() => {});
      }

      renderAccountTabContent(overlay);
    }

    function openAccountModal() {
      closeAccountMenu(true);
      const modals = getModeModals();
      if (window.KV_SHELL?.openProfile) {
        modals.closeOpenPortalOverlaysForShell();
        if (window.KV_SHELL.getActivePageId?.() !== 'profile') {
          window.KV_SHELL.openProfile();
        }
        return;
      }
      const keepBackdrop = modals.closeOtherInfoModalsForHandoff('#accountOverlay');
      const overlay = ensureAccountOverlay();
      refreshAccountOverlay();
      overlay.hidden = false;
      modals.syncModalBodyState();
      modals.animateModalOpen(overlay, { keepBackdrop });
    }

    // ---------- Modal 2: Cài đặt (#settingsOverlay) ----------
    function syncSettingsDisplayUI() {
      const modals = getModeModals();
      modals.syncMotionSegGroups();
      const overlay = $('#settingsOverlay');
      if (!overlay) return;

      const modeLabel = MODE_LABELS[state.mode] || 'Chưa chọn';
      const motionPref = getLiteMotionPref();
      const activeIdx = Math.max(0, LITE_MOTION_CHOICES.findIndex((c) => c.key === motionPref));
      const choice = LITE_MOTION_CHOICES[activeIdx] || LITE_MOTION_CHOICES[0];

      const summaryEl = overlay.querySelector('#kvDisplayGroupSummary');
      if (summaryEl) {
        summaryEl.textContent =
          state.mode === 'lite'
            ? `${modeLabel} · Hiệu ứng: ${choice.label}`
            : `${modeLabel} · Hiệu ứng Nhẹ: ${choice.label}`;
      }

      const modeDescEl = overlay.querySelector('#kvSettingModeDesc');
      if (modeDescEl) {
        modeDescEl.textContent = `Đang dùng: ${modeLabel}`;
      }

      const secSummaryEl = overlay.querySelector('#kvSecurityGroupSummary');
      if (secSummaryEl) {
        const user = state.user;
        if (user?.provider === 'google') {
          secSummaryEl.textContent = 'Đăng nhập bằng Google · Mật khẩu và bảo mật';
        } else if (user?.email) {
          secSummaryEl.textContent = `${user.email} · Mật khẩu và bảo mật`;
        } else {
          secSummaryEl.textContent = 'Đổi mật khẩu hoặc xóa tài khoản';
        }
      }

      window.KV_SETTINGS?.syncInlineSettings?.(overlay);
    }

    function setSettingGroupExpanded(overlay, groupKey, expanded) {
      if (!overlay || !groupKey) return;
      const group = overlay.querySelector(`.kv-setting-group[data-setting-group="${groupKey}"]`);
      if (!group) return;
      const headBtn = group.querySelector('.kv-setting-group-head');
      const wrap = group.querySelector('.kv-setting-group-wrap');
      if (!headBtn || !wrap) return;

      const open = !!expanded;
      group.classList.toggle('is-open', open);
      headBtn.setAttribute('aria-expanded', String(open));
      if ('inert' in wrap) wrap.inert = !open;
    }

    function collapseAllSettingGroups(overlay) {
      if (!overlay) return;
      overlay.querySelectorAll('.kv-setting-group[data-setting-group]').forEach((group) => {
        setSettingGroupExpanded(overlay, group.dataset.settingGroup, false);
      });
      const list = overlay.querySelector('.kv-setting-list');
      if (list) list.scrollTop = 0;
    }

    function ensureSettingsOverlay() {
      let overlay = $('#settingsOverlay');
      if (overlay) return overlay;

      const modals = getModeModals();
      overlay = document.createElement('div');
      overlay.id = 'settingsOverlay';
      overlay.className = 'kv-portal-overlay';
      overlay.hidden = true;
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'kvSettingsTitle');

      const motionButtonsMarkup = LITE_MOTION_CHOICES.map(
        (c) => `<button type="button" class="kv-seg-btn" role="radio" data-motion-choice="${c.key}">${c.label}</button>`
      ).join('');

      overlay.innerHTML = `
        <div class="kv-modal-panel is-narrow">
          <div class="kv-sheet-top">
            <div>
              <h2 id="kvSettingsTitle" class="kv-modal-title">Cài đặt</h2>
            </div>
            <button type="button" class="kv-close-btn" data-close-modal aria-label="Đóng cài đặt">
              ${modals.closeIconMarkup()}
            </button>
          </div>

          <div class="kv-setting-list" data-lenis-prevent>
            <!-- 1. Tài khoản & Bảo mật -->
            <div id="kvSecurityGroup" class="kv-setting-group is-primary-row" data-setting-group="security">
              <button type="button" class="kv-setting-group-head" aria-expanded="false" aria-controls="kvSecurityGroupBody">
                <div class="kv-setting-left">
                  <span class="kv-setting-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                    </svg>
                  </span>
                  <div class="kv-setting-meta">
                    <h3 class="kv-setting-name">Tài khoản &amp; Bảo mật</h3>
                    <p id="kvSecurityGroupSummary" class="kv-setting-desc">Hồ sơ, mật khẩu và bảo mật</p>
                  </div>
                </div>
                ${chevronMarkup()}
              </button>

              <div class="kv-setting-group-wrap">
                <div class="kv-setting-group-inner">
                  <div id="kvSecurityGroupBody" class="kv-setting-group-body">
                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Chỉnh sửa hồ sơ</h4>
                        <p class="kv-setting-desc">Cập nhật ảnh đại diện, tên hiển thị và lời giới thiệu</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-row-btn" data-setting-action="edit-profile">Chỉnh sửa</button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Đổi mật khẩu</h4>
                        <p class="kv-setting-desc">Cập nhật hoặc đặt lại mật khẩu đăng nhập</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-row-btn is-secondary" data-setting-action="change-password">Đổi mật khẩu</button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Xóa tài khoản</h4>
                        <p class="kv-setting-desc">Xóa vĩnh viễn tài khoản và dữ liệu cá nhân</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-row-btn is-danger" data-setting-action="delete-account">Xóa</button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 2. Giao diện & Hiển thị -->
            <div id="kvDisplayGroup" class="kv-setting-group" data-setting-group="display">
              <button type="button" id="kvDisplayGroupBtn" class="kv-setting-group-head" aria-expanded="false" aria-controls="kvDisplayGroupBody">
                <div class="kv-setting-left">
                  <span class="kv-setting-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="2.5" y="3.5" width="19" height="13" rx="2.2"/>
                      <line x1="8" y1="20.5" x2="16" y2="20.5"/>
                      <line x1="12" y1="16.5" x2="12" y2="20.5"/>
                    </svg>
                  </span>
                  <div class="kv-setting-meta">
                    <h3 class="kv-setting-name">Giao diện &amp; Hiển thị</h3>
                    <p id="kvDisplayGroupSummary" class="kv-setting-desc">Chế độ giao diện và hiệu ứng</p>
                  </div>
                </div>
                ${chevronMarkup()}
              </button>

              <div id="kvDisplayGroupWrap" class="kv-setting-group-wrap">
                <div class="kv-setting-group-inner">
                  <div id="kvDisplayGroupBody" class="kv-setting-group-body">
                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Chế độ giao diện</h4>
                        <p id="kvSettingModeDesc" class="kv-setting-desc">Đang dùng: Không gian 3D (Hố đen)</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" id="kvOpenModeSwitchBtn" class="kv-row-btn">Đổi giao diện</button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow" data-lite-motion-row>
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Chuyển động &amp; Hiệu ứng</h4>
                        <p id="kvMotionSettingDesc" class="kv-setting-desc">Áp dụng cho Giao diện Nhẹ</p>
                      </div>
                      <div class="kv-setting-right">
                        <div class="kv-seg" data-motion-seg role="radiogroup" aria-label="Chuyển động và hiệu ứng Giao diện Nhẹ" style="--seg-idx: 0">
                          <span class="kv-seg-thumb" aria-hidden="true"></span>
                          ${motionButtonsMarkup}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 3. Thông báo học tập -->
            <div id="kvNotifGroup" class="kv-setting-group" data-setting-group="notifications">
              <button type="button" class="kv-setting-group-head" aria-expanded="false" aria-controls="kvNotifGroupBody">
                <div class="kv-setting-left">
                  <span class="kv-setting-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/>
                      <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                    </svg>
                  </span>
                  <div class="kv-setting-meta">
                    <h3 class="kv-setting-name">Thông báo học tập</h3>
                    <p id="kvNotifGroupSummary" class="kv-setting-desc">Thông báo trên web và email</p>
                  </div>
                </div>
                ${chevronMarkup()}
              </button>

              <div class="kv-setting-group-wrap">
                <div class="kv-setting-group-inner">
                  <div id="kvNotifGroupBody" class="kv-setting-group-body">
                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Thông báo trên thiết bị</h4>
                        <p class="kv-setting-desc" data-push-device-desc="1">Nhận tin bài tập và kết quả duyệt ngay khi không mở trang.</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-switch" role="switch" aria-checked="false" aria-label="Bật thông báo trên thiết bị này" data-push-device-switch="1">
                          <span class="kv-switch-knob" aria-hidden="true"></span>
                        </button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Kết quả duyệt bài</h4>
                        <p class="kv-setting-desc">Nhận thông báo khi bài đóng góp có kết quả duyệt</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-switch" role="switch" aria-checked="true" aria-label="Bật thông báo kết quả duyệt bài" data-notif-channel="web" data-notif-key="review_result">
                          <span class="kv-switch-knob" aria-hidden="true"></span>
                        </button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Bài tập và thông báo lớp</h4>
                        <p class="kv-setting-desc">Nhận thông báo khi lớp có bài tập hoặc tin mới</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-switch" role="switch" aria-checked="true" aria-label="Bật thông báo bài tập lớp" data-notif-channel="web" data-notif-key="class_posts">
                          <span class="kv-switch-knob" aria-hidden="true"></span>
                        </button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Yêu cầu vào trường, lớp</h4>
                        <p class="kv-setting-desc">Nhận thông báo về yêu cầu tham gia trường, lớp</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-switch" role="switch" aria-checked="true" aria-label="Bật thông báo yêu cầu trường và lớp" data-notif-channel="web" data-notif-key="join_requests">
                          <span class="kv-switch-knob" aria-hidden="true"></span>
                        </button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Thông báo qua email</h4>
                        <p class="kv-setting-desc">Nhận email khi có bài cần duyệt hoặc kết quả duyệt</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-switch" role="switch" aria-checked="true" aria-label="Bật thông báo qua email" data-notif-channel="email" data-notif-key="review_result">
                          <span class="kv-switch-knob" aria-hidden="true"></span>
                        </button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Hộp thư thông báo</h4>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-row-btn is-secondary" data-setting-action="open-inbox">Mở hộp thư</button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- 4. Góp ý & Báo lỗi -->
            <div id="kvFeedbackGroup" class="kv-setting-group" data-setting-group="feedback">
              <button type="button" class="kv-setting-group-head" aria-expanded="false" aria-controls="kvFeedbackGroupBody">
                <div class="kv-setting-left">
                  <span class="kv-setting-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                    </svg>
                  </span>
                  <div class="kv-setting-meta">
                    <h3 class="kv-setting-name">Góp ý &amp; Báo lỗi</h3>
                    <p class="kv-setting-desc">Gửi phản hồi hoặc theo dõi trạng thái xử lý</p>
                  </div>
                </div>
                ${chevronMarkup()}
              </button>

              <div class="kv-setting-group-wrap">
                <div class="kv-setting-group-inner">
                  <div id="kvFeedbackGroupBody" class="kv-setting-group-body">
                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Gửi góp ý hoặc báo lỗi</h4>
                        <p class="kv-setting-desc">Gửi trực tiếp tới quản trị viên</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-row-btn" data-setting-action="feedback-compose">Viết góp ý</button>
                      </div>
                    </div>

                    <div class="kv-setting-subrow">
                      <div class="kv-setting-submeta">
                        <h4 class="kv-setting-subname">Góp ý đã gửi</h4>
                        <p class="kv-setting-desc">Theo dõi trạng thái và phản hồi</p>
                      </div>
                      <div class="kv-setting-right">
                        <button type="button" class="kv-row-btn is-secondary" data-setting-action="feedback-history">Xem lịch sử</button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(overlay);

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay || e.target.closest('[data-close-modal]')) {
          modals.closePortalModal(overlay);
        }
      });

      overlay.querySelectorAll('.kv-setting-group[data-setting-group]').forEach((group) => {
        const key = group.dataset.settingGroup;
        const headBtn = group.querySelector('.kv-setting-group-head');
        const wrap = group.querySelector('.kv-setting-group-wrap');
        if (wrap && 'inert' in wrap) wrap.inert = true;

        headBtn?.addEventListener('click', () => {
          const isOpen = group.classList.contains('is-open');
          setSettingGroupExpanded(overlay, key, !isOpen);
        });
      });

      overlay.querySelector('#kvOpenModeSwitchBtn')?.addEventListener('click', () => {
        modals.openModeSwitchModal();
      });

      modals.bindMotionSegGroup(overlay.querySelector('.kv-seg[data-motion-seg]'));

      overlay.querySelectorAll('.kv-switch[data-notif-channel]').forEach((sw) => {
        sw.addEventListener('click', () => {
          const channel = sw.dataset.notifChannel;
          const key = sw.dataset.notifKey;
          const nextVal = sw.getAttribute('aria-checked') !== 'true';
          sw.setAttribute('aria-checked', String(nextVal));
          if (window.KV_SETTINGS?.toggleNotifPref) {
            window.KV_SETTINGS.toggleNotifPref(channel, key, nextVal, overlay);
          }
        });
      });

      const pushSwitch = overlay.querySelector('[data-push-device-switch]');
      if (pushSwitch) {
        pushSwitch.addEventListener('click', () => {
          const nextVal = pushSwitch.getAttribute('aria-checked') !== 'true';
          pushSwitch.setAttribute('aria-checked', String(nextVal));
          window.KV_SETTINGS?.toggleDevicePush?.(nextVal, overlay);
        });
      }

      overlay.querySelectorAll('[data-setting-action]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const action = btn.dataset.settingAction;
          if (!window.KV_SETTINGS?.runAction) {
            toast('Đang tải tính năng, vui lòng thử lại sau giây lát.');
            return;
          }
          modals.closePortalModal(overlay, { immediate: true });
          window.KV_SETTINGS.runAction(action);
        });
      });

      return overlay;
    }

    function openSettingsModal(options = {}) {
      closeAccountMenu(true);
      const modals = getModeModals();
      if (window.KV_SHELL?.openProfile) {
        modals.closeOpenPortalOverlaysForShell();
        if (window.KV_SHELL.getActivePageId?.() !== 'profile') {
          window.KV_SHELL.openProfile();
        }
        return;
      }
      const keepBackdrop = modals.closeOtherInfoModalsForHandoff('#settingsOverlay');
      const overlay = ensureSettingsOverlay();
      collapseAllSettingGroups(overlay);
      if (options && options.expandDisplay) {
        setSettingGroupExpanded(overlay, 'display', true);
      }
      if (options && options.expandGroup) {
        setSettingGroupExpanded(overlay, options.expandGroup, true);
      }
      syncSettingsDisplayUI();

      overlay.hidden = false;
      modals.syncModalBodyState();
      modals.animateModalOpen(overlay, { keepBackdrop });
    }

    // ---------- Tài khoản góc phải (#me / #avatar / #menu) ----------
    function closeAccountMenu(immediate = false) {
      const menu = $('#menu');
      const avatar = $('#avatar');
      window.KV_NAV_STACK?.remove?.('kv-portal-menu');
      if (!menu || menu.hidden) return;
      if (avatar) avatar.setAttribute('aria-expanded', 'false');

      const finish = () => {
        menu._closing = false;
        menu.hidden = true;
        menu.style.pointerEvents = '';
        if (window.gsap) window.gsap.set(menu, { clearProps: 'transform,opacity' });
      };

      const motion = getEffectiveMotion();
      if (immediate || !window.gsap || motion === 'fast') {
        if (window.gsap) window.gsap.killTweensOf(menu);
        finish();
        return;
      }

      if (menu._closing) return;
      menu._closing = true;
      menu.style.pointerEvents = 'none';
      window.gsap.killTweensOf(menu);

      window.gsap.to(menu, {
        opacity: 0,
        scale: 0.16,
        duration: 0.22,
        ease: 'power2.in',
        onComplete: finish,
      });
    }

    function openAccountMenu() {
      const menu = $('#menu');
      const avatar = $('#avatar');
      if (!menu || !avatar) return;

      menu._closing = false;
      menu.style.pointerEvents = '';
      menu.hidden = false;
      avatar.setAttribute('aria-expanded', 'true');
      window.KV_NAV_STACK?.push?.({
        id: 'kv-portal-menu',
        priority: 25,
        trackHistory: false,
        isOpen: () => Boolean(menu && !menu.hidden && !menu._closing),
        onBack: () => closeAccountMenu(),
      });

      if (!window.gsap) return;
      window.gsap.killTweensOf(menu);
      const motion = getEffectiveMotion();
      if (motion === 'fast') {
        window.gsap.set(menu, { clearProps: 'transform,opacity' });
        return;
      }
      window.gsap.fromTo(
        menu,
        { opacity: 0, scale: 0.16 },
        { opacity: 1, scale: 1, duration: 0.35, ease: 'back.out(1.28)', clearProps: 'transform,opacity' }
      );
    }

    function syncTopAccount(user) {
      const me = $('#me');
      const letterEl = $('#avatarLetter');
      const whoEl = $('#who');
      const metaEl = $('#whoMeta');
      const providerEl = $('#whoProvider');
      const displayName = user?.name || 'Bạn';
      const email = (user?.email || '').trim();
      const provider = String(user?.provider || '').toLowerCase();

      if (letterEl) letterEl.textContent = displayName[0].toUpperCase();
      if (whoEl) whoEl.textContent = displayName;
      if (metaEl) {
        metaEl.textContent = email;
        metaEl.hidden = !email;
      }
      if (providerEl) {
        const providerLabel =
          provider === 'google'
            ? 'Tài khoản Google'
            : email
              ? 'Tài khoản Email'
              : '';
        providerEl.textContent = providerLabel;
        providerEl.hidden = !providerLabel;
      }
      if (me) me.hidden = false;
      window.KV_PROFILE?.syncOuterTopAvatar?.();
      window.KV_SHELL?.refreshDockVisibility?.();
    }

    function bindAccountControls() {
      const avatar = $('#avatar');
      const menu = $('#menu');

      if (avatar && menu) {
        avatar.addEventListener('click', (e) => {
          e.stopPropagation();
          if (menu.hidden || menu._closing) {
            openAccountMenu();
          } else {
            closeAccountMenu();
          }
        });
      }

      $('#logout')?.addEventListener('click', logout);

      document.addEventListener('click', (e) => {
        if (!e.target.closest('#me')) closeAccountMenu();
      });

      // Capture phase để đóng modal/menu của portal trước khi Esc ảnh hưởng tới 3D hoặc Lite bên dưới
      document.addEventListener(
        'keydown',
        (e) => {
          if (e.key !== 'Escape') return;
          if (window.KV_NAV_STACK?.hasActive?.()) return;
          if (getModeModals().closeAnyInfoModal()) {
            e.preventDefault();
            e.stopImmediatePropagation();
            return;
          }
          const m = $('#menu');
          if (m && !m.hidden) {
            e.preventDefault();
            e.stopImmediatePropagation();
            closeAccountMenu();
          }
        },
        true
      );
    }

    return {
      openAccountMenu,
      closeAccountMenu,
      syncTopAccount,
      bindAccountControls,
      openAccountModal,
      refreshAccountOverlay,
      openSettingsModal,
      syncSettingsDisplayUI,
      collapseAllSettingGroups,
    };
  }

  window.KVPortalParts = window.KVPortalParts || {};
  window.KVPortalParts.accountMenu = {
    create: createAccountMenu,
  };
})();
