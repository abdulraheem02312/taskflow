// Light / dark / system theme.
// The small script in every page's <head> already applied the saved choice before the
// first paint (so there is no flash). This file lets Settings change it, follows the
// system setting live when "System" is chosen, and keeps open tabs in step.

// Extra palettes sit on top of a light or dark base (data-theme), via data-palette
const PALETTES = {
  midnight: { mode: 'dark', color: '#070b1a', label: 'Midnight' },
  forest: { mode: 'dark', color: '#07120d', label: 'Forest' },
  sand: { mode: 'light', color: '#f6f1e7', label: 'Sand' },
  rose: { mode: 'light', color: '#fbf1f3', label: 'Rose' },
};
const THEME_COLORS = { dark: '#111111', light: '#ffffff' };
const systemLight = matchMedia('(prefers-color-scheme: light)');

function themePreference() {
  try {
    return localStorage.getItem('theme') || 'system';
  } catch {
    return 'system';
  }
}

function resolveTheme(pref) {
  if (pref === 'system') return systemLight.matches ? 'light' : 'dark';
  if (PALETTES[pref]) return PALETTES[pref].mode;
  return pref === 'light' ? 'light' : 'dark';
}

function applyTheme(pref = themePreference()) {
  const theme = resolveTheme(pref);
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (PALETTES[pref]) root.dataset.palette = pref; else delete root.dataset.palette;
  const color = PALETTES[pref]?.color || THEME_COLORS[theme];
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  document.dispatchEvent(new CustomEvent('themechange', { detail: { pref, theme } }));
}

// Save the choice and switch, with a soft cross-fade where the browser supports it
function setThemePreference(pref) {
  try { localStorage.setItem('theme', pref); } catch {}
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const t = document.startViewTransition(() => applyTheme(pref));
    // Clicking quickly skips the previous fade; that is fine, so keep it out of the console
    t.ready.catch(() => {});
    t.finished.catch(() => {});
  } else {
    applyTheme(pref);
  }
}

systemLight.addEventListener('change', () => { if (themePreference() === 'system') applyTheme(); });
window.addEventListener('storage', (e) => { if (e.key === 'theme') applyTheme(); }); // changed in another tab
applyTheme();

// The sun/moon button (top bar and website nav): one click flips light and dark
for (const btn of document.querySelectorAll('.theme-toggle')) {
  btn.addEventListener('click', () => {
    setThemePreference(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
  });
}
