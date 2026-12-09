/**
 * js/ui/hubs.js
 * Các hình tròn Môn học ở màn hình toàn cảnh:
 * - Giữ nguyên 100% đồ họa gốc (.hub tròn phát sáng 56px, .hub-corona 88px, vệ tinh .sat & .sat.is-planet 23px).
 * - Định vị & co giãn đồng bộ 1:1 theo Camera/World của blackhole.js.
 * - Bàn giao tức thời không chồng lớp (.hub & .hub-corona ẩn ngay khi SubjectSystem tiếp quản, vệ tinh thu gọn vào tâm môn).
 */
(function (global) {
  'use strict';

  function createHubsController(layerEl, options = {}) {
    const { subjects = global.StudyData.SUBJECTS, onSelectSubject } = options;
    const { clamp, getUiScale, fitCircleLabel } = global.UIMotion;
    const svgNS = 'http://www.w3.org/2000/svg';
    const entries = [];
    const hubCoords = new Map();
    let lastTime = null;
    let fittedUiKey = '';

    function fitAllHubLabels() {
      if (typeof fitCircleLabel !== 'function') return true;
      let allMeasured = entries.length > 0;
      for (const entry of entries) {
        const ok = fitCircleLabel(entry.titleEl, entry.btn, {
          singleWidthRatio: 0.84,
          wrapWidthRatio: 0.76,
          wrapHeightRatio: 0.68,
          minPx: 6.5,
          wrapThresholdPx: 9.5,
        });
        if (!ok) allMeasured = false;
      }
      return allMeasured;
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        fittedUiKey = '';
      });
    }

    function smoothStep(v, lo, hi) {
      const t = clamp((v - lo) / Math.max(0.0001, hi - lo), 0, 1);
      return t * t * (3 - 2 * t);
    }

    function applyHubTheme(group, info) {
      if (!group || !info) return;
      group.style.setProperty('--accent', info.accent || '#7dd3fc');
      group.style.setProperty('--glow', info.glow || 'rgba(125, 211, 252, 0.34)');
    }

    function build() {
      layerEl.replaceChildren();
      entries.length = 0;
      hubCoords.clear();
      fittedUiKey = '';

      const names = Object.keys(subjects);
      names.forEach((name, idx) => {
        const info = subjects[name];
        if (!info) return;
        const group = document.createElement('div');
        group.className = 'hub-group pin';
        applyHubTheme(group, info);

        const inner = document.createElement('div');
        inner.className = 'hub-inner';

        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('class', 'hub-spokes');
        svg.setAttribute('viewBox', '-160 -160 320 320');
        inner.appendChild(svg);

        const corona = document.createElement('div');
        corona.className = 'hub-corona';
        corona.setAttribute('aria-hidden', 'true');
        inner.appendChild(corona);

        const satData = (info.satellites || []).slice(0, 4);
        const reachList = [0.95, 1.16, 1.02, 1.22];
        const satEls = satData.map((sat, sIdx) => {
          const el = document.createElement('span');
          const isPlanet = sat.kind === 'icon' || sIdx === 3;
          el.className = 'sat' + (isPlanet ? ' is-planet' : '');
          el.textContent = sat.text;
          el.setAttribute('aria-hidden', 'true');
          inner.appendChild(el);

          const line = document.createElementNS(svgNS, 'line');
          line.setAttribute('x1', '0');
          line.setAttribute('y1', '0');
          svg.appendChild(line);

          const baseAngle = (sIdx / Math.max(1, satData.length)) * Math.PI * 2 + 0.55 + idx * 0.48;
          return {
            el,
            line,
            isPlanet,
            baseAngle,
            reach: reachList[sIdx % reachList.length],
            phase: sIdx * 1.7 + idx * 0.9,
          };
        });

        const displayFull = info.fullName || name;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hub';
        btn.setAttribute('aria-label', `Môn ${displayFull}`);
        if (displayFull !== name) btn.title = displayFull;

        const titleEl = document.createElement('span');
        titleEl.className = 'hub-name';
        titleEl.textContent = name;
        btn.appendChild(titleEl);

        inner.appendChild(btn);
        group.appendChild(inner);
        layerEl.appendChild(group);

        const entry = {
          name,
          info,
          group,
          inner,
          corona,
          btn,
          titleEl,
          satEls,
          hovered: false,
          hoverMix: 0,
          x: 0,
          y: 0,
        };

        btn.addEventListener('pointerenter', () => {
          entry.hovered = true;
          group.classList.add('is-hover');
        });
        btn.addEventListener('pointerleave', () => {
          entry.hovered = false;
          group.classList.remove('is-hover');
        });
        btn.addEventListener('click', () => {
          onSelectSubject?.(name);
        });

        entries.push(entry);
      });
    }

    function updateFrame(frame) {
      const {
        width,
        height,
        time,
        moving = false,
        focusProgress = 0,
        core,
        hubs,
        focus,
        zoom = 0.86,
        defaultZoom = 0.86,
      } = frame;
      const dt = lastTime === null ? 0.016 : clamp(time - lastTime, 0, 0.1);
      lastTime = time;
      const hoverEase = 1 - Math.exp(-dt * 11);

      const uiScale = getUiScale();
      const baseRadius = Math.max(46, 62 * uiScale);

      const overviewProgress = clamp(1 - focusProgress, 0, 1);
      const visible = overviewProgress > 0.004;
      layerEl.hidden = !visible;
      layerEl.inert = overviewProgress < 0.85;
      if (!visible) return;
      layerEl.style.opacity = '1';

      const uiKey = uiScale.toFixed(3);
      if (fittedUiKey !== uiKey && fitAllHubLabels()) {
        fittedUiKey = uiKey;
      }

      const activeFocusName = focus?.name || null;

      for (const entry of entries) {
        const projected = hubs.find((h) => h.name === entry.name);
        if (!projected) continue;

        const drawX = projected.x;
        const drawY = projected.y;
        // Giữ nguyên đúng công thức tỉ lệ chuẩn bản gốc (nền 0.90, nén phối cảnh 0.32x) nhân theo hệ số zoom toàn cảnh
        const baseScale = clamp(0.90 + ((projected.perspective || 1) - 1) * 0.32, 0.84, 1.12);
        const zoomFactor = Math.max(0.05, zoom / Math.max(0.01, defaultZoom));
        const groupScale = baseScale * zoomFactor;

        entry.x = drawX;
        entry.y = drawY;
        hubCoords.set(entry.name, { x: drawX, y: drawY, scale: groupScale });

        const isFocusedHub = activeFocusName === entry.name;
        const targetMix = (!moving && entry.hovered) ? 1 : 0;
        entry.hoverMix += (targetMix - entry.hoverMix) * hoverEase;

        let groupOpacity = 1;
        let satProgress = 1;

        if (isFocusedHub) {
          // Bàn giao chuẩn như bản gốc: ẩn ngay nút .hub & .hub-corona khi SubjectSystem hiện (focusProgress > 0.004)
          // để không bao giờ bị đè 2 chữ/2 vòng, còn cụm vệ tinh thu/bung mượt vào đúng tâm môn theo quỹ đạo 3D
          const systemActive = focusProgress > 0.004;
          satProgress = clamp((overviewProgress - 0.78) / 0.22, 0, 1);
          entry.btn.style.opacity = systemActive ? '0' : '';
          entry.btn.style.pointerEvents = systemActive ? 'none' : '';
          entry.corona.style.opacity = systemActive ? '0' : '';

          if (satProgress <= 0.005) {
            entry.group.style.opacity = '0';
            entry.group.style.pointerEvents = 'none';
            continue;
          }
          groupOpacity = 1;
        } else {
          if (entry.btn.style.opacity !== '' || entry.corona.style.opacity !== '') {
            entry.btn.style.opacity = '';
            entry.btn.style.pointerEvents = '';
            entry.corona.style.opacity = '';
          }
          groupOpacity = 1 - smoothStep(focusProgress, 0.45, 0.90);
          if (groupOpacity <= 0.004) {
            entry.group.style.opacity = '0';
            entry.group.style.pointerEvents = 'none';
            continue;
          }
        }

        const offMargin = Math.max(150, 190 * groupScale);
        const isOffScreen =
          drawX < -offMargin ||
          drawX > width + offMargin ||
          drawY < -offMargin ||
          drawY > height + offMargin;

        entry.group.style.opacity = isOffScreen ? '0' : groupOpacity.toFixed(3);
        entry.group.style.pointerEvents = (focusProgress > 0.12 || isOffScreen) ? 'none' : '';
        entry.group.style.transform = `translate3d(${drawX.toFixed(2)}px, ${drawY.toFixed(2)}px, 0) scale(${groupScale.toFixed(4)})`;
        entry.group.style.zIndex = String(entry.hovered ? 400 : Math.round(projected.depth * 100 + 100));

        if (isOffScreen) continue;

        const safeBhRx = core.r * 3.92 + 36 * uiScale * groupScale;
        const safeBhRy = core.r * 2.32 + 22 * uiScale * groupScale;
        const burst = (1 + 0.30 * entry.hoverMix) * satProgress;

        for (const sat of entry.satEls) {
          const wobbleA = Math.sin(time * 0.32 + sat.phase) * 0.08;
          const wobbleR = 1 + Math.cos(time * 0.45 + sat.phase) * 0.06;
          const theta = sat.baseAngle + time * 0.11 + wobbleA;
          const r = baseRadius * sat.reach * wobbleR * burst;
          let lx = Math.cos(theta) * r;
          let ly = Math.sin(theta) * r;

          const satScreenX = drawX + lx * groupScale;
          const satScreenY = drawY + ly * groupScale;
          const sdx = satScreenX - core.x;
          const sdy = satScreenY - core.y;
          const sNorm = Math.hypot(sdx / Math.max(1, safeBhRx), sdy / Math.max(1, safeBhRy));
          if (sNorm < 1 && groupScale > 0.05) {
            const sa = sNorm > 0.001 ? Math.atan2(sdy / safeBhRy, sdx / safeBhRx) : -Math.PI * 0.5;
            const pushedX = core.x + Math.cos(sa) * safeBhRx;
            const pushedY = core.y + Math.sin(sa) * safeBhRy;
            lx = (pushedX - drawX) / groupScale;
            ly = (pushedY - drawY) / groupScale;
          }

          sat.line.setAttribute('x2', lx.toFixed(1));
          sat.line.setAttribute('y2', ly.toFixed(1));

          const sScale = (1 + 0.12 * entry.hoverMix) * satProgress;
          sat.el.style.transform = `translate3d(calc(-50% + ${lx.toFixed(1)}px), calc(-50% + ${ly.toFixed(1)}px), 0) scale(${sScale.toFixed(3)})`;
          sat.el.style.opacity = clamp((0.84 + 0.16 * entry.hoverMix) * satProgress, 0, 1).toFixed(2);
        }
      }
    }

    function getHubPosition(name) {
      return hubCoords.get(name) || null;
    }

    function refreshTheme(subjectName) {
      for (const entry of entries) {
        if (subjectName && entry.name !== subjectName) continue;
        const latest = subjects[entry.name];
        if (!latest) continue;
        entry.info = latest;
        applyHubTheme(entry.group, latest);
      }
    }

    build();
    return {
      updateFrame,
      getHubPosition,
      refreshTheme,
      rebuild: build,
    };
  }

  global.UIHubs = { createHubsController };
})(window);
