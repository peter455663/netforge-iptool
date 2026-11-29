// NETFORGE modern dashboard, map, exports, IPv6 and MAC utilities.
const nfMore=["IPv6 Subnet Calculator","MAC Address Validator","MAC Vendor Lookup","Random MAC Generator","MAC Address Formatter"];
const setNav=nav;
const ids=Object.fromEntries(all.map(name=>[name,slug(name)]));
G['IP tools'].push(nfMore[0]);G['Web & security'].push(...nfMore.slice(1));all.push(...nfMore);
const nfMacTools=['MAC Address Lookup',...nfMore.slice(1).filter(x=>x.includes('MAC'))];G['Web & security']=G['Web & security'].filter(x=>!nfMacTools.includes(x));G['MAC address tools']=nfMacTools;
for(const name of nfMore)ids[name]=slug(name);
ids['MAC Address Lookup']=slug('MAC Address Lookup');cats();
const nfBaseDirectory=directory;directory=function(q='',cat=''){return nfBaseDirectory(q,cat).replace('131 focused IP, DNS, routing, TLS, website and security utilities.','131 focused IP, DNS, routing, TLS, website and security utilities.')};
Object.assign(defs,{"IPv6 Subnet Calculator":"2001:db8:1234::/48","MAC Address Validator":"00:1A:2B:3C:4D:5E","MAC Vendor Lookup":"00:1A:2B:3C:4D:5E","MAC Address Formatter":"001a.2b3c.4d5e"});
const nfOriginalHome=home;
home=function(){setNav('home');let recent=JSON.parse(localStorage.getItem('nf-recent')||'[]').filter(x=>all.some(n=>slug(n)===x)).slice(0,4).map(x=>all.find(n=>slug(n)===x));return `<section class="allin-hero"><div class="allin-copy"><div class="eyebrow">NETFORGE / NETWORK SNAPSHOT</div><h1 class="page-title">Your connection, understood.</h1><p class="page-desc">One check gathers your public IP, network owner and approximate location. Nothing runs until you start it.</p><button class="btn allin-button" id="run-all">Run all-in-one check <span>→</span></button><span class="privacy-line">On request · approximate location · public providers shown below</span></div><div class="allin-mark"><span>IP</span><i>↗</i><b>NETWORK<br>INTELLIGENCE</b></div></section><section class="allin-results" id="all-results"><div class="allin-result-head"><div><div class="fact-label">YOUR PUBLIC ADDRESS</div><div class="ip-value" id="myip">Ready when you are</div><div class="ip-sub" id="ip-sub">No lookup has run</div></div><div class="allin-actions"><button class="copy-btn" id="copy-ip">COPY IP</button><button class="copy-btn" id="export-all-json">DOWNLOAD JSON</button><button class="copy-btn" id="export-all-txt">DOWNLOAD TXT</button><button class="copy-btn" id="export-all-pdf">SAVE REPORT PDF</button></div></div><div class="allin-facts"><div><span>IPv4</span><strong id="all-v4">—</strong></div><div><span>IPv6</span><strong id="all-v6">—</strong></div><div><span>ISP / ORGANIZATION</span><strong id="isp">—</strong></div><div><span>ASN</span><strong id="asn">—</strong></div><div><span>APPROXIMATE LOCATION</span><strong id="loc">—</strong></div><div><span>TIMEZONE</span><strong id="tz">—</strong></div><div><span>IP FAMILY</span><strong id="ver">—</strong></div><div><span>DATA SOURCE</span><strong id="all-source">ipwho.is · IPinfo fallback</strong></div></div><div class="allin-map-head"><div><strong>Approximate location</strong><small>IP-derived · not a physical address</small></div><a id="map-open" target="_blank" rel="noopener">OPEN IN OPENSTREETMAP ↗</a></div><div id="nf-map" class="nf-map"><div class="map-empty">Run the all-in-one check to place the approximate location on the map.</div></div><p class="map-credit">Map © OpenStreetMap contributors · location precision depends on the IP provider.</p><div id="all-error" class="all-error" aria-live="polite"></div></section><div class="section-head"><h2>Popular tools</h2><a href="#tools">BROWSE ALL 131 TOOLS ↗</a></div><div class="tool-grid">${['HTTP Header Checker','DNS Lookup','IP Geolocation','IP Subnet Calculator','HTTP Security Headers Checker','SSL Certificate Checker','Download Speed Tester','MAC Vendor Lookup'].map(n=>card(n)).join('')}</div><div class="section-head"><h2>Recently used</h2><a href="#tools">BROWSE 131 TOOLS ↗</a></div><div class="tool-grid">${(recent.length?recent:['IP Geolocation','DNS Lookup','IP Subnet Calculator','Hash Generator']).map(n=>card(n)).join('')}</div><div class="section-head"><h2>Tool categories</h2></div><div class="tool-grid">${Object.entries(G).map(([g,a])=>`<button class="tool-card" data-category="${g}"><span class="tool-icon">◈</span><strong>${g}</strong><small>${a.length} focused utilities</small></button>`).join('')}</div>`};
const nfHomeWithInput=home;home=function(){return nfHomeWithInput().replace('<button class="btn allin-button" id="run-all">','<label class="target-ip-label" for="target-ip">IP ADDRESS TO CHECK <span>Leave blank to check your own connection</span></label><input id="target-ip" class="target-ip-input" inputmode="url" placeholder="Your public IP is detected automatically"><button class="btn allin-button" id="run-all">')};const nfHomeWithDetails=home;home=function(){return nfHomeWithDetails().replace('</div></div><div class="allin-map-head">','</div></div><div class="ip-extra-grid"><div><span>COUNTRY / CODE</span><strong id="info-country">—</strong></div><div><span>REGION / POSTAL</span><strong id="info-region">—</strong></div><div><span>CONTINENT</span><strong id="info-continent">—</strong></div><div><span>PROVIDER DOMAIN</span><strong id="info-domain">—</strong></div><div><span>COORDINATES · APPROXIMATE</span><strong id="info-coordinates">—</strong></div><div><span>TIMEZONE OFFSET</span><strong id="info-offset">—</strong></div><div><span>REVERSE DNS · PTR</span><strong id="info-ptr">—</strong></div><div><span>ICMP PING</span><strong id="info-ping">—</strong></div></div><div class="allin-map-head">')};
homeData=function(){};
const nfOldToolPage=toolPage;
toolPage=function(id){let n=all.find(x=>slug(x)===id);if(!nfMore.includes(n))return nfOldToolPage(id);active=id;setNav('tools');return `<div class="eyebrow">${id.includes('mac')?'MAC ADDRESS TOOLS':'IPV6 / IP TOOLS'}</div><h1 class="page-title">${esc(n)}</h1><p class="page-desc">${esc(n==='IPv6 Subnet Calculator'?'Calculate the IPv6 network prefix, address range and size locally.':n==='MAC Vendor Lookup'?'Resolve the registered hardware vendor from a MAC organizational prefix.':'Validate, normalize or generate a MAC address locally.')}</p><div class="tool-layout"><section class="panel tool-box"><h3>Input</h3><p>Address data stays in this browser unless vendor lookup is selected.</p>${n==='Random MAC Generator'?'<p>Uses the locally administered, unicast bit pattern. No input is needed.</p>':`<label class="form-label">${n==='IPv6 Subnet Calculator'?'IPv6 CIDR prefix':'MAC address'}</label><input id="i1" class="form-control" value="${esc(defs[n])}" spellcheck="false" placeholder="${n==='IPv6 Subnet Calculator'?'2001:db8::/64':'00:1A:2B:3C:4D:5E'}">`}${n==='MAC Vendor Lookup'?'<div class="notice">The MAC prefix is sent to macvendors.com to retrieve its public vendor registration. Avoid looking up a device address you are not authorized to inspect.</div>':''}<div class="button-row"><button class="btn" id="run">Run tool →</button><button class="btn secondary" id="clear">Clear</button></div></section><section class="panel tool-box"><div class="panel-head" style="padding:0 0 12px;border:0"><span>RESULT</span><span id="state">READY</span></div><div class="result-box" id="result"><div class="result-empty">Results appear here.</div></div><div class="result-actions"><button class="copy-btn" id="copy">COPY</button><button class="copy-btn" id="txt">SAVE TXT</button><button class="copy-btn" id="json">SAVE JSON</button><button class="copy-btn" id="pdf">SAVE PDF</button></div><div class="tool-explainer">${esc(n==='MAC Vendor Lookup'?'Vendor data identifies a registered organization, not an individual device owner.':'Calculations run locally and support full IPv6 or standard 48-bit MAC notation.')}</div></section></div>`};
function nfV6(s){let v=s.toLowerCase().split('%')[0];if(!v||!/^[0-9a-f:.]+$/.test(v)||v.indexOf('::')!==v.lastIndexOf('::'))throw Error('Enter a valid IPv6 address.');let has=v.includes('::'),parts=v.split('::'),left=parts[0]?parts[0].split(':'):[],right=has&&parts[1]?parts[1].split(':'):[];const groups=left.concat(right);if(groups.some(x=>!x||x.length>4)||(!has&&groups.length!==8)||(has&&groups.length>=8))throw Error('IPv6 address must contain eight groups, with :: compressing at least one.');let full=left.concat(Array(has?8-groups.length:0).fill('0'),right);if(full.length!==8)throw Error('Invalid IPv6 group count.');return full.reduce((n,g)=>(n<<16n)+BigInt('0x'+(g||'0')),0n)}
function nfV6str(n){let a=[];for(let i=0;i<8;i++){a.unshift((n&65535n).toString(16));n>>=16n}return a.join(':')}
function nfV6calc(s){let p=s.split('/'),bits=p[1]===undefined?128:Number(p[1]),n=nfV6(p[0]);if(!Number.isInteger(bits)||bits<0||bits>128)throw Error('IPv6 prefix length must be 0–128.');let host=128n-BigInt(bits),mask=bits===0?0n:((1n<<128n)-1n)^((1n<<host)-1n),net=n&mask,last=net|((1n<<host)-1n);return{input:s,prefixLength:bits,network:nfV6str(net)+'/'+bits,firstAddress:nfV6str(net),lastAddress:nfV6str(last),addressCount:(1n<<host).toString(),addressFamily:'IPv6'}}
function nfMac(s){let hex=s.replace(/[^0-9a-f]/gi,'');if(hex.length!==12||!/^[0-9a-f]{12}$/i.test(hex))throw Error('Enter a 48-bit MAC address (12 hexadecimal digits).');let bytes=hex.match(/../g).map(x=>parseInt(x,16)),first=bytes[0];return{hex:hex.toUpperCase(),colon:bytes.map(x=>x.toString(16).padStart(2,'0').toUpperCase()).join(':'),hyphen:bytes.map(x=>x.toString(16).padStart(2,'0').toUpperCase()).join('-'),dot:[hex.slice(0,4),hex.slice(4,8),hex.slice(8)].join('.').toUpperCase(),unicast:(first&1)===0,locallyAdministered:(first&2)!==0,oui:hex.slice(0,6).toUpperCase()}}
const nfOldExec=execTool;
execTool=async function(){if(active==='ip-address-validator'||active==='private-ip-checker'){let a=$('#i1')?.value.trim()||'';try{let out;if(a.includes(':')){let n=nfV6(a);out={address:a,version:6,valid:true,scope:/^(fc|fd)/i.test(a)?'unique-local':a==='::1'?'loopback':'global or special-use',integer:n.toString()}}else{let n=ip4(a),[x,y]=a.split('.').map(Number),pr=x===10||x===127||x===0||x===169&&y===254||x===172&&y>=16&&y<=31||x===192&&y===168;out={address:a,version:4,valid:true,scope:pr?'private or reserved':'public',integer:n}}$('#result').innerHTML=`<pre class="result-text">${esc(JSON.stringify(out,null,2))}</pre>`;$('#state').textContent='COMPLETE'}catch(e){$('#result').innerHTML=`<pre class="result-text result-error">${esc(e.message)}</pre>`;$('#state').textContent='ERROR'}return}
if(active==='ipv6-subnet-calculator'||active==='mac-address-validator'||active==='mac-address-formatter'||active==='random-mac-generator'||active==='mac-vendor-lookup'){let a=$('#i1')?.value.trim()||'';$('#state').textContent='RUNNING';$('#result').innerHTML='<div class="loading"><span class="spinner"></span> Checking…</div>';try{let out;if(active==='ipv6-subnet-calculator')out=nfV6calc(a);else if(active==='random-mac-generator'){let b=crypto.getRandomValues(new Uint8Array(6));b[0]=(b[0]|2)&254;out={address:Array.from(b,x=>x.toString(16).padStart(2,'0').toUpperCase()).join(':'),locallyAdministered:true,unicast:true}}else{out=nfMac(a);if(active==='mac-vendor-lookup'){let r=await fetch('https://api.macvendors.com/'+out.colon);if(!r.ok)throw Error(r.status===404?'No vendor registration found.':'Vendor lookup service unavailable.');out.vendor=(await r.text()).trim();out.source='macvendors.com'}}$('#result').innerHTML=typeof renderResult==='function'?renderResult(active,out):`<pre class="result-text">${esc(typeof out==='string'?out:JSON.stringify(out,null,2))}</pre>`;$('#state').textContent='COMPLETE'}catch(e){$('#result').innerHTML=`<pre class="result-text result-error">${esc(e.message)}</pre>`;$('#state').textContent='ERROR'}return}return nfOldExec()};
function nfRunAll(){const b=$('#run-all');if(b){b.disabled=true;b.textContent='Checking your connection…'}const err=$('#all-error');if(err)err.textContent='';const records={checkedAt:new Date().toISOString(),source:'ipwho.is with ipapi.co fallback'};const getJSON=async url=>{let r=await fetch(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('HTTP '+r.status);return r.json()};Promise.allSettled([getJSON('https://api.ipify.org?format=json'),getJSON('https://api6.ipify.org?format=json')]).then(async ([v4,v6])=>{records.ipv4=v4.status==='fulfilled'?v4.value.ip:null;records.ipv6=v6.status==='fulfilled'?v6.value.ip:null;let main=records.ipv4||records.ipv6;if(!main)throw Error('Could not detect a public IP address from this browser. Check the network and try again.');let data;try{data=await getJSON(`https://ipwho.is/${encodeURIComponent(main)}`);if(data.success===false)throw Error(data.message||'Lookup unavailable.')}catch{data=await getJSON(`https://ipapi.co/${encodeURIComponent(main)}/json/`);if(data.error)throw Error(data.reason||'IP lookup services are unavailable.');records.source='ipapi.co fallback'}records.ipInfo=data;let connection=data.connection||{},timezone=data.timezone||{};records.location={country:data.country||data.country_name||null,region:data.region||null,city:data.city||null,postalCode:data.postal||null,latitude:data.latitude??null,longitude:data.longitude??null,timezone:timezone.id||data.timezone||null};records.network={isp:connection.isp||data.org||data.org_name||null,organization:connection.org||data.org||null,asn:connection.asn||data.asn||null};$('#myip').textContent=main;$('#ip-sub').textContent=`IPv${main.includes(':')?6:4} · checked ${new Date().toLocaleTimeString((window.nfLocale ? window.nfLocale() : undefined))}`;$('#all-v4').textContent=records.ipv4||'Unavailable';$('#all-v6').textContent=records.ipv6||'Unavailable';$('#isp').textContent=records.network.isp||records.network.organization||'Unavailable';$('#asn').textContent=records.network.asn?(String(records.network.asn).startsWith('AS')?records.network.asn:'AS'+records.network.asn):'Unavailable';$('#loc').textContent=[records.location.city,records.location.region,records.location.country].filter(Boolean).join(', ')||'Unavailable';$('#tz').textContent=records.location.timezone||'Unavailable';$('#ver').textContent=records.ipv4&&records.ipv6?'IPv4 + IPv6':`IPv${main.includes(':')?6:4}`;$('#all-source').textContent=records.source;window.nfAllResults=records;nfMap(records.location);$('#all-results').classList.add('has-results')}).catch(e=>{if(err)err.textContent=e.message||'Lookup failed.';$('#myip').textContent='Lookup failed';window.nfAllResults=null}).finally(()=>{if(b){b.disabled=false;b.innerHTML='Run check again <span>↻</span>'}})}
function nfMap(loc){let box=$('#nf-map'),link=$('#map-open');if(!box)return;if(!Number.isFinite(Number(loc.latitude))||!Number.isFinite(Number(loc.longitude))){box.innerHTML='<div class="map-empty">The provider did not return coordinates. Location details are still available above.</div>';link.removeAttribute('href');return}let lat=Number(loc.latitude),lon=Number(loc.longitude),delta=.12;let bbox=[lon-delta,lat-delta,lon+delta,lat+delta].join('%2C');box.innerHTML=`<iframe title="Approximate IP geolocation map" loading="lazy" referrerpolicy="no-referrer" src="https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat}%2C${lon}"></iframe>`;link.href=`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=9/${lat}/${lon}`;if(!window.matchMedia('print').matches)box.dataset.ready='true'}
function nfDownload(data,name,type){let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
function nfExport(format){if(!window.nfAllResults){$('#all-error').textContent='Run the all-in-one check before exporting.';return}if(format==='pdf'){const d=window.nfAllResults;if(window.NF&&NF.exportPDF&&d){const mp=document.querySelector('#map-open');const where=[d.location&&d.location.city,d.location&&d.location.region,d.location&&d.location.country].filter(Boolean).join(', ');NF.exportPDF('All-in-one IP check — NETFORGE report',{checked_address:d.checkedAddress||d.ipv4||d.ipv6,ipv4:d.ipv4,ipv6:d.ipv6,source:d.source,network:d.network,location:d.location,reverse_dns:d.reverseDns&&d.reverseDns.length?d.reverseDns:null,icmp_ping:d.ping||null,map_link:(mp&&mp.href)||null,checked_at:d.checkedAt},{tool:'All-in-One IP Check',target:d.checkedAddress||d.ipv4||d.ipv6,source:d.source,subtitle:'Public address, network owner and approximate location, taken from the provider named in the source line.',hero:{label:'Public address',value:d.checkedAddress||d.ipv4||d.ipv6||'Unavailable',note:where||'Approximate location unavailable'},map:(d.location&&d.location.latitude!=null&&d.location.longitude!=null)?{points:[{lat:d.location.latitude,lon:d.location.longitude,label:where||'approximate location'}],title:'Approximate IP location'}:null});return}document.body.classList.add('print-report');window.print();setTimeout(()=>document.body.classList.remove('print-report'),500);return}let data=window.nfAllResults;if(format==='json')nfDownload(JSON.stringify(data,null,2),'netforge-ip-check.json','application/json');else nfDownload([`NETFORGE ALL-IN-ONE IP CHECK`,`Checked: ${data.checkedAt}`,`IPv4: ${data.ipv4||'Unavailable'}`,`IPv6: ${data.ipv6||'Unavailable'}`,`ISP: ${data.network.isp||'Unavailable'}`,`Organization: ${data.network.organization||'Unavailable'}`,`ASN: ${data.network.asn||'Unavailable'}`,`Location: ${[data.location.city,data.location.region,data.location.country].filter(Boolean).join(', ')||'Unavailable'}`,`Timezone: ${data.location.timezone||'Unavailable'}`,`Coordinates: ${data.location.latitude??'—'}, ${data.location.longitude??'—'}`,`Source: ${data.source}`,`Map: ${$('#map-open').href||'Unavailable'}`,`IP location is approximate.`].join('\n'),'netforge-ip-check.txt','text/plain')}
const nfOldBind=bind;
bind=function(){nfOldBind();$('#run-all')?.addEventListener('click',nfRunAll);$('#copy-ip')?.addEventListener('click',()=>$('#myip')?.textContent&&navigator.clipboard?.writeText($('#myip').textContent));$('#export-all-json')?.addEventListener('click',()=>nfExport('json'));$('#export-all-txt')?.addEventListener('click',()=>nfExport('txt'));$('#export-all-pdf')?.addEventListener('click',()=>nfExport('pdf'))};
const nfOldRender=render;
render=function(){let h=decodeURIComponent(location.hash.slice(1)||'home');if(nfMore.some(n=>slug(n)===h)){$('#app').innerHTML=toolPage(h);bind()}else nfOldRender()};
window.addEventListener('hashchange',render);render();

async function nfFetchJson(url){const response=await fetch(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});if(!response.ok)throw Error(`Service HTTP ${response.status}`);return response.json()}
async function nfRunAllDetailed(){const button=$('#run-all'),error=$('#all-error'),input=$('#target-ip');if(button){button.disabled=true;button.textContent='Checking…'}if(error)error.textContent='';const target=input?.value.trim()||'';const records={checkedAt:new Date().toISOString(),requestedAddress:target||'Own public address'};try{let v4=null,v6=null,main=target,details=null,source='ipwho.is';if(target){if(target.includes(':')){nfV6(target);v6=target}else{ip4(target);v4=target}}else{const [r4,r6]=await Promise.allSettled([nfFetchJson('https://api.ipify.org?format=json'),nfFetchJson('https://api6.ipify.org?format=json')]);v4=r4.status==='fulfilled'?r4.value.ip:null;v6=r6.status==='fulfilled'?r6.value.ip:null;main=v4||v6;if(!main){details=await nfFetchJson('https://ipwho.is/');if(details.success===false)throw Error(details.message||'Could not detect your public IP.');main=details.ip;source='ipwho.is fallback';if(String(main).includes(':'))v6=main;else v4=main}}if(!details){try{details=await nfFetchJson(`https://ipwho.is/${encodeURIComponent(main)}`);if(details.success===false)throw Error(details.message||'Lookup unavailable')}catch{details=await nfFetchJson(`https://ipapi.co/${encodeURIComponent(main)}/json/`);if(details.error)throw Error(details.reason||'IP lookup services unavailable');source='ipapi.co fallback'}}const c=details.connection||{},z=details.timezone||{};records.checkedAddress=main;records.ipv4=v4;records.ipv6=v6;records.source=source;records.ipInfo=details;records.network={isp:c.isp||details.org||details.org_name||null,organization:c.org||details.org||null,asn:c.asn||details.asn||null,providerDomain:c.domain||null};records.location={continent:details.continent||null,country:details.country||details.country_name||null,countryCode:details.country_code||null,region:details.region||details.region_name||null,regionCode:details.region_code||null,city:details.city||null,postalCode:details.postal||null,latitude:details.latitude??null,longitude:details.longitude??null,timezone:z.id||details.timezone||null,utcOffset:z.utc||null};$('#myip').textContent=main;$('#ip-sub').textContent=`${main.includes(':')?'IPv6':'IPv4'} · ${target?'lookup target':'your public connection'} · ${new Date().toLocaleTimeString((window.nfLocale ? window.nfLocale() : undefined))}`;$('#all-v4').textContent=v4||'Unavailable';$('#all-v6').textContent=v6||'Unavailable';$('#isp').textContent=records.network.isp||records.network.organization||'Unavailable';$('#asn').textContent=records.network.asn?(String(records.network.asn).startsWith('AS')?records.network.asn:'AS'+records.network.asn):'Unavailable';$('#loc').textContent=[records.location.city,records.location.region,records.location.country].filter(Boolean).join(', ')||'Unavailable';$('#tz').textContent=records.location.timezone||'Unavailable';$('#ver').textContent=v4&&v6?'IPv4 + IPv6':main.includes(':')?'IPv6':'IPv4';$('#all-source').textContent=source;$('#info-country').textContent=[records.location.country,records.location.countryCode].filter(Boolean).join(' · ')||'Unavailable';$('#info-region').textContent=[records.location.region,records.location.postalCode].filter(Boolean).join(' · ')||'Unavailable';$('#info-continent').textContent=records.location.continent||'Unavailable';$('#info-domain').textContent=records.network.providerDomain||'Unavailable';$('#info-coordinates').textContent=records.location.latitude==null?'Unavailable':`${records.location.latitude}, ${records.location.longitude}`;$('#info-offset').textContent=records.location.utcOffset||'Unavailable';window.nfAllResults=records;nfMap(records.location);$('#all-results').classList.add('has-results');if(input&&!target)input.value=main}catch(e){if(error)error.textContent=e.message||'IP lookup failed.';$('#myip').textContent='Lookup failed';window.nfAllResults=null}finally{if(button){button.disabled=false;button.innerHTML='Run check again <span>↻</span>'}}}
nfRunAll=nfRunAllDetailed;
const nfRunBeforeExtras=nfRunAll;nfRunAll=function(){const pending=nfRunBeforeExtras();if(pending?.then)pending.then(async()=>{let data=window.nfAllResults;if(!data)return;const ip=data.checkedAddress;try{let reverse;if(ip.includes(':')){let hex=nfV6(ip).toString(16).padStart(32,'0');reverse=hex.split('').reverse().join('.')+'.ip6.arpa'}else reverse=ip.split('.').reverse().join('.')+'.in-addr.arpa';let r=await nfFetchJson(`https://dns.google/resolve?name=${encodeURIComponent(reverse)}&type=PTR`);data.reverseDns=(r.Answer||[]).map(x=>x.data);$('#info-ptr').textContent=data.reverseDns.join(', ')||'No PTR record'}catch{data.reverseDns=[];$('#info-ptr').textContent='PTR lookup unavailable'}try{let p=await fetch('/api/ping',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ip})});if(!p.ok)throw Error();data.ping=await p.json();$('#info-ping').textContent=data.ping.reachable?`${data.ping.latency_ms} ms · reachable`:'No reply'}catch{data.ping={available:false,message:'Run through the local Python server for ICMP ping'};$('#info-ping').textContent='Local Python server required'}});return pending};


