// Runs before first paint (blocking, external: CSP allows no inline scripts) so the theme never flashes.
try {
  if (localStorage.getItem('fixitbro-theme') === 'light') {
    document.documentElement.classList.add('light');
  }
} catch {
  // Storage blocked: keep the dark default.
}
