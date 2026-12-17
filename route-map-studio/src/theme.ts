import { useEffect, useState } from 'react';

export type UiTheme = 'dark' | 'light';

const STORAGE_KEY = 'routemap.ui-theme';
const CHANGE_EVENT = 'routemap-theme-change';

export function getInitialTheme(): UiTheme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function updateRoot(theme: UiTheme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

export function applyUiTheme(theme: UiTheme) {
  updateRoot(theme);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // The current tab still switches when storage is unavailable.
  }
  window.dispatchEvent(new CustomEvent<UiTheme>(CHANGE_EVENT, { detail: theme }));
}

function currentTheme(): UiTheme {
  const theme = document.documentElement.dataset.theme;
  return theme === 'light' || theme === 'dark' ? theme : getInitialTheme();
}

export function useUiTheme(): [UiTheme, (next: UiTheme) => void, () => void] {
  const [theme, setTheme] = useState(currentTheme);

  useEffect(() => {
    const onChange = (event: Event) => setTheme((event as CustomEvent<UiTheme>).detail);
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key !== STORAGE_KEY && event.key !== null)) return;
      const next = getInitialTheme();
      updateRoot(next);
      setTheme(next);
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener('storage', onStorage);
    const initial = currentTheme();
    updateRoot(initial);
    setTheme(initial);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return [theme, applyUiTheme, () => applyUiTheme(currentTheme() === 'dark' ? 'light' : 'dark')];
}
