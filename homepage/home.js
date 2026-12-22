(()=>{
  'use strict';
  var slabs = Array.prototype.slice.call(document.querySelectorAll('.slab'));
  var slabProxMap = new WeakMap();
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function smoothstep(t) {
    var c = clamp(t, 0, 1);
    return c * c * (3 - 2 * c);
  }

  /* Living proximity breath: 3D silver end-effector gently awakens hairline
     drafting watermarks & monumental serif glyphs as it passes nearby. */
  function onFrameUpdate(env) {
    if (reducedMotion || !env || !env.tipScreen) return;

    var tip = env.tipScreen;
    var radius = env.w <= 860 ? 220 : 390;

    for (var i = 0; i < slabs.length; i++) {
      var el = slabs[i];
      var r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;

      var cx = (r.left + r.right) * 0.5;
      var cy = r.top + r.height * 0.45;
      var dx = tip.x - cx;
      var dy = tip.y - cy;
      var dist = Math.hypot(dx, dy);

      var target = smoothstep(1 - dist / radius);
      var prev = slabProxMap.get(el) || 0;
      var next = lerp(prev, target, 0.14);
      if (Math.abs(next) < 0.004) next = 0;
      slabProxMap.set(el, next);

      if (next === 0 && prev === 0) continue;

      var rotDeg = (dx / radius) * 5.2 * next;
      var sx = (dx / radius) * 6.0 * next;
      var sy = (dy / radius) * 6.0 * next;

      el.style.setProperty('--prox', next.toFixed(3));
      el.style.setProperty('--wm-rot', rotDeg.toFixed(2) + 'deg');
      el.style.setProperty('--wm-shift-x', sx.toFixed(1) + 'px');
      el.style.setProperty('--wm-shift-y', sy.toFixed(1) + 'px');
    }
  }

  const { dataset } = document.documentElement;
  const settings = document.getElementById('settings');
  const panel = document.getElementById('panel');
  function displayPanel(open) {
    panel.hidden = !open;
    settings.setAttribute('aria-expanded', open);
  }
  settings.onclick = () => displayPanel(panel.hidden);
  document.addEventListener('click', e => {
    if (!settings.contains(e.target) && !panel.contains(e.target)) displayPanel(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !panel.hidden) {
      displayPanel(false);
      settings.focus();
    }
  });
  document.addEventListener('focusin', e => {
    if (!e.target.closest('.controls')) displayPanel(false);
  });
  const light = document.getElementById('light');
  light.onclick = () => {
    const next = dataset.theme === 'dark' ? 'light' : 'dark';
    if (window.Continuum3D) Continuum3D.setTheme(next);
    else dataset.theme = next;
    remember('fusion3d-theme', next);
  };
  let robot;
  showSkin(dataset.style);
  for (const option of panel.querySelectorAll('[data-style-button]')) {
    option.onclick = () => {
      const style = option.dataset.styleButton;
      showSkin(style);
      remember('skin', style);
      robot?.setPreset(style);
    };
  }
  try {
    robot = Continuum3D.mount3DFusionApp({
      canvasId: 'robot-webgl', preset: dataset.style, zIndex: 20,
      baseXFrac: 0.35, mobileBaseXFrac: 0.76,
      heightFillFrac: 0.85, mobileFillFrac: 0.72,
      initialMode: readChoice('motion', 'mouse', ['auto','mouse']),
      initialCamera: readChoice('camera', 'gallery', ['gallery','macro','elevated']),
      initialU: innerWidth <= 860 ? [-0.55, 0.12, 0.86, 0.3] : [0.94, 0.14, -1.24, 0.28],
      magneticStrength: 0.34, parallax: !reducedMotion,
      onMotionChange: mode => remember('motion', mode),
      onCameraChange: key => remember('camera', key),
      onFrame: onFrameUpdate
    });
  } catch (err) {
    console.warn('3D rendering unavailable', err);
    document.getElementById('robot-webgl').hidden = true;
    for (const group of panel.querySelectorAll('div:not(:first-child)')) group.hidden = true;
  }
})();
