/* Cycling Buddy SG — "What we collect" page. Mirror the light/dark choice the rider saved in the map
   (or the system setting) before first paint, so the page matches the app. © 2026 Lin Jiaen. */
'use strict';
// Per-channel storage keys, identical to app.js: production unchanged, preview prefixed 'preview:'.
const STORE_NS = location.pathname.indexOf('/cycling-buddy-sg-preview/') === -1 ? '' : 'preview:';
const storeKey = k => STORE_NS + k;
(function(){
  let theme = null;
  try{ theme = localStorage.getItem(storeKey('theme')); }catch(_){}
  if(theme !== 'dark' && theme !== 'light') theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
})();
