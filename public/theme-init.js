(function () {
  try {
    var stored = localStorage.getItem('edu-theme');
    var isDark = stored === 'light' ? false : true;
    var root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    var isStandalone =
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      Boolean(window.navigator && window.navigator.standalone === true);
    root.classList.toggle('pwa-standalone', isStandalone);
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#111b2e' : '#ffffff');
    }
  } catch (e) {
    document.documentElement.classList.add('dark');
  }
})();
