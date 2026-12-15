/**
 * js/lite/lite-state.js
 * State, tùy chọn chuyển động (full / fast), bộ định tuyến hash (#mon=&muc= + fallback #slug/sec),
 * khóa cuộn không giật, nút Quay về và thông báo Toast dạng viên thuốc trên cùng cho Giao diện Nhẹ.
 */
(function (global) {
  'use strict';

  const MOTION_KEY = 'knowverse_lite_motion';
  const reducedMotionMq = global.matchMedia ? global.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  function sd() {
    return global.StudyData || {};
  }

  function resolveDefaultGrade() {
    const grades = Array.isArray(sd().GRADES) ? sd().GRADES : [{ grade: 12, label: 'Khối 12', active: true }];
    return (grades.find((g) => g.active) || grades[grades.length - 1] || { grade: 12 }).grade;
  }

  const state = {
    grade: resolveDefaultGrade(),
    scope: 'chung',
    user: null,
    subject: null,
    section: null,
    gradeAccordionOpen: false,
  };

  let motionPref = readStoredMotionPref();
  let toastTimer = 0;

  function readStoredMotionPref() {
    try {
      const saved = global.localStorage.getItem(MOTION_KEY);
      if (saved === 'full' || saved === 'fast') return saved;
    } catch (_) {
      /* Trình duyệt chặn storage -> dùng mặc định */
    }
    return reducedMotionMq.matches ? 'fast' : 'full';
  }

  function qs(selector, root) {
    return (root || document).querySelector(selector);
  }

  function qsa(selector, root) {
    return Array.from((root || document).querySelectorAll(selector));
  }

  function applyMotionAttr() {
    const root = document.documentElement;
    if (root && (document.body?.classList.contains('lite') || root.classList.contains('lite-root'))) {
      root.dataset.motion = motionPref;
    }
  }

  function getMotionPref() {
    return motionPref;
  }

  function setMotionPref(value, onChanged) {
    if (value !== 'full' && value !== 'fast') return;
    motionPref = value;
    try {
      global.localStorage.setItem(MOTION_KEY, value);
    } catch (_) {
      /* Áp dụng trong phiên */
    }
    applyMotionAttr();
    if (typeof onChanged === 'function') onChanged(value);
  }

  function isReduced() {
    return motionPref !== 'full';
  }

  function escapeHtml(text) {
    return String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normalizeText(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .trim();
  }

  /** Quy tắc chia cột lưới Trang chủ đúng chuẩn HEAD: <=1->1, <=5->N, 6->3, >6->min(5, ceil(N/2)). */
  function computeSubjectGridCols(total) {
    if (total <= 1) return 1;
    if (total <= 5) return total;
    if (total === 6) return 3;
    return Math.min(5, Math.ceil(total / 2));
  }

  function parseHash() {
    const raw = (global.location.hash || '').replace(/^#\/?/, '').trim();
    if (!raw || raw.startsWith('bai/') || raw.startsWith('de/')) {
      return { subject: null, section: null };
    }

    const lt = global.LiteTheme;
    const subjects = sd().SUBJECTS || {};
    const sections = sd().SUBJECT_SECTIONS || [];

    // 1. Định dạng chuẩn HEAD: #mon=<slug>&muc=<sec>
    const params = new URLSearchParams(raw);
    const paramMon = params.get('mon');
    const paramMuc = params.get('muc');
    if (paramMon) {
      const subjectName = lt ? lt.nameOfSlug(paramMon) : null;
      if (!subjectName || !subjects[subjectName]) return { subject: null, section: null };
      const validSection = paramMuc && sections.some((s) => s.key === paramMuc) ? paramMuc : null;
      return { subject: subjectName, section: validSection };
    }

    // 2. Dự phòng định dạng cũ #slug/sec
    const parts = raw.split('/').filter(Boolean);
    const subjectName = parts[0] && lt ? lt.nameOfSlug(parts[0]) : null;
    if (!subjectName || !subjects[subjectName]) return { subject: null, section: null };
    const validSection = parts[1] && sections.some((s) => s.key === parts[1]) ? parts[1] : null;
    return { subject: subjectName, section: validSection };
  }

  function buildHash(subjectName, sectionKey) {
    const lt = global.LiteTheme;
    if (!subjectName || !lt) return '#/';
    const slug = lt.slugOf(subjectName);
    if (!sectionKey) return `#mon=${slug}`;
    return `#mon=${slug}&muc=${encodeURIComponent(sectionKey)}`;
  }

  function showBackButton(show) {
    const backBtn = qs('#liteBack');
    if (!backBtn) return;
    const gsap = global.gsap;

    if (show && backBtn.hidden) {
      if (gsap) gsap.killTweensOf(backBtn);
      backBtn.hidden = false;
      if (gsap && !isReduced()) {
        gsap.fromTo(
          backBtn,
          { x: -12, scale: 0.82, autoAlpha: 0 },
          {
            x: 0,
            scale: 1,
            autoAlpha: 1,
            duration: 0.38,
            ease: 'back.out(1.9)',
            clearProps: 'transform,opacity,visibility',
          }
        );
      } else if (gsap) {
        gsap.set(backBtn, { clearProps: 'transform,opacity,visibility' });
      }
    } else if (!show && !backBtn.hidden) {
      if (gsap) gsap.killTweensOf(backBtn);
      backBtn.hidden = true;
    }
  }

  function updateScrollLockVar() {
    // Trang Lite ẩn thanh cuộn (scrollbar-width: none) nên gutter thực = 0px -> không giật ngang 15px trên Windows
    const actualGutter = Math.max(0, global.innerWidth - document.documentElement.clientWidth);
    document.documentElement.style.setProperty('--sbw', `${actualGutter}px`);
  }

  let lockedScrollY = null;

  function lockScroll() {
    if (document.body.classList.contains('scroll-locked')) return;
    lockedScrollY = Math.max(0, global.scrollY || 0);
    updateScrollLockVar();
    global.LiteMotionFX?.stopPageLenis?.();
    document.body.classList.add('scroll-locked');
  }

  function unlockScroll() {
    document.body.classList.remove('scroll-locked');
    document.documentElement.style.removeProperty('--sbw');
    const restoreY = typeof lockedScrollY === 'number' ? lockedScrollY : null;
    lockedScrollY = null;
    if (
      restoreY !== null &&
      !document.body.classList.contains('kv-modal-open') &&
      !document.body.classList.contains('kv-shell-open') &&
      Math.abs((global.scrollY || 0) - restoreY) > 1
    ) {
      global.LiteMotionFX?.scrollPageInstant?.(restoreY);
    }
    global.LiteMotionFX?.startPageLenis?.();
  }

  function toast(msg, ms) {
    const el = qs('#liteToast');
    if (!el) return;
    clearTimeout(toastTimer);

    const gsap = global.gsap;
    el.textContent = String(msg || '');
    el.hidden = false;

    if (gsap && !isReduced()) {
      gsap.killTweensOf(el);
      gsap.fromTo(
        el,
        { y: -16, autoAlpha: 0, scale: 0.88 },
        { y: 0, autoAlpha: 1, scale: 1, duration: 0.38, ease: 'appleBounce', overwrite: 'auto' }
      );
    } else if (gsap) {
      gsap.killTweensOf(el);
      gsap.set(el, { clearProps: 'transform,opacity,visibility' });
    }

    toastTimer = setTimeout(() => {
      if (gsap && !isReduced()) {
        gsap.to(el, {
          y: -10,
          autoAlpha: 0,
          scale: 0.94,
          duration: 0.24,
          ease: 'appleSpring',
          overwrite: 'auto',
          onComplete: () => {
            el.hidden = true;
            gsap.set(el, { clearProps: 'transform,opacity,visibility' });
          },
        });
      } else {
        el.hidden = true;
      }
    }, ms || 2500);
  }

  function getSubjectThemeInfo(subjectName) {
    const subjects = sd().SUBJECTS || {};
    const info = subjects[subjectName];
    if (info?.theme) return info.theme;
    return global.LiteTheme?.getTheme(subjectName);
  }

  applyMotionAttr();

  global.LiteState = {
    state,
    qs,
    qsa,
    applyMotionAttr,
    getMotionPref,
    setMotionPref,
    isReduced,
    escapeHtml,
    normalizeText,
    computeSubjectGridCols,
    parseHash,
    buildHash,
    showBackButton,
    updateScrollLockVar,
    lockScroll,
    unlockScroll,
    toast,
    getSubjectThemeInfo,
  };
})(window);
