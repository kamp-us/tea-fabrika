// PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.
//
// switcher.js: mounts the variant named by `?variant=` (A to D, default A) into #stage, and draws the pill at the
// bottom center that cycles them. A variant registers as window.Variants.X = { name, mount(root, Flow) }; mount may
// return a function that cleans up. A missing variant shows as "coming".
(function () {
  'use strict';
  const KEYS = ['A', 'B', 'C', 'D', 'E'];
  window.Variants = window.Variants || {};

  const stub = (key) => ({
    name: 'coming',
    mount(root) {
      root.innerHTML = `<div style="height:100%;display:grid;place-items:center;font:15px var(--sans);color:var(--faint)">Variant ${key} is coming. Another agent builds it on core.js.</div>`;
    },
  });

  const current = () => {
    const v = (new URLSearchParams(location.search).get('variant') || 'A').toUpperCase();
    return KEYS.includes(v) ? v : 'A';
  };

  const css = document.createElement('style');
  css.textContent = `
    .proto-switcher { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 9999;
      display: flex; align-items: center; gap: 4px; padding: 4px; border-radius: 999px;
      background: #fafafa; color: #0a0a0a; box-shadow: 0 6px 24px rgba(0,0,0,.45), 0 0 0 1px rgba(0,0,0,.08);
      font: 600 13px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif; }
    .proto-switcher button { all: unset; cursor: pointer; width: 32px; height: 32px; border-radius: 999px; display: grid; place-items: center; font-size: 15px; }
    .proto-switcher button:hover { background: #e4e4e7; }
    .proto-switcher button:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; }
    .proto-switcher .proto-label { padding: 0 10px; min-width: 220px; text-align: center; white-space: nowrap; }
  `;
  document.head.appendChild(css);

  const pill = document.createElement('nav');
  pill.className = 'proto-switcher';
  pill.setAttribute('aria-label', 'prototype variant');
  pill.innerHTML = '<button type="button" aria-label="previous variant">&#8592;</button><span class="proto-label" aria-live="polite"></span><button type="button" aria-label="next variant">&#8594;</button>';
  const [prev, next] = pill.querySelectorAll('button');
  const label = pill.querySelector('.proto-label');

  let cleanup = null;
  const mount = (key) => {
    const root = document.getElementById('stage');
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    root.innerHTML = '';
    root.className = 'stage';
    const V = window.Variants[key] || stub(key);
    const out = V.mount(root, window.Flow);
    cleanup = typeof out === 'function' ? out : null;
    label.textContent = `${key} (${V.name})`;
    document.title = `fabsh flows: ${key} (${V.name})`;
  };

  const go = (delta) => {
    const i = KEYS.indexOf(current());
    const key = KEYS[(i + delta + KEYS.length) % KEYS.length];
    const url = new URL(location.href);
    url.searchParams.set('variant', key);
    try { history.replaceState(null, '', url); } catch (e) { /* some file:// pages refuse; the variant still switches */ }
    mount(key);
  };

  prev.addEventListener('click', () => go(-1));
  next.addEventListener('click', () => go(1));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
    e.preventDefault();
    go(e.key === 'ArrowLeft' ? -1 : 1);
  });

  const start = () => {
    document.body.appendChild(pill);
    mount(current());
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
