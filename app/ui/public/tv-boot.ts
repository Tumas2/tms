// The TV view (see app/ui/public/tv.tsx). This runs in <head>, before the page is
// drawn, so a TV never flashes the normal view: it sets data-tv on <html> when this device turned
// the TV view on, or when it's clearly a TV (the TV build of the app, or a smart TV's own browser)
// and this device didn't turn it off. It also sets how much bigger everything is drawn.
//
// And data-pointer while the mouse moves: in the TV view the pointer shows only then (styles.ts). Not for the browser's own
// moves, when the page under a still pointer changes, nor the box's nudge of a pixel (tms-keys.py), which makes cage let
// the page hide it. Here, so that pages without the menu (the setup, the full-screen player) have it too.

export const TV_KEY = 'tms-tv'

// Everything is drawn as if the screen were 1280 wide, so a 1920-wide TV shows it 1.5 times bigger
// and a 4K TV (3840) 3 times, the most.
export const TV_WIDTH = 1280

const TV_BROWSERS = 'SmartTV|SMART-TV|Tizen|Web0S|webOS|NetCast|HbbTV|BRAVIA|Android TV|GoogleTV|CrKey|AFT[BMSTKR]'

export const TV_BOOT = `(function(){try{
var p=localStorage.getItem('${TV_KEY}');
var tv=(window.tmsApp&&window.tmsApp.tv)||/${TV_BROWSERS}/i.test(navigator.userAgent);
if(p==='on'||(p!=='off'&&tv)){var h=document.documentElement;h.setAttribute('data-tv','');
h.style.setProperty('--tv-zoom',String(Math.min(3,Math.max(1,innerWidth/${TV_WIDTH}))))}
var still,x,y;addEventListener('mousemove',function(e){
if(x===undefined){x=e.screenX;y=e.screenY}
if(Math.abs(e.screenX-x)+Math.abs(e.screenY-y)<4)return;
x=e.screenX;y=e.screenY;var d=document.documentElement;d.setAttribute('data-pointer','');
clearTimeout(still);still=setTimeout(function(){d.removeAttribute('data-pointer')},3000)},{capture:true,passive:true});
}catch(e){}})()`
