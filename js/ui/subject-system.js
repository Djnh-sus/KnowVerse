/**
 * js/ui/subject-system.js
 * Hệ sao môn học khi mở môn (và thu lại khi bấm Quay về):
 * - Khôi phục 100% đồ họa & hiệu ứng bung/thu lò xo gốc của KnowVerse-main (4 vòng quỹ đạo, 3 hành tinh, công thức & 3 bảng
 *   bung tỏa có độ nảy back.out từ tâm môn, rồi thu gọn mượt về đúng tâm môn khi đóng).
 * - Đồng bộ vị trí (focus.x, focus.y) trực tiếp theo Camera 3D và nhân hệ số worldZoomFactor = min(1, zoom / 0.86)
 *   cùng độ trễ nhịp bung tương ứng khi mở từ trạng thái zoom xa -> không bao giờ bị hệ môn phóng to trước hố đen.
 */
(function (global) {
  'use strict';

  function createSubjectSystem(systemLayerEl, panelsController, options = {}) {
    const {
      subjects = global.StudyData.SUBJECTS,
      sections = global.StudyData.SUBJECT_SECTIONS,
      onOpenSection,
      onHoverSection,
    } = options;
    const { clamp, getUiScale, fitCircleLabel } = global.UIMotion;

    const svgNS = 'http://www.w3.org/2000/svg';
    let currentSubject = null;
    let isRetracting = false;
    let retractFrom = null;
    let retractBaseProgress = 1;
    let bounceTl = null;
    let root = null;
    let inner = null;
    let starEl = null;
    let starLabelEl = null;
    let starLabelTextEl = null;
    let fittedStarUiKey = '';
    let haloEl = null;
    let coronaEl = null;
    let orbitRings = [];
    let svgEl = null;
    let planetNodes = [];
    let formulaOrbs = [];
    const planetScreenCoords = new Map();

    function fitStarLabel() {
      if (typeof fitCircleLabel !== 'function' || !starLabelEl || !starLabelTextEl) return true;
      return fitCircleLabel(starLabelTextEl, starLabelEl, {
        singleWidthRatio: 0.84,
        wrapWidthRatio: 0.76,
        wrapHeightRatio: 0.68,
        minPx: 7.5,
        wrapThresholdPx: 11,
      });
    }

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        fittedStarUiKey = '';
      });
    }

    const spring = {
      star: 0,
      halo: 0,
      r0: 0,
      r1: 0,
      r2: 0,
      r3: 0,
      p0: 0,
      p1: 0,
      p2: 0,
      orbs: 0,
      cards: 0,
    };

    const RING_FACTORS = [
      { cls: 'r-inner', mul: 0.54 },
      { cls: 'r-main', mul: 1.00 },
      { cls: 'r-mid', mul: 1.28 },
      { cls: 'r-outer', mul: 1.54 },
    ];

    // 8 góc đặt trong 3 khe thoáng giữa 3 hành tinh (-145°, -35°, 90°) và 3 bảng
    const FORMULA_SPOKE_ANGLES_DEG = [-90, -112, -68, -175, 140, -5, 18, 40];
    const FORMULA_REACHES = [1.28, 1.52, 1.52, 1.30, 1.52, 1.30, 1.54, 1.30];

    function killBounceTimeline() {
      if (bounceTl) {
        bounceTl.kill();
        bounceTl = null;
      }
      if (global.gsap) global.gsap.killTweensOf(spring);
    }

    function triggerBounceIn(initialValues = null, extraDelay = 0) {
      isRetracting = false;
      retractFrom = null;
      retractBaseProgress = 1;
      killBounceTimeline();

      const d = Math.max(0, extraDelay);
      const reduced = Boolean(global.UIMotion?.isReduced);
      if (global.gsap && !reduced) {
        // Bắt đầu star ở 0.84 (khớp đường kính thực tế của nút tròn .hub),
        // còn halo bắt đầu ở 0.30 rồi bung tỏa ra ngoài cùng 4 vòng & 3 hành tinh trên 1 GSAP Timeline đồng bộ
        Object.assign(
          spring,
          initialValues || { star: 0.84, halo: 0.30, r0: 0, r1: 0, r2: 0, r3: 0, p0: 0, p1: 0, p2: 0, orbs: 0, cards: 0 }
        );

        bounceTl = global.gsap.timeline({ defaults: { overwrite: 'auto' } });
        bounceTl
          .to(spring, { star: 1, duration: 0.52, ease: 'appleSpring' }, d * 0.5)
          .to(spring, { halo: 1, duration: 0.58, ease: 'back.out(1.65)' }, 0.04 + d)
          .to(spring, { r0: 1, duration: 0.60, ease: 'back.out(2.1)' }, 0.12 + d)
          .to(spring, { r1: 1, duration: 0.66, ease: 'back.out(1.85)' }, 0.18 + d)
          .to(spring, { r2: 1, duration: 0.72, ease: 'back.out(1.75)' }, 0.24 + d)
          .to(spring, { r3: 1, duration: 0.78, ease: 'back.out(1.65)' }, 0.30 + d)
          .to(spring, { p0: 1, duration: 0.70, ease: 'back.out(1.95)' }, 0.20 + d)
          .to(spring, { p1: 1, duration: 0.72, ease: 'back.out(1.95)' }, 0.26 + d)
          .to(spring, { p2: 1, duration: 0.74, ease: 'back.out(1.95)' }, 0.32 + d)
          .to(spring, { orbs: 1, duration: 0.76, ease: 'back.out(1.75)' }, 0.28 + d)
          .to(spring, { cards: 1, duration: 0.60, ease: 'back.out(1.8)' }, 0.42 + d);
      } else {
        Object.assign(spring, { star: 1, halo: 1, r0: 1, r1: 1, r2: 1, r3: 1, p0: 1, p1: 1, p2: 1, orbs: 1, cards: 1 });
      }
    }

    function applySystemTheme(info) {
      if (!root || !info) return;
      const accent = info.accent || '#7dd3fc';
      root.style.setProperty('--accent', accent);
      root.style.setProperty('--glow', info.glow || 'rgba(125, 211, 252, 0.34)');
      for (const orb of formulaOrbs) {
        orb.line.setAttribute('stroke', accent);
      }
      for (const p of planetNodes) {
        p.spokeLine.setAttribute('stroke', accent);
        p.beakLine.setAttribute('stroke', accent);
      }
    }

    function buildForSubject(subjectName, extraDelay = 0) {
      systemLayerEl.replaceChildren();
      orbitRings = [];
      planetNodes = [];
      formulaOrbs = [];
      planetScreenCoords.clear();
      currentSubject = subjectName;

      const info = subjects[subjectName];
      if (!info) return;

      svgEl = document.createElementNS(svgNS, 'svg');
      svgEl.setAttribute('class', 'sys-svg');
      systemLayerEl.appendChild(svgEl);

      root = document.createElement('div');
      root.className = 'sys pin';
      applySystemTheme(info);

      inner = document.createElement('div');
      inner.className = 'sys-inner';

      RING_FACTORS.forEach((rf) => {
        const rEl = document.createElement('div');
        rEl.className = `sys-orbit ${rf.cls}`;
        inner.appendChild(rEl);
        orbitRings.push({ el: rEl, mul: rf.mul, lastW: '', lastH: '', lastOp: '' });
      });

      starEl = document.createElement('div');
      starEl.className = 'sys-star';
      coronaEl = document.createElement('div');
      coronaEl.className = 'sys-corona';
      haloEl = document.createElement('div');
      haloEl.className = 'sys-halo';
      const flare = document.createElement('div');
      flare.className = 'flare';
      haloEl.appendChild(flare);
      starEl.append(coronaEl, haloEl);

      const starLabel = document.createElement('div');
      starLabel.className = 'sys-label';
      const starLabelText = document.createElement('span');
      starLabelText.className = 'sys-label-text';
      starLabelText.textContent = subjectName;
      starLabel.appendChild(starLabelText);
      if (info.fullName && info.fullName !== subjectName) {
        starLabel.title = info.fullName;
      }
      starLabelEl = starLabel;
      starLabelTextEl = starLabelText;
      fittedStarUiKey = '';
      starEl.appendChild(starLabel);
      inner.appendChild(starEl);

      const sats = info.satellites || [];
      sats.forEach((sat, idx) => {
        const orb = document.createElement('span');
        orb.className = 'orb';
        orb.textContent = sat.text;
        orb.setAttribute('aria-hidden', 'true');
        inner.appendChild(orb);

        const fLine = document.createElementNS(svgNS, 'line');
        fLine.setAttribute('stroke', info.accent);
        fLine.setAttribute('stroke-width', '0.85');
        fLine.setAttribute('stroke-opacity', '0.26');
        svgEl.appendChild(fLine);

        const deg = FORMULA_SPOKE_ANGLES_DEG[idx % FORMULA_SPOKE_ANGLES_DEG.length];
        const reach = FORMULA_REACHES[idx % FORMULA_REACHES.length];
        formulaOrbs.push({
          el: orb,
          line: fLine,
          baseAngle: deg * (Math.PI / 180),
          reach,
          phase: idx * 1.43 + 0.5,
        });
      });

      sections.forEach((sec, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'planet';
        btn.dataset.key = sec.key;
        btn.setAttribute('aria-label', `${sec.title}: bấm để mở chi tiết`);

        const scaleWrap = document.createElement('span');
        scaleWrap.className = 'planet-scale';

        const body = document.createElement('span');
        body.className = 'planet-body';
        body.innerHTML = sec.iconSvg;

        const label = document.createElement('span');
        label.className = 'planet-label';
        label.textContent = sec.iconLabel;

        scaleWrap.append(body, label);
        btn.appendChild(scaleWrap);
        inner.appendChild(btn);

        const spokeLine = document.createElementNS(svgNS, 'line');
        spokeLine.setAttribute('stroke', info.accent);
        spokeLine.setAttribute('stroke-width', '1.6');
        spokeLine.setAttribute('stroke-dasharray', '4 4');
        spokeLine.setAttribute('stroke-opacity', '0.62');

        const glowLine = document.createElementNS(svgNS, 'line');
        glowLine.setAttribute('stroke', '#ffffff');
        glowLine.setAttribute('stroke-width', '1.2');
        glowLine.setAttribute('stroke-opacity', '0.38');

        const beakLine = document.createElementNS(svgNS, 'line');
        beakLine.setAttribute('stroke', info.accent);
        beakLine.setAttribute('stroke-width', '1.8');
        beakLine.setAttribute('stroke-opacity', '0.82');

        svgEl.append(spokeLine, glowLine, beakLine);

        btn.addEventListener('pointerenter', () => onHoverSection?.(sec.key));
        btn.addEventListener('pointerleave', () => onHoverSection?.(null));
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          onOpenSection?.(subjectName, sec.key);
        });

        planetNodes.push({
          sec,
          idx,
          btn,
          spokeLine,
          glowLine,
          beakLine,
          baseAngleRad: sec.angleDeg * (Math.PI / 180),
          lastTransform: '',
          lastOpacity: '',
        });
      });

      root.appendChild(inner);
      systemLayerEl.appendChild(root);

      triggerBounceIn(null, extraDelay);
    }

    function setHoveredKey(key) {
      for (const p of planetNodes) {
        const active = p.sec.key === key;
        p.btn.classList.toggle('is-linked-hover', active);
        p.spokeLine.setAttribute('stroke-width', active ? '2.6' : '1.6');
        p.spokeLine.setAttribute('stroke-opacity', active ? '0.98' : '0.62');
        p.glowLine.setAttribute('stroke-width', active ? '2.0' : '1.2');
        p.glowLine.setAttribute('stroke-opacity', active ? '0.75' : '0.38');
        p.beakLine.setAttribute('stroke-width', active ? '2.8' : '1.8');
        p.beakLine.setAttribute('stroke-opacity', active ? '1' : '0.82');
      }
    }

    function hide() {
      currentSubject = null;
      starLabelEl = null;
      starLabelTextEl = null;
      fittedStarUiKey = '';
      isRetracting = false;
      retractFrom = null;
      retractBaseProgress = 1;
      killBounceTimeline();
      systemLayerEl.hidden = true;
      systemLayerEl.replaceChildren();
      panelsController.hideAll();
    }

    function refreshCurrentTheme() {
      if (!currentSubject || !root) return;
      const info = subjects[currentSubject];
      if (!info) {
        hide();
        return;
      }
      applySystemTheme(info);
    }

    function refreshCurrentSubject() {
      if (!currentSubject) return;
      if (!subjects[currentSubject]) {
        hide();
        return;
      }
      buildForSubject(currentSubject, 0);
      panelsController.showForSubject(currentSubject, true);
    }

    function updateFrame(frame) {
      const { width, height, time, region, focus, zoom = 0.86, defaultZoom = 0.86 } = frame;
      const rawProgress = focus ? clamp(focus.progress ?? 1, 0, 1) : 0;

      if (!focus || rawProgress <= 0.004 || !subjects[focus.name]) {
        if (currentSubject !== null) hide();
        return;
      }

      // Khi mở từ trạng thái zoom xa (< 0.86), trì hoãn nhẹ nhịp bung để camera phóng hố đen & môn tới gần đồng thời
      const startZoom = focus.startZoom ?? zoom;
      const zoomLag = clamp((defaultZoom - startZoom) / Math.max(0.01, defaultZoom - 0.25), 0, 1);
      const extraDelay = zoomLag * 0.26;

      if (currentSubject !== focus.name) {
        buildForSubject(focus.name, extraDelay);
        panelsController.showForSubject(focus.name);
      } else if (!panelsController.isShown) {
        panelsController.showForSubject(focus.name);
      }

      const smoothCollapse = (t) => {
        const c = clamp(t, 0, 1);
        return c * c * (3 - 2 * c);
      };
      const getRetractValues = (prog) => {
        const u = clamp(prog / retractBaseProgress, 0, 1);
        const body = smoothCollapse((u - 0.14) / 0.86);
        const cards = smoothCollapse((u - 0.38) / 0.62);
        const f = retractFrom || { star: 1, halo: 1, r0: 1, r1: 1, r2: 1, r3: 1, p0: 1, p1: 1, p2: 1, orbs: 1, cards: 1 };
        return {
          star: 0.84 + (f.star - 0.84) * u,
          halo: 0.30 + (f.halo - 0.30) * body,
          r0: f.r0 * body,
          r1: f.r1 * body,
          r2: f.r2 * body,
          r3: f.r3 * body,
          p0: f.p0 * body,
          p1: f.p1 * body,
          p2: f.p2 * body,
          orbs: f.orbs * body,
          cards: f.cards * cards,
        };
      };

      if (!region && !isRetracting) {
        isRetracting = true;
        retractBaseProgress = Math.max(0.01, rawProgress);
        retractFrom = { ...spring };
        setHoveredKey(null);
        killBounceTimeline();
      } else if (region && isRetracting) {
        triggerBounceIn(getRetractValues(rawProgress), 0);
      }

      const ret = isRetracting ? getRetractValues(rawProgress) : null;
      const kStar = ret ? ret.star : spring.star;
      const kHalo = ret ? ret.halo : spring.halo;
      const kRings = ret
        ? [ret.r0, ret.r1, ret.r2, ret.r3]
        : [spring.r0, spring.r1, spring.r2, spring.r3];
      const kPlanets = ret
        ? [ret.p0, ret.p1, ret.p2]
        : [spring.p0, spring.p1, spring.p2];
      const kOrbs = ret ? ret.orbs : spring.orbs;
      const kCards = ret ? ret.cards : spring.cards;

      systemLayerEl.hidden = false;
      systemLayerEl.style.opacity = '1';
      systemLayerEl.inert = rawProgress < 0.85 || isRetracting;

      const uiScale = getUiScale();
      const uiKey = uiScale.toFixed(3);
      if (fittedStarUiKey !== uiKey && fitStarLabel()) {
        fittedStarUiKey = uiKey;
      }
      const minDim = Math.min(width, height);
      const isNarrow = width < 700;
      const isShort = height < 540;

      // Đồng bộ vị trí trực tiếp theo Camera 3D (focus.x, focus.y) & hệ số zoom của thế giới khi đang ở khoảng zoom xa (< 0.86)
      // - Khi mở từ zoom mặc định 0.86 -> 1.72: worldZoomFactor === 1.000 -> giống 100% hiệu ứng bung/thu gốc.
      // - Khi mở từ zoom xa 0.25 -> 1.72: worldZoomFactor đi 0.29 -> 1.00 cùng hố đen -> không bao giờ phóng to trước hố đen.
      const worldZoomFactor = clamp(zoom / Math.max(0.01, defaultZoom), 0.12, 1);
      const zoomedX = width * 0.5;
      const zoomedY = isShort ? height * 0.41 : height * 0.44;
      const starX = focus.x;
      const starY = focus.y;

      const nextRootTransform = `translate3d(${starX.toFixed(2)}px, ${starY.toFixed(2)}px, 0)`;
      if (root.dataset.lastTransform !== nextRootTransform) {
        root.dataset.lastTransform = nextRootTransform;
        root.style.transform = nextRootTransform;
      }

      if (starEl) {
        const effectiveStarScale = Math.max(0.01, kStar * worldZoomFactor);
        const nextStarTransform = `translate(-50%, -50%) scale(${effectiveStarScale.toFixed(4)})`;
        if (starEl.dataset.lastTransform !== nextStarTransform) {
          starEl.dataset.lastTransform = nextStarTransform;
          starEl.style.transform = nextStarTransform;
        }
      }

      if (haloEl) {
        const haloNorm = clamp((kHalo - 0.30) / 0.70, 0, 1);
        const haloScale = Math.max(0.01, kHalo);
        const haloOp = clamp((kHalo - 0.34) / 0.38, 0, 1);
        const nextHaloTransform = `scale(${haloScale.toFixed(3)})`;
        const nextHaloOp = haloOp.toFixed(2);
        if (haloEl.dataset.lastTransform !== nextHaloTransform) {
          haloEl.dataset.lastTransform = nextHaloTransform;
          haloEl.style.transform = nextHaloTransform;
        }
        if (haloEl.dataset.lastOp !== nextHaloOp) {
          haloEl.dataset.lastOp = nextHaloOp;
          haloEl.style.opacity = nextHaloOp;
        }
        if (coronaEl) {
          const softProgress = clamp(1 - haloNorm, 0, 1);
          const softScale = 0.68 + 0.39 * softProgress;
          const softOp = 0.84 * softProgress;
          const nextCoronaTransform = `translate(-50%, -50%) scale(${softScale.toFixed(3)})`;
          const nextCoronaOp = softOp.toFixed(2);
          if (coronaEl.dataset.lastTransform !== nextCoronaTransform) {
            coronaEl.dataset.lastTransform = nextCoronaTransform;
            coronaEl.style.transform = nextCoronaTransform;
          }
          if (coronaEl.dataset.lastOp !== nextCoronaOp) {
            coronaEl.dataset.lastOp = nextCoronaOp;
            coronaEl.style.opacity = nextCoronaOp;
          }
        }
      }

      const restBaseR = clamp(minDim * (isNarrow ? 0.20 : 0.185), 64 * uiScale, 150 * uiScale);
      const restRx = restBaseR;
      const restRy = restBaseR * (isShort ? 0.85 : 0.92);
      const planetRx = restRx * worldZoomFactor;
      const planetRy = restRy * worldZoomFactor;
      const starRimR = 30 * uiScale * worldZoomFactor;

      // 1. 4 vòng quỹ đạo (bung có độ nảy back.out từ tâm & thu mượt về tâm khi đóng)
      orbitRings.forEach((r, idx) => {
        const kr = Math.max(0, kRings[idx] ?? 1);
        const curRadius = planetRx * r.mul * kr;
        const rimFade = isRetracting ? clamp((curRadius - starRimR) / Math.max(1, 26 * uiScale * worldZoomFactor), 0, 1) : 1;
        const wStr = `${(curRadius * 2).toFixed(1)}px`;
        const hStr = `${(planetRy * r.mul * 2 * kr).toFixed(1)}px`;
        const opStr = (clamp(kr * (isRetracting ? 1.0 : 1.4), 0, 1) * rimFade).toFixed(2);
        if (r.lastW !== wStr) { r.lastW = wStr; r.el.style.width = wStr; }
        if (r.lastH !== hStr) { r.lastH = hStr; r.el.style.height = hStr; }
        if (r.lastOp !== opStr) { r.lastOp = opStr; r.el.style.opacity = opStr; }
      });

      // 2. Các công thức nhỏ trên vòng ngoài
      for (const orb of formulaOrbs) {
        const ko = Math.max(0, kOrbs);
        const wobbleA = Math.sin(time * 0.48 + orb.phase) * 0.035;
        const wobbleR = 1 + Math.cos(time * 0.42 + orb.phase) * 0.035;
        const a = orb.baseAngle + wobbleA;
        const rx = planetRx * orb.reach * wobbleR * ko;
        const ry = planetRy * orb.reach * wobbleR * ko;
        const ox = Math.cos(a) * rx;
        const oy = Math.sin(a) * ry;

        const s = Math.max(0.01, clamp(ko, 0, 1.25) * worldZoomFactor);
        const orbOp = isRetracting
          ? clamp((ko - 0.16) / 0.72, 0, 1)
          : clamp(ko * 1.25, 0, 1);

        orb.el.style.transform = `translate3d(calc(-50% + ${ox.toFixed(1)}px), calc(-50% + ${oy.toFixed(1)}px), 0) scale(${s.toFixed(3)})`;
        orb.el.style.opacity = orbOp.toFixed(2);

        orb.line.setAttribute('x1', starX.toFixed(1));
        orb.line.setAttribute('y1', starY.toFixed(1));
        orb.line.setAttribute('x2', (starX + ox).toFixed(1));
        orb.line.setAttribute('y2', (starY + oy).toFixed(1));
        orb.line.style.opacity = (isRetracting ? orbOp : clamp(ko, 0, 1)).toFixed(2);
      }

      // 3. 3 Icon Hành tinh mục (bung từ tâm ra vòng r-main & thu về tâm)
      for (const p of planetNodes) {
        const kp = Math.max(0, kPlanets[p.idx] ?? 1);
        let angle = p.baseAngleRad;
        if (isNarrow) {
          if (p.sec.key === 'ly-thuyet') angle = -132 * (Math.PI / 180);
          else if (p.sec.key === 'tu-luyen') angle = -48 * (Math.PI / 180);
          else angle = 90 * (Math.PI / 180);
        } else if (isShort) {
          if (p.sec.key === 'ly-thuyet') angle = -156 * (Math.PI / 180);
          else if (p.sec.key === 'tu-luyen') angle = -24 * (Math.PI / 180);
          else angle = 90 * (Math.PI / 180);
        }

        const lx = Math.cos(angle) * planetRx * kp;
        const ly = Math.sin(angle) * planetRy * kp;
        const pScale = Math.max(0.01, clamp(kp, 0, 1.25) * worldZoomFactor);

        const nextTransform = `translate3d(calc(-50% + ${lx.toFixed(2)}px), calc(-50% + ${ly.toFixed(2)}px), 0) scale(${pScale.toFixed(3)})`;
        if (p.lastTransform !== nextTransform) {
          p.lastTransform = nextTransform;
          p.btn.style.transform = nextTransform;
        }
        const planetOp = isRetracting
          ? clamp((kp - 0.18) / 0.68, 0, 1)
          : clamp(kp * 1.35, 0, 1);
        const nextOpacity = planetOp.toFixed(2);
        if (p.lastOpacity !== nextOpacity) {
          p.lastOpacity = nextOpacity;
          p.btn.style.opacity = nextOpacity;
        }

        const screenX = starX + lx;
        const screenY = starY + ly;
        const restX = zoomedX + Math.cos(angle) * restRx;
        const restY = zoomedY + Math.sin(angle) * restRy;
        planetScreenCoords.set(p.sec.key, { x: screenX, y: screenY, restX, restY, lx, ly });
      }

      // 4. 3 Bảng mô tả rút gọn (bung theo kCards * worldZoomFactor)
      const effectiveCardProgress = Math.max(0, kCards) * worldZoomFactor;
      panelsController.layoutCards(
        {
          ...frame,
          cardProgress: effectiveCardProgress,
          focus: { ...focus, x: starX, y: starY },
          restFocus: { x: zoomedX, y: zoomedY },
        },
        planetScreenCoords
      );

      // 5. Tia nối từ Ngôi sao -> Hành tinh -> Mũi bảng
      for (const p of planetNodes) {
        const coords = planetScreenCoords.get(p.sec.key);
        if (!coords) continue;
        const kp = clamp(kPlanets[p.idx] ?? 1, 0, 1);
        const lineOp = (isRetracting ? clamp((kp - 0.18) / 0.68, 0, 1) : kp).toFixed(2);

        p.spokeLine.setAttribute('x1', starX.toFixed(1));
        p.spokeLine.setAttribute('y1', starY.toFixed(1));
        p.spokeLine.setAttribute('x2', coords.x.toFixed(1));
        p.spokeLine.setAttribute('y2', coords.y.toFixed(1));
        p.spokeLine.style.opacity = lineOp;

        p.glowLine.setAttribute('x1', starX.toFixed(1));
        p.glowLine.setAttribute('y1', starY.toFixed(1));
        p.glowLine.setAttribute('x2', coords.x.toFixed(1));
        p.glowLine.setAttribute('y2', coords.y.toFixed(1));
        p.glowLine.style.opacity = lineOp;

        const tip = effectiveCardProgress > 0.04 ? panelsController.getCardTip(p.sec.key) : null;
        if (tip) {
          p.beakLine.setAttribute('x1', coords.x.toFixed(1));
          p.beakLine.setAttribute('y1', coords.y.toFixed(1));
          p.beakLine.setAttribute('x2', tip.x.toFixed(1));
          p.beakLine.setAttribute('y2', tip.y.toFixed(1));
          p.beakLine.style.display = '';
          p.beakLine.style.opacity = clamp(effectiveCardProgress, 0, 1).toFixed(2);
        } else {
          p.beakLine.style.display = 'none';
        }
      }
    }

    return {
      updateFrame,
      setHoveredKey,
      refreshCurrentTheme,
      refreshCurrentSubject,
      hide,
    };
  }

  global.UISubjectSystem = { createSubjectSystem };
})(window);
