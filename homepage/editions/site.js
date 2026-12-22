(() => {
  const root = document.documentElement;
  const options = document.querySelector('#options');
  const toggle = document.querySelector('#switch');
  const styleKey = 'hzsun.scene';
  const presetKey = 'hzsun.metal';
  function load(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, value); return true; } catch { return false; }
  }
  function scheduled() {
    const hour = new Date().getHours();
    return hour >= 6 && hour < 18 ? 'b' : 'a';
  }
  const url = new URL(location.href);
  const saved = url.searchParams.get('style') || load(styleKey);
  let choice = /^[a-f]$/.test(saved || '') ? saved : 'auto';
  const scene = choice === 'auto' ? scheduled() : choice;
  root.dataset.scene = scene;
  root.dataset.theme = scene === 'b' ? 'light' : 'dark';
  const fallback = document.querySelector('.fallback');
  document.querySelector('canvas').id = scene === 'b' ? 'poster-canvas' : 'stage';
  document.querySelector('[data-toggle-robot]').id = scene === 'd' ? 'btn-robot-toggle' : 'robotToggleBtn';
  document.querySelector('#rail-track div').id = ({b:'scroll-rail-tick', c:'rail-thumb'})[scene] || 'scrollThumb';
  fallback.id = ({a:'noWebgl', c:'fallback', e:'noWebgl', f:'webglFallback'})[scene] || 'webgl-fallback';
  const buttons = [...options.querySelectorAll('[data-style]')];
  function sync() {
    for (const button of buttons) button.setAttribute('aria-pressed', button.dataset.style === choice);
  }
  function close() {
    options.open = false;
    toggle.setAttribute('aria-expanded', 'false');
  }
  toggle.onclick = () => {
    if (options.open) return close();
    options.open = true;
    toggle.setAttribute('aria-expanded', 'true');
    buttons.find(b => b.dataset.style === choice).focus({preventScroll:true});
  };
  document.addEventListener('pointerdown', e => {
    if (!options.contains(e.target) && !toggle.contains(e.target)) close();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && options.open) { close(); toggle.focus(); }
  });
  // Re-enter a fresh document to dispose the previous renderer and event handlers.
  for (const button of buttons) button.onclick = () => {
    choice = button.dataset.style;
    if (save(styleKey, choice)) url.searchParams.delete('style');
    else url.searchParams.set('style', choice);
    close();
    sync();
    if (url.href !== location.href) location.replace(url.href);
    else if ((choice === 'auto' ? scheduled() : choice) !== scene) location.reload();
    else toggle.focus();
  };
  sync();
  function checkTime() {
    if (choice === 'auto' && !document.hidden && scheduled() !== scene) location.reload();
  }
  setInterval(checkTime, 60000);
  document.addEventListener('visibilitychange', checkTime);
  const metals = [...options.querySelectorAll('[data-set-preset]')];
  window.sitePreset = metals.find(b => b.dataset.setPreset === load(presetKey))?.dataset.setPreset;
  for (const button of metals) button.onclick = () => save(presetKey, button.dataset.setPreset);
  function showFallback() { fallback.classList.add('is-visible'); }
  if (!window.THREE || !window.IndustrialRobot) return showFallback();
  const script = document.createElement('script');
  script.src = '/editions/' + scene + '.js';
  script.onerror = showFallback;
  window.addEventListener('error', e => { if (e.filename === script.src) showFallback(); });
  document.body.append(script);
})();
