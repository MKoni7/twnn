// "Send to twnn" bookmarklet (D-D32, D-D39). It runs in the admin's own browser on a Yupoo, Taobao, Tmall or Weidian
// page they are viewing, reads what that page already shows (titles, prices and the photo links the site itself serves
// to it) and hands it to the twnn tab it opens at /admin/imports/yupoo via postMessage, pinned to the twnn origin.
// Photos are fetched by the source page, one at a time when the twnn tab asks, and only for links it listed itself.
// - Yupoo: an album, or a category/store page (its albums are read one by one). Yupoo's image CDN answers some copies
//   without CORS headers, so the page falls back to the photo's "big" and then "medium" copy (2026-11-18).
// - Taobao/Tmall item page: title, price, store name and the gallery photos. Store, category or search page: the page
//   is scrolled to load its lazy items, then each item link's card gives a title, price and one photo.
// - Weidian item page: the page's own embedded data (title, price, store, photos). Store page: the items in the lists
//   the page loaded (re-asked page by page for the rest of the store), then each item's page for its photos.
// Kept as plain ES2017 with explicit semicolons and no comments inside: bookmark URLs lose their newlines.

export const YUPOO_RECEIVER_PATH = "/admin/imports/yupoo";

/** Most products one click sends (the import endpoint's limit). */
export const BOOKMARKLET_MAX_ITEMS = 50;

