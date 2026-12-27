// Chargé avant le style, pour ne pas afficher un instant le mauvais thème.
(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let saved = null;
  try { saved = localStorage.getItem('vigie-theme'); } catch { /* stockage indisponible */ }
  const apply = () => { document.documentElement.dataset.theme = saved ?? (system.matches ? 'dark' : 'light'); };
  apply();
  system.addEventListener('change', apply);
  window.toggleTheme = () => {
    saved = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('vigie-theme', saved); } catch { /* stockage indisponible */ }
    apply();
  };
})();
