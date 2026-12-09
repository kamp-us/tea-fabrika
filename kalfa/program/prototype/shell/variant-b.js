// PROTOTYPE, never merged: five ways fabsh could write, run and steer a flow.
//
// variant-b.js: a stub. Another agent replaces this file with variant B, built on core.js (see README.md).
// Register as: window.Variants.B = { name, mount(root, Flow) }; mount may return a cleanup function.
(function () {
  'use strict';
  window.Variants = window.Variants || {};
  if (window.Variants.B) return;
  window.Variants.B = {
    name: 'coming',
    mount(root) {
      root.innerHTML = '<div style="height:100%;display:grid;place-items:center;font:15px var(--sans);color:var(--faint)">Variant B is coming. Another agent builds it on core.js.</div>';
    },
  };
})();
