// 3D layer (Three.js). Har <canvas data-3d="effect"> par aik scene chalti hai.
// Effects: particles | shapes | waves | model (GLB file, Phase 2 ke image-to-3D ke liye ready)
import * as THREE from 'three';
// GLTFLoader / OrbitControls sirf zaroorat par load hote hain (3D model / viewer) -> site halki
const addon = (p) => import(`three/addons/${p}`);

const CFG = window.SITE_3D || {};
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isMobile = window.matchMedia('(max-width: 760px)').matches;

const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

document.querySelectorAll('canvas[data-3d]').forEach((canvas) => {
  const effect = canvas.dataset['3d'] || 'particles';
  try {
    if (effect === 'viewer') {
      createViewer(canvas).catch((e) => { console.warn('3D viewer disabled:', e); canvas.remove(); });
    } else if (effect === 'photo3d') {
      // Cards par 3D photo sirf mouse wale devices par (phone par battery/performance bachao)
      if (canvas.dataset.card === '1' && !finePointer) { canvas.remove(); return; }
      createPhoto3D(canvas);
    } else {
      createScene(canvas, effect);
    }
  } catch (e) { console.warn('3D disabled:', e); canvas.remove(); }
});

// ---------- GLB loader (TripoSR objects: vertex colors, matte finish) ----------
function loadObject(url, onReady, onError) {
  addon('loaders/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader().load(url, (gltf) => {
    const obj = gltf.scene;
    obj.traverse((o) => {
      if (o.isMesh && o.material) {
        o.material.metalness = 0; o.material.roughness = 0.7;
        if (o.geometry.attributes.color) o.material.vertexColors = true;
        if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
      }
    });
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3()).length() || 1;
    obj.position.sub(box.getCenter(new THREE.Vector3()));
    const holder = new THREE.Group();
    holder.add(obj);
    holder.userData.size = size;
    onReady(holder);
  }, undefined, onError)).catch((e) => (onError ? onError(e) : console.warn('3D model:', e)));
}

// ---------- Phase 2 / Mode B: 3D Showcase viewer (drag to rotate) ----------
async function createViewer(canvas) {
  const { OrbitControls } = await addon('controls/OrbitControls.js');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  camera.position.set(0, 0.6, 5);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x666677, 2.2));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(3, 4, 5); scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 0.8); rim.position.set(-4, 2, -4); scene.add(rim);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.enableZoom = false; controls.enablePan = false;
  controls.autoRotate = !reduced; controls.autoRotateSpeed = 1.6;
  controls.addEventListener('start', () => { controls.autoRotate = false; });
  controls.addEventListener('end', () => { setTimeout(() => { controls.autoRotate = !reduced; }, 2500); });

  loadObject(canvas.dataset.model, (holder) => {
    holder.scale.setScalar(3.2 / holder.userData.size);
    scene.add(holder);
    canvas.classList.add('is-ready');
  }, () => canvas.remove());

  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas); resize();
  let visible = true;
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(canvas);
  renderer.setAnimationLoop(() => { if (visible && !document.hidden) { controls.update(); renderer.render(scene, camera); } });
}

