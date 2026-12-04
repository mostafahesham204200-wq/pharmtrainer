// @ts-check
import { initDatabase, isMemoryMode } from './data/db.js';
import { getDashboardSummary, loadSampleDataset, removeSampleDataset, getSetting, setSetting } from './data/repositories.js';
import { renderShell, showToast } from './ui/components/shell.js';
import { renderHome } from './ui/features/home.js';
import { renderLibraryView } from './ui/features/library.js';
import { renderManageView } from './ui/features/manage.js';
import { renderTrainingView } from './ui/features/training.js';
import { renderStatsView } from './ui/features/stats.js';
import { rekeyVariantsIfNeeded } from './services/databaseService.js';
import { AR } from './ui/i18n/ar.js';

const state = { route: 'home', theme: 'light', updateReady: false, waitingWorker: null, applyingUpdate: false };

function getRouteFromHash() {
  const raw = (location.hash || '#home').replace(/^#/, '');
  const base = raw.split('?')[0].split('/')[0];
  return ['home', 'library', 'training', 'stats', 'more'].includes(base) ? base : 'home';
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
}

async function render() {
  const root = document.getElementById('app');
  if (!root) return;
  try {
    let contentHtml = '';
    let bindView = null;

    if (state.route === 'home') {
      contentHtml = renderHome(await getDashboardSummary());
    } else if (state.route === 'library') {
      const view = await renderLibraryView(() => render());
      contentHtml = view.html;
      bindView = view.bind;
    } else if (state.route === 'training') {
      const view = await renderTrainingView(() => render());
      contentHtml = view.html;
      bindView = view.bind;
    } else if (state.route === 'stats') {
      const view = await renderStatsView();
      contentHtml = view.html;
      bindView = view.bind;
    } else if (state.route === 'more') {
      const view = await renderManageView(() => render());
      contentHtml = view.html;
      bindView = view.bind;
    } else {
      contentHtml = `<section class="card"><h2 class="section-title">${AR.nav[state.route]}</h2><p class="text-muted" style="margin:0;">${AR.common.comingSoonPhase}</p></section>`;
    }

    root.innerHTML = renderShell({
      route: state.route, contentHtml, memoryMode: isMemoryMode(), updateReady: state.updateReady, theme: state.theme
    });

    bindGlobalEvents();
    if (bindView) bindView();
    /** @type {any} */ (window).__markPharmTrainerBooted?.();
  } catch (err) {
    /** @type {any} */ (window).__markPharmTrainerBooted?.();
    root.innerHTML = `<main class="page-shell"><section class="card"><h2 class="section-title">${AR.common.errorTitle}</h2><button class="btn btn-primary" id="btn-recover" type="button">${AR.common.errorRecover}</button></section></main>`;
    document.getElementById('btn-recover')?.addEventListener('click', () => render());
  }
}

function bindGlobalEvents() {
  document.querySelectorAll('[data-route],[data-nav]').forEach((el) => {
    el.addEventListener('click', () => {
      location.hash = '#' + (el.getAttribute('data-route') || el.getAttribute('data-nav') || 'home');
    });
  });
  document.getElementById('theme-toggle')?.addEventListener('click', async () => {
    const next = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    await setSetting('theme', next);
    render();
  });
  document.getElementById('btn-load-sample')?.addEventListener('click', async () => {
    await loadSampleDataset();
    showToast(AR.common.sampleLoaded);
    render();
  });
  document.getElementById('btn-remove-sample')?.addEventListener('click', async () => {
    await removeSampleDataset();
    showToast(AR.common.sampleRemoved);
    render();
  });
  document.getElementById('apply-update')?.addEventListener('click', () => {
    state.applyingUpdate = true;
    state.waitingWorker?.postMessage({ type: 'SKIP_WAITING' });
  });
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    if (reg.waiting) { state.updateReady = true; state.waitingWorker = reg.waiting; render(); }
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          state.updateReady = true; state.waitingWorker = nw; render();
        }
      });
    });
  }).catch(() => {});
  // Reload only when the user asked for the update, so a running quiz or a first install is never interrupted.
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (state.applyingUpdate) location.reload(); });
}

async function boot() {
  await initDatabase();
  await rekeyVariantsIfNeeded().catch(() => {});
  applyTheme(await getSetting('theme', 'light'));
  state.route = getRouteFromHash();
  window.addEventListener('hashchange', () => { state.route = getRouteFromHash(); render(); });
  registerSW();
  await render();
}

boot();
