/* engine/blackhole.js — createBlackHole(container, graph, options)
 * Kết hợp lõi WebGL hố đen & bầu trời gốc từ "Second Brain Black Hole" (MIT, williamwasen)
 * với hệ sao quỹ đạo 3 tầng + sao xoáy hút + sao băng Bolide của KnowVerse:
 * - Quỹ đạo elip chuẩn bất biến trong không gian 3D (không bị bóp méo khi thu hẹp cửa sổ hay mở trên Mobile).
 * - Hỗ trợ Kéo (Pan 1 ngón / chuột trái) và Zoom xa gần (Chuột giữa PC / Pinch 2 ngón Mobile), gần nhất = 0.86 (cỡ chuẩn hiện tại).
 * - Khử toàn bộ phép chiếu nút thừa, cache kích thước qua ResizeObserver và giảm cấp phát GC mỗi khung hình.
 */

let labelCount = 0;

function supportsWebGL2(doc) {
  const gl = doc.createElement('canvas').getContext('webgl2');
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return !!gl;
}

function createBlackHole(container, graph, options = {}) {
  const {
    onSelect,
    onRegionChange,
    onCoreClick,
    onFps,
    onMotionChange,
    readingPanel = false,
    nativeHubs = false,
    onFrame = null,
    tiltRange = [0.085, 0.038],
    showLinks = false,
    minOverviewZoom = 0.25,
    maxOverviewZoom = 0.86, // Gần nhất = đúng cỡ hố đen chuẩn hiện tại (0.86)
    label = 'Bản đồ vũ trụ các môn học. Kéo để di chuyển, cuộn hoặc chụm 2 ngón để thu phóng.',
  } = options;

  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const events = new AbortController();
  const on = (target, type, fn, opts = {}) => target.addEventListener(type, fn, { ...opts, signal: events.signal });
  const make = (tag, className, attrs = {}) => Object.assign(doc.createElement(tag), { className }, attrs);
  const clampVal = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  // ---- DOM: sky (WebGL), lens (WebGL), signals and stars (2D), group labels ----
  container.classList.add('sbbh');
  const skyCanvas = make('canvas', 'sbbh-sky', { hidden: true });
  const signalCanvas = make('canvas', 'sbbh-signals');
  const canvas = make('canvas', 'sbbh-graph');
  const hubLayer = make('div', 'sbbh-hubs');
  skyCanvas.setAttribute('aria-hidden', 'true');
  signalCanvas.setAttribute('aria-hidden', 'true');

  const labelEl = make('span', 'sbbh-sr', { id: `sbbh-label-${++labelCount}`, textContent: label });
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-labelledby', labelEl.id);

  const core = onCoreClick ? make('button', 'sbbh-core', { type: 'button', title: 'Home' }) : null;
  if (core) {
    core.setAttribute('aria-label', 'Open Home');
    core.append(make('span', '', { textContent: 'Home' }));
    on(core, 'click', () => onCoreClick());
  }
  const created = [labelEl, skyCanvas, signalCanvas, canvas, hubLayer, ...(core ? [core] : [])];
  container.append(...created);
  const ctx = canvas.getContext('2d');
  const signalCtx = signalCanvas.getContext('2d');

  // Góc nhìn chuẩn & bán kính thiên thể cố định theo đơn vị World (zoom đích 1.72 giữ nguyên bản gốc KnowVerse-main)
  const DEFAULT_ZOOM = maxOverviewZoom;
  const SUBJECT_FOCUS_ZOOM = 1.72;
  const BH_WORLD_R = lensRadius;          // 0.1369 world units
  const SYS_MAIN_WORLD_R = 0.108;
  const SYS_STAR_WORLD_R = 0.025;
  const SYS_HALO_WORLD_R = 0.062;
  const SYS_PLANET_WORLD_R = 0.019;
  const WORLD_ELLIPSE_SX = 1.29;
  const WORLD_ELLIPSE_SY = 1.06;

  // Đặt pitch = -0.215 (~3.9° nhìn chếch nhẹ từ trên xuống đĩa bồi tụ khi đặt chuột ở giữa màn hình)
  const defaultView = { yaw: 0.12, pitch: -0.215, zoom: DEFAULT_ZOOM, center: [0, 0, 0] };
  const view = { ...defaultView, center: [0, 0, 0] };

  // Cơ sở trực chuẩn song song mặt phẳng ảnh camera (giữ depth = 0 không đổi khi kéo pan)
  const baseCy = Math.cos(defaultView.yaw);
  const baseSy = Math.sin(defaultView.yaw);
  const baseCp = Math.cos(defaultView.pitch);
  const baseSp = Math.sin(defaultView.pitch);
  const camRight = [baseCy, 0, -baseSy];
  const camUp = [-baseSy * baseSp, baseCp, -baseCy * baseSp];

  function panUVToWorld(u, v) {
    return [
      camRight[0] * u + camUp[0] * v,
      camRight[1] * u + camUp[1] * v,
      camRight[2] * u + camUp[2] * v,
    ];
  }

  // Trạng thái Pan & Zoom ở màn hình toàn cảnh (có nội suy mượt + lưu lại khi bay vào môn)
  let panU = 0;
  let panV = 0;
  let targetPanU = 0;
  let targetPanV = 0;
  let targetOverviewZoom = DEFAULT_ZOOM;
  let orbitExtentScale = 1;
  let savedOverview = {
    center: [0, 0, 0],
    zoom: DEFAULT_ZOOM,
    panU: 0,
    panV: 0,
  };

  // Giới hạn kéo (Pan) khớp 100% khung hiển thị ở mức zoom-out tối đa:
  // - Khi đã zoom out tối đa (z == zMin): maxPan = 0 (không bị trôi khỏi màn hình).
  // - Khi đang zoom gần hơn (z > zMin): chỉ kéo được trong đúng phần khung hình chữ nhật nhìn thấy lúc zoom out tối đa.
  function getEffectiveMinZoom() {
    return minOverviewZoom / Math.max(1, Math.sqrt(orbitExtentScale));
  }

  function clampPanPair(u, v, zoomVal = targetOverviewZoom) {
    const zMin = getEffectiveMinZoom();
    const z = Math.max(zMin, zoomVal);
    if (z <= zMin + 0.0005) return [0, 0];

    const fDim = Math.max(1, sceneFocalDim(cachedWidth, cachedHeight) * 0.46);
    const halfWAtMin = (cachedWidth * 0.5) / (fDim * zMin);
    const halfHAtMin = (cachedHeight * 0.5) / (fDim * zMin);
    const halfWCur = (cachedWidth * 0.5) / (fDim * z);
    const halfHCur = (cachedHeight * 0.5) / (fDim * z);

    const maxU = Math.max(0, halfWAtMin - halfWCur);
    const maxV = Math.max(0, halfHAtMin - halfHCur);
    return [
      clampVal(u, -maxU, maxU),
      clampVal(v, -maxV, maxV),
    ];
  }

  let region = null;
  let cameraMove = null;
  const cameraDuration = 1200;
  let selected = null;
  let spin = 0;
  let pendingFrame = false;
  let glowTime = 0;
  let lastTick = null;
  let overlayOpen = false;
  let destroyed = false;
  let frameId = 0;
  let pendingId = 0;
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)');
  let glowEnabled = !reducedMotion.matches;

  const scene = {
    get view() { return view; },
    get time() { return glowTime; },
    get region() { return region; },
    spinRate: options.spinRate ?? 2.0,
  };

  // Nghiêng camera nhẹ theo chuột (parallax)
  const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
  const scaleAudit = [];

  // Cache kích thước canvas qua ResizeObserver để không bao giờ gọi getBoundingClientRect() mỗi frame
  let cachedWidth = Math.max(1, container.clientWidth || win.innerWidth || 1024);
  let cachedHeight = Math.max(1, container.clientHeight || win.innerHeight || 768);
  function refreshBounds() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      cachedWidth = rect.width;
      cachedHeight = rect.height;
    }
  }

  const whiteGlow = glowSprite('#ffffff');

  // ---- Dữ liệu cụm môn học (cập nhật tức thì qua update() mà không cần dựng lại WebGL) ----
  let nodes = [];
  let regions = {};
  let clusters = [];
  let hubs = [];

  function setGraph(next) {
    nodes = next.nodes || [];
    regions = structuredClone(next.regions || {});
    const regionEntries = Object.entries(regions);
    const total = regionEntries.length;

    // Quỹ đạo elip tham số chuẩn: x(θ) = a·cos(θ), y(θ) = b·sin(θ)
    // Hỗ trợ nhiều vòng elip đồng tâm xen kẽ góc (mỗi môn mang `r.orbitScale` từ StudyData.buildGraphFromSubjects)
    const ELLIPSE_A = 1.24;
    const ELLIPSE_B = 0.86;
    const fallbackExtentScale = total <= 5 ? 1 : 1 + (total - 5) * 0.12;
    const startAngle = total === 5 ? (54 * Math.PI) / 180 : -Math.PI / 2;
    let maxRingScale = 1;

    regionEntries.forEach(([, r], idx) => {
      const baseAngle = Number.isFinite(r.orbitAngle)
        ? r.orbitAngle
        : startAngle + (idx / Math.max(1, total)) * Math.PI * 2;
      const ringScale = Number.isFinite(r.orbitScale) && r.orbitScale > 0 ? r.orbitScale : fallbackExtentScale;
      if (ringScale > maxRingScale) maxRingScale = ringScale;
      const rOrbitA = ELLIPSE_A * ringScale;
      const rOrbitB = ELLIPSE_B * ringScale;
      r.orbitAngle = baseAngle;
      r.orbitScale = ringScale;
      r.orbitA = rOrbitA;
      r.orbitB = rOrbitB;
      r.orbitZ = Array.isArray(r.center) ? (r.center[2] || 0) : 0;
      r.center = [
        rOrbitA * Math.cos(baseAngle),
        rOrbitB * Math.sin(baseAngle),
        r.orbitZ,
      ];
      r.spread = (r.spread || [0.18, 0.18, 0.16]).map(v => v * 0.76);
      r.extent = 0.36;
    });
    orbitExtentScale = maxRingScale;

    clusters = regionEntries.map(([name, r], index) => ({
      name,
      ...r,
      particles: [],
      phase: index * 0.83,
      sprite: whiteGlow,
    }));

    // Giữ pan hiện tại nằm gọn trong biên mới nếu tổng số môn giảm
    [targetPanU, targetPanV] = clampPanPair(targetPanU, targetPanV, targetOverviewZoom);
    [panU, panV] = clampPanPair(panU, panV, view.zoom);
    if (!region && !cameraMove) {
      view.center = panUVToWorld(panU, panV);
    }

    buildHubs();
    if (!lensRenderer) buildLens();
  }

  // ---- WebGL renderers ----
  let skyRenderer = null;
  try {
    skyRenderer = createSkyRenderer(skyCanvas, scene);
  } catch (error) {
    console.error('Sky renderer unavailable', error);
  }

  let lensRenderer = null;
  let liveCamera = null;
  function buildLens() {
    if (lensRenderer) return;
    try {
      lensRenderer = createLensRenderer(clusters, scene, doc.createElement('canvas'));
    } catch (error) {
      console.error('Lensing unavailable', error);
    }
    if (lensRenderer) {
      lensRenderer.surface.className = 'sbbh-lens';
      lensRenderer.surface.setAttribute('aria-hidden', 'true');
      signalCanvas.before(lensRenderer.surface);
    }
  }

  // Phương trình tham số hình elip chuẩn: x(θ) = a·cos(θ), y(θ) = b·sin(θ)
  // Đảm bảo x²/a² + y²/b² = 1 ở mọi góc quay spin, không bao giờ vọt lệch mép trên/dưới
  function ellipseOrbitPos(r, angleOffset = spin) {
    const theta = r.orbitAngle + angleOffset;
    return [
      r.orbitA * Math.cos(theta),
      r.orbitB * Math.sin(theta),
      r.orbitZ || 0,
    ];
  }

  function hash(n) {
    n = Math.imul(n ^ 61, 0x27d4eb2d);
    n ^= n >>> 15;
    n = Math.imul(n, 0x2c1b3c6d);
    n ^= n >>> 12;
    return (n >>> 0) / 4294967296;
  }
  function seeded(seed) {
    return randomSource(Math.floor(hash(seed) * 4294967296));
  }

  // ---- Hệ sao gốc quay quanh hố đen (bê nguyên từ KnowVerse-main) + mở rộng sao vòng ngoài & không gian rìa ----
  // 1) Gần hố đen (r <= 1.80): 175 smallOrbitStars + 22 infallStars gốc quay vòng / xoáy hút quanh hố đen.
  // 2) Vành ngoài mở rộng (1.80 < r <= 3.20): 150 outerOrbitStars tiếp nối chuyển động quay Kepler quanh hố đen.
  // 3) Vùng không gian rìa (r > 1.80 phủ tới tận mép zoom=0.25 + biên pan): sao trôi ngẫu nhiên đều diện tích, tắt hẳn ở vùng tâm hố đen.
  const STAR_PALETTES = [
    [255, 222, 172], // vàng ấm gần đĩa bồi tụ
    [244, 248, 255], // trắng kim cương
    [182, 224, 255], // xanh băng
    [214, 196, 255], // tím lam thiên hà
  ];
  const SUBJECT_NEON_RGB = [
    [125, 211, 252], // Toán - lam sáng
    [192, 132, 252], // Lý - tím neon
    [251, 191, 36],  // Hóa - vàng hổ phách
    [52, 211, 153],  // Sinh - lục bảo
    [244, 114, 182], // Tin - hồng neon
  ];

  // Nguyên bản 175 sao quay quanh hố đen từ KnowVerse-main.zip
  const smallOrbitStars = Array.from({ length: 175 }, (_, j) => {
    const r = seeded(3300 + j * 47);
    const tierRoll = r();
    const tier = tierRoll < 0.43 ? 0 : (tierRoll < 0.92 ? 1 : 2);
    const radius = 0.34 + 1.46 * Math.pow(r(), tier === 0 ? 0.65 : 0.82);
    const tiltVal = (r() - 0.5) * (tier === 0 ? 0.62 : 0.50);
    const node = r() * 6.2832;
    const speedBase = (0.055 + 0.082 / Math.sqrt(radius)) * (tier === 0 ? 0.72 : (tier === 2 ? 0.88 : 1.0));
    const speed = speedBase * (r() < 0.15 ? -1 : 1);
    const phase = r() * 6.2832;
    const size = tier === 0
      ? 0.46 + r() * 0.34
      : (tier === 1 ? 0.80 + r() * 0.48 : 1.32 + r() * 0.46);
    const tailArc = tier === 0
      ? 0.032 + r() * 0.040
      : (tier === 1 ? 0.062 + r() * 0.078 : 0.085 + r() * 0.065);
    const alpha = tier === 0
      ? 0.24 + r() * 0.32
      : (tier === 1 ? 0.42 + r() * 0.44 : 0.76 + r() * 0.22);

    const palIdx = radius < 0.58 ? 0 : (r() < 0.48 ? 1 : (r() < 0.78 ? 2 : 3));
    const baseRgb = STAR_PALETTES[palIdx];
    const neonIdx = Math.floor(((node / 6.2832) * 5 + 5) % 5);
    const neonRgb = SUBJECT_NEON_RGB[neonIdx];
    const neonMix = (radius > 0.52 && radius < 1.45 && r() < 0.52) ? (tier === 2 ? 0.45 : 0.36) : 0;
    const rgb = [
      Math.round(baseRgb[0] * (1 - neonMix) + neonRgb[0] * neonMix),
      Math.round(baseRgb[1] * (1 - neonMix) + neonRgb[1] * neonMix),
      Math.round(baseRgb[2] * (1 - neonMix) + neonRgb[2] * neonMix),
    ];

    return {
      radius,
      tilt: tiltVal,
      node,
      speed,
      phase,
      size,
      tailArc,
      alpha,
      tier,
      rgb,
      rgbCss: `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`,
      twinkle: 0.9 + r() * 2.1,
    };
  });

  // Vành sao quay mở rộng (r ∈ [1.80, 2.55]) nối mượt quỹ đạo elip đồng trục ra rìa vùng trọng lực hố đen
  const outerOrbitStars = Array.from({ length: 90 }, (_, j) => {
    const r = seeded(8900 + j * 53);
    const tierRoll = r();
    const tier = tierRoll < 0.46 ? 0 : (tierRoll < 0.93 ? 1 : 2);
    const radius = Math.sqrt(1.80 * 1.80 + r() * (2.55 * 2.55 - 1.80 * 1.80));
    const tiltVal = (r() - 0.5) * (tier === 0 ? 0.42 : 0.34);
    const node = (j / 90) * 6.2832 + (r() - 0.5) * 0.20;
    const speedBase = (0.030 + 0.058 / Math.sqrt(radius)) * (tier === 0 ? 0.75 : (tier === 2 ? 0.88 : 1.0));
    const speed = speedBase * (r() < 0.14 ? -1 : 1);
    const phase = ((j * 7) % 90) / 90 * 6.2832 + (r() - 0.5) * 0.28;
    const size = tier === 0
      ? 0.44 + r() * 0.32
      : (tier === 1 ? 0.76 + r() * 0.44 : 1.24 + r() * 0.42);
    const tailArc = tier === 0
      ? 0.022 + r() * 0.026
      : (tier === 1 ? 0.038 + r() * 0.044 : 0.052 + r() * 0.040);
    const alpha = tier === 0
      ? 0.22 + r() * 0.28
      : (tier === 1 ? 0.38 + r() * 0.40 : 0.70 + r() * 0.22);

    const palIdx = r() < 0.12 ? 0 : (r() < 0.54 ? 1 : (r() < 0.82 ? 2 : 3));
    const baseRgb = STAR_PALETTES[palIdx];
    const neonIdx = Math.floor(((node / 6.2832) * 5 + 5) % 5);
    const neonRgb = SUBJECT_NEON_RGB[neonIdx];
    const neonMix = r() < 0.30 ? 0.24 : 0;
    const rgb = [
      Math.round(baseRgb[0] * (1 - neonMix) + neonRgb[0] * neonMix),
      Math.round(baseRgb[1] * (1 - neonMix) + neonRgb[1] * neonMix),
      Math.round(baseRgb[2] * (1 - neonMix) + neonRgb[2] * neonMix),
    ];

    return {
      radius,
      tilt: tiltVal,
      node,
      speed,
      phase,
      size,
      tailArc,
      alpha,
      tier,
      rgb,
      rgbCss: `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`,
      twinkle: 0.9 + r() * 2.0,
      edgeFade: 1 - smoothRange(radius, 2.05, 2.55),
    };
  });

  function wrapSigned(val, span) {
    const half = span * 0.5;
    return ((((val + half) % span) + span) % span) - half;
  }

  // Các tầng sao vùng không gian ngoài (chỉ bật ngoài r > 2.15, bay tự do không quỹ đạo, càng ra xa tâm càng thưa dần có sàn tối thiểu)
  const OUTER_STAR_OCTAVE_SPECS = [
    { cols: 16, rows: 9,  tileW: 6.5,  tileH: 3.7,  parallax: 1.00, zSpread: 0.20, minZoom: 0.62, fullZoom: 0.82, seedBase: 2900 },
    { cols: 15, rows: 9,  tileW: 9.4,  tileH: 5.4,  parallax: 0.96, zSpread: 0.24, minZoom: 0.43, fullZoom: 0.64, seedBase: 3900 },
    { cols: 16, rows: 9,  tileW: 14.8, tileH: 8.4,  parallax: 0.90, zSpread: 0.27, minZoom: 0.27, fullZoom: 0.44, seedBase: 5100 },
    { cols: 16, rows: 9,  tileW: 18.8, tileH: 10.8, parallax: 0.82, zSpread: 0.30, minZoom: 0.00, fullZoom: 0.00, seedBase: 6300 },
  ];

  const outerStarOctaves = OUTER_STAR_OCTAVE_SPECS.map((spec) => {
    const stars = [];
    let idx = 0;
    for (let row = 0; row < spec.rows; row++) {
      for (let col = 0; col < spec.cols; col++) {
        const r = seeded(spec.seedBase + (++idx) * 47);
        const uNorm = (col + 0.18 + r() * 0.64) / spec.cols - 0.5;
        const vNorm = (row + 0.18 + r() * 0.64) / spec.rows - 0.5;
        const depthOffset = (r() - 0.5) * spec.zSpread;

        const tierRoll = r();
        const tier = tierRoll < 0.48 ? 0 : (tierRoll < 0.93 ? 1 : 2);
        const driftAngle = r() * 6.2832;
        const driftSpeed = (0.012 + r() * 0.024) * (tier === 0 ? 0.72 : 1.0);
        const phase = r() * 6.2832;
        const sparseRoll = r();
        const wanderFreq = 0.14 + r() * 0.22;
        const size = tier === 0
          ? 0.42 + r() * 0.30
          : (tier === 1 ? 0.72 + r() * 0.40 : 1.15 + r() * 0.38);
        const tailLenWorld = (tier === 0 ? 0.014 + r() * 0.016 : (tier === 1 ? 0.024 + r() * 0.028 : 0.036 + r() * 0.028));
        const alpha = tier === 0
          ? 0.22 + r() * 0.26
          : (tier === 1 ? 0.36 + r() * 0.38 : 0.68 + r() * 0.22);

        const palIdx = r() < 0.10 ? 0 : (r() < 0.56 ? 1 : (r() < 0.84 ? 2 : 3));
        const baseRgb = STAR_PALETTES[palIdx];
        const sectorAngle = Math.atan2(vNorm, uNorm);
        const neonIdx = Math.floor((((sectorAngle / 6.2832) + 1) * 5) % 5);
        const neonRgb = SUBJECT_NEON_RGB[neonIdx];
        const neonMix = r() < 0.28 ? 0.22 : 0;
        const rgb = [
          Math.round(baseRgb[0] * (1 - neonMix) + neonRgb[0] * neonMix),
          Math.round(baseRgb[1] * (1 - neonMix) + neonRgb[1] * neonMix),
          Math.round(baseRgb[2] * (1 - neonMix) + neonRgb[2] * neonMix),
        ];

        stars.push({
          uNorm,
          vNorm,
          depthOffset,
          driftAngle,
          driftSpeed,
          phase,
          sparseRoll,
          wanderFreq,
          size,
          tailLenWorld,
          alpha,
          tier,
          rgb,
          rgbCss: `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`,
          twinkle: 0.9 + r() * 2.0,
        });
      }
    }
    return { ...spec, stars };
  });

  // Giữ nguyên thứ tự toán học bản gốc: tạo quỹ đạo gần tròn -> xoay nghiêng tilt & góc node -> SAU CÙNG mới kéo giãn elip ngang chung
  // để toàn bộ 175 sao gần hố đen xoay đồng trục theo 1 đĩa elip thống nhất, không cắt chéo loạn hướng.
  function orbitStarWorld(s, angle, customRadius = s.radius) {
    const x = Math.cos(angle) * customRadius;
    const y = Math.sin(angle) * customRadius * 0.94;
    const y1 = y * Math.cos(s.tilt);
    const z1 = y * Math.sin(s.tilt);
    const cn = Math.cos(s.node);
    const sn = Math.sin(s.node);
    return [
      (x * cn - y1 * sn) * WORLD_ELLIPSE_SX,
      (x * sn + y1 * cn) * WORLD_ELLIPSE_SY,
      z1,
    ];
  }

  const infallStars = Array.from({ length: 22 }, (_, j) => {
    const r = seeded(5200 + j * 89);
    const tier = r() < 0.35 ? 0 : 1;
    const rStart = 0.48 + r() * 0.62;
    const node = r() * 6.2832;
    const palIdx = r() < 0.25 ? 0 : (r() < 0.62 ? 1 : (r() < 0.85 ? 2 : 3));
    const baseRgb = STAR_PALETTES[palIdx];
    const neonIdx = Math.floor(((node / 6.2832) * 5 + 5) % 5);
    const neonRgb = SUBJECT_NEON_RGB[neonIdx];
    const neonMix = r() < 0.45 ? 0.34 : 0;
    const rgb = [
      Math.round(baseRgb[0] * (1 - neonMix) + neonRgb[0] * neonMix),
      Math.round(baseRgb[1] * (1 - neonMix) + neonRgb[1] * neonMix),
      Math.round(baseRgb[2] * (1 - neonMix) + neonRgb[2] * neonMix),
    ];
    return {
      rStart,
      rEnd: lensRadius * (0.98 + r() * 0.14),
      tilt: (r() - 0.5) * 0.44,
      node,
      baseAngle: r() * 6.2832,
      dir: r() < 0.15 ? -1 : 1,
      cycleDur: 24 + r() * 14,
      phase: r(),
      size: tier === 0 ? 0.52 + r() * 0.30 : 0.78 + r() * 0.44,
      tailDt: 0.018 + r() * 0.016,
      alpha: tier === 0 ? 0.32 + r() * 0.26 : 0.48 + r() * 0.38,
      twinkle: 0.9 + r() * 1.9,
      rgb,
    };
  });

  const shootingStars = Array.from({ length: 3 }, (_, j) => {
    const r = seeded(7700 + j * 131);
    const rgb = r() < 0.5 ? [195, 228, 255] : [232, 240, 255];
    return {
      period: 5.8 + r() * 4.6,
      offset: j * 2.3 + r() * 1.5,
      duration: 0.74 + r() * 0.36,
      startX: 0.58 + r() * 0.44,
      startY: -0.05 + r() * 0.30,
      angle: 2.38 + (r() - 0.5) * 0.12,
      distance: 0.34 + r() * 0.28,
      tailLen: 0.11 + r() * 0.09,
      brightness: 0.68 + r() * 0.28,
      rgb,
    };
  });

  function buildHubs() {
    if (!nativeHubs) {
      hubs = [];
      hubLayer.replaceChildren();
      return;
    }
    hubs = clusters.map(cluster => {
      const button = make('button', 'sbbh-hub', { type: 'button' });
      const name = make('span', 'sbbh-hub-name', { textContent: cluster.name });
      button.append(name);
      button.addEventListener('click', () => {
        focusRegion(cluster.name, 'hub');
      });
      return { button, cluster };
    });
    hubLayer.replaceChildren(...hubs.map(hub => hub.button));
  }

  function currentFocusProgress() {
    if (!cameraMove) return region ? 1 : 0;
    const f = cameraMove.fraction;
    const eased = f ** 3 * (10 - 15 * f + 6 * f ** 2);
    const start = cameraMove.startFocus ?? 0;
    const target = cameraMove.toRegion ? 1 : 0;
    return start + (target - start) * eased;
  }

  function snapshotOverviewIfNeeded() {
    if (!region && !cameraMove) {
      savedOverview = {
        center: [...view.center],
        zoom: view.zoom,
        panU,
        panV,
      };
    }
  }

  function focusRegion(name, source = 'api') {
    if (name !== null && !regions[name]) return;
    if (region === name) return;

    snapshotOverviewIfNeeded();
    const prevRegion = region;
    const startVisibility = new Map(clusters.map(cluster => [cluster.name, regionOpacity(cluster.name)]));
    const startHubs = hubOpacity();
    const startFocus = currentFocusProgress();
    region = name;

    let destination;
    if (name !== null) {
      const c = ellipseOrbitPos(regions[name]);
      const isShort = cachedHeight < 540;
      const targetYFrac = isShort ? 0.41 : 0.44;
      const fUnitDest = Math.max(1, sceneFocalDim(cachedWidth, cachedHeight) * 0.46 * SUBJECT_FOCUS_ZOOM);
      const offsetV = (cachedHeight * (0.5 - targetYFrac)) / fUnitDest;
      destination = {
        yaw: defaultView.yaw,
        pitch: defaultView.pitch,
        center: [
          c[0] + camUp[0] * offsetV,
          c[1] + camUp[1] * offsetV,
          c[2] + camUp[2] * offsetV,
        ],
        zoom: SUBJECT_FOCUS_ZOOM,
      };
    } else {
      // Trả về đúng vị trí pan + zoom mà người dùng đang xem ở toàn cảnh trước khi mở môn
      const [clampedU, clampedV] = clampPanPair(savedOverview.panU, savedOverview.panV, savedOverview.zoom);
      savedOverview.panU = clampedU;
      savedOverview.panV = clampedV;
      savedOverview.center = panUVToWorld(clampedU, clampedV);
      panU = targetPanU = clampedU;
      panV = targetPanV = clampedV;
      targetOverviewZoom = savedOverview.zoom;
      destination = {
        yaw: defaultView.yaw,
        pitch: defaultView.pitch,
        center: [...savedOverview.center],
        zoom: savedOverview.zoom,
      };
    }

    tilt.tx = 0;
    tilt.ty = 0;
    scaleAudit.length = 0;
    cameraMove = null;
    if (reducedMotion.matches) {
      tilt.x = 0;
      tilt.y = 0;
      Object.assign(view, { ...destination, center: [...destination.center] });
    } else {
      const targetView = { ...view, ...destination, center: [...destination.center] };
      for (const angle of ['yaw', 'pitch']) {
        const delta = targetView[angle] - view[angle];
        targetView[angle] = view[angle] + Math.atan2(Math.sin(delta), Math.cos(delta));
      }
      const targetFocus = name ? 1 : 0;
      const span = Math.abs(targetFocus - startFocus);
      cameraMove = {
        start: performance.now(),
        duration: Math.max(320, Math.round(cameraDuration * (span > 0.02 ? span : 0.45))),
        fraction: 0,
        fromRegion: prevRegion,
        toRegion: name,
        startFocus,
        origin: { ...view, center: [...view.center] },
        destination: targetView,
        startVisibility,
        startHubs,
      };
    }
    onRegionChange?.(name, source);
    draw();
  }

  function resetOverview(animateMove = true) {
    targetPanU = 0;
    targetPanV = 0;
    targetOverviewZoom = DEFAULT_ZOOM;
    savedOverview = { center: [0, 0, 0], zoom: DEFAULT_ZOOM, panU: 0, panV: 0 };

    if (region !== null) {
      focusRegion(null, 'api');
      return;
    }
    if (!animateMove || reducedMotion.matches) {
      panU = 0;
      panV = 0;
      Object.assign(view, { ...defaultView, center: [0, 0, 0] });
      draw();
      return;
    }
    cameraMove = {
      start: performance.now(),
      duration: 520,
      fraction: 0,
      fromRegion: null,
      toRegion: null,
      startFocus: 0,
      origin: { ...view, center: [...view.center] },
      destination: { ...defaultView, center: [0, 0, 0] },
      startVisibility: new Map(clusters.map(c => [c.name, 1])),
      startHubs: 1,
      onDone: () => {
        panU = 0;
        panV = 0;
      },
    };
    draw();
  }

  function flyHome() {
    resetOverview(true);
  }

  function glowSprite(color) {
    const sprite = doc.createElement('canvas');
    sprite.width = sprite.height = 24;
    const brush = sprite.getContext('2d');
    const gradient = brush.createRadialGradient(12, 12, 0, 12, 12, 12);
    gradient.addColorStop(0, color + 'aa');
    gradient.addColorStop(0.28, color + '70');
    gradient.addColorStop(0.58, color + '25');
    gradient.addColorStop(1, color + '00');
    brush.fillStyle = gradient;
    brush.fillRect(0, 0, 24, 24);
    return sprite;
  }

  function projectWithView(position, camera, customView) {
    const x = position[0] - customView.center[0];
    const y = position[1] - customView.center[1];
    const z = position[2] - customView.center[2];
    const { cy, sy, cp, sp, width, height, focalDim } = camera;
    const rx = x * cy - z * sy;
    const rz = x * sy + z * cy;
    const ry = y * cp - rz * sp;
    const depth = y * sp + rz * cp;
    const safeDenom = Math.max(0.18, 3.4 - depth);
    const perspective = 3.4 / safeDenom;
    const scale = focalDim * 0.46 * customView.zoom * perspective;
    return {
      x: width / 2 + rx * scale,
      y: height / 2 + ry * scale,
      depth,
      perspective,
    };
  }

  function project(position, camera) {
    return projectWithView(position, camera, view);
  }

  function smoothRange(value, start, end) {
    const t = Math.min(1, Math.max(0, (value - start) / (end - start)));
    return t * t * (3 - 2 * t);
  }

  function regionOpacity(name) {
    const target = !region || name === region ? 1 : 0;
    if (!cameraMove) return target;
    const fade = smoothRange(cameraMove.fraction, 0.12, 0.82);
    const origin = cameraMove.startVisibility.get(name) ?? target;
    return origin + (target - origin) * fade;
  }

  function hubOpacity() {
    const target = region ? 0 : 1;
    if (!cameraMove) return target;
    const fade = region
      ? smoothRange(cameraMove.fraction, 0.05, 0.36)
      : smoothRange(cameraMove.fraction, 0.60, 0.96);
    return cameraMove.startHubs + (target - cameraMove.startHubs) * fade;
  }

  function draw() {
    if (destroyed) return;
    const width = cachedWidth;
    const height = cachedHeight;
    const focalDim = sceneFocalDim(width, height);
    const dpr = win.devicePixelRatio || 1;
    const pxWidth = Math.max(1, Math.round(width * dpr));
    const pxHeight = Math.max(1, Math.round(height * dpr));

    if (canvas.width !== pxWidth || canvas.height !== pxHeight) {
      canvas.width = pxWidth;
      canvas.height = pxHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (signalCanvas.width !== pxWidth || signalCanvas.height !== pxHeight) {
      signalCanvas.width = pxWidth;
      signalCanvas.height = pxHeight;
    }
    signalCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const yaw = view.yaw + tilt.x;
    const pitch = view.pitch + tilt.y;
    const camera = {
      width,
      height,
      focalDim,
      cy: Math.cos(yaw),
      sy: Math.sin(yaw),
      cp: Math.cos(pitch),
      sp: Math.sin(pitch),
    };

    skyCanvas.hidden = !skyRenderer?.(camera);

    const visibility = new Map(clusters.map(cluster => [cluster.name, regionOpacity(cluster.name)]));
    liveCamera = camera;
    const lensLayer = lensRenderer?.(camera, visibility, null);

    if (core) {
      const home = project([0, 0, 0], camera);
      const size = Math.max(44, 2 * lensRadius * focalDim * 0.46 * view.zoom * home.perspective);
      core.style.left = home.x + 'px';
      core.style.top = home.y + 'px';
      core.style.width = size + 'px';
      core.style.height = size + 'px';
      core.hidden = !!region || !!cameraMove || overlayOpen;
    }

    drawMotion(camera);
    if (lensLayer) maskShadows(ctx, camera);

    const hubLight = hubOpacity();
    hubLayer.hidden = !nativeHubs || hubLight === 0 || overlayOpen;
    if (nativeHubs && hubLight > 0) {
      hubLayer.inert = !!cameraMove || !!region;
      hubLayer.style.opacity = hubLight;
      positionHubs(camera);
    }

    emitFrame(camera, hubLight);
  }

  function emitFrame(camera, hubLight) {
    if (!onFrame) return;
    const home = project([0, 0, 0], camera);
    const unit = camera.focalDim * 0.46 * view.zoom;
    const f = cameraMove ? cameraMove.fraction : 1;
    const activeSubject = region || (cameraMove ? (cameraMove.toRegion || cameraMove.fromRegion) : null);
    const focusProgress = currentFocusProgress();

    // Tọa độ toàn cảnh thực tế (bám đúng pan + zoom ở toàn cảnh, và giữ ổn định làm mốc bàn giao khi bay vào/thu về)
    const ovView = (!region && !cameraMove)
      ? view
      : { center: savedOverview.center, zoom: savedOverview.zoom };
    const ovZoomRatio = ovView.zoom / DEFAULT_ZOOM;
    const ovUnit = camera.focalDim * 0.46 * ovView.zoom;
    const ovCoreProj = projectWithView([0, 0, 0], camera, ovView);
    const homeCore = {
      x: ovCoreProj.x,
      y: ovCoreProj.y,
      r: lensRadius * ovUnit * ovCoreProj.perspective,
    };

    const coreRadiusPx = BH_WORLD_R * unit * home.perspective;
    const refOverviewUnit = Math.max(1, camera.focalDim * 0.46 * DEFAULT_ZOOM);
    const restFocusUnit = Math.max(1, camera.focalDim * 0.46 * SUBJECT_FOCUS_ZOOM);
    let focus = null;
    if (activeSubject && regions[activeSubject]) {
      const q = project(ellipseOrbitPos(regions[activeSubject]), camera);
      const subUnit = unit * q.perspective;
      const camScale = subUnit / restFocusUnit;
      focus = {
        name: activeSubject,
        x: q.x,
        y: q.y,
        perspective: q.perspective,
        progress: focusProgress,
        startZoom: savedOverview.zoom,
        camScale,
        starR: SYS_STAR_WORLD_R * subUnit,
        haloR: SYS_HALO_WORLD_R * subUnit,
        ringR: SYS_MAIN_WORLD_R * subUnit,
        planetR: SYS_PLANET_WORLD_R * subUnit,
        restRingR: SYS_MAIN_WORLD_R * restFocusUnit,
      };

      // Log kiểm chứng tỉ lệ (bán kính hố đen) / (bán kính vòng hệ môn) trên mọi frame lúc mở môn & đóng môn
      if (cameraMove && (cameraMove.toRegion || cameraMove.fromRegion)) {
        const ratio = coreRadiusPx / Math.max(0.0001, focus.ringR);
        const baseRatio = scaleAudit.length ? scaleAudit[0].ratio : ratio;
        const driftPct = ((ratio - baseRatio) / baseRatio) * 100;
        const sample = {
          mode: cameraMove.toRegion ? 'open' : 'close',
          subject: activeSubject,
          fraction: Number(f.toFixed(4)),
          zoom: Number(view.zoom.toFixed(4)),
          bhRadiusPx: Number(coreRadiusPx.toFixed(3)),
          sysRingRadiusPx: Number(focus.ringR.toFixed(3)),
          ratio: Number(ratio.toFixed(5)),
          driftPct: Number(driftPct.toFixed(4)),
        };
        scaleAudit.push(sample);
        if (typeof console !== 'undefined' && console.debug) {
          console.debug(
            `[ScaleCheck] ${sample.mode} "${sample.subject}" f=${sample.fraction} zoom=${sample.zoom} bhR=${sample.bhRadiusPx}px sysR=${sample.sysRingRadiusPx}px ratio=${sample.ratio} drift=${sample.driftPct}%`
          );
        }
      }
    }

    onFrame({
      width: camera.width,
      height: camera.height,
      focalDim: camera.focalDim,
      time: glowTime,
      region,
      moving: !!cameraMove,
      fraction: f,
      focusProgress,
      hubOpacity: hubLight,
      zoom: view.zoom,
      defaultZoom: DEFAULT_ZOOM,
      subjectFocusZoom: SUBJECT_FOCUS_ZOOM,
      zoomRatio: view.zoom / DEFAULT_ZOOM,
      overviewZoom: ovView.zoom,
      overviewZoomRatio: ovZoomRatio,
      isOverviewTransformed: Math.hypot(panU, panV) > 0.02 || Math.abs(view.zoom - DEFAULT_ZOOM) > 0.015,
      unit,
      core: {
        x: home.x,
        y: home.y,
        r: coreRadiusPx,
        perspective: home.perspective,
      },
      homeCore,
      hubs: clusters.map(c => {
        const pos = ellipseOrbitPos(c);
        const q = project(pos, camera);
        const ovQ = (!region && !cameraMove) ? q : projectWithView(pos, camera, ovView);
        const qUnit = unit * q.perspective;
        return {
          name: c.name,
          x: q.x,
          y: q.y,
          overviewScale: qUnit / refOverviewUnit,
          starR: SYS_STAR_WORLD_R * qUnit,
          haloR: SYS_HALO_WORLD_R * qUnit,
          ringR: SYS_MAIN_WORLD_R * qUnit,
          planetR: SYS_PLANET_WORLD_R * qUnit,
          homeX: ovQ.x,
          homeY: ovQ.y,
          homeDepth: ovQ.depth,
          homePerspective: ovQ.perspective,
          depth: q.depth,
          perspective: q.perspective,
        };
      }),
      focus,
    });
  }

  // Che bóng đen trung tâm đúng bán kính gốc (1.00 * lensRadius)
  function maskShadows(context, camera) {
    const p = project([0, 0, 0], camera);
    const maskR = lensRadius * camera.focalDim * 0.46 * view.zoom * p.perspective;
    if (p.x + maskR < 0 || p.x - maskR > camera.width || p.y + maskR < 0 || p.y - maskR > camera.height) return;
    context.save();
    context.globalCompositeOperation = 'destination-out';
    context.globalAlpha = 1;
    context.beginPath();
    context.arc(p.x, p.y, maskR, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  function drawMotion(camera) {
    signalCtx.clearRect(0, 0, camera.width, camera.height);
    signalCtx.globalCompositeOperation = 'lighter';
    signalCtx.fillStyle = '#ffffff';
    signalCtx.strokeStyle = '#ffffff';

    const starVis = region ? 0.52 : 1;
    const bhCenter = project([0, 0, 0], camera);
    const bhScreenR = Math.max(18, lensRadius * camera.focalDim * 0.46 * view.zoom * bhCenter.perspective);

    const deflectPoint = (pt) => {
      const dx = pt.x - bhCenter.x;
      const dy = pt.y - bhCenter.y;
      const d = Math.hypot(dx, dy);
      if (d < 1 || d > bhScreenR * 3.4) return { x: pt.x, y: pt.y, boost: 1 };
      const normD = d / bhScreenR;
      const influence = Math.exp(-Math.max(0, normD - 0.92) * 1.55);
      const push = bhScreenR * 0.38 * influence;
      return {
        x: pt.x + (dx / d) * push,
        y: pt.y + (dy / d) * push,
        boost: 1 + 0.42 * influence,
      };
    };

    signalCtx.lineCap = 'round';
    const zoomRatio = clampVal(view.zoom / DEFAULT_ZOOM, 0.25, 1.0);
    const zoomLodScale = Math.pow(zoomRatio, 0.36);
    const zoomLodAlpha = 0.64 + 0.36 * zoomRatio;

    const drawOrbitStar = (s, lodMul) => {
      const headA = s.phase + s.speed * glowTime;
      const dir = Math.sign(s.speed);
      const midA = headA - dir * s.tailArc * 0.5;
      const tailA = headA - dir * s.tailArc;

      const rawH = project(orbitStarWorld(s, headA), camera);
      if (rawH.x < -40 || rawH.x > camera.width + 40 || rawH.y < -40 || rawH.y > camera.height + 40) return;
      const rawM = project(orbitStarWorld(s, midA), camera);
      const rawT = project(orbitStarWorld(s, tailA), camera);

      const h = deflectPoint(rawH);
      const m = deflectPoint(rawM);
      const t = deflectPoint(rawT);

      const tw = 0.68 + 0.32 * Math.sin(glowTime * s.twinkle + s.phase);
      const alpha = Math.min(1, s.alpha * tw * starVis * lodMul * zoomLodAlpha * h.boost);
      if (alpha <= 0.012) return;
      const r = s.size * Math.sqrt(rawH.perspective) * zoomLodScale;
      const [cr, cg, cb] = s.rgb;

      const grad = signalCtx.createLinearGradient(t.x, t.y, h.x, h.y);
      grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      grad.addColorStop(0.55, `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.32).toFixed(3)})`);
      grad.addColorStop(1, `rgba(255, 255, 255, ${(alpha * 0.85).toFixed(3)})`);

      signalCtx.globalAlpha = 1;
      signalCtx.strokeStyle = grad;
      signalCtx.lineWidth = Math.max(0.50, r * 0.85);
      signalCtx.beginPath();
      signalCtx.moveTo(t.x, t.y);
      signalCtx.quadraticCurveTo(m.x, m.y, h.x, h.y);
      signalCtx.stroke();

      signalCtx.globalAlpha = alpha * (s.tier === 2 ? 0.65 : 0.45);
      const halo = r * (s.tier === 2 ? 4.2 : 3.1);
      signalCtx.drawImage(whiteGlow, h.x - halo, h.y - halo, halo * 2, halo * 2);

      if (s.tier === 2) {
        const spike = r * (3.6 + 1.8 * tw);
        signalCtx.globalAlpha = alpha * 0.58;
        signalCtx.strokeStyle = s.rgbCss;
        signalCtx.lineWidth = 0.75;
        signalCtx.beginPath();
        signalCtx.moveTo(h.x - spike, h.y);
        signalCtx.lineTo(h.x + spike, h.y);
        signalCtx.moveTo(h.x, h.y - spike * 0.85);
        signalCtx.lineTo(h.x, h.y + spike * 0.85);
        signalCtx.stroke();
      }

      signalCtx.globalAlpha = alpha;
      signalCtx.fillStyle = s.tier === 0 ? s.rgbCss : '#ffffff';
      signalCtx.beginPath();
      signalCtx.arc(h.x, h.y, r, 0, Math.PI * 2);
      signalCtx.fill();
    };

    // 1) Nguyên bản 175 sao quay quanh hố đen (r ∈ [0.34, 1.80]): ở zoom mặc định (0.86) giữ nguyên 100%, khi zoom xa giữ rõ dòng xoáy quanh tâm
    for (let i = 0; i < smallOrbitStars.length; i++) {
      const slot = i % 5;
      const orbitLod = (slot === 0) ? 1 : smoothRange(view.zoom, 0.25 + slot * 0.10, Math.min(0.85, 0.45 + slot * 0.10));
      if (orbitLod <= 0.01) continue;
      drawOrbitStar(smallOrbitStars[i], orbitLod);
    }

    // 2) 90 sao quay vòng mở rộng (r ∈ [1.80, 2.55]) đồng trục nối mượt từ vùng quỹ đạo ra không gian tự do
    for (let i = 0; i < outerOrbitStars.length; i++) {
      const slot = i % 6;
      const orbitLod = (slot === 0) ? 1 : smoothRange(view.zoom, 0.25 + slot * 0.085, Math.min(0.84, 0.43 + slot * 0.085));
      if (orbitLod <= 0.01) continue;
      const s = outerOrbitStars[i];
      drawOrbitStar(s, orbitLod * s.edgeFade);
    }

    // 3) Vùng không gian ngoài (r > 2.15): sao bay hỗn loạn tự do không quỹ đạo, càng ra xa hố đen càng thưa dần (có sàn tối thiểu phủ kín 4 góc)
    const camCenterU = view.center[0] * camRight[0] + view.center[1] * camRight[1] + view.center[2] * camRight[2];
    const camCenterV = view.center[0] * camUp[0] + view.center[1] * camUp[1] + view.center[2] * camUp[2];
    const camDepthNormal = [baseCp * baseSy, baseSp, baseCp * baseCy];
    const aspectCover = Math.max(1, (camera.width / Math.max(1, camera.focalDim)) / 1.78);
    const aspectCoverH = Math.max(1, camera.height / Math.max(1, camera.focalDim));

    const starPlaneToWorld = (u, v, dOff) => [
      camRight[0] * u + camUp[0] * v + camDepthNormal[0] * dOff,
      camRight[1] * u + camUp[1] * v + camDepthNormal[1] * dOff,
      camRight[2] * u + camUp[2] * v + camDepthNormal[2] * dOff,
    ];

    for (let octIdx = 0; octIdx < outerStarOctaves.length; octIdx++) {
      const oct = outerStarOctaves[octIdx];
      const octLod = oct.fullZoom > 0 ? smoothRange(view.zoom, oct.minZoom, oct.fullZoom) : 1;
      if (octLod <= 0.01) continue;

      const effTileW = oct.tileW * aspectCover;
      const effTileH = oct.tileH * aspectCoverH;
      const anchorU = camCenterU * oct.parallax;
      const anchorV = camCenterV * oct.parallax;
      const baseU = camCenterU * (1 - oct.parallax);
      const baseV = camCenterV * (1 - oct.parallax);
      const stars = oct.stars;

      for (let i = 0; i < stars.length; i++) {
        const s = stars[i];
        const heading = s.driftAngle + Math.sin(glowTime * s.wanderFreq + s.phase) * 0.42;
        const ux = Math.cos(heading);
        const uy = Math.sin(heading) * 0.86;
        const drift = glowTime * s.driftSpeed;
        const localU = wrapSigned(s.uNorm * effTileW + Math.cos(s.driftAngle) * drift - anchorU, effTileW);
        const localV = wrapSigned(s.vNorm * effTileH + Math.sin(s.driftAngle) * 0.86 * drift - anchorV, effTileH);
        const headU = baseU + anchorU + localU;
        const headV = baseV + anchorV + localV;

        // Tuyệt đối KHÔNG lọt vào vùng giữa gần hố đen (rHole <= 2.15): vùng giữa chỉ có sao quay theo quỹ đạo
        const rHole = Math.hypot(headU / WORLD_ELLIPSE_SX, headV / WORLD_ELLIPSE_SY);
        const outerMask = smoothRange(rHole, 2.15, 2.75);
        if (outerMask <= 0.01) continue;

        // Càng ra xa hố đen càng thưa dần (giữ sàn tối thiểu ~46% ở mép xa nhất để không để mảng trống)
        const farNorm = clampVal((rHole - 2.3) / 7.2, 0, 1);
        const keepCutoff = 1.0 - 0.54 * farNorm;
        const radialSparse = smoothRange(keepCutoff - s.sparseRoll, -0.06, 0.14);
        if (radialSparse <= 0.01) continue;

        const rawH = project(starPlaneToWorld(headU, headV, s.depthOffset), camera);
        if (rawH.x < -36 || rawH.x > camera.width + 36 || rawH.y < -36 || rawH.y > camera.height + 36) continue;

        const tailSpan = s.tailLenWorld * (0.68 + 0.32 * zoomRatio);
        const midU = headU - ux * tailSpan * 0.5;
        const midV = headV - uy * tailSpan * 0.5;
        const tailU = headU - ux * tailSpan;
        const tailV = headV - uy * tailSpan;

        const rawM = project(starPlaneToWorld(midU, midV, s.depthOffset), camera);
        const rawT = project(starPlaneToWorld(tailU, tailV, s.depthOffset), camera);

        const farScale = 1 - 0.18 * farNorm;
        const farAlpha = 1 - 0.22 * farNorm;
        const tw = 0.68 + 0.32 * Math.sin(glowTime * s.twinkle + s.phase);
        const alpha = Math.min(1, s.alpha * tw * starVis * octLod * outerMask * radialSparse * zoomLodAlpha * farAlpha);
        if (alpha <= 0.012) continue;
        const r = s.size * Math.sqrt(rawH.perspective) * zoomLodScale * farScale;
        const [cr, cg, cb] = s.rgb;

        const grad = signalCtx.createLinearGradient(rawT.x, rawT.y, rawH.x, rawH.y);
        grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0)`);
        grad.addColorStop(0.55, `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.30).toFixed(3)})`);
        grad.addColorStop(1, `rgba(255, 255, 255, ${(alpha * 0.80).toFixed(3)})`);

        signalCtx.globalAlpha = 1;
        signalCtx.strokeStyle = grad;
        signalCtx.lineWidth = Math.max(0.45, r * 0.82);
        signalCtx.beginPath();
        signalCtx.moveTo(rawT.x, rawT.y);
        signalCtx.quadraticCurveTo(rawM.x, rawM.y, rawH.x, rawH.y);
        signalCtx.stroke();

        signalCtx.globalAlpha = alpha * (s.tier === 2 ? 0.62 : 0.42);
        const halo = r * (s.tier === 2 ? 4.0 : 3.0);
        signalCtx.drawImage(whiteGlow, rawH.x - halo, rawH.y - halo, halo * 2, halo * 2);

        if (s.tier === 2) {
          const spike = r * (3.4 + 1.6 * tw);
          signalCtx.globalAlpha = alpha * 0.54;
          signalCtx.strokeStyle = s.rgbCss;
          signalCtx.lineWidth = 0.72;
          signalCtx.beginPath();
          signalCtx.moveTo(rawH.x - spike, rawH.y);
          signalCtx.lineTo(rawH.x + spike, rawH.y);
          signalCtx.moveTo(rawH.x, rawH.y - spike * 0.85);
          signalCtx.lineTo(rawH.x, rawH.y + spike * 0.85);
          signalCtx.stroke();
        }

        signalCtx.globalAlpha = alpha;
        signalCtx.fillStyle = s.tier === 0 ? s.rgbCss : '#ffffff';
        signalCtx.beginPath();
        signalCtx.arc(rawH.x, rawH.y, r, 0, Math.PI * 2);
        signalCtx.fill();
      }
    }

    const infallState = (s, p) => {
      const accel = p >= 0 ? Math.pow(p, 1.35) : p * 0.25;
      const radius = s.rStart - (s.rStart - s.rEnd) * accel;
      const angle = s.baseAngle + s.dir * (p * 1.45 + (p >= 0 ? 0.55 * p * p : 0));
      return { radius, angle };
    };
    const infallZoomAlpha = 0.54 + 0.46 * zoomRatio;
    for (let i = 0; i < infallStars.length; i++) {
      const s = infallStars[i];
      const infallLod = (i % 4 === 0) ? 1 : smoothRange(view.zoom, 0.25 + (i % 4) * 0.14, 0.44 + (i % 4) * 0.14);
      if (infallLod <= 0.01) continue;
      const prog = ((glowTime / s.cycleDur + s.phase) % 1 + 1) % 1;
      const pH = infallState(s, prog);
      const rawH = project(orbitStarWorld(s, pH.angle, pH.radius), camera);
      if (rawH.x < -40 || rawH.x > camera.width + 40 || rawH.y < -40 || rawH.y > camera.height + 40) continue;

      const fadeIn = smoothRange(prog, 0.0, 0.16);
      const fadeOut = 1 - smoothRange(prog, 0.86, 0.995);
      const tw = 0.72 + 0.28 * Math.sin(glowTime * s.twinkle + s.baseAngle);
      const alpha = s.alpha * fadeIn * fadeOut * tw * starVis * infallZoomAlpha * infallLod;
      if (alpha <= 0.01) continue;

      const pM = infallState(s, prog - s.tailDt * 0.5);
      const pT = infallState(s, prog - s.tailDt);
      const rawM = project(orbitStarWorld(s, pM.angle, pM.radius), camera);
      const rawT = project(orbitStarWorld(s, pT.angle, pT.radius), camera);

      const [cr, cg, cb] = s.rgb;
      const r = s.size * Math.sqrt(rawH.perspective) * zoomLodScale;

      const grad = signalCtx.createLinearGradient(rawT.x, rawT.y, rawH.x, rawH.y);
      grad.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      grad.addColorStop(0.55, `rgba(${cr}, ${cg}, ${cb}, ${(alpha * 0.32).toFixed(3)})`);
      grad.addColorStop(1, `rgba(255, 255, 255, ${(alpha * 0.85).toFixed(3)})`);

      signalCtx.globalAlpha = 1;
      signalCtx.strokeStyle = grad;
      signalCtx.lineWidth = Math.max(0.50, r * 0.85);
      signalCtx.beginPath();
      signalCtx.moveTo(rawT.x, rawT.y);
      signalCtx.quadraticCurveTo(rawM.x, rawM.y, rawH.x, rawH.y);
      signalCtx.stroke();

      signalCtx.globalAlpha = alpha * 0.45;
      const halo = r * 3.1;
      signalCtx.drawImage(whiteGlow, rawH.x - halo, rawH.y - halo, halo * 2, halo * 2);
      signalCtx.globalAlpha = alpha;
      signalCtx.fillStyle = '#ffffff';
      signalCtx.beginPath();
      signalCtx.arc(rawH.x, rawH.y, r, 0, Math.PI * 2);
      signalCtx.fill();
    }

    const diag = Math.hypot(camera.width, camera.height);
    for (let i = 0; i < shootingStars.length; i++) {
      const m = shootingStars[i];
      const cycle = Math.floor((glowTime + m.offset) / m.period);
      const age = glowTime + m.offset - cycle * m.period;
      const p = age / m.duration;
      if (p <= 0 || p >= 1) continue;

      const jitterX = (hash(cycle * 97 + i * 17) - 0.5) * 0.22;
      const jitterY = (hash(cycle * 131 + i * 29) - 0.5) * 0.16;
      const sx = (m.startX + jitterX) * camera.width;
      const sy = (m.startY + jitterY) * camera.height;
      const ux = Math.cos(m.angle);
      const uy = Math.sin(m.angle);

      const travel = m.distance * diag * Math.pow(p, 0.94);
      const tail = m.tailLen * diag * Math.sin(Math.PI * Math.pow(p, 0.88));
      const bolideBurst = Math.exp(-Math.pow((p - 0.60) / 0.18, 2)) * 0.34;
      const fade = (Math.sin(Math.PI * p) + bolideBurst) * m.brightness;

      const hx = sx + ux * travel;
      const hy = sy + uy * travel;
      const tx = hx - ux * tail;
      const ty = hy - uy * tail;
      const [mr, mg, mb] = m.rgb;

      const grad = signalCtx.createLinearGradient(tx, ty, hx, hy);
      grad.addColorStop(0, `rgba(${mr}, ${mg}, ${mb}, 0)`);
      grad.addColorStop(0.58, `rgba(${mr}, ${mg}, ${mb}, ${(fade * 0.40).toFixed(3)})`);
      grad.addColorStop(1, `rgba(255, 255, 255, ${Math.min(1, fade * 0.95).toFixed(3)})`);

      signalCtx.globalAlpha = 1;
      signalCtx.strokeStyle = grad;
      signalCtx.lineWidth = 1.55 + bolideBurst * 0.7;
      signalCtx.lineCap = 'round';
      signalCtx.beginPath();
      signalCtx.moveTo(tx, ty);
      signalCtx.lineTo(hx, hy);
      signalCtx.stroke();

      const glowR = 8 + bolideBurst * 8;
      signalCtx.globalAlpha = Math.min(1, fade * 0.85);
      signalCtx.drawImage(whiteGlow, hx - glowR, hy - glowR, glowR * 2, glowR * 2);

      if (bolideBurst > 0.12) {
        const fLen = 4 + bolideBurst * 10;
        signalCtx.globalAlpha = Math.min(1, bolideBurst * 1.25);
        signalCtx.strokeStyle = '#ffffff';
        signalCtx.lineWidth = 0.8;
        signalCtx.beginPath();
        signalCtx.moveTo(hx - fLen, hy);
        signalCtx.lineTo(hx + fLen, hy);
        signalCtx.moveTo(hx, hy - fLen * 0.75);
        signalCtx.lineTo(hx, hy + fLen * 0.75);
        signalCtx.stroke();
      }

      signalCtx.globalAlpha = Math.min(1, fade);
      signalCtx.fillStyle = '#ffffff';
      signalCtx.beginPath();
      signalCtx.arc(hx, hy, 1.4 + bolideBurst * 0.55, 0, Math.PI * 2);
      signalCtx.fill();
    }

    signalCtx.globalAlpha = 1;
    signalCtx.globalCompositeOperation = 'source-over';
    if (lensRenderer && liveCamera) maskShadows(signalCtx, liveCamera);
  }

  function queueDraw() {
    if (pendingFrame || destroyed) return;
    pendingFrame = true;
    pendingId = win.requestAnimationFrame(() => {
      pendingFrame = false;
      draw();
    });
  }

  function positionHubs(camera) {
    for (const { button, cluster } of hubs) {
      const point = project(ellipseOrbitPos(cluster), camera);
      button.style.left = point.x + 'px';
      button.style.top = point.y + 'px';
      button.style.zIndex = Math.round(point.depth * 100 + 100);
    }
  }

  // ---- Bộ điều khiển Kéo (Pan) & Zoom (Chuột giữa PC + Pinch 2 ngón Mobile) ----
  function canInteractOverview() {
    if (region !== null || cameraMove || overlayOpen) return false;
    const cl = doc.body.classList;
    if (
      cl.contains('locked') ||
      cl.contains('choosing-mode') ||
      cl.contains('booting-3d') ||
      cl.contains('lite') ||
      cl.contains('detail-open') ||
      cl.contains('kv-modal-open')
    ) {
      return false;
    }
    return true;
  }

  function isIgnoredChromeTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(
      target.closest('#top, #subjectFinder, #login, #detailOverlay, .kv-portal-overlay, #back, #liteShell, #toast')
    );
  }

  function applyZoomAroundPoint(factor, screenX, screenY, immediate = false) {
    if (!canInteractOverview()) return;
    const baseZoom = immediate ? view.zoom : targetOverviewZoom;
    const zMin = getEffectiveMinZoom();
    const nextZoom = clampVal(baseZoom * factor, zMin, maxOverviewZoom);
    if (Math.abs(nextZoom - baseZoom) < 0.0001) return;

    const fScale = sceneFocalDim(cachedWidth, cachedHeight) * 0.46;
    const offX = screenX - cachedWidth * 0.5;
    const offY = screenY - cachedHeight * 0.5;
    const baseU = immediate ? panU : targetPanU;
    const baseV = immediate ? panV : targetPanV;

    const rawU = baseU + offX / (fScale * baseZoom) - offX / (fScale * nextZoom);
    const rawV = baseV + offY / (fScale * baseZoom) - offY / (fScale * nextZoom);
    const [clampedU, clampedV] = clampPanPair(rawU, rawV, nextZoom);

    targetOverviewZoom = nextZoom;
    targetPanU = clampedU;
    targetPanV = clampedV;

    if (immediate || reducedMotion.matches) {
      view.zoom = nextZoom;
      panU = clampedU;
      panV = clampedV;
      view.center = panUVToWorld(panU, panV);
    }
    queueDraw();
  }

  function zoom(factor) {
    applyZoomAroundPoint(factor, cachedWidth * 0.5, cachedHeight * 0.5, false);
  }

  const activePointers = new Map();
  let gestureMoved = false;
  let prevSingle = null;
  let prevPinch = null;
  let suppressClickUntil = 0;

  function clearGestureState() {
    activePointers.clear();
    gestureMoved = false;
    prevSingle = null;
    prevPinch = null;
    container.classList.remove('dragging');
  }

  function getTwoPointers() {
    const it = activePointers.values();
    return [it.next().value, it.next().value];
  }

  on(doc, 'pointerdown', (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    if (!canInteractOverview() || isIgnoredChromeTarget(event.target)) return;

    activePointers.set(event.pointerId, {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
    });

    if (activePointers.size === 1) {
      gestureMoved = false;
      prevSingle = { x: event.clientX, y: event.clientY };
      prevPinch = null;
    } else if (activePointers.size >= 2) {
      // Bắt đầu chụm/tách 2 ngón (pinch-to-zoom): khóa click ngay để không bấm nhầm môn học
      gestureMoved = true;
      suppressClickUntil = performance.now() + 280;
      container.classList.add('dragging');
      const [p1, p2] = getTwoPointers();
      prevPinch = {
        mx: (p1.x + p2.x) * 0.5,
        my: (p1.y + p2.y) * 0.5,
        dist: Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
      };
    }
  });

  on(doc, 'pointermove', (event) => {
    const rec = activePointers.get(event.pointerId);
    if (!rec) return;
    if (!canInteractOverview()) {
      clearGestureState();
      return;
    }

    rec.x = event.clientX;
    rec.y = event.clientY;

    if (activePointers.size >= 2) {
      const [p1, p2] = getTwoPointers();
      const mx = (p1.x + p2.x) * 0.5;
      const my = (p1.y + p2.y) * 0.5;
      const dist = Math.max(8, Math.hypot(p2.x - p1.x, p2.y - p1.y));

      if (prevPinch) {
        const fUnit = Math.max(1, sceneFocalDim(cachedWidth, cachedHeight) * 0.46 * view.zoom);
        const dmx = mx - prevPinch.mx;
        const dmy = my - prevPinch.my;
        let nextU = panU - dmx / fUnit;
        let nextV = panV - dmy / fUnit;

        const ratio = dist / prevPinch.dist;
        const nextZoom = clampVal(view.zoom * ratio, getEffectiveMinZoom(), maxOverviewZoom);
        const fScale = sceneFocalDim(cachedWidth, cachedHeight) * 0.46;
        const offX = mx - cachedWidth * 0.5;
        const offY = my - cachedHeight * 0.5;
        nextU += offX / (fScale * view.zoom) - offX / (fScale * nextZoom);
        nextV += offY / (fScale * view.zoom) - offY / (fScale * nextZoom);

        const [clampedU, clampedV] = clampPanPair(nextU, nextV, nextZoom);
        view.zoom = targetOverviewZoom = nextZoom;
        panU = targetPanU = clampedU;
        panV = targetPanV = clampedV;
        view.center = panUVToWorld(panU, panV);
        suppressClickUntil = performance.now() + 260;
        queueDraw();
      }
      prevPinch = { mx, my, dist };
      return;
    }

    // 1 ngón hoặc chuột trái: kiểm tra ngưỡng kéo 6px để phân biệt rõ Bấm chọn vs Kéo Pan (trừ mượt đúng 6px ngưỡng để không mất hành trình vuốt nhanh)
    if (!gestureMoved) {
      const distFromStart = Math.hypot(rec.x - rec.startX, rec.y - rec.startY);
      if (distFromStart < 6) return;
      gestureMoved = true;
      const ux = (rec.x - rec.startX) / distFromStart;
      const uy = (rec.y - rec.startY) / distFromStart;
      prevSingle = { x: rec.startX + ux * 6, y: rec.startY + uy * 6 };
      container.classList.add('dragging');
    }

    if (prevSingle) {
      const dx = rec.x - prevSingle.x;
      const dy = rec.y - prevSingle.y;
      prevSingle = { x: rec.x, y: rec.y };
      const fUnit = Math.max(1, sceneFocalDim(cachedWidth, cachedHeight) * 0.46 * view.zoom);
      const [clampedU, clampedV] = clampPanPair(panU - dx / fUnit, panV - dy / fUnit, view.zoom);
      panU = targetPanU = clampedU;
      panV = targetPanV = clampedV;
      view.center = panUVToWorld(panU, panV);
      suppressClickUntil = performance.now() + 200;
      queueDraw();
    }
  });

  function handlePointerRelease(event) {
    if (!activePointers.has(event.pointerId)) return;
    if (gestureMoved) {
      suppressClickUntil = Math.max(suppressClickUntil, performance.now() + 180);
    }
    activePointers.delete(event.pointerId);

    if (activePointers.size === 1) {
      // Còn 1 ngón chạm sau khi nhấc ngón thứ 2: đặt lại mốc đơn để không bị giật bước nhảy
      const remaining = activePointers.values().next().value;
      prevSingle = { x: remaining.x, y: remaining.y };
      prevPinch = null;
    } else if (activePointers.size === 0) {
      gestureMoved = false;
      prevSingle = null;
      prevPinch = null;
      container.classList.remove('dragging');
    }
  }

  on(doc, 'pointerup', handlePointerRelease);
  on(doc, 'pointercancel', handlePointerRelease);
  on(win, 'blur', clearGestureState);

  // Chặn click phát sinh ngay sau khi vừa kéo pan hoặc pinch 2 ngón trên nút môn / nút khối
  on(
    doc,
    'click',
    (event) => {
      if (performance.now() < suppressClickUntil && !isIgnoredChromeTarget(event.target)) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    },
    { capture: true }
  );

  // Chuột giữa / con lăn trên PC để zoom xa gần
  on(
    doc,
    'wheel',
    (event) => {
      if (!canInteractOverview() || isIgnoredChromeTarget(event.target)) return;
      event.preventDefault();
      const delta = clampVal(event.deltaY, -180, 180);
      const factor = Math.exp(-delta * 0.0022);
      applyZoomAroundPoint(factor, event.clientX, event.clientY, false);
    },
    { passive: false }
  );

  on(reducedMotion, 'change', event => {
    glowEnabled = !event.matches;
    lastTick = null;
    onMotionChange?.(glowEnabled);
  });

  let mapVisible = true;
  const visibilityWatch = new win.IntersectionObserver(entries => {
    mapVisible = entries[0].isIntersecting;
    lastTick = null;
  });
  visibilityWatch.observe(canvas);

  const sizeWatch = new win.ResizeObserver(() => {
    refreshBounds();
    if (!region && !cameraMove) {
      [targetPanU, targetPanV] = clampPanPair(targetPanU, targetPanV, targetOverviewZoom);
      [panU, panV] = clampPanPair(panU, panV, view.zoom);
      view.center = panUVToWorld(panU, panV);
    } else if (region && !cameraMove && regions[region]) {
      const c = ellipseOrbitPos(regions[region]);
      const isShort = cachedHeight < 540;
      const targetYFrac = isShort ? 0.41 : 0.44;
      const fUnitDest = Math.max(1, sceneFocalDim(cachedWidth, cachedHeight) * 0.46 * SUBJECT_FOCUS_ZOOM);
      const offsetV = (cachedHeight * (0.5 - targetYFrac)) / fUnitDest;
      view.center = [
        c[0] + camUp[0] * offsetV,
        c[1] + camUp[1] * offsetV,
        c[2] + camUp[2] * offsetV,
      ];
    }
    draw();
  });
  sizeWatch.observe(canvas);

  const fpsMeter = { frames: 0, since: null };
  function countFrame(now) {
    fpsMeter.frames++;
    fpsMeter.since ??= now;
    if (now - fpsMeter.since < 500) return;
    onFps?.(Math.round((fpsMeter.frames * 1000) / (now - fpsMeter.since)));
    fpsMeter.frames = 0;
    fpsMeter.since = now;
  }

  function animate(now) {
    if (destroyed) return;
    countFrame(now);

    if (cameraMove) {
      const { start, duration, origin, destination, onDone } = cameraMove;
      const fraction = Math.max(0, Math.min(1, (now - start) / (duration || cameraDuration)));
      cameraMove.fraction = fraction;
      const eased = fraction ** 3 * (10 - 15 * fraction + 6 * fraction ** 2);
      const mix = (from, to) => from + (to - from) * eased;
      view.zoom = mix(origin.zoom, destination.zoom);
      const oWeight = (1 - eased) * origin.zoom;
      const dWeight = eased * destination.zoom;
      const invZoom = 1 / Math.max(0.001, view.zoom);
      view.center = origin.center.map((value, axis) => (value * oWeight + destination.center[axis] * dWeight) * invZoom);
      view.yaw = mix(origin.yaw, destination.yaw);
      view.pitch = mix(origin.pitch, destination.pitch);
      if (fraction === 1) {
        cameraMove = null;
        onDone?.();
      }
      if (!glowEnabled || doc.hidden || !mapVisible) queueDraw();
    } else if (!region) {
      // Làm mượt quán tính zoom con lăn chuột ở toàn cảnh
      const zoomDiff = targetOverviewZoom - view.zoom;
      const panUDiff = targetPanU - panU;
      const panVDiff = targetPanV - panV;
      if (Math.abs(zoomDiff) > 0.0002 || Math.abs(panUDiff) > 0.0002 || Math.abs(panVDiff) > 0.0002) {
        const k = reducedMotion.matches ? 1 : 0.22;
        view.zoom += zoomDiff * k;
        panU += panUDiff * k;
        panV += panVDiff * k;
        if (Math.abs(targetOverviewZoom - view.zoom) <= 0.0002) view.zoom = targetOverviewZoom;
        if (Math.abs(targetPanU - panU) <= 0.0002) panU = targetPanU;
        if (Math.abs(targetPanV - panV) <= 0.0002) panV = targetPanV;
        view.center = panUVToWorld(panU, panV);
        if (!glowEnabled || doc.hidden || !mapVisible) queueDraw();
      }
    }

    if (glowEnabled && !doc.hidden && mapVisible) {
      if (lastTick === null) lastTick = now;
      const step = Math.max(0, Math.min(0.1, (now - lastTick) / 1000));
      glowTime += step;
      const ease = 1 - Math.exp(-step * 4.5);
      tilt.x += (tilt.tx - tilt.x) * ease;
      tilt.y += (tilt.ty - tilt.y) * ease;
      if (!region && selected === null && activePointers.size === 0 && !cameraMove && !overlayOpen) {
        spin += step * 0.035;
      }
      lastTick = now;
      if (!pendingFrame) draw();
    } else {
      lastTick = null;
    }
    frameId = win.requestAnimationFrame(animate);
  }

  refreshBounds();
  setGraph(graph);
  releaseSpaceSkyCanvas();
  draw();
  frameId = win.requestAnimationFrame(animate);

  return {
    update(next) {
      const wasActiveDeleted = region !== null && (!next.regions || !next.regions[region]);
      setGraph(next);
      if (wasActiveDeleted) {
        region = null;
        cameraMove = null;
        const [cu, cv] = clampPanPair(savedOverview.panU, savedOverview.panV, savedOverview.zoom);
        panU = targetPanU = cu;
        panV = targetPanV = cv;
        view.zoom = targetOverviewZoom = savedOverview.zoom;
        view.yaw = defaultView.yaw;
        view.pitch = defaultView.pitch;
        view.center = panUVToWorld(cu, cv);
        onRegionChange?.(null, 'update');
      }
      draw();
    },
    resize: () => {
      refreshBounds();
      draw();
    },
    resetCamera() {
      resetOverview(true);
    },
    resetOverview,
    select: (index) => {
      selected = index;
      if (index !== null && nodes[index]) focusRegion(nodes[index].region, 'select');
      draw();
    },
    focusRegion: name => focusRegion(name, 'api'),
    zoomBy: zoom,
    flyHome,
    setTilt(nx, ny) {
      if (cameraMove) {
        tilt.tx = 0;
        tilt.ty = 0;
        return;
      }
      tilt.tx = Math.max(-1, Math.min(1, nx)) * tiltRange[0];
      tilt.ty = Math.max(-1, Math.min(1, ny)) * tiltRange[1];
    },
    getScaleAudit: () => [...scaleAudit],
    setOverlayOpen(open) {
      overlayOpen = open;
      if (open) clearGestureState();
      draw();
    },
    setMotion(enabled) {
      glowEnabled = enabled;
      lastTick = null;
    },
    hubButton: name => hubs.find(hub => hub.cluster.name === name)?.button,
    get region() { return region; },
    get selected() { return selected; },
    get motion() { return glowEnabled; },
    get moving() { return !!cameraMove; },
    get zoom() { return view.zoom; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      events.abort();
      win.cancelAnimationFrame(frameId);
      win.cancelAnimationFrame(pendingId);
      visibilityWatch.disconnect();
      sizeWatch.disconnect();
      for (const renderer of [skyRenderer, lensRenderer]) {
        if (!renderer) continue;
        renderer.dispose();
        renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();
      }
      const surfaces = [...created, ...(lensRenderer ? [lensRenderer.surface] : [])];
      for (const el of surfaces) {
        if (el instanceof win.HTMLCanvasElement) el.width = el.height = 0;
        el.remove();
      }
      skyRenderer = lensRenderer = null;
      hubs = [];
      container.classList.remove('sbbh', 'dragging');
    },
  };
}
