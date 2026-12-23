'use strict';

const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[ch]));
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
const REMEMBER_KEY = 'stzb.remember.v1';

const CSS = `
*{box-sizing:border-box}
html{color-scheme:dark;-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background:#080f13;color:#f5e8cf;font:15px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
[hidden]{display:none!important}
.auth-layout{position:relative;min-height:100vh;min-height:100dvh;display:grid;grid-template-columns:minmax(0,1.5fr) minmax(360px,.8fr);overflow:hidden}
.scene{position:relative;min-height:100%;overflow:hidden;background:#102329;isolation:isolate}
.scene-image{position:absolute;inset:-2%;background:url('/sdk-art/palace.jpg') 78% center/cover no-repeat;animation:pan 28s ease-in-out infinite alternate;z-index:-3}
.scene:after{content:"";position:absolute;inset:0;z-index:-2;background:linear-gradient(90deg,rgba(5,16,20,.25),transparent 45%,#0b1318 100%),linear-gradient(0deg,#0b151b 0%,transparent 42%,rgba(6,14,17,.18) 100%)}
.scene:before{content:"";position:absolute;inset:0;z-index:-1;background:linear-gradient(115deg,transparent 48%,rgba(255,208,128,.08) 50%,transparent 53%);background-size:260% 100%;animation:light 14s ease-in-out infinite}
.scene-brand{position:absolute;top:clamp(25px,5vw,76px);left:clamp(25px,5vw,76px);display:flex;align-items:center;gap:13px;letter-spacing:.15em;color:#f4d69c}
.brand-mark{width:42px;height:42px;border:1px solid #c99550;display:grid;place-items:center;transform:rotate(45deg);background:#29180e9c;box-shadow:0 0 22px #e1a24e55}
.brand-mark span{transform:rotate(-45deg);font:700 25px/1 "Kaiti SC","KaiTi",serif}
.scene-brand small{display:block;color:#d5bd94;font-size:10px;letter-spacing:.22em;margin-top:2px}
.scene-copy{position:absolute;left:clamp(25px,5vw,76px);bottom:clamp(32px,7vh,90px);right:10%;text-shadow:0 2px 18px #000}
.scene-copy .eyebrow{font-size:11px;letter-spacing:.35em;color:#e3bc7b;display:flex;align-items:center;gap:12px}
.eyebrow:before{content:"";width:35px;height:1px;background:#d5a25e}
.scene-copy h1{font:700 clamp(38px,5.4vw,88px)/1.25 "Kaiti SC","STKaiti","KaiTi","Songti SC",serif;letter-spacing:.16em;margin:12px 0;color:#ffe5b0}
.scene-copy p{margin:0;color:#e0ceb1;font-size:clamp(13px,1.2vw,18px);letter-spacing:.16em}
.particles{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.particles i{position:absolute;bottom:-12px;left:var(--x);width:var(--s);height:var(--s);border-radius:50%;background:#ffdd9b;box-shadow:0 0 12px 2px #ef9c43;opacity:0;animation:rise var(--d) linear var(--delay) infinite}
@keyframes pan{from{transform:scale(1)}to{transform:scale(1.055) translate(-.5%,.4%)}}
@keyframes light{0%,30%{background-position:110% 0;opacity:0}45%{opacity:1}70%,100%{background-position:-30% 0;opacity:0}}
@keyframes rise{0%{transform:translate(0,0);opacity:0}12%{opacity:.8}75%{opacity:.4}100%{transform:translate(38px,-105vh);opacity:0}}
.panel{position:relative;display:flex;align-items:center;justify-content:center;padding:36px clamp(24px,4vw,72px);background:radial-gradient(ellipse at 100% 5%,#26302c 0%,transparent 48%),linear-gradient(150deg,#101b20,#0b1218 75%);border-left:1px solid #a57c414d}
.panel:before{content:"";position:absolute;left:0;top:12%;height:36%;width:1px;background:linear-gradient(transparent,#efc37a,transparent);box-shadow:0 0 12px #e4a34d}
.panel-inner{width:100%;max-width:390px;animation:enter .55s ease both}
@keyframes enter{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
.kicker{display:flex;align-items:center;gap:9px;color:#d5aa68;font-size:11px;letter-spacing:.24em}
.kicker:before{content:"";width:22px;height:1px;background:#d5aa68}
h2{font:600 clamp(28px,3vw,43px)/1.25 "Kaiti SC","STKaiti","KaiTi","Songti SC",serif;letter-spacing:.1em;color:#fce8c0;margin:12px 0 8px}
.subtitle{font-size:14px;color:#aeb8b7;margin:0 0 28px}
.field{display:block;margin:16px 0;color:#d7c7aa;font-size:13px;letter-spacing:.06em}
.field span{display:block;margin:0 0 7px}
input:not([type=checkbox]){font:16px/1.3 inherit}
.field input{display:block;width:100%;height:50px;border:1px solid #a28b615c;border-radius:7px;background:#071116b8;color:#fff0d6;padding:0 14px;font-family:inherit;font-size:16px;outline:none;transition:border-color .2s,box-shadow .2s}
.field input::placeholder{color:#82908f;font-size:14px}
.field input:focus{border-color:#e3b66d;box-shadow:0 0 0 3px #e3b66d20}
.password{position:relative}
.password input{padding-right:64px}
button,a{font:inherit}
.reveal{position:absolute;right:8px;top:7px;height:36px;border:0;background:transparent;color:#c7ad83;cursor:pointer;font-size:12px}
.remember{display:flex;align-items:center;gap:8px;color:#b9bfb9;font-size:13px;margin:18px 0}
input[type=checkbox]{accent-color:#c99b52;width:16px;height:16px}
.submit{width:100%;height:50px;border:1px solid #f2d596;border-radius:7px;background:linear-gradient(115deg,#eac783,#c6954f 55%,#e8c585);color:#24180d;font-weight:700;letter-spacing:.16em;cursor:pointer;position:relative;overflow:hidden;box-shadow:0 7px 22px #b67b302e;transition:filter .2s,transform .2s}
.submit:hover{filter:brightness(1.1);transform:translateY(-1px)}
.submit:after{content:"";position:absolute;inset:-30% auto -30% -55%;width:32%;transform:skewX(-22deg);background:linear-gradient(90deg,transparent,#fff8,transparent);animation:shine 5s ease-in-out infinite;pointer-events:none}
@keyframes shine{0%,55%{left:-55%}80%,100%{left:140%}}
.links{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:19px;font-size:14px}
.settlement-link{display:block;text-align:center;border:1px solid #c99b526b;border-radius:7px;padding:10px 14px;margin-top:16px;background:#c99b5210;letter-spacing:.08em}
a,.link{color:#e4bd7d;text-decoration:none}
a:hover,.link:hover{text-decoration:underline}
.link{background:none;border:0;padding:0;cursor:pointer}
.error{color:#ffc3b3;background:#672c264d;border:1px solid #aa604d;border-radius:6px;padding:10px 12px;margin:12px 0;font-size:13px}
.foot{border-top:1px solid #c49a5833;margin-top:28px;padding-top:14px;color:#83918f;font-size:11px;letter-spacing:.08em;overflow-wrap:anywhere}
.saved-name{font-size:20px;color:#efd4a2;overflow-wrap:anywhere;margin:12px 0}
@media(min-width:1100px){.scene-image{background-position:75% center}}
@media(max-width:760px){
 .auth-layout{display:flex;flex-direction:column;overflow:visible}
 .scene{height:clamp(190px,34vh,300px);min-height:0;flex-shrink:0}
 .scene-image{background-position:77% 43%}
 .scene:after{background:linear-gradient(0deg,#0b151b,transparent 55%)}
 .scene-brand{top:14px;left:22px;font-size:12px;gap:10px}
 .brand-mark{width:27px;height:27px}.brand-mark span{font-size:17px}
 .scene-brand small{font-size:8px}
 .scene-copy{left:22px;bottom:12px;right:12px}
 .scene-copy h1{font-size:30px;margin:4px 0;letter-spacing:.12em}
 .scene-copy .eyebrow,.scene-copy p{display:none}
 .panel{border:0;padding:20px 22px 28px;flex:1;align-items:flex-start}
 .panel:before{display:none}
 .subtitle{margin-bottom:18px}
 .field{margin:12px 0}
}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`;