// ---------- Phase 2 / Mode A: 3D Photo (depth parallax) ----------
// Photo + AI depth map -> shader har pixel ko uski gehrai ke hisaab se hilata hai.
function createPhoto3D(canvas) {
  const isCard = canvas.dataset.card === '1';
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const loader = new THREE.TextureLoader();
  const uniforms = {
    uImg: { value: null }, uDepth: { value: null },
    uMouse: { value: new THREE.Vector2() }, uRes: { value: new THREE.Vector2(1, 1) },
    uImgSize: { value: new THREE.Vector2(1, 1) },
    uStrength: { value: parseFloat(canvas.dataset.strength || (isCard ? '0.06' : '0.04')) },
    uZoom: { value: isCard ? 1.08 : 1.06 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      precision highp float;
      uniform sampler2D uImg; uniform sampler2D uDepth;
      uniform vec2 uMouse; uniform vec2 uRes; uniform vec2 uImgSize;
      uniform float uStrength; uniform float uZoom;
      varying vec2 vUv;
      vec2 cover(vec2 uv) {
        float rs = uRes.x / uRes.y, ri = uImgSize.x / uImgSize.y;
        vec2 s = rs > ri ? vec2(1.0, ri / rs) : vec2(rs / ri, 1.0);
        return (uv - 0.5) * s / uZoom + 0.5;
      }
      void main() {
        vec2 uv = cover(vUv);
        vec2 off = uMouse * uStrength;
        float d = texture2D(uDepth, uv).r;
        // 3 dafa refine: kinaron par toot-phoot kam
        d = texture2D(uDepth, uv + off * (d - 0.5)).r;
        d = texture2D(uDepth, uv + off * (d - 0.5)).r;
        d = texture2D(uDepth, uv + off * (d - 0.5)).r;
        gl_FragColor = texture2D(uImg, clamp(uv + off * (d - 0.5), 0.001, 0.999));
      }`,
  });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));

  let ready = 0;
  const onLoad = (key) => (tex) => {
    tex.colorSpace = THREE.NoColorSpace; // raw rang, shader khud convert nahi karta
    tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    uniforms[key].value = tex;
    if (key === 'uImg') uniforms.uImgSize.value.set(tex.image.width, tex.image.height);
    if (++ready === 2) canvas.classList.add('is-ready');
  };
  const fail = () => canvas.remove(); // asal <img> neeche mojood hai
  loader.load(canvas.dataset.img, onLoad('uImg'), undefined, fail);
  loader.load(canvas.dataset.depth, onLoad('uDepth'), undefined, fail);

  // Mouse: hero ke liye poori window, card ke liye sirf card
  const target = new THREE.Vector2(), cur = uniforms.uMouse.value;
  let lastMove = -1e9;
  const area = isCard ? (canvas.closest('.card') || canvas.parentElement) : window;
  area.addEventListener('pointermove', (e) => {
    const r = isCard ? area.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    target.set(((e.clientX - r.left) / r.width - 0.5) * 2, -((e.clientY - r.top) / r.height - 0.5) * 2);
    lastMove = performance.now();
  }, { passive: true });
  if (isCard) area.addEventListener('pointerleave', () => { target.set(0, 0); lastMove = -1e9; });

  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    uniforms.uRes.value.set(w, h);
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  let visible = true;
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(canvas);

  const frame = (t) => {
    // Mouse na hile (ya phone ho) to hero khud halka sa "saans" leta hai
    if (!isCard && performance.now() - lastMove > 2500) {
      target.set(Math.sin(t / 2600) * 0.6, Math.cos(t / 3400) * 0.35);
    }
    cur.lerp(target, 0.06);
    if (ready === 2) renderer.render(scene, camera);
  };
  if (reduced) { const once = () => (ready === 2 ? frame(0) : setTimeout(once, 200)); once(); return; }
  renderer.setAnimationLoop((t) => { if (visible && !document.hidden) frame(t); });
}

function createScene(canvas, effect) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: !isMobile, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1 : 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
  camera.position.set(0, 0, 9);

  const mono = canvas.dataset.mono;
  const primary = new THREE.Color(mono || CFG.primary || '#6366f1');
  const accent = new THREE.Color(mono || CFG.accent || '#06b6d4');
  const soft = canvas.dataset.soft === '1';
  // Light background par additive blending ghaib ho jati hai, is liye normal blending
  const blending = canvas.dataset.light === '1' ? THREE.NormalBlending : THREE.AdditiveBlending;

  const builders = { particles, shapes, waves, model, medical, city };
  const update = (builders[effect] || particles)(scene, { primary, accent, soft, blending, camera });

  // Mouse parallax
  const target = { x: 0, y: 0 }, cur = { x: 0, y: 0 };
  window.addEventListener('pointermove', (e) => {
    target.x = (e.clientX / window.innerWidth - 0.5) * 2;
    target.y = (e.clientY / window.innerHeight - 0.5) * 2;
  }, { passive: true });

  const resize = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  let visible = true;
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(canvas);

  const clock = new THREE.Clock();
  const frame = () => {
    const t = clock.getElapsedTime();
    cur.x += (target.x - cur.x) * 0.04;
    cur.y += (target.y - cur.y) * 0.04;
    camera.position.x = cur.x * 0.8;
    camera.position.y = -cur.y * 0.5;
    camera.lookAt(0, 0, 0);
    update(t);
    renderer.render(scene, camera);
  };
  if (reduced) { frame(); return; }
  renderer.setAnimationLoop(() => { if (visible && !document.hidden) frame(); });
}

// ---------- Effect 1: Particles (glowing network cloud) ----------
function particles(scene, { primary, accent, soft, blending, noCore }) {
  const count = isMobile ? 700 : 1600;
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const r = 3 + Math.random() * 4.5, th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
    pos[i * 3] = r * Math.sin(ph) * Math.cos(th) * 1.6;
    pos[i * 3 + 1] = r * Math.sin(ph) * Math.sin(th);
    pos[i * 3 + 2] = r * Math.cos(ph);
    c.copy(primary).lerp(accent, Math.random());
    col.set([c.r, c.g, c.b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size: 0.06, map: dotTexture(), vertexColors: true, transparent: true,
    opacity: soft ? 0.55 : 0.95, depthWrite: false, blending });
  const pts = new THREE.Points(geo, mat);
  scene.add(pts);

  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6, 1),
    new THREE.MeshBasicMaterial({ color: accent, wireframe: true, transparent: true, opacity: soft ? 0.12 : 0.28 }));
  if (!noCore) scene.add(core);
  return (t) => {
    pts.rotation.y = t * 0.04; pts.rotation.x = Math.sin(t * 0.1) * 0.15;
    core.rotation.y = -t * 0.2; core.rotation.z = t * 0.1;
    core.scale.setScalar(1 + Math.sin(t * 1.2) * 0.04);
  };
}

// ---------- Effect 2: Floating glossy shapes ----------
function shapes(scene, { primary, accent, soft }) {
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const d = new THREE.DirectionalLight(0xffffff, 1.4); d.position.set(4, 6, 8); scene.add(d);
  const p1 = new THREE.PointLight(accent, 30, 30); p1.position.set(-5, -2, 4); scene.add(p1);
  const geos = [new THREE.TorusKnotGeometry(0.8, 0.28, 120, 16), new THREE.IcosahedronGeometry(0.9, 0),
    new THREE.OctahedronGeometry(0.8, 0), new THREE.TorusGeometry(0.75, 0.25, 24, 60),
    new THREE.SphereGeometry(0.7, 48, 48), new THREE.BoxGeometry(1, 1, 1)];
  const group = new THREE.Group(); scene.add(group);
  const n = isMobile ? 5 : 8, items = [];
  for (let i = 0; i < n; i++) {
    const mat = new THREE.MeshPhysicalMaterial({ color: i % 2 ? primary : accent, metalness: 0.35, roughness: 0.25,
      clearcoat: 1, clearcoatRoughness: 0.2, transparent: soft, opacity: soft ? 0.5 : 1 });
    const m = new THREE.Mesh(geos[i % geos.length], mat);
    const a = (i / n) * Math.PI * 2;
    m.position.set(Math.cos(a) * (3 + (i % 3)), Math.sin(a) * 2.2, -1 - (i % 4));
    m.scale.setScalar(0.6 + Math.random() * 0.7);
    m.userData = { a, speed: 0.2 + Math.random() * 0.4, off: Math.random() * 10 };
    group.add(m); items.push(m);
  }
  return (t) => {
    group.rotation.y = Math.sin(t * 0.15) * 0.3;
    items.forEach((m) => {
      const u = m.userData;
      m.rotation.x = t * u.speed; m.rotation.y = t * u.speed * 0.7;
      m.position.y += Math.sin(t + u.off) * 0.003;
    });
  };
}

// ---------- Effect 3: Flowing waves of dots ----------
function waves(scene, { primary, accent, soft, blending }) {
  const W = isMobile ? 60 : 110, H = isMobile ? 40 : 70, sx = 0.22, sy = 0.22;
  const pos = new Float32Array(W * H * 3), col = new Float32Array(W * H * 3), c = new THREE.Color();
  for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) {
    const k = (i * H + j) * 3;
    pos[k] = (i - W / 2) * sx; pos[k + 1] = (j - H / 2) * sy; pos[k + 2] = 0;
    c.copy(primary).lerp(accent, i / W); col.set([c.r, c.g, c.b], k);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.07, map: dotTexture(), vertexColors: true,
    transparent: true, opacity: soft ? 0.5 : 0.9, depthWrite: false, blending }));
  pts.rotation.x = -1.15; pts.position.y = -1.6;
  scene.add(pts);
  const arr = geo.attributes.position.array;
  return (t) => {
    for (let i = 0; i < W; i++) for (let j = 0; j < H; j++) {
      const k = (i * H + j) * 3;
      arr[k + 2] = Math.sin(i * 0.18 + t * 0.9) * 0.45 + Math.cos(j * 0.22 + t * 0.7) * 0.35;
    }
    geo.attributes.position.needsUpdate = true;
  };
}

// ---------- Effect 4: GLB model (image-to-3D output) + particles ----------
function model(scene, opts) {
  const bg = particles(scene, { ...opts, soft: true, noCore: true });
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));
  const d = new THREE.DirectionalLight(0xffffff, 2); d.position.set(3, 5, 6); scene.add(d);
  const holder = new THREE.Group(); scene.add(holder);
  if (CFG.model) {
    loadObject(CFG.model, (obj) => {
      holder.add(obj);
      holder.scale.setScalar(4.2 / obj.userData.size);
      if (!isMobile) holder.position.x = 2.6;
    }, (e) => console.warn('Model load fail', e));
  }
  return (t) => { bg(t); holder.rotation.y = t * 0.35; holder.position.y = Math.sin(t) * 0.12; };
}

function dotTexture() {
  const s = 64, cv = document.createElement('canvas'); cv.width = cv.height = s;
  const g = cv.getContext('2d'), grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,255,255,.6)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}


// ---------- Effect 5: Medical (DNA helix + capsules + plus signs) - clinics, dental, pharmacy ----------
function medical(scene, { primary, accent, soft }) {
  scene.add(new THREE.AmbientLight(0xffffff, 0.7));
  const d = new THREE.DirectionalLight(0xffffff, 1.6); d.position.set(4, 6, 8); scene.add(d);
  const p1 = new THREE.PointLight(accent, 25, 30); p1.position.set(-4, 2, 5); scene.add(p1);
  const group = new THREE.Group(); scene.add(group);
  if (!isMobile) group.position.x = 2.6;

  // DNA double helix
  const helix = new THREE.Group(); group.add(helix);
  const N = isMobile ? 18 : 28, H = 7.2, R = 1.1;
  const ballGeo = new THREE.SphereGeometry(0.16, 20, 16);
  const rungGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 8);
  const matA = new THREE.MeshPhysicalMaterial({ color: primary, roughness: 0.25, clearcoat: 1, transparent: soft, opacity: soft ? 0.6 : 1 });
  const matB = new THREE.MeshPhysicalMaterial({ color: accent, roughness: 0.25, clearcoat: 1, transparent: soft, opacity: soft ? 0.6 : 1 });
  const rungMat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 });
  for (let i = 0; i < N; i++) {
    const y = (i / (N - 1) - 0.5) * H, a = i * 0.48;
    const pa = new THREE.Vector3(Math.cos(a) * R, y, Math.sin(a) * R), pb = new THREE.Vector3(-pa.x, y, -pa.z);
    const b1 = new THREE.Mesh(ballGeo, matA); b1.position.copy(pa); helix.add(b1);
    const b2 = new THREE.Mesh(ballGeo, matB); b2.position.copy(pb); helix.add(b2);
    const rung = new THREE.Mesh(rungGeo, rungMat);
    rung.position.set(0, y, 0); rung.scale.y = R * 2; rung.rotation.z = Math.PI / 2; rung.rotation.y = -a;
    helix.add(rung);
  }
  helix.rotation.z = 0.35;

  // Capsules (pills) + plus signs floating around
  const floaters = [];
  const capGeo = new THREE.CapsuleGeometry(0.22, 0.55, 8, 16);
  const plusMat = new THREE.MeshPhysicalMaterial({ color: accent, roughness: 0.3, clearcoat: 1, transparent: soft, opacity: soft ? 0.55 : 0.95 });
  for (let i = 0; i < (isMobile ? 5 : 9); i++) {
    let m;
    if (i % 3 === 2) {
      m = new THREE.Group();
      const bar = new THREE.BoxGeometry(0.62, 0.2, 0.2);
      m.add(new THREE.Mesh(bar, plusMat));
      const v = new THREE.Mesh(bar, plusMat); v.rotation.z = Math.PI / 2; m.add(v);
    } else {
      m = new THREE.Group();
      const half = new THREE.Mesh(capGeo, new THREE.MeshPhysicalMaterial({ color: i % 2 ? primary : 0xffffff, roughness: 0.2, clearcoat: 1 }));
      m.add(half);
    }
    const a = (i / 9) * Math.PI * 2;
    m.position.set(Math.cos(a) * (2.6 + (i % 3) * 0.6), Math.sin(a * 1.3) * 2.6, -0.6 - (i % 3));
    m.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    m.userData = { s: 0.2 + Math.random() * 0.4, o: Math.random() * 6, y: m.position.y };
    group.add(m); floaters.push(m);
  }
  return (t) => {
    helix.rotation.y = t * 0.45;
    floaters.forEach((m) => {
      const u = m.userData;
      m.rotation.x = t * u.s; m.rotation.y = t * u.s * 0.8;
      m.position.y = u.y + Math.sin(t * 0.8 + u.o) * 0.25;
    });
    group.rotation.y = Math.sin(t * 0.2) * 0.25;
  };
}

// ---------- Effect 6: City (modern buildings with glowing windows) - real estate, construction ----------
function city(scene, { primary, accent, soft }) {
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const d = new THREE.DirectionalLight(0xffffff, 1.5); d.position.set(-5, 8, 6); scene.add(d);
  const p1 = new THREE.PointLight(accent, 30, 40); p1.position.set(3, 3, 6); scene.add(p1);
  const group = new THREE.Group(); scene.add(group);
  group.rotation.x = 0.42; group.position.y = -2.4;
  if (!isMobile) group.position.x = 2.4;
  const winTex = (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 128;
    const g = c.getContext('2d'); g.fillStyle = '#1b2433'; g.fillRect(0, 0, 64, 128);
    for (let y = 6; y < 128; y += 12) for (let x = 6; x < 64; x += 14) {
      g.fillStyle = Math.random() > 0.45 ? 'rgba(255,220,150,.95)' : 'rgba(120,140,170,.35)'; g.fillRect(x, y, 8, 6);
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  })();
  const n = isMobile ? 5 : 7, items = [];
  for (let i = -n; i <= n; i++) for (let j = -2; j <= 2; j++) {
    if (Math.random() < 0.25) continue;
    const h = 0.6 + Math.random() * (Math.abs(i) < 3 && Math.abs(j) < 2 ? 4.2 : 2.2);
    const w = 0.5 + Math.random() * 0.35;
    const tex = winTex.clone(); tex.needsUpdate = true; tex.repeat.set(1, h / 1.2);
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffd9a0, emissiveMap: tex, emissiveIntensity: 0.55,
      color: (i + j) % 3 === 0 ? primary : 0xb8c4d6, metalness: 0.3, roughness: 0.5, transparent: soft, opacity: soft ? 0.7 : 1 });
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), mat);
    b.position.set(i * 0.95, h / 2, j * 0.95);
    b.scale.y = 0.01; b.userData = { delay: Math.random() * 1.5 };
    group.add(b); items.push(b);
  }
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(20, 8), new THREE.MeshStandardMaterial({ color: primary, transparent: true, opacity: 0.18 }));
  ground.rotation.x = -Math.PI / 2; group.add(ground);
  return (t) => {
    group.rotation.y = Math.sin(t * 0.12) * 0.35 - 0.3;
    items.forEach((b) => {
      const k = Math.min(1, Math.max(0, (t - b.userData.delay) / 1.2));
      const e = 1 - Math.pow(1 - k, 3);
      b.scale.y = Math.max(0.01, e);
      b.position.y = (b.geometry.parameters.height * e) / 2;
    });
  };
}
