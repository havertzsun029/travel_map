const skins = [...document.querySelectorAll('link[data-skin]')];
function readChoice(key, fallback, allowed) {
  try {
    const value = localStorage.getItem('hzsun-' + key);
    if (allowed.includes(value)) return value;
  } catch {}
  return fallback;
}
function remember(key, value) {
  try { localStorage.setItem('hzsun-' + key, value); } catch {}
}
function showSkin(name) {
  document.documentElement.dataset.style = name;
  for (const sheet of skins) sheet.media = sheet.dataset.skin === name ? 'all' : 'not all';
  for (const option of document.querySelectorAll('[data-style-button]')) {
    option.setAttribute('aria-pressed', option.dataset.styleButton === name);
  }
}
document.documentElement.dataset.theme = readChoice('fusion3d-theme', 'light', ['dark', 'light']);
showSkin(readChoice('skin', 'silver', skins.map(s => s.dataset.skin)));
