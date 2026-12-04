import { THEMES } from '../config/themes.js';

/**
 * Renders interactive theme preset buttons inside the left drawer.
 */
export class ThemePicker {
  constructor({ listEl, themeService }) {
    this.listEl = listEl;
    this.themeService = themeService;
    this.buttons = [];

    this.build();
    this.unsubscribe = this.themeService.subscribe((activeId) => {
      this.updateActive(activeId);
    });
  }

  build() {
    if (!this.listEl) return;
    this.listEl.innerHTML = '';
    this.buttons = [];

    for (let i = 0; i < THEMES.length; i++) {
      const theme = THEMES[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-btn';
      btn.dataset.themeId = theme.id;
      btn.setAttribute('role', 'radio');

      const swatch = document.createElement('span');
      swatch.className = 'theme-swatch';
      swatch.style.backgroundColor = theme.swatch;

      const label = document.createElement('span');
      label.textContent = theme.label;

      btn.appendChild(swatch);
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        this.themeService.setTheme(theme.id);
      });

      this.listEl.appendChild(btn);
      this.buttons.push(btn);
    }
  }

  updateActive(activeId) {
    for (let i = 0; i < this.buttons.length; i++) {
      const btn = this.buttons[i];
      const isSelected = btn.dataset.themeId === activeId;
      btn.classList.toggle('is-active', isSelected);
      btn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
    }
  }
}