const nfBindWithHomeSearch=bind;bind=function(){nfBindWithHomeSearch();$('#home-tool-search')?.addEventListener('keydown',e=>{if(e.key==='Enter'){let q=e.target.value.trim();if(q)location.hash='tools?q='+encodeURIComponent(q)}})};

document.getElementById('mobile-menu')?.addEventListener('click',()=>{
  if(window.innerWidth<=900){document.getElementById('sidebar')?.classList.toggle('open')}
  else{document.body.classList.toggle('sidebar-collapsed')}
});

const nfToolBeforeQr=toolPage;toolPage=function(id){
  if(id!=='qr-code-generator')return nfToolBeforeQr(id);
  active=id;nav('tools');
  setTimeout(()=>{
    const mode=$('#qr-mode'),uBox=$('#qr-url-box'),wBox=$('#qr-wifi-box');
    mode?.addEventListener('change',()=>{
      const isWifi=mode.value==='wifi';
      if(uBox)uBox.style.display=isWifi?'none':'block';
      if(wBox)wBox.style.display=isWifi?'block':'none';
    });
  },0);
  return `<div class="eyebrow">WEB & SECURITY / TOOL</div><h1 class="page-title">QR Code Generator</h1><p class="page-desc">Generate a scannable QR code for a Website URL or Wi-Fi network (SSID &amp; Password).</p><div class="tool-layout"><section class="panel tool-box"><h3>Input</h3><label class="form-label">QR Type</label><select id="qr-mode" class="form-control"><option value="url">Website URL</option><option value="wifi">Wi-Fi (SSID + Password)</option></select><div id="qr-url-box"><label class="form-label">Website URL</label><input id="i1" class="form-control" value="https://example.com" placeholder="https://example.com"></div><div id="qr-wifi-box" style="display:none"><label class="form-label">Wi-Fi SSID (Network Name)</label><input id="qr-ssid" class="form-control" placeholder="MyWiFiNetwork"><label class="form-label">Wi-Fi Password</label><input id="qr-pass" type="text" class="form-control" placeholder="Password123"></div><div class="button-row"><button class="btn" id="run">Run tool →</button><button class="btn secondary" id="clear">Clear</button></div></section><section class="panel tool-box"><div class="panel-head" style="padding:0 0 12px;border:0"><span>RESULT</span><span id="state">READY</span></div><div class="result-box" id="result"><div class="result-empty">Results appear here.</div></div><div class="result-actions"><button class="copy-btn" id="copy">COPY</button><button class="copy-btn" id="txt">SAVE TXT</button><button class="copy-btn" id="json">SAVE JSON</button><button class="copy-btn" id="pdf">SAVE PDF</button></div></section></div>`;
};
const nfExecBeforeQr=execTool;execTool=async function(){
  if(active==='qr-code-generator'){
    const mode=$('#qr-mode')?.value||'url';
    let payload='';
    if(mode==='wifi'){
      const ssid=$('#qr-ssid')?.value.trim()||'',pass=$('#qr-pass')?.value||'';
      if(!ssid){$('#result').innerHTML='<pre class="result-text result-error">Enter a Wi-Fi SSID.</pre>';$('#state').textContent='ERROR';return}
      payload=`WIFI:T:WPA;S:${ssid};P:${pass};;`;
    }else{
      payload=$('#i1')?.value.trim()||'';
      if(!payload){$('#result').innerHTML='<pre class="result-text result-error">Enter a Website URL.</pre>';$('#state').textContent='ERROR';return}
    }
    const qrUrl=`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(payload)}`;
    window.nfLastResult={mode,payload,qrImageUrl:qrUrl};
    $('#result').innerHTML=`<div class="nf-res-hero"><div><span class="nf-res-label">QR CODE GENERATOR (${mode.toUpperCase()})</span><strong class="nf-res-main">${esc(payload)}</strong></div><span class="nf-res-badge ok">COMPLETE</span></div><div style="text-align:center;padding:12px"><img src="${qrUrl}" alt="QR Code" style="background:#fff;padding:10px;border-radius:8px;max-width:220px"><div style="margin-top:10px"><a class="download" href="${qrUrl}" target="_blank" rel="noopener">OPEN / DOWNLOAD PNG</a></div></div>`;
    $('#state').textContent='COMPLETE';
    return;
  }
  return nfExecBeforeQr();
};

