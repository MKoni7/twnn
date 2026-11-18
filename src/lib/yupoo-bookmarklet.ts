// "Send to twnn" bookmarklet (D-D32). It runs in the admin's own browser on a Yupoo page they are viewing,
// reads what that page already shows (album titles and the photo links Yupoo itself serves to it) and hands
// it to the twnn tab it opens at /admin/imports/yupoo via postMessage, pinned to the twnn origin. Photos are
// fetched by the Yupoo page, one at a time when the twnn tab asks, and only for links it listed itself. Yupoo's
// image CDN answers some copies without CORS headers (which ones varies per photo and size), so when the
// original cannot be read the page tries the same photo's "big" and then "medium" copy (2026-11-18).
// Kept as plain ES2017 with explicit semicolons and no comments inside: bookmark URLs lose their newlines.

export const YUPOO_RECEIVER_PATH = "/admin/imports/yupoo";

const SOURCE = String.raw`(function(){
var T="__ORIGIN__",R=T+"__PATH__";
if(!/^[a-z0-9-]+\.x\.yupoo\.com$/.test(location.hostname)){alert("Open a Yupoo album or category page (store.x.yupoo.com) first, then click Send to twnn.");return;}
var w=window.open(R,"twnn_yupoo");
if(!w){alert("Allow pop-ups for this Yupoo page, then click Send to twnn again.");return;}
var post=function(m){try{w.postMessage(m,T);}catch(e){}};
var abs=function(u){return u&&u.indexOf("//")===0?"https:"+u:u;};
var read=function(doc){
var t=doc.querySelector(".showalbumheader__gallerytitle");
var seen={},photos=[];
[].slice.call(doc.querySelectorAll("[data-origin-src]")).forEach(function(e){var u=abs(e.getAttribute("data-origin-src"));if(u&&/^https:\/\/photo\.yupoo\.com\//.test(u)&&!seen[u]&&photos.length<10){seen[u]=1;photos.push(u);}});
return {title:t?t.textContent.replace(/\s+/g," ").trim():"",photos:photos};
};
var gather=async function(){
var m=location.pathname.match(/^\/albums\/(\d+)/);
if(m){var one=read(document);one.url=location.origin+"/albums/"+m[1]+"?uid=1";return [one];}
var ids=[];
var links=document.querySelectorAll("a.album__main[href*='/albums/']");
if(!links.length)links=document.querySelectorAll("a[href*='/albums/']");
[].slice.call(links).forEach(function(l){var x=(l.getAttribute("href")||"").match(/\/albums\/(\d+)/);if(x&&ids.indexOf(x[1])<0)ids.push(x[1]);});
ids=ids.slice(0,50);
var out=[];
for(var i=0;i<ids.length;i++){
post({type:"twnn-yupoo-status",text:"Reading album "+(i+1)+" of "+ids.length+" on Yupoo"});
var u=location.origin+"/albums/"+ids[i]+"?uid=1";
try{var r=await fetch(u);var d=new DOMParser().parseFromString(await r.text(),"text/html");var a=read(d);a.url=u;out.push(a);}catch(e){}
}
return out;
};
var allowed={},started=false;
window.addEventListener("message",async function(e){
if(e.origin!==T||e.source!==w||!e.data)return;
var d=e.data;
if(d.type==="twnn-yupoo-ready"&&!started){
started=true;
var albums=await gather();
albums.forEach(function(a){a.photos.forEach(function(p){allowed[p]=1;});});
post({type:"twnn-yupoo-albums",albums:albums});
}
if(d.type==="twnn-yupoo-get"&&typeof d.url==="string"&&allowed[d.url]){
var big=d.url.replace(/\/[^\/]+\.(\w+)$/,function(all,ext){return "/big."+ext;});
var tries=[d.url,big,big.replace(/\/big\.(\w+)$/,"/medium.$1")];
var got=null;
for(var k=0;k<tries.length&&!got;k++){try{var r=await fetch(tries[k],{cache:"no-store"});var ct=r.headers.get("content-type")||"";if(r.ok&&/^image\//i.test(ct)){got={b:await r.arrayBuffer(),ct:ct};}}catch(x){}}
if(got){w.postMessage({type:"twnn-yupoo-photo",id:d.id,ok:true,mime:got.ct,buf:got.b},T,[got.b]);}else{post({type:"twnn-yupoo-photo",id:d.id,ok:false});}
}
});
})();`;

/** The bookmarklet's JavaScript for this twnn origin (no "javascript:" prefix). */
export function yupooBookmarkletSource(origin: string): string {
  return SOURCE.replace('"__ORIGIN__"', JSON.stringify(origin)).replace("__PATH__", YUPOO_RECEIVER_PATH).replace(/\n/g, "");
}

/** The href to drag to the bookmarks bar. */
export function yupooBookmarkletHref(origin: string): string {
  return "javascript:" + encodeURIComponent(yupooBookmarkletSource(origin));
}