const SOURCE = String.raw`(function(){
var T="__ORIGIN__",R=T+"__PATH__",H=location.hostname,MAX=__MAX__;
var Y=/^[a-z0-9-]+\.x\.yupoo\.com$/.test(H),TB=/(^|\.)(taobao\.com|tmall\.com|tmall\.hk)$/.test(H),WD=/(^|\.)weidian\.com$/.test(H);
if(!Y&&!TB&&!WD){alert("Open a Yupoo, Taobao, Tmall or Weidian product or store page first, then click Send to twnn.");return;}
var w=window.open(R,"twnn_yupoo");
if(!w){alert("Allow pop-ups for this page, then click Send to twnn again.");return;}
var post=function(m){try{w.postMessage(m,T);}catch(e){}};
var say=function(t){post({type:"twnn-yupoo-status",text:t});};
var sleep=function(ms){return new Promise(function(r){setTimeout(r,ms);});};
var abs=function(u){u=String(u||"").trim();return u.indexOf("//")===0?"https:"+u:u;};
var txt=function(e){return e?(e.textContent||"").replace(/\s+/g," ").trim():"";};
var num=function(s){var m=String(s==null?"":s).replace(/,/g,"").match(/(\d+(?:\.\d{1,2})?)/);return m&&+m[1]>0?m[1]:"";};
var yuan=function(s){var m=String(s||"").replace(/,/g,"").match(/[¥￥]\s*(\d+(?:\.\d{1,2})?)/);return m&&+m[1]>0?m[1]:"";};
var add10=function(list,seen,u){if(u&&!seen[u]&&list.length<10){seen[u]=1;list.push(u);}};
var each=function(sel,root){return [].slice.call((root||document).querySelectorAll(sel));};
var scrollAll=async function(){var y=window.scrollY;for(var k=0;k<8;k++){say("Loading the items on this page ("+(k+1)+" of 8)");window.scrollTo(0,document.documentElement.scrollHeight);await sleep(800);}window.scrollTo(0,y);};
var yRead=function(doc){
var t=doc.querySelector(".showalbumheader__gallerytitle");
var seen={},photos=[];
each("[data-origin-src]",doc).forEach(function(e){var u=abs(e.getAttribute("data-origin-src"));if(/^https:\/\/photo\.yupoo\.com\//.test(u))add10(photos,seen,u);});
return {title:txt(t),photos:photos};
};
var yGather=async function(){
var m=location.pathname.match(/^\/albums\/(\d+)/);
if(m){var one=yRead(document);one.url=location.origin+"/albums/"+m[1]+"?uid=1";return [one];}
var ids=[];
var links=document.querySelectorAll("a.album__main[href*='/albums/']");
if(!links.length)links=document.querySelectorAll("a[href*='/albums/']");
[].slice.call(links).forEach(function(l){var x=(l.getAttribute("href")||"").match(/\/albums\/(\d+)/);if(x&&ids.indexOf(x[1])<0)ids.push(x[1]);});
ids=ids.slice(0,MAX);
var out=[];
for(var i=0;i<ids.length;i++){
say("Reading album "+(i+1)+" of "+ids.length+" on Yupoo");
var u=location.origin+"/albums/"+ids[i]+"?uid=1";
try{var r=await fetch(u);var a=yRead(new DOMParser().parseFromString(await r.text(),"text/html"));a.url=u;out.push(a);}catch(e){}
}
return out;
};
var src=function(i){return i.getAttribute("data-src")||i.getAttribute("data-ks-lazyload")||i.getAttribute("src")||"";};
var ali=function(u){u=abs(u).split("?")[0];if(!/^https:\/\/[a-z0-9-]+\.alicdn\.com\/(?:.*\/)?(imgextra|bao\/uploaded)\//.test(u)||/-tps-\d+-\d+\./.test(u))return "";var m=u.match(/^(.*?\.(?:jpe?g|png|webp))(?:_.*)?$/i);return m?m[1]:"";};
var tbRef=function(h){var m=String(h||"").match(/^https?:\/\/(item\.taobao\.com|world\.taobao\.com|detail\.tmall\.com|detail\.tmall\.hk)\/item\.htm\?(?:[^#]*&)?id=(\d+)/);return m?{url:"https://"+(m[1]==="world.taobao.com"?"item.taobao.com":m[1])+"/item.htm?id="+m[2],key:m[2]}:null;};
var wdRef=function(h){var m=String(h||"").match(/^https?:\/\/(?:[a-z0-9-]+\.)*weidian\.com\/[^#]*[?&]itemI[dD]=(\d+)/);return m?{url:"https://weidian.com/item.html?itemID="+m[1],key:m[1]}:null;};
var card=function(a,key,ref){var c=a;for(var k=0;k<6&&c.parentElement;k++){if(c.querySelector("img")&&yuan(txt(c)))break;var p=c.parentElement;if(each("a[href]",p).some(function(x){var r=ref(x.href);return r&&r.key!==key;}))break;c=p;}return c;};
var tbItem=function(){
var id=(location.search.match(/[?&]id=(\d+)/)||[])[1];
if(!id)return null;
var host=/tmall\.hk$/.test(H)?"detail.tmall.hk":/tmall\.com$/.test(H)?"detail.tmall.com":"item.taobao.com";
var bad="[id*=desc],[class*=desc],[class*=Desc],[class*=ecommend],[class*=ooter]";
var gal="[class*=humbnail],[class*=PicGallery],[class*=picGallery],[class*=mainPic],[class*=MainPic],[class*=allery],#J_UlThumb";
var seen={},photos=[],ls={},loose=[];
each("img").forEach(function(i){var u=ali(src(i));if(!u||i.closest(bad))return;if(i.closest(gal))add10(photos,seen,u);else add10(loose,ls,u);});
if(!photos.length)photos=loose;
var t=document.querySelector("[class*=mainTitle],[class*=MainTitle],.tb-main-title,.tb-detail-hd h1,h1");
var title=txt(t)||document.title.replace(/\s*[-_|][^-_|]{0,20}(淘宝|天猫|tmall|taobao)[^-_|]*$/i,"").trim();
var p=document.querySelector("[class*=priceText],[class*=PriceText],[class*=highlightPrice],.tb-rmb-num,#J_StrPrice");
var s=document.querySelector("[class*=shopName],[class*=ShopName],.tb-shop-name,.slogo-shopname");
return {url:"https://"+host+"/item.htm?id="+id,title:title.slice(0,300),photos:photos,cny:num(txt(p))||yuan(txt(document.body).slice(0,5000)),store:txt(s).slice(0,120)};
};
var tbList=function(){
var out=[],seen={};
each("a[href]").forEach(function(a){
var r=tbRef(a.href);if(!r||seen[r.key]||out.length>=MAX)return;seen[r.key]=1;
var c=card(a,r.key,tbRef),img="";
each("img",c).some(function(i){img=ali(src(i));return !!img;});
var t=c.querySelector("[class*=title],[class*=Title]"),al=c.querySelector("img[alt]");
out.push({url:r.url,title:(txt(t)||(al?al.getAttribute("alt"):"")||txt(a)).slice(0,300),photos:img?[img]:[],cny:yuan(txt(c))});
});
return out;
};
var geili=function(u){u=abs(u).split("?")[0];return /^https:\/\/si\.geilicdn\.com\//.test(u)?u.replace(/(\.(?:jpe?g|png))\.webp$/i,"$1"):"";};
var wdParse=function(doc){
var s=doc.getElementById("__rocker-render-inject__");if(!s)return null;
try{
var m=JSON.parse(s.getAttribute("data-obj")).result.default_model,ii=m.item_info||{},sh=m.shop_info||{};
if(!ii.item_id)return null;
var seen={},photos=[];
(ii.imgs||[]).concat(ii.item_head?[ii.item_head]:[]).forEach(function(u){add10(photos,seen,geili(u));});
return {url:"https://weidian.com/item.html?itemID="+ii.item_id,title:String(ii.item_name||ii.itemShareDesc||"").slice(0,300),photos:photos,cny:ii.itemLowPrice>0?String(+(ii.itemLowPrice/100).toFixed(2)):num(ii.origin_price),store:String(sh.shopName||"").slice(0,120)};
}catch(e){return null;}
};
var wdById=async function(id){try{var r=await fetch("https://weidian.com/item.html?itemID="+id,{credentials:"include"});return wdParse(new DOMParser().parseFromString(await r.text(),"text/html"));}catch(e){return null;}};
var walk=function(o,out,d){
if(!o||typeof o!=="object"||d>9)return;
if(Array.isArray(o)){o.forEach(function(x){walk(x,out,d+1);});return;}
var id=o.itemId||o.item_id||o.itemID;
if(id&&/^\d{5,20}$/.test(String(id))&&(o.itemName||o.item_name||o.itemImg||o.img)){out.push({key:String(id),title:String(o.itemName||o.item_name||""),img:geili(o.itemImg||o.img),cny:num(o.price)});return;}
Object.keys(o).forEach(function(k){walk(o[k],out,d+1);});
};
var wdList=async function(){
var found=[],seen={};
var add=function(x){if(!seen[x.key]&&found.length<MAX){seen[x.key]=1;found.push(x);}};
each("a[href]").forEach(function(a){var r=wdRef(a.href);if(r){var c=card(a,r.key,wdRef),i=c.querySelector("img");add({key:r.key,title:"",img:i?geili(src(i)):"",cny:yuan(txt(c))});}});
var urls=performance.getEntriesByType("resource").map(function(e){return e.name;}).filter(function(n){return /^https:\/\/thor\.weidian\.com\/[^?]*(itemlist|search)/i.test(n);});
var done={};
for(var i=0;i<urls.length&&found.length<MAX;i++){
var u=new URL(urls[i]),p;
try{p=JSON.parse(u.searchParams.get("param")||"{}");}catch(e){continue;}
for(var pg=0;pg<20&&found.length<MAX;pg++){
var k=u.pathname+JSON.stringify(p);if(done[k])break;done[k]=1;
say("Reading this store's item list ("+found.length+" found)");
var before=found.length,list=[];
try{u.searchParams.set("param",JSON.stringify(p));var r=await fetch(u.href,{credentials:"include"});walk(await r.json(),list,0);}catch(e){break;}
list.forEach(add);
if(found.length===before)break;
if(typeof p.limitStart==="number"&&p.limitNum>0)p.limitStart+=p.limitNum;else if(typeof p.pageNum==="number")p.pageNum++;else if(typeof p.page==="number")p.page++;else if(typeof p.offset==="number"&&p.limit>0)p.offset+=p.limit;else break;
}
}
var out=[];
for(var j=0;j<found.length;j++){
say("Reading item "+(j+1)+" of "+found.length+" on Weidian");
var f=found[j],it=await wdById(f.key);
if(it&&(it.photos.length||!f.img)){if(!it.title)it.title=f.title;if(!it.cny)it.cny=f.cny;out.push(it);}
else out.push({url:"https://weidian.com/item.html?itemID="+f.key,title:f.title.slice(0,300),photos:f.img?[f.img]:[],cny:f.cny});
}
return out;
};
var gather=async function(){
if(Y)return yGather();
if(TB){if(/\/item\.htm$/.test(location.pathname)){var one=tbItem();if(one)return [one];}await scrollAll();return tbList();}
var m=wdRef(location.href);
if(m&&/\/item\.html$/.test(location.pathname)){var it=wdParse(document)||await wdById(m.key);if(it)return [it];}
await scrollAll();
return wdList();
};
var allowed={},started=false;
window.addEventListener("message",async function(e){
if(e.origin!==T||e.source!==w||!e.data)return;
var d=e.data;
if(d.type==="twnn-yupoo-ready"&&!started){
started=true;
var items=[];try{items=await gather();}catch(x){}
items.forEach(function(a){a.photos.forEach(function(p){allowed[p]=1;});});
post({type:"twnn-yupoo-albums",albums:items});
}
if(d.type==="twnn-yupoo-get"&&typeof d.url==="string"&&allowed[d.url]){
var tries=[d.url];
if(/^https:\/\/photo\.yupoo\.com\//.test(d.url)){var big=d.url.replace(/\/[^\/]+\.(\w+)$/,function(all,ext){return "/big."+ext;});tries.push(big,big.replace(/\/big\.(\w+)$/,"/medium.$1"));}
if(/alicdn\.com\//.test(d.url))tries.push(d.url+"_800x800.jpg");
var got=null;
for(var k=0;k<tries.length&&!got;k++){try{var r=await fetch(tries[k],{cache:"no-store"});var ct=r.headers.get("content-type")||"";if(r.ok&&/^image\//i.test(ct)){got={b:await r.arrayBuffer(),ct:ct};}}catch(x){}}
if(got){w.postMessage({type:"twnn-yupoo-photo",id:d.id,ok:true,mime:got.ct,buf:got.b},T,[got.b]);}else{post({type:"twnn-yupoo-photo",id:d.id,ok:false});}
}
});
})();`;

/** The Taobao photo filter, exported for tests: a product photo on alicdn without its size suffix, or "". */
export function taobaoPhotoForTest(url: string): string {
  const m = /var ali=(function\(u\)\{[^]*?\});\s*var tbRef/.exec(SOURCE);
  const abs = (u: string) => (u.indexOf("//") === 0 ? "https:" + u : u);
  return (new Function("abs", "return " + m![1])(abs) as (u: string) => string)(url);
}

/** The bookmarklet's JavaScript for this twnn origin (no "javascript:" prefix). */
export function yupooBookmarkletSource(origin: string): string {
  return SOURCE.replace('"__ORIGIN__"', JSON.stringify(origin))
    .replace("__PATH__", YUPOO_RECEIVER_PATH)
    .replace("__MAX__", String(BOOKMARKLET_MAX_ITEMS))
    .replace(/\n/g, "");
}

/** The href to drag to the bookmarks bar. */
export function yupooBookmarkletHref(origin: string): string {
  return "javascript:" + encodeURIComponent(yupooBookmarkletSource(origin));
}
