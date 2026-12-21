// What the offline page shell needs about the current page and the app, set by the offline
// router for each request (app/offline/router.tsx), read by app/offline/document.tsx.

export const offlineState = {
  url: new URL('http://localhost/'),
  userName: null as string | null,
  serverName: 'TMS',
  startPage: '/',
}
