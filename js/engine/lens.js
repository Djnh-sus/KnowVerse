/* engine/lens.js — thấu kính hấp dẫn + bụi sao rơi vào hố đen
 * Khôi phục 100% toán học gốc của KnowVerse (dựa trên Second Brain Black Hole, MIT, williamwasen):
 * - Đúng phân bố baseSpread = [0.18, 0.17, 0.16], 5 × 210 = 1050 hạt (seed 1703 + 0..4), tỉ lệ lensScale & einsteinMass gốc.
 * - Mặt nạ bóng đen đúng RADIUS (không cắt rỗng quầng sao bẻ cong ngoài vành sáng), che kín tuyệt đối bên trong r < RADIUS.
 * - Tách 1 hố đen trung tâm uHole độc lập với số lượng môn học để thêm/xóa môn (kể cả về 0 môn) không lỗi WebGL.
 */

function randomSource(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// scene: {view, time, region} read on every frame. surface: a canvas; pass the old one to reuse the same WebGL context.
function createLensRenderer(_clusters, scene, surface) {
  const gl = surface.getContext('webgl2', {alpha: true, antialias: false, depth: false});
  if (!gl) return null;

  const accretion = createAccretionPass(gl, surface, scene);
  // Đồng bộ tỉ lệ trường thấu kính Einstein với kích thước hố đen (gốc 0.074 * 1.25)
  const lensScale = lensRadius / (0.074 * 1.25);
  const einsteinMass = (0.19 * lensScale * lensScale).toFixed(5);

  const cameraGLSL = `
    const float CAMERA_Z = 3.4;
    const float RADIUS = ${lensRadius};
    uniform vec2 uViewport;
    uniform float uFocal;
    uniform vec4 uHole;
    vec2 screen(vec3 p) { return p.xy * uFocal / (CAMERA_Z - p.z); }
    vec2 clip(vec2 p) { return p / uViewport * vec2(2., -2.); }
    vec3 cameraRay(vec2 p) { return normalize(vec3(p / uFocal, -1.)); }
    vec2 sphereRay(vec3 ray, vec3 center) {
      vec3 offset = center - vec3(0., 0., CAMERA_Z);
      float closest = dot(ray, offset);
      return vec2(length(offset - closest * ray), closest);
    }
  `;
  const vertexCamera = cameraGLSL + `
    vec2 corner() {
      return vec2((gl_VertexID & 1) == 0 ? -1. : 1., gl_VertexID < 2 ? -1. : 1.);
    }
  `;

  const stars = compileProgram(`
    ${vertexCamera}
    layout(location=0) in vec3 aWorld;
    layout(location=1) in vec4 aStyle;
    uniform vec3 uTarget;
    uniform vec4 uRotation;
    uniform float uGlobalOpacity, uTime, uZoom;
    uniform bool uSecondary;
    out vec2 vPixel;
    flat out vec2 vCenter, vLens, vRadial, vWidth;
    flat out float vDistance, vIntensity, vArc;
    vec3 rotateCamera(vec3 p) {
      float x = p.x * uRotation.x - p.z * uRotation.y;
      float z = p.x * uRotation.y + p.z * uRotation.x;
      return vec3(x, p.y * uRotation.z - z * uRotation.w, p.y * uRotation.w + z * uRotation.z);
    }
    void main() {
      float groupIdx = aStyle.w;
      float opacity = uGlobalOpacity;
      gl_Position = vec4(2., 2., 0., 1.);
      if (opacity < 0.002) return;
      vec3 world = aWorld;
      float life = 1.;
      if (aStyle.z < 0.) {
        float seed = -aStyle.z - 1.;
        float progress = fract(seed + uTime / mix(52., 96., seed));
        vec3 orbit = world;
        float turn = progress * (1.1 + 3.6 * progress);
        float c = cos(turn), s = sin(turn);
        orbit = vec3(c * orbit.x - s * orbit.z, orbit.y, s * orbit.x + c * orbit.z)
          * (1. - 0.93 * pow(progress, 1.6));
        world = orbit;
        life = smoothstep(0., 0.15, progress) * smoothstep(RADIUS, RADIUS * 1.5, length(orbit));
      }
      vec3 source = rotateCamera(world - uTarget);
      float distance = CAMERA_Z - source.z;
      if (distance < 0.10) return;
      vec2 pixel = screen(source);
      float perspective = CAMERA_Z / distance;
      float size = max(0.53, aStyle.x * 1.12 * sqrt(uZoom) * perspective);
      float wave = pow(max(0., cos(aStyle.z * 3.1 - uTime * 0.86 + groupIdx * 0.83)), 12.);
      float intensity = opacity * life * (aStyle.y * 1.12 + wave * 0.26);

      float best = 0.;
      float einstein = 0.;
      vec2 lens = pixel;
      float beta = 0.;
      float lensDistance = CAMERA_Z - uHole.z;
      float gap = distance - lensDistance;
      if (gap > 0.002 && uHole.w > 0.002 && lensDistance >= 0.10) {
        vec2 center = screen(uHole.xyz);
        float separation = length(pixel - center);
        float theta = uFocal * sqrt(${einsteinMass} * gap / (distance * lensDistance));
        float influence = uHole.w * (1. - smoothstep(2.2, 4.5, separation / max(theta, 1.)));
        if (influence > 0.) {
          best = influence;
          einstein = theta;
          lens = center;
          beta = separation;
        }
      }
      if (uSecondary && best < 0.012) return;

      vDistance = distance;
      vLens = lens;
      vRadial = vec2(1., 0.);
      vArc = 0.;
      vWidth = vec2(size);
      vCenter = pixel;
      if (best > 0.) {
        vRadial = beta > 0.001 ? (pixel - lens) / beta : vec2(1., 0.);
        float split = sqrt(beta * beta + 4. * einstein * einstein);
        float imageRadius = 0.5 * (beta + (uSecondary ? -split : split));
        float radialScale = 0.5 * (1. + (uSecondary ? -1. : 1.) * beta / split);
        float tangentScale = abs(imageRadius) / max(beta, size * 0.72);
        float imageWeight = min(1.25, abs(radialScale * tangentScale));
        if (uSecondary && imageWeight * best < 0.025) return;
        vCenter = lens + vRadial * (uSecondary ? imageRadius : mix(beta, imageRadius, best));
        if (uSecondary) vRadial = -vRadial;
        vWidth.x = size * mix(1., max(0.42, radialScale), best);
        vWidth.y = clamp(size * mix(1., tangentScale, best), 0.45, 20. * sqrt(uZoom));
        vArc = smoothstep(1.15, 2.0, vWidth.y / vWidth.x) * best;
        intensity *= uSecondary ? best * imageWeight * 0.84 : mix(1., max(0.72, imageWeight), best);
      }
      vIntensity = intensity;
      float bounds = max(vWidth.x, vWidth.y) * 2.85;
      vPixel = vCenter + corner() * bounds;
      gl_Position = vec4(clip(vPixel), 0., 1.);
    }
  `, `
    ${cameraGLSL}
    in vec2 vPixel;
    flat in vec2 vCenter, vLens, vRadial, vWidth;
    flat in float vDistance, vIntensity, vArc;
    out vec4 color;
    void main() {
      vec2 delta = vPixel - vCenter;
      vec2 tangent = vec2(-vRadial.y, vRadial.x);
      vec2 axes = vec2(dot(delta, vRadial), dot(delta, tangent));
      if (vArc > 0.01) {
        vec2 offset = vPixel - vLens;
        float radius = length(vCenter - vLens);
        float angle = atan(dot(offset, tangent), dot(offset, vRadial));
        axes = mix(axes, vec2(length(offset) - radius, angle * radius), vArc);
      }
      vec2 profile = axes / vWidth;
      float falloff = dot(profile, profile);
      if (falloff > 8.) discard;
      vec3 ray = cameraRay(vPixel);
      float throughput = 1.;
      if (uHole.w >= 0.002) {
        vec2 hit = sphereRay(ray, uHole.xyz);
        if (hit.y > 0. && hit.x <= RADIUS * 1.04) {
          float aa = max(0.00015, hit.y / uFocal * 0.62);
          float shadow = 1. - smoothstep(RADIUS - aa, RADIUS + aa, hit.x);
          throughput *= 1. - uHole.w * shadow;
        }
      }
      float alpha = min(1., vIntensity * throughput * (0.92 * exp(-falloff * 2.65) + 0.08 * exp(-falloff * 0.78)));
      color = vec4(vec3(alpha), alpha);
    }
  `);

  function compileProgram(vertex, fragment) {
    const program = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, '#version 300 es\nprecision highp float;\nprecision highp int;\n' + source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    return {
      id: program,
      loc: Object.fromEntries(['Viewport', 'Focal', 'Hole', 'Target', 'Rotation', 'GlobalOpacity', 'Time', 'Zoom', 'Secondary']
        .map(name => [name, gl.getUniformLocation(program, 'u' + name)])),
    };
  }

  // Khôi phục đúng phân bố 5 × 210 = 1050 hạt bụi sao bẻ cong nguyên bản của KnowVerse (baseSpread = [0.18, 0.17, 0.16])
  const data = [];
  const baseSpread = [0.18, 0.17, 0.16];
  for (let groupIdx = 0; groupIdx < 5; groupIdx++) {
    const rng = randomSource(1703 + groupIdx);
    for (let i = 0; i < 210; i++) {
      const offset = baseSpread.map(sp => (rng() + rng() - 1) * sp * 2.4 * lensScale);
      const infalling = Math.hypot(...offset) > 0.23 * lensScale;
      if (!infalling) continue;
      const size = rng();
      const intensity = rng();
      const phase = rng();
      data.push(
        ...offset,
        0.55 + size * 0.62,
        0.31 + intensity * 0.35,
        -1 - phase,
        groupIdx
      );
    }
  }
  const particleCount = data.length / 7;

  const buffer = gl.createBuffer();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
  gl.vertexAttribDivisor(0, 1);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
  gl.vertexAttribDivisor(1, 1);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);
  const hole = new Float32Array(4);

  const render = (camera, _visibility, _selectedRegion) => {
    if (gl.isContextLost()) return null;
    const {width, height, cy, sy, cp, sp} = camera;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(1450000 / Math.max(1, width * height)));
    const w = Math.max(1, Math.round(width * dpr));
    const h = Math.max(1, Math.round(height * dpr));
    if (surface.width !== w || surface.height !== h) {
      surface.width = w;
      surface.height = h;
    }

    const [hx, hy, hz] = scene.view.center.map(v => -v);
    const rz = hx * sy + hz * cy;
    hole[0] = hx * cy - hz * sy;
    hole[1] = hy * cp - rz * sp;
    hole[2] = hy * sp + rz * cp;
    hole[3] = 1;

    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const focal = sceneFocalDim(width, height) * 0.46 * scene.view.zoom * 3.4;

    accretion.render(camera, hole, focal);

    if (particleCount > 0) {
      gl.useProgram(stars.id);
      const {loc} = stars;
      gl.uniform2f(loc.Viewport, width, height);
      gl.uniform1f(loc.Focal, focal);
      gl.uniform4fv(loc.Hole, hole);
      gl.uniform3fv(loc.Target, scene.view.center);
      gl.uniform4f(loc.Rotation, cy, sy, cp, sp);
      gl.uniform1f(loc.GlobalOpacity, 1.0);
      gl.uniform1f(loc.Time, scene.time);
      gl.uniform1f(loc.Zoom, scene.view.zoom);
      gl.bindVertexArray(vao);
      for (const secondary of [0, 1]) {
        gl.uniform1i(loc.Secondary, secondary);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, particleCount);
      }
    }
    return surface;
  };
  const dispose = () => {
    accretion.dispose();
    gl.deleteProgram(stars.id);
    gl.deleteBuffer(buffer);
    gl.deleteVertexArray(vao);
  };
  Object.assign(render, {surface, gl, dispose, diskNormals: accretion.normals, stats: accretion.stats});
  return render;
}
