// The line every page has to count its view: which page, and where the visitor came from. See public/count.php.
export const count =
  "navigator.sendBeacon?.('/count.php', new URLSearchParams({ page: location.pathname, from: document.referrer }));";