function shell(title, content) {
  const sparks = Array.from({length:18}, (_,i) => `<i style="--x:${(i*37+7)%100}%;--s:${2+i%3}px;--d:${12+i%7}s;--delay:-${i*1.7}s"></i>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0b151b"><title>${escapeHtml(title)}</title><style>${CSS}</style></head>
<body><main class="auth-layout"><section class="scene" aria-label="率土之滨">
<div class="scene-image"></div><div class="particles" aria-hidden="true">${sparks}</div>
<div class="scene-brand"><div class="brand-mark"><span>率</span></div><div>率土之滨<small>UNISDK · G10</small></div></div>
<div class="scene-copy"><div class="eyebrow">THE LAND OF EMPIRES</div><h1>山河万里</h1><p>率土之滨，莫非王臣</p></div>
</section><section class="panel"><div class="panel-inner">${content}</div></section></main></body></html>`;
}

function loginPage({deviceId='',error='',username='',rememberedUser='',remember=true,switchAccount=false,clearRemember=false}={}) {
  const d=escapeHtml(deviceId);
  const savedForm = (name, hidden, bound) => `<div id="stored-login" ${hidden?'hidden':''}>
    <div class="saved-name" id="stored-username">${escapeHtml(name)}</div>
    <form method="post" action="/api/auth/remembered"><input type="hidden" name="device_id" value="${d}"><input type="hidden" name="remember_token" class="stored-token"><button class="submit" type="submit">使用此账号登录</button></form>
    <div class="links"><a href="/api/auth/login?device_id=${encodeURIComponent(deviceId)}&amp;switch=1">切换账号</a>
    <form class="forget-form" method="post" action="/api/auth/forget"><input type="hidden" name="device_id" value="${d}"><input type="hidden" name="remember_token" class="stored-token"><button class="link" type="submit">清除记住的账号</button></form></div></div>`;
  const content = `<div class="kicker">通行证</div><h2>${rememberedUser?'欢迎回来':'账号登录'}</h2>
<p class="subtitle">${rememberedUser?'使用已记住的账号进入游戏':'登录账号，进入率土世界'}</p>
${rememberedUser ? savedForm(rememberedUser,false,true) : `
${savedForm('',true,true)}
<div id="manual-login"><form method="post" action="/api/auth/login">
<input type="hidden" name="device_id" value="${d}"><input type="hidden" name="previous_remember_token" class="stored-token">
<label class="field"><span>账号</span><input name="username" value="${escapeHtml(username)}" placeholder="请输入手机号" autocomplete="username" required></label>
<label class="field"><span>密码</span><div class="password"><input id="pwd" name="password" type="password" placeholder="请输入密码" autocomplete="current-password" required><button class="reveal" type="button" id="reveal" aria-label="显示密码">显示</button></div></label>
<label class="remember"><input type="checkbox" name="remember" value="1" ${remember?'checked':''}>记住登录 · 此设备 30 天</label>
${error?`<div class="error" role="alert">${escapeHtml(error)}</div>`:''}
<button class="submit" type="submit">登 录</button></form>
<div class="links"><a href="/api/auth/register?device_id=${encodeURIComponent(deviceId)}">注册账号 →</a></div></div>`}
<a class="settlement-link" href="/season-settlement">赛季结算查询 →</a>
<div class="foot">设备 · ${d || '未提供'}</div>
<script>
(function(){
 var key=${json(REMEMBER_KEY)},saved=null;
 try { ${clearRemember?'localStorage.removeItem(key);':'saved=JSON.parse(localStorage.getItem(key)||"null");'} } catch(e){}
 var token=saved && typeof saved.token==='string' && /^[a-f0-9]{64}$/.test(saved.token)?saved.token:'';
 document.querySelectorAll('.stored-token').forEach(function(el){el.value=token});
 var fallback=document.getElementById('stored-login'),manual=document.getElementById('manual-login');
 if(fallback && manual && token && typeof saved.username==='string' && !${!!error} && !${!!switchAccount}){
   document.getElementById('stored-username').textContent=saved.username;
   fallback.hidden=false;manual.hidden=true;
 }
 document.querySelectorAll('.forget-form').forEach(function(f){f.addEventListener('submit',function(){try{localStorage.removeItem(key)}catch(e){}})});
 var btn=document.getElementById('reveal'),pwd=document.getElementById('pwd');
 if(btn&&pwd)btn.onclick=function(){var show=pwd.type==='password';pwd.type=show?'text':'password';btn.textContent=show?'隐藏':'显示';btn.setAttribute('aria-label',show?'隐藏密码':'显示密码')};
})();
</script>`;
  return shell('账号登录',content);
}

function registerPage({deviceId='',error='',username=''}={}) {
  return shell('注册账号',`<div class="kicker">通行证</div><h2>注册账号</h2><p class="subtitle">创建账号，开启率土征程</p>
<form method="post" action="/api/auth/register">
<input type="hidden" name="device_id" value="${escapeHtml(deviceId)}">
<label class="field"><span>手机号</span><input name="username" value="${escapeHtml(username)}" placeholder="6–20 位数字" inputmode="numeric" pattern="[0-9]{6,20}" autocomplete="username" required></label>
<label class="field"><span>设置密码</span><input name="password" type="password" minlength="6" placeholder="至少 6 位" autocomplete="new-password" required></label>
<label class="field"><span>邀请码 · 必填</span><input name="invite_code" placeholder="请输入管理员提供的邀请码" autocomplete="off" maxlength="128" required></label>
${error?`<div class="error" role="alert">${escapeHtml(error)}</div>`:''}
<button class="submit" type="submit">注 册</button></form>
<div class="links"><a href="/api/auth/login?device_id=${encodeURIComponent(deviceId)}">← 返回登录</a></div>`);
}
module.exports = {loginPage,registerPage};
