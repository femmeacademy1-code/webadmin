/* Femme Digital – shared top menu for the public pages (agency, new, plans, terms, domains).
   One file: edit LINKS to change the menu everywhere. */
(function(){
  var LINKS=[
    {href:'femme.html',label:'מתחילות',match:['new','femme']},
    {href:'social.html',label:'ניהול סושיאל',short:'סושיאל',match:['social']},
    {href:'plans.html',label:'חבילות אחסון',short:'חבילות אחסון',match:['plans','terms','domains']},
    {href:'/#/login',label:'כניסה למערכת עריכה',short:'כניסה לעריכה',cls:'fd-login',match:[]}
  ];
  var d=document,R=d.documentElement;
  if(R.classList.contains('ed')||window.top!==window.self&&/[?&]ed=1/.test(location.search))return;
  var page=(location.pathname.split('/').pop()||'').replace(/\.html$/,'');
  var css='html{--fdnav:56px;scroll-padding-top:calc(var(--fdnav) + 10px)}'+
  'body{padding-top:var(--fdnav)}'+
  'html.ed .fd-nav{display:none}'+
  '.fd-nav{position:fixed;top:0;inset-inline:0;height:var(--fdnav);z-index:2000;display:flex;align-items:center;justify-content:center;gap:6px;padding:0 max(10px,2vw);background:rgba(250,246,239,.97);direction:rtl;font-family:inherit}'+
  '.fd-nav::after{content:"";position:absolute;inset-inline:0;top:100%;height:34px;pointer-events:none;background:linear-gradient(rgba(250,246,239,.97),rgba(250,246,239,.6) 38%,rgba(250,246,239,.18) 72%,rgba(250,246,239,0))}'+
  '.fd-nav a{display:inline-flex;align-items:center;height:38px;padding:0 18px;border-radius:999px;text-decoration:none;font-weight:800;font-size:16px;line-height:1;color:#47454d;white-space:nowrap;transition:background .2s,color .2s}'+
  '.fd-nav a:hover{background:rgba(110,180,171,.22)}'+
  '.fd-nav a[aria-current=page]{background:#af6563;color:#ffffff}'+
  '.fd-nav a.fd-login{border:2px solid #45938c;color:#33726c;margin-inline-start:10px}'+
  '.fd-nav a.fd-login:hover{background:#45938c;color:#ffffff}'+
  '.fd-nav .fd-s{display:none}.fd-links{display:contents}'+
  '.fd-nav .fd-logo{position:absolute;inset-inline-start:max(14px,2vw);top:50%;transform:translateY(-50%);height:42px;padding:0;border-radius:0;background:none!important}.fd-nav .fd-logo img{display:block;height:100%;width:auto}'+
  'header{top:var(--fdnav)!important}'+
  '.fd-menu-btn,.fd-drawer,.fd-ovl{display:none}'+
  '@media(max-width:640px){html{--fdnav:50px}.fd-nav{padding:0 12px;justify-content:space-between}'+
  '.fd-nav .fd-logo{position:static;transform:none;height:34px;margin:0}.fd-nav .fd-links{display:none}'+
  '.fd-menu-btn{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 16px;border-radius:999px;border:2px solid #45938c;background:transparent;color:#33726c;font-size:15px;font-weight:800;line-height:1;font-family:inherit;cursor:pointer}'+
  '.fd-menu-btn i{display:block;width:16px;height:2px;background:currentColor;border-radius:2px;box-shadow:0 5px 0 currentColor,0 -5px 0 currentColor}'+
  '.fd-ovl{display:block;position:fixed;inset:0;z-index:2100;background:rgba(57,45,41,.45);opacity:0;pointer-events:none;transition:opacity .3s}'+
  '.fd-drawer{display:flex;flex-direction:column;gap:6px;position:fixed;top:0;bottom:0;left:0;width:min(82vw,320px);z-index:2200;background:#faf6ef;direction:rtl;padding:18px 16px 24px;box-shadow:12px 0 40px rgba(57,45,41,.3);transform:translateX(-105%);transition:transform .32s cubic-bezier(.2,.8,.2,1);overflow-y:auto}'+
  '.fd-open .fd-drawer{transform:none}.fd-open .fd-ovl{opacity:1;pointer-events:auto}'+
  '.fd-drawer .fd-x{align-self:flex-start;width:40px;height:40px;border-radius:50%;border:0;background:rgba(110,180,171,.2);color:#33726c;font-size:26px;font-weight:700;line-height:1;font-family:inherit;cursor:pointer}'+
  '.fd-drawer .fd-t{font-size:13px;font-weight:800;line-height:1;letter-spacing:.08em;color:#8c8892;margin:10px 6px 4px}'+
  '.fd-drawer a{display:flex;align-items:center;height:50px;padding:0 18px;border-radius:16px;text-decoration:none;font-weight:800;font-size:18px;color:#47454d;background:rgba(255,255,255,.7)}'+
  '.fd-drawer a[aria-current=page]{background:#af6563;color:#ffffff}'+
  '.fd-drawer a.fd-login{border:2px solid #45938c;color:#33726c;background:transparent;margin-top:10px}'+
  '}';

  var st=d.createElement('style');st.textContent=css;d.head.appendChild(st);
  var nav=d.createElement('div');nav.className='fd-nav';nav.setAttribute('role','navigation');nav.setAttribute('aria-label','תפריט האתר');
  var lg=d.createElement('a');lg.href='femme.html';lg.className='fd-logo';lg.setAttribute('aria-label','Femme Digital – דף הבית');lg.innerHTML='<img alt="Femme Digital" height="40">';lg.firstChild.src=window.FD_LOGO||'brand/logo-new-sm.webp';nav.appendChild(lg);
  var links=d.createElement('div');links.className='fd-links';
  var drawer=d.createElement('aside');drawer.className='fd-drawer';drawer.setAttribute('aria-label','תפריט האתר');drawer.setAttribute('aria-hidden','true');
  drawer.innerHTML='<button type="button" class="fd-x" aria-label="סגירה">×</button><div class="fd-t">תפריט האתר</div>';
  var ovl=d.createElement('div');ovl.className='fd-ovl';
  LINKS.forEach(function(l){
    var a=d.createElement('a');a.href=l.href;if(l.cls)a.className=l.cls;
    a.innerHTML='<span class="fd-l"></span><span class="fd-s"></span>';
    a.firstChild.textContent=l.label;a.lastChild.textContent=l.short||l.label;
    if(l.match.indexOf(page)>-1)a.setAttribute('aria-current','page');
    links.appendChild(a);
    var b=d.createElement('a');b.href=l.href;if(l.cls)b.className=l.cls;b.textContent=l.label;if(l.match.indexOf(page)>-1)b.setAttribute('aria-current','page');drawer.appendChild(b);
  });
  nav.appendChild(links);
  var btn=d.createElement('button');btn.type='button';btn.className='fd-menu-btn';btn.setAttribute('aria-label','פתיחת התפריט');btn.setAttribute('aria-expanded','false');btn.innerHTML='<i></i>תפריט';
  nav.appendChild(btn);
  function open(o){R.classList.toggle('fd-open',o);btn.setAttribute('aria-expanded',o?'true':'false');drawer.setAttribute('aria-hidden',o?'false':'true');if(o)drawer.querySelector('.fd-x').focus()}
  btn.addEventListener('click',function(){open(true)});
  ovl.addEventListener('click',function(){open(false)});
  drawer.querySelector('.fd-x').addEventListener('click',function(){open(false)});
  drawer.addEventListener('click',function(e){if(e.target.closest('a'))open(false)});
  d.addEventListener('keydown',function(e){if(e.key==='Escape'&&R.classList.contains('fd-open')){open(false);btn.focus()}});
  function put(){d.body.insertBefore(nav,d.body.firstChild);d.body.appendChild(ovl);d.body.appendChild(drawer)}
  if(d.body)put();else d.addEventListener('DOMContentLoaded',put);
})();
