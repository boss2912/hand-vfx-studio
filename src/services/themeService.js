import { DEFAULT_THEME_ID, THEMES } from '../config/themes.js';

const STORAGE_KEY = 'hand-vfx-theme';

/**
 * Manages active background theme selection, sets data-theme on <html>,
 * and persists the choice across reloads.
 */
export class ThemeService {
  constructor() {
    this.listeners = new Set();
    this.activeThemeId = this.loadSavedTheme();
    this.applyTheme(this.activeThemeId);
  }

  loadSavedTheme() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && THEMES.some((t) => t.id === saved)) {
        return saved;
      }
    } catch {
      // ignore storage access issues
    }
    return DEFAULT_THEME_ID;
  }

  applyTheme(id) {
    document.documentElement.dataset.theme = id;
  }

  getTheme() {
    return this.activeThemeId;
  }

  setTheme(id) {
    if (!THEMES.some((t) => t.id === id)) return;
    if (this.activeThemeId === id) return;
    this.activeThemeId = id;
    this.applyTheme(id);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // ignore storage errors
    }
    this.notify();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    fn(this.activeThemeId);
    return () => {
      this.listeners.delete(fn);
    };
  }

  notify() {
    for (const fn of this.listeners) {
      fn(this.activeThemeId);
    }
  }
}
