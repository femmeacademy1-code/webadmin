/* Clients and offsets, ported from the agency's artifact. Data access goes through office-db.js. */
(()=>{
const $=id=>document.getElementById(id);
const NAME={roni:'רוני',orin:'אורין'};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=n=>'‎₪'+(Math.round((n||0)*100)/100).toLocaleString('he-IL',{maximumFractionDigits:2});
const num=v=>Number(v)||0;
const who=k=>`<span class="tag ${k==='orin'?'orin':''}">${NAME[k]||''}</span>`;
const now=new Date();
const DEF={vat:18,ceiling:122833,addVat:false};
let db=null,clients=[],fixed=[],entries=[],settled={},settings={...DEF},ready={};
let tab='month',month=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}`;
let editClient=null,editEntry=null,armed=null;

function status(t){$('status').textContent=t||'';$('status').hidden=!t}
function loaded(){return ready.clients&&ready.entries&&ready.fixed&&ready.settlements&&ready.main}
function lock(){document.querySelectorAll('.need-db').forEach(b=>b.disabled=!(db&&loaded()))}
async function write(fn){
  try{await fn();status('');return true}
  catch(e){status('השמירה לא הצליחה. בדקי את החיבור ונסי שוב. ('+(e.code||e.message)+')');return false}
}

/* calculation: only income marked as received counts toward the offset */
function calc(m){
  const t={held:{roni:0,orin:0},due:{roni:0,orin:0},inc:{roni:0,orin:0},exp:{roni:0,orin:0},pending:0,pendingN:0};
  for(const e of entries){
    if(e.month!==m)continue;
    const a=num(e.amount),r=num(e.share)/100,by=e.by==='orin'?'orin':'roni';
    if(e.type==='income'){
      if(!e.paid){t.pending+=a;t.pendingN++;continue}
      t.inc[by]+=a;t.held[by]+=a;t.due.roni+=a*r;t.due.orin+=a*(1-r);
    }else{
      t.exp[by]+=a;t.held[by]-=a;t.due.roni-=a*r;t.due.orin-=a*(1-r);
    }
  }
  const d=Math.round((t.held.roni-t.due.roni)*100)/100;
  t.from=d>0?'roni':d<0?'orin':null;t.to=t.from==='roni'?'orin':'roni';
  t.base=Math.abs(d);
  t.vat=t.from==='orin'&&settings.addVat?t.base*settings.vat/100:0;
  t.total=t.base+t.vat;
  return t;
}

const round=n=>Math.round(n*100)/100;
function logOf(m){
  const s=settled[m];if(!s)return[];
  if(Array.isArray(s.log))return s.log;
  return[{amount:s.from==='orin'?num(s.total):-num(s.total),at:s.at,note:s.note||''}];
}
function state(m){
  const t=calc(m),log=logOf(m),due=round(t.from==='orin'?t.total:-t.total);
  const done=round(log.reduce((a,l)=>a+num(l.amount),0));
  return{t,log,due,open:round(due-done)};
}
const phrase=n=>!n?'יתרה ₪0':n>0?`אורין חייבת לרוני ${money(n)}`:`רוני חייבת לאורין ${money(-n)}`;
const day=iso=>iso?new Date(iso).toLocaleDateString('he-IL'):'';
const heMonth=m=>new Date(m+'-01T12:00:00').toLocaleDateString('he-IL',{month:'long',year:'numeric'});
function settleBox(m,where){
  const x=state(m),past=x.log.map(l=>`<div class="mut">קוזז ${esc(day(l.at))}: ${money(Math.abs(num(l.amount)))} ${num(l.amount)>0?'מאורין לרוני':'מרוני לאורין'}${l.note?' · '+esc(l.note):''}</div>`).join('');
  let h=past;
  if(x.log.length&&!x.open)h+=`<p class="ok">✓ קוזז ואופס, יתרה ₪0</p>`;
  else if(x.open)h+=`<div class="row" style="margin:10px 0"><input id="note-${where}-${m}" data-note placeholder="הערה: איך קוזז (ביט, העברה...)" style="max-width:320px" aria-label="הערה לקיזוז"><button class="pri need-db" data-act="settle" data-id="${m}" data-where="${where}">קוזז, לאפס</button></div>`;
  if(x.log.length)h+=`<button class="small" data-act="unsettle" data-id="${m}">${armed==='unsettle'+m?'בטוח לבטל?':'ביטול הקיזוז האחרון'}</button>`;
  return h;
}
function renderHistory(){
  const months=[...new Set(entries.map(e=>e.month))].sort().reverse();
  const total=round(months.reduce((a,m)=>a+state(m).open,0));
  $('balance').innerHTML=`<h2>יתרה פתוחה מכל החודשים</h2><p class="verdict">${phrase(total)}</p>`;
  if(document.activeElement?.dataset?.note!==undefined&&$('history').contains(document.activeElement))return;
  const opened=new Set([...$('history').querySelectorAll('details[open]')].map(d=>d.dataset.m));
  const typed=Object.fromEntries([...$('history').querySelectorAll('[data-note]')].map(i=>[i.id,i.value]));
  $('history').innerHTML=months.length?months.map(m=>{
    const x=state(m),list=entries.filter(e=>e.month===m);
    const label=x.open?phrase(x.open):x.log.length?'✓ קוזז ואופס':'אין מה לקזז';
    return `<details data-m="${m}" ${opened.has(m)?'open':''} style="border-bottom:1px solid var(--line);padding:10px 0"><summary>${esc(heMonth(m))} · ${label}</summary>
    <div class="tablewrap"><table><thead><tr><th>לקוח / הוצאה</th><th>סכום</th><th>שולם ל / שילמה</th><th>לרוני</th><th>לאורין</th></tr></thead><tbody>${list.map(e=>{
      const sign=e.type==='expense'?'−':'';
      return `<tr><td>${esc(e.name)}${e.type==='expense'?' <span class="mut">(הוצאה)</span>':e.paid?'':' <span class="mut">(טרם שולם)</span>'}</td><td>${sign}${money(num(e.amount))}</td><td>${who(e.by)}</td><td>${sign}${money(num(e.amount)*num(e.share)/100)}</td><td>${sign}${money(num(e.amount)*(1-num(e.share)/100))}</td></tr>`}).join('')}</tbody></table></div>
    ${settleBox(m,'h')}<p><button class="small" data-act="goto" data-id="${m}">לפתוח את החודש</button></p></details>`}).join(''):'<p class="mut">אין עדיין היסטוריה.</p>';
  for(const[id,v]of Object.entries(typed))if($(id))$(id).value=v;
}
function renderSummary(){
  const{t,log,open}=state(month);
  const col=k=>`<div class="who ${k}"><h2>${NAME[k]}</h2>
    <div class="line"><span>נכנס אליה${k==='roni'?' (לפני מע״מ)':''}</span><b>${money(t.inc[k])}</b></div>
    ${k==='roni'?`<div class="line mut"><span>מע״מ שנגבה מלקוחות</span><span>${money(t.inc.roni*settings.vat/100)}</span></div>`:''}
    <div class="line"><span>שילמה הוצאות</span><b>${money(t.exp[k])}</b></div>
    <div class="line"><span>החלק שמגיע לה</span><b>${money(t.due[k])}</b></div></div>`;
  let h=`<div class="mut">קיזוז החודש, לפי כסף שהתקבל</div>`;
  h+=`<div class="verdict">${log.length?(open?phrase(open):'קוזז ואופס'):t.from?`${NAME[t.from]} מעבירה ל${NAME[t.to]} ${money(t.total)}`:'אין מה להעביר'}</div>`;
  if(t.vat)h+=`<div class="mut">${money(t.base)} ועוד מע״מ ${money(t.vat)}.</div>`;
  if(t.pendingN)h+=`<p class="warn">${t.pendingN} תשלומים עוד לא סומנו כהתקבלו (${money(t.pending)} לפני מע״מ) ולא נכללים בקיזוז.</p>`;
  if(document.activeElement?.dataset?.note===undefined||!$('summary').contains(document.activeElement))h+=settleBox(month,'s');else return;
  h+=`<div class="cols">${col('roni')}${col('orin')}</div>`;
  const total=t.inc.roni+t.inc.orin;
  if(total)h+=`<p class="mut">${Math.round(t.inc.roni/total*100)}% מההכנסות החודש נכנסו דרך רוני.</p>`;
  $('summary').innerHTML=h;
}

const del=(act,id)=>`<button class="small" data-act="${act}" data-id="${esc(id)}">${armed===act+id?'בטוח למחוק?':'מחיקה'}</button>`;

function renderExpenses(){
  const list=entries.filter(e=>e.month===month&&e.type==='expense').sort((a,b)=>String(a.name).localeCompare(b.name,'he'));
  const active=document.activeElement;
  if(!(active&&$('expenses').contains(active)&&active.dataset.share)){
    $('expenses').innerHTML=list.length?`<div class="tablewrap"><table><thead><tr><th>הוצאה</th><th>סכום</th><th>שילמה</th><th>החלק של רוני %</th><th>על רוני</th><th>על אורין</th><th></th></tr></thead><tbody>${list.map(e=>
    `<tr><td>${esc(e.name)}${e.fixedId?' <span class="mut">(קבועה)</span>':''}</td><td>${money(num(e.amount))}</td><td>${who(e.by)}</td>
    <td><input type="number" min="0" max="100" data-share="${esc(e.id)}" value="${num(e.share)}" style="width:72px" aria-label="החלק של רוני ${esc(e.name)}"></td>
    <td>${money(num(e.amount)*num(e.share)/100)}</td><td>${money(num(e.amount)*(1-num(e.share)/100))}</td><td>${del('del-e',e.id)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="mut">אין הוצאות בחודש הזה.</p>';
  }
  $('fixed').innerHTML=fixed.length?`<p class="mut">הוצאות קבועות שנוספות בכל חודש:</p><div class="row">${fixed.map(f=>`<span>${esc(f.name)} ${money(num(f.amount))} · ${NAME[f.by]||''} <button class="small" data-act="del-f" data-id="${esc(f.id)}">${armed==='del-f'+f.id?'בטוח להפסיק?':'להפסיק'}</button></span>`).join('')}</div>`:'';
}
function renderFinal(){
  const t=calc(month),net=t.held.roni-t.due.roni;
  const onlyInc=Math.round((t.inc.roni-(t.due.roni+entries.filter(e=>e.month===month&&e.type==='expense').reduce((a,e)=>a+num(e.amount)*num(e.share)/100,0)))*100)/100;
  const fx=Math.round((net-onlyInc)*100)/100;
  const owes=n=>!n?money(0):`${n>0?'רוני לאורין':'אורין לרוני'} ${money(Math.abs(n))}`;
  $('final').innerHTML=`<h2>סיכום סופי ${esc(month.split('-').reverse().join('/'))}</h2>
  <div class="line"><span>מתשלומי לקוחות</span><b>${owes(onlyInc)}</b></div>
  <div class="line"><span>תיקון בגלל הוצאות</span><b>${owes(fx)}</b></div>
  <p class="verdict">${logOf(month).length?(state(month).open?phrase(state(month).open):'קוזז ואופס, יתרה ₪0'):t.from?`${NAME[t.from]} חייבת ל${NAME[t.to]} ${money(t.total)}`:'אף אחת לא חייבת'}</p>
  ${t.pendingN?`<p class="mut">עוד ${t.pendingN} תשלומים לא סומנו כשולמו.</p>`:''}`;
}
function renderEntries(){
  const active=document.activeElement;
  if(active&&$('entries').contains(active)&&(active.dataset.date||active.dataset.share))return;
  const list=entries.filter(e=>e.month===month&&e.type==='income').sort((a,b)=>String(a.name).localeCompare(b.name,'he'));
  if(!list.length){$('entries').innerHTML=`<p class="mut">אין עדיין תשלומים בחודש הזה. ${clients.length?'אפשר להוסיף את הלקוחות הקבועים בכפתור למעלה.':'מתחילים בהוספת לקוחות בלשונית ״לקוחות״.'}</p>`;return}
  $('entries').innerHTML=`<div class="tablewrap"><table><thead><tr><th>שולם</th><th>תאריך תשלום</th><th>לקוח / תיאור</th><th>סכום</th><th>כולל מע״מ</th><th>שולם ל</th><th>החלק של רוני %</th><th>לרוני</th><th>לאורין</th><th></th></tr></thead><tbody>${list.map(e=>{
    const inc=e.type==='income';
    return `<tr><td>${inc?`<input type="checkbox" data-paid="${esc(e.id)}" ${e.paid?'checked':''} aria-label="התקבל ${esc(e.name)}">`:'הוצאה'}</td>
    <td><input type="date" data-date="${esc(e.id)}" value="${esc(e.date)}" style="width:auto" aria-label="תאריך ${esc(e.name)}"></td><td>${esc(e.name)}</td><td>${inc?'':'−'}${money(num(e.amount))}</td>
    <td class="mut">${inc&&e.by==='roni'?money(num(e.amount)*(1+settings.vat/100)):''}</td>
    <td>${who(e.by)}</td><td><input type="number" min="0" max="100" data-share="${esc(e.id)}" value="${num(e.share)}" style="width:72px" aria-label="החלק של רוני ${esc(e.name)}"></td>
    <td>${inc?'':'−'}${money(num(e.amount)*num(e.share)/100)}</td><td>${inc?'':'−'}${money(num(e.amount)*(1-num(e.share)/100))}</td>
    <td><button class="small" data-act="edit-e" data-id="${esc(e.id)}">עריכה</button> ${del('del-e',e.id)}</td></tr>`}).join('')}</tbody></table></div>`;
}

function renderCeiling(){
  const y=month.slice(0,4);
  let direct=0,transfers=0;
  for(const e of entries)if(e.type==='income'&&e.paid&&e.by==='orin'&&e.month.startsWith(y))direct+=num(e.amount);
  for(const m of new Set(entries.map(e=>e.month).filter(m=>m.startsWith(y)))){const t=calc(m);if(t.from==='roni')transfers+=t.total}
  const all=direct+transfers,p=settings.ceiling?all/settings.ceiling*100:0;
  $('ceiling').innerHTML=`<h2>תקרת הפטור של אורין ${esc(y)}</h2>
  <div class="meter"><div style="width:${Math.min(100,p)}%"></div></div>
  <p>${money(all)} מתוך ${money(settings.ceiling)} (${Math.round(p)}%)</p>
  <p class="mut">מלקוחות ${money(direct)}, מקיזוזים מרוני ${money(transfers)}. כולל רק מה שמוזן כאן, בלי עבודה אחרת של אורין.</p>
  ${p>=80?'<p class="warn">מתקרבים לתקרה. כדאי להעביר לקוחות לתשלום דרך רוני.</p>':''}`;
}

function renderClients(){
  const list=[...clients].sort((a,b)=>(b.active-a.active)||String(a.name).localeCompare(b.name,'he'));
  if(!list.length){$('clients').innerHTML='<p class="mut">אין עדיין לקוחות.</p>';return}
  const act=list.filter(c=>c.active),sum=k=>act.filter(c=>c.by===k).reduce((s,c)=>s+num(c.price),0);
  $('clients').innerHTML=`<p>ריטיינרים פעילים: ${who('roni')} ${money(sum('roni'))} · ${who('orin')} ${money(sum('orin'))}</p>
  <div class="tablewrap"><table><thead><tr><th>לקוח</th><th>לפני מע״מ</th><th>משלם ל</th><th>רוני / אורין</th><th>הערה</th><th></th></tr></thead><tbody>${list.map(c=>
  `<tr ${c.active?'':'class="mut"'}><td>${esc(c.name)}${c.active?'':' (לא פעיל)'}</td><td>${money(num(c.price))}</td><td>${who(c.by)}</td><td>${num(c.share)} / ${100-num(c.share)}</td><td>${esc(c.note)}</td>
  <td><button class="small" data-act="edit-c" data-id="${esc(c.id)}">עריכה</button> ${del('del-c',c.id)}</td></tr>`).join('')}</tbody></table></div>`;
}

function render(){
  for(const k of['month','history','clients','settings']){$('p-'+k).hidden=k!==tab;$('t-'+k).setAttribute('aria-selected',k===tab)}
  $('month').value=month;
  renderSummary();renderHistory();renderEntries();renderExpenses();renderFinal();renderCeiling();renderClients();
  $('clienttitle').textContent=editClient?'עריכת לקוח':'לקוח חדש';
  $('entrytitle').textContent=editEntry?'עריכת תנועה':'הוספת הכנסה חד־פעמית';
  lock();
}
function fillSettings(){$('s-vat').value=settings.vat;$('s-ceil').value=settings.ceiling;$('s-addvat').value=settings.addVat?'1':'0'}
function resetClient(){editClient=null;$('clientform').reset()}
function resetEntry(){editEntry=null;$('entryform').reset()}
function shift(n){const[y,m]=month.split('-').map(Number),d=new Date(y,m-1+n,1);month=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;resetEntry();render()}

document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;render()});
$('prev').onclick=()=>shift(-1);$('next').onclick=()=>shift(1);
$('month').onchange=e=>{if(e.target.value){month=e.target.value;resetEntry();render()}};
$('c-cancel').onclick=()=>{resetClient();render()};

$('gen').onclick=async()=>{
  const m=month,has=id=>entries.some(e=>e.id===m+'_'+id);
  const add=[...clients.filter(c=>c.active&&!has(c.id)).map(c=>[c.id,{month:m,type:'income',clientId:c.id,name:c.name,amount:num(c.price),by:c.by,share:num(c.share),paid:false}]),
    ...fixed.filter(f=>!has(f.id)).map(f=>[f.id,{month:m,type:'expense',fixedId:f.id,name:f.name,amount:num(f.amount),by:f.by,share:num(f.share),paid:true}])];
  if(!add.length){status('אין מה להוסיף. כל הקבועים כבר מופיעים בחודש הזה, או שעוד לא הוגדרו.');return}
  $('gen').disabled=true;
  for(const[id,data]of add)if(!await write(()=>db.doc('entries/'+m+'_'+id).set(data)))break;
  lock();
};
$('expform').onsubmit=async ev=>{
  ev.preventDefault();if(!db||!loaded())return;
  const m=month,d={name:$('x-name').value.trim(),amount:num($('x-amount').value),by:$('x-by').value,share:num($('x-share').value)};
  let id=db.collection('entries').doc().id,extra={};
  if($('x-fixed').value==='1'){
    const ref=db.collection('fixed').doc();
    if(!await write(()=>ref.set(d)))return;
    id=m+'_'+ref.id;extra={fixedId:ref.id};
  }
  if(await write(()=>db.doc('entries/'+id).set({month:m,type:'expense',paid:true,...d,...extra}))){$('expform').reset();render()}
};
$('clientform').onsubmit=async ev=>{
  ev.preventDefault();if(!db||!loaded())return;
  const data={name:$('c-name').value.trim(),price:num($('c-price').value),by:$('c-by').value,share:num($('c-share').value),active:$('c-active').value==='1',note:$('c-note').value.trim()};
  const col=db.collection('clients'),ref=editClient?col.doc(editClient):col.doc();
  if(await write(()=>ref.set(data))){resetClient();render()}
};
$('entryform').onsubmit=async ev=>{
  ev.preventDefault();if(!db||!loaded())return;
  const old=entries.find(e=>e.id===editEntry);
  const data={month,type:'income',clientId:old?.clientId||'',name:$('e-name').value.trim(),amount:num($('e-amount').value),by:$('e-by').value,share:num($('e-share').value),date:$('e-date').value,paid:old?!!old.paid||!!$('e-date').value:!!$('e-date').value};
  const col=db.collection('entries'),ref=editEntry?col.doc(editEntry):col.doc();
  if(await write(()=>ref.set(data))){resetEntry();$('entrybox').open=false;render()}
};
$('setform').onsubmit=async ev=>{
  ev.preventDefault();if(!db||!loaded())return;
  await write(()=>db.doc('settings/main').set({vat:num($('s-vat').value),ceiling:num($('s-ceil').value),addVat:$('s-addvat').value==='1'}));
};
$('impbtn').onclick=async()=>{
  const rows=$('imp').value.split('\n').map(l=>l.trim()).filter(Boolean),bad=[];let ok=0;
  $('impbtn').disabled=true;
  for(const l of rows){
    const p=l.split(/\t|,(?!\d{3})|;/).map(s=>s.trim());
    const price=Number((p[1]||'').replace(/[₪,\s]/g,''));
    const by=/אורין|orin/i.test(p[2]||'')?'orin':/רוני|roni/i.test(p[2]||'')||!p[2]?'roni':null;
    if(!p[0]||!p[1]||!Number.isFinite(price)||!by){bad.push(l);continue}
    if(await write(()=>db.collection('clients').doc().set({name:p[0],price,by,share:50,active:true,note:''})))ok++;else{bad.push(l)}
  }
  $('imp').value=bad.join('\n');
  $('impmsg').textContent=`יובאו ${ok} לקוחות.`+(bad.length?` ${bad.length} שורות נשארו בתיבה כי לא נקלטו.`:'');
  lock();
};

document.addEventListener('change',e=>{
  const{paid,date,share}=e.target.dataset||{},v=e.target.value;
  if(!db)return;
  const today=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
  if(paid)write(()=>db.doc('entries/'+paid).update(e.target.checked?{paid:true,date:entries.find(x=>x.id===paid)?.date||today}:{paid:false,date:''}));
  if(date)write(()=>db.doc('entries/'+date).update({date:v,paid:!!v}));
  if(share&&v!=='')write(()=>db.doc('entries/'+share).update({share:Math.min(100,Math.max(0,num(v)))}));
});
$('entries').addEventListener('focusout',()=>setTimeout(renderEntries,0));
$('expenses').addEventListener('focusout',()=>setTimeout(renderExpenses,0));
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-act]');if(!b)return;
  const{act,id}=b.dataset;
  if(!db||!loaded())return;
  if(act==='goto'){month=id;tab='month';resetEntry();render();scrollTo(0,0)}
  else if(act==='settle'){
    const x=state(id);if(!x.open)return;
    const note=$('note-'+b.dataset.where+'-'+id)?.value.trim()||'';
    b.disabled=true;
    await write(()=>db.doc('settlements/'+id).set({log:[...x.log,{amount:x.open,at:new Date().toISOString(),note}]}));
    b.blur();render();
  }else if(act==='unsettle'){
    if(armed!==act+id){armed=act+id;render();return}
    armed=null;const log=logOf(id).slice(0,-1);
    await write(()=>log.length?db.doc('settlements/'+id).set({log}):db.doc('settlements/'+id).delete());render();
  }
  else if(act==='del-e'||act==='del-c'||act==='del-f'){
    if(armed!==act+id){armed=act+id;render();return}
    armed=null;await write(()=>db.doc(({'del-e':'entries/','del-c':'clients/','del-f':'fixed/'})[act]+id).delete());render();
  }else if(act==='edit-c'){
    const c=clients.find(x=>x.id===id);if(!c)return;editClient=id;
    $('c-name').value=c.name;$('c-price').value=c.price;$('c-by').value=c.by;$('c-share').value=c.share;$('c-active').value=c.active?'1':'0';$('c-note').value=c.note||'';
    render();$('clientform').scrollIntoView({block:'center'});
  }else if(act==='edit-e'){
    const x=entries.find(v=>v.id===id);if(!x)return;editEntry=id;
    $('e-name').value=x.name;$('e-amount').value=x.amount;$('e-by').value=x.by;$('e-share').value=x.share;$('e-date').value=x.date||'';
    $('entrybox').open=true;render();$('entrybox').scrollIntoView({block:'center'});
  }
});

const FIELDS=['e-name','e-amount','e-by','e-share','e-date','c-name','c-price','c-by','c-share','c-active','c-note','imp','x-name','x-amount','x-by','x-share','x-fixed'];
const hot=window.claude?.hot;
hot?.snapshot?.(()=>({tab,month,editClient,editEntry,open:$('entrybox').open,f:Object.fromEntries(FIELDS.map(i=>[i,$(i).value]))}));
function start(d){
  if(d&&d.f){({tab,month,editClient,editEntry}=d);$('entrybox').open=!!d.open;for(const i of FIELDS)$(i).value=d.f[i]??$(i).value}
  fillSettings();render();connect();
}

async function connect(){
  db=window.claude?await window.claude.use('db'):null;
  if(!db){status('אי אפשר להתחבר לנתונים. רעננו את הדף.');lock();return}
  const timer=setTimeout(()=>status('הנתונים עדיין לא נטענו. בדקו את החיבור.'),10000);
  const done=(k,snap)=>{if(!snap.metadata.fromCache)ready[k]=true;if(loaded()){clearTimeout(timer);status('')}render()};
  const fail=()=>{clearTimeout(timer);status('טעינת הנתונים נכשלה. רעננו את הדף.')};
  const rows=s=>s.docs.map(d=>({...d.data(),id:d.id}));
  db.collection('clients').onSnapshot(s=>{clients=rows(s);done('clients',s)},fail);
  db.collection('entries').onSnapshot(s=>{entries=rows(s).filter(e=>typeof e.month==='string');done('entries',s)},fail);
  db.collection('fixed').onSnapshot(s=>{fixed=rows(s);done('fixed',s)},fail);
  db.collection('settlements').onSnapshot(s=>{settled=Object.fromEntries(rows(s).map(r=>[r.id,r]));done('settlements',s)},fail);
  db.doc('settings/main').onSnapshot(s=>{settings={...DEF,...(s.exists?s.data():{})};fillSettings();done('main',s)},fail);
}
hot?.ready?hot.ready(start):start(hot?.data??null);
})();