/* ------------------------------------------------------------------ mobile */

/* Narrow screens: the sidebar becomes a drawer. app2.js still owns the toggle, this
   layer only keeps the backdrop, body scroll lock and aria state in sync, and closes
   the drawer after navigating, on Escape and on a backdrop tap. */
(function () {
  const sidebar = document.getElementById('sidebar');
  const toggle = document.getElementById('mobile-menu');
  if (!sidebar || !toggle) return;

  const backdrop = document.createElement('div');
  backdrop.className = 'nf-nav-backdrop';
  backdrop.setAttribute('aria-hidden', 'true');
  document.body.appendChild(backdrop);

  const isOpen = () => sidebar.classList.contains('open');
  let button = toggle;
  function sync() {
    const open = isOpen();
    document.body.classList.toggle('nf-nav-open', open);
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function close() {
    if (isOpen()) sidebar.classList.remove('open');
    sync();
  }

  /* The button had two independent toggle handlers (app2.js onclick and an
     addEventListener in this file), so one tap toggled twice and the drawer never
     stayed open. Replacing the node drops both and leaves exactly one handler that
     keeps the original desktop behaviour (body.sidebar-collapsed). */
  button = toggle.cloneNode(true);
  toggle.replaceWith(button);
  button.setAttribute('aria-controls', 'sidebar');
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => {
    if (window.innerWidth <= 900) {
      sidebar.classList.toggle('open');
      sync();
    } else {
      document.body.classList.toggle('sidebar-collapsed');
    }
  });

  backdrop.addEventListener('click', close);
  sidebar.addEventListener('click', (event) => { if (event.target.closest('a[href^="#"]')) close(); });
  window.addEventListener('hashchange', sync);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && isOpen()) { close(); button.focus(); } });
  window.addEventListener('resize', () => { if (window.innerWidth > 760 && isOpen()) close(); });

  /* Below 430px the topbar field is collapsed to an icon; tapping it opens the
     directory and focuses its full-width search box. */
  const search = document.querySelector('.global-search');
  if (search) {
    search.setAttribute('role', 'button');
    search.setAttribute('aria-label', 'Search tools');
    search.addEventListener('click', () => {
      if (window.innerWidth > 430) return;
      if (location.hash === '#tools') {
        document.querySelector('#app .search-field')?.focus();
      } else {
        location.hash = '#tools';
        setTimeout(() => document.querySelector('#app .search-field')?.focus(), 260);
      }
    });
  }
})();

/* Wide result tables get their own horizontal scroller instead of pushing the page
   sideways. Runs for every render because the app replaces #app.innerHTML constantly. */
(function () {
  const app = document.getElementById('app');
  if (!app) return;

  function wrapTables(root) {
    root.querySelectorAll('table').forEach((table) => {
      if (table.dataset.nfWrapped === '1') return;
      if (table.closest('.nf-tbl-wrap, .nf-preview, pre')) return;
      const parent = table.parentElement;
      if (!parent) return;
      const wrap = document.createElement('div');
      wrap.className = 'nf-tbl-wrap nf-tbl-auto';
      parent.insertBefore(wrap, table);
      wrap.appendChild(table);
      table.dataset.nfWrapped = '1';
    });
  }

  wrapTables(app);
  new MutationObserver(() => wrapTables(app)).observe(app, { childList: true, subtree: true });
})();
