// @ts-check
import { AR } from '../i18n/ar.js';
import { ICONS } from './icons.js';

export function showToast(message, opts = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  // textContent only: messages can contain imported/user data (e.g. brand names in errors).
  const msg = document.createElement('span');
  msg.textContent = String(message ?? '');
  el.appendChild(msg);
  if (opts.actionLabel) {
    const btn = document.createElement('button');
    btn.className = 'toast-btn';
    btn.type = 'button';
    btn.textContent = String(opts.actionLabel);
    el.appendChild(btn);
  }
  if (opts.actionLabel && opts.onAction) {
    el.querySelector('.toast-btn')?.addEventListener('click', () => {
      opts.onAction?.();
      el.remove();
    });
  }
  root.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

export function renderShell({ route, contentHtml, memoryMode, updateReady, theme }) {
  const tabs = [
    { id: 'home', label: AR.nav.home, icon: ICONS.home },
    { id: 'library', label: AR.nav.library, icon: ICONS.library },
    { id: 'training', label: AR.nav.training, icon: ICONS.training, center: true },
    { id: 'stats', label: AR.nav.stats, icon: ICONS.stats },
    { id: 'more', label: AR.nav.more, icon: ICONS.more }
  ];

  return `
    <main class="page-shell">
      <header class="topbar">
        <div class="brand-lockup">
          <img src="./assets/icon.svg" alt="" width="36" height="36" style="border-radius:10px;" />
          <h1 class="page-title">${AR.appName}</h1>
        </div>
        <button class="icon-btn" id="theme-toggle" type="button" aria-label="${AR.common.themeToggle}">
          ${theme === 'dark' ? ICONS.sun : ICONS.moon}
        </button>
      </header>

      ${memoryMode ? `<div class="banner banner-warn" role="alert">${AR.storage.fallbackBanner}</div>` : ''}
      ${updateReady ? `<div class="banner banner-info"><span>${AR.storage.updateReady}</span><button class="btn btn-primary btn-sm" id="apply-update" type="button">${AR.storage.updateNow}</button></div>` : ''}

      <div id="view-slot">${contentHtml}</div>
    </main>

    <nav class="bottom-nav" aria-label="التنقل الرئيسي">
      <div class="bottom-nav-inner">
        ${tabs.map((t) => `
          <button class="nav-item ${route === t.id ? 'active' : ''} ${t.center ? 'center' : ''}" data-route="${t.id}" type="button" aria-current="${route === t.id ? 'page' : 'false'}">
            ${t.center ? `<span class="nav-pill">${t.icon}</span>` : t.icon}
            <span>${t.label}</span>
          </button>
        `).join('')}
      </div>
    </nav>
  `;
}
