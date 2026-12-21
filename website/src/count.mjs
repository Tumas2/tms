// What every page runs to be counted (public/count.php does the counting):
// - when it opens: which page, where the visitor came from, and whether this starts a visit (someone arriving from
//   outside the site, not clicking around in it). Reloading a page or going back to it counts nothing.
// - clicks on the links that matter most: the Android app, GitHub and the install guide's buttons.
// Nothing is saved in the browser.
export const count = `(() => {
  const send = (data) => navigator.sendBeacon?.('/count.php', new URLSearchParams(data));
  const inside = document.referrer.startsWith(location.origin + '/');
  const again = ['reload', 'back_forward'].includes(performance.getEntriesByType('navigation')[0]?.type);
  if (!again) send({ page: location.pathname, from: document.referrer, visit: inside ? '' : '1' });
  const clicked = (event) => {
    const link = event.target.closest?.('a[href]');
    if (!link || event.button > 1) return;
    const name = link.href.endsWith('/tms.apk') ? 'android'
      : /^https:\\/\\/github\\.com\\/Tumas2\\/tms\\/?$/.test(link.href) ? 'github'
      : link.matches('.btn') && link.pathname === '/docs/getting-started/install/' ? 'install' : '';
    if (name) send({ page: location.pathname, click: name });
  };
  addEventListener('click', clicked);
  addEventListener('auxclick', clicked);
})();`;
