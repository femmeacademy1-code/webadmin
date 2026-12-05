/* Femme Digital – shared top menu for the public pages (agency, new, plans, terms, domains).
   One file: edit LINKS to change the menu everywhere. */
(function(){
  var LINKS=[
    {href:'new.html',label:'מתחילות',match:['new']},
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
  '.fd-nav{position:fixed;top:0;inset-inline:0;height:var(--fdnav);z-index:2000;display:flex;align-items:center;justify-content:center;gap:6px;padding:0 max(10px,2vw);background:rgba(253,243,236,.97);direction:rtl;font-family:inherit}'+
  '.fd-nav::after{content:"";position:absolute;inset-inline:0;top:100%;height:34px;pointer-events:none;background:linear-gradient(rgba(253,243,236,.97),rgba(253,243,236,.6) 38%,rgba(253,243,236,.18) 72%,rgba(253,243,236,0))}'+
  '.fd-nav a{display:inline-flex;align-items:center;height:38px;padding:0 18px;border-radius:999px;text-decoration:none;font-weight:800;font-size:16px;line-height:1;color:#47454d;white-space:nowrap;transition:background .2s,color .2s}'+
  '.fd-nav a:hover{background:rgba(92,196,182,.22)}'+
  '.fd-nav a[aria-current=page]{background:#c0504d;color:#fff}'+
  '.fd-nav a.fd-login{border:2px solid #2f9a90;color:#1f6f67;margin-inline-start:10px}'+
  '.fd-nav a.fd-login:hover{background:#2f9a90;color:#fff}'+
  '.fd-nav .fd-s{display:none}'+
  '.fd-nav .fd-logo{position:absolute;inset-inline-start:max(14px,2vw);top:50%;transform:translateY(-50%);height:42px;padding:0;border-radius:0;background:none!important}.fd-nav .fd-logo img{display:block;height:100%;width:auto}'+
  'header{top:var(--fdnav)!important}'+
  '@media(max-width:640px){html{--fdnav:50px}.fd-nav{gap:2px;padding:0 6px 0 4px;justify-content:flex-end}.fd-nav .fd-logo{position:static;transform:none;height:26px;margin-inline-end:auto;margin-inline-start:4px}.fd-nav a{padding:0 9px;font-size:13px;height:34px}.fd-nav a.fd-login{margin-inline-start:4px;border-width:1.5px}.fd-nav .fd-l{display:none}.fd-nav .fd-s{display:inline}}'+
  '@media(max-width:380px){.fd-nav a{padding:0 8px;font-size:13px}}';
  var st=d.createElement('style');st.textContent=css;d.head.appendChild(st);
  var nav=d.createElement('div');nav.className='fd-nav';nav.setAttribute('role','navigation');nav.setAttribute('aria-label','תפריט האתר');
  var lg=d.createElement('a');lg.href='new.html';lg.className='fd-logo';lg.setAttribute('aria-label','Femme Digital – דף הבית');lg.innerHTML='<img alt="Femme Digital" height="40">';lg.firstChild.src=window.FD_LOGO||'brand/logo-new-sm.webp';nav.appendChild(lg);
  LINKS.forEach(function(l){
    var a=d.createElement('a');a.href=l.href;if(l.cls)a.className=l.cls;
    a.innerHTML='<span class="fd-l"></span><span class="fd-s"></span>';
    a.firstChild.textContent=l.label;a.lastChild.textContent=l.short||l.label;
    if(l.match.indexOf(page)>-1)a.setAttribute('aria-current','page');
    nav.appendChild(a);
  });
  function put(){d.body.insertBefore(nav,d.body.firstChild)}
  if(d.body)put();else d.addEventListener('DOMContentLoaded',put);
})();
