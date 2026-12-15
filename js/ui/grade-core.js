/**
 * js/ui/grade-core.js
 * Hiển thị số Khối (12) gắn liền với tâm Hố đen:
 * - Đường kính nút (.core-btn) phủ kín 100% vùng bóng đen thực tế (2.04 * core.r, chạm đúng mép trong vành photon).
 * - Khi người dùng Pan hoặc Zoom xa gần: nút Khối và cả vòng chọn 10 · 11 · 12 di chuyển & co giãn 1:1 cùng Hố đen.
 */
(function (global) {
  'use strict';

  function createGradeCore(layerEl, options = {}) {
    const {
      grades = global.StudyData.GRADES,
      initialGrade = 12,
      onChangeGrade,
      onLockedGrade,
    } = options;
    const { clamp, getUiScale } = global.UIMotion;

    let currentGrade = initialGrade;
    let classModeName = null;
    let isOpen = false;
    let lastRadius = 48;

    function formatClassShort(raw) {
      const text = typeof raw === 'string' ? raw : (raw && (raw.name || raw.label));
      const clean = String(text || '').trim().replace(/^lớp\s+/i, '').trim();
      return clean || null;
    }

    const root = document.createElement('div');
    root.id = 'gradeCore';
    root.className = 'pin';

    const coreBtn = document.createElement('button');
    coreBtn.type = 'button';
    coreBtn.className = 'core-btn';
    coreBtn.setAttribute('aria-haspopup', 'true');
    coreBtn.setAttribute('aria-expanded', 'false');
    coreBtn.setAttribute('aria-label', `Khối ${currentGrade}. Bấm để chọn khối.`);

    const capEl = document.createElement('span');
    capEl.className = 'core-cap';
    capEl.textContent = 'KHỐI';

    const numEl = document.createElement('span');
    numEl.className = 'core-num';
    numEl.textContent = String(currentGrade);

    coreBtn.append(capEl, numEl);

    const picker = document.createElement('div');
    picker.className = 'grade-picker';
    picker.hidden = true;

    const anglesDeg = [-145, -90, -35];
    const optButtons = grades.map((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'grade-opt' + (item.grade === currentGrade ? ' is-active' : '') + (!item.active ? ' is-locked' : '');
      btn.dataset.grade = String(item.grade);
      btn.setAttribute('aria-label', `${item.label} (${item.status})`);

      const press = document.createElement('span');
      press.className = 'press';

      const b = document.createElement('b');
      b.textContent = String(item.grade);

      const small = document.createElement('small');
      small.textContent = item.status;

      press.append(b, small);
      btn.appendChild(press);
      picker.appendChild(btn);

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!item.active) {
          if (global.gsap) {
            global.gsap.fromTo(press, { x: -5 }, { x: 0, duration: 0.42, ease: 'elastic.out(1.4, 0.3)' });
          }
          onLockedGrade?.(item);
          return;
        }
        setGrade(item.grade);
        close();
      });

      return { btn, item, angleRad: (anglesDeg[idx] ?? (-140 + idx * 50)) * (Math.PI / 180) };
    });

    root.append(picker, coreBtn);
    layerEl.appendChild(root);

    function computeOptionMetrics() {
      const uiScale = getUiScale();
      const ringR = Math.max(28, lastRadius * 1.95);
      const optScale = clamp(lastRadius / Math.max(24, 52 * uiScale), 0.28, 1.25);
      return { ringR, optScale };
    }

    function open() {
      if (isOpen || classModeName) return;
      isOpen = true;
      root.classList.add('is-open');
      coreBtn.setAttribute('aria-expanded', 'true');
      picker.hidden = false;
      global.KV_NAV_STACK?.push?.({
        id: 'kv-3d-grade-core',
        priority: 30,
        trackHistory: false,
        isOpen: () => isOpen,
        onBack: () => close(),
      });

      const { ringR, optScale } = computeOptionMetrics();
      optButtons.forEach(({ btn, angleRad }, i) => {
        const tx = Math.cos(angleRad) * ringR;
        const ty = Math.sin(angleRad) * ringR;
        if (global.gsap) {
          global.gsap.killTweensOf(btn);
          global.gsap.fromTo(
            btn,
            { xPercent: -50, yPercent: -50, x: 0, y: 0, scale: 0.2 * optScale, opacity: 0 },
            {
              xPercent: -50,
              yPercent: -50,
              x: tx,
              y: ty,
              scale: optScale,
              opacity: 1,
              duration: 0.48,
              delay: i * 0.035,
              ease: 'appleBounce',
              overwrite: 'auto',
            }
          );
        } else {
          btn.style.transform = `translate3d(calc(-50% + ${tx}px), calc(-50% + ${ty}px), 0) scale(${optScale})`;
          btn.style.opacity = '1';
        }
      });
    }

    function close() {
      if (!isOpen) return;
      isOpen = false;
      global.KV_NAV_STACK?.remove?.('kv-3d-grade-core');
      root.classList.remove('is-open');
      coreBtn.setAttribute('aria-expanded', 'false');

      optButtons.forEach(({ btn }, i) => {
        if (global.gsap) {
          global.gsap.to(btn, {
            xPercent: -50,
            yPercent: -50,
            x: 0,
            y: 0,
            scale: 0.2,
            opacity: 0,
            duration: 0.28,
            ease: 'appleSpring',
            overwrite: 'auto',
            onComplete: () => {
              if (!isOpen && i === optButtons.length - 1) picker.hidden = true;
            },
          });
        } else {
          picker.hidden = true;
        }
      });
    }

    function toggle() {
      if (classModeName) return;
      if (isOpen) close();
      else open();
    }

    function setClassMode(classInfo) {
      const nextShort = formatClassShort(classInfo);
      classModeName = nextShort;

      if (classModeName) {
        if (isOpen) close();
        root.classList.add('is-class-mode');
        const len = classModeName.length;
        root.dataset.classLen = len <= 2 ? 'short' : len <= 4 ? 'md' : len <= 6 ? 'lg' : 'xl';
        capEl.textContent = 'LỚP';
        numEl.textContent = classModeName;
        coreBtn.removeAttribute('aria-haspopup');
        coreBtn.setAttribute('aria-expanded', 'false');
        coreBtn.setAttribute('aria-label', `Đang xem Lớp ${classModeName}`);
      } else {
        root.classList.remove('is-class-mode');
        delete root.dataset.classLen;
        capEl.textContent = 'KHỐI';
        numEl.textContent = String(currentGrade);
        coreBtn.setAttribute('aria-haspopup', 'true');
        coreBtn.setAttribute('aria-expanded', String(isOpen));
        coreBtn.setAttribute('aria-label', `Khối ${currentGrade}. Bấm để chọn khối.`);
      }
    }

    function setGrade(g) {
      currentGrade = g;
      if (!classModeName) {
        numEl.textContent = String(g);
        coreBtn.setAttribute('aria-label', `Khối ${g}. Bấm để chọn khối.`);
      }
      for (const { btn, item } of optButtons) {
        btn.classList.toggle('is-active', item.grade === g);
      }
      onChangeGrade?.(g);
    }

    coreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
    });

    document.addEventListener('pointerdown', (e) => {
      if (isOpen && !root.contains(e.target)) close();
    });

    function updateFrame(frame) {
      const { core, focusProgress = 0, region } = frame;
      const overviewProgress = clamp(1 - focusProgress, 0, 1);
      const show = overviewProgress > 0.004;

      lastRadius = Math.max(1, core.r);
      // Nút tâm KHỐI trong suốt hoàn toàn, ôm khít đúng 2.0 * core.r (bóng đen thực tế của hố đen) và co giãn 1:1 theo World
      const diameter = Math.max(2, core.r * 2.0);
      root.style.transform = `translate3d(${core.x.toFixed(2)}px, ${core.y.toFixed(2)}px, 0)`;
      root.classList.toggle('is-small', diameter < 38);
      coreBtn.style.setProperty('--core-d', `${diameter.toFixed(2)}px`);

      layerEl.hidden = !show;
      layerEl.inert = !!region || overviewProgress < 0.85;
      if (!show) {
        if (isOpen) close();
        return;
      }

      layerEl.style.opacity = overviewProgress.toFixed(3);

      // Bám sát theo hố đen ngay cả khi người dùng đang zoom / kéo pan lúc vòng chọn khối đang mở
      if (isOpen && !global.gsap?.isTweening(optButtons[0].btn)) {
        const { ringR, optScale } = computeOptionMetrics();
        for (const { btn, angleRad } of optButtons) {
          const tx = Math.cos(angleRad) * ringR;
          const ty = Math.sin(angleRad) * ringR;
          if (global.gsap) {
            global.gsap.set(btn, { xPercent: -50, yPercent: -50, x: tx, y: ty, scale: optScale });
          } else {
            btn.style.transform = `translate3d(calc(-50% + ${tx}px), calc(-50% + ${ty}px), 0) scale(${optScale})`;
          }
        }
      }
    }

    return {
      updateFrame,
      setGrade,
      setClassMode,
      close,
      get isOpen() { return isOpen; },
      get isClassMode() { return Boolean(classModeName); },
      get grade() { return currentGrade; },
    };
  }

  global.UIGradeCore = { createGradeCore };
})(window);
