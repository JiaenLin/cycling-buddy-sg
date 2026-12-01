/* Cycling Buddy SG — "What we collect" page. Mirror the light/dark choice the rider saved in the map
   (or the system setting) before first paint, so the page matches the app. © 2026 Lin Jiaen. */
'use strict';
(function(){
  let theme = null;
  try{ theme = localStorage.getItem('theme'); }catch(_){}
  if(theme !== 'dark' && theme !== 'light') theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', theme);
})();
