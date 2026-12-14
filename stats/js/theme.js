/* Applies the saved theme before first paint (kept as a file so the CSP can forbid inline scripts). */
(function () {
  var t = null;
  try { t = localStorage.getItem('cs-theme'); } catch (e) { /* storage blocked */ }
  if (!t) t = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
})();
