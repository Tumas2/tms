// Errors in pages go to TMS's log (POST /api/page-error), so a report about a problem has them too. This runs in <head>,
// before anything else, to catch a script that doesn't load as well. At most 10 per page, each once.
export const PAGE_ERRORS = `(function(){var seen={},n=0;
function send(m,s){m=String(m||'').slice(0,500);if(!m||seen[m]||n>=10||/ResizeObserver loop|AbortError|aborted/i.test(m))return;seen[m]=1;n++;
try{fetch('/api/page-error',{method:'POST',keepalive:true,headers:{'Content-Type':'application/json'},body:JSON.stringify({message:m,stack:String(s||'').slice(0,3000),page:location.pathname+location.search,app:(window.tmsApp&&window.tmsApp.version)||''})}).catch(function(){})}catch(e){}}
addEventListener('error',function(e){var t=e.target;
if(t&&t!==window&&t.tagName){if(/^(SCRIPT|VIDEO|AUDIO)$/.test(t.tagName))send(t.tagName.toLowerCase()+' failed: '+(t.currentSrc||t.src||'')+(t.error?' (code '+t.error.code+' '+(t.error.message||'')+')':''));return}
send(e.message,e.error&&e.error.stack)},true);
addEventListener('unhandledrejection',function(e){var r=e.reason;send(r&&r.message?(r.name||'Error')+': '+r.message:r,r&&r.stack)})})()`
