'use strict';
/**
 * H5 页面：⑤ 登录页、⑥ 登录过渡页、⑯ 商城页
 * 文档里这些页面只有文字描述（账号登录 / 正在登录 / 玩家中心），这里按描述还原成可用的页面。
 */

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const scriptJson = value => JSON.stringify(value).replace(/</g, '\\u003c');
const REMEMBER_STORAGE = 'stzb.remember.v1';

const BASE_CSS = `
  *{box-sizing:border-box;margin:0;padding:0}
  body{min-height:100vh;display:flex;align-items:center;justify-content:center;
    font:15px/1.6 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
    background:#f2f4f7;color:#1c2430;padding:24px}
  .card{width:100%;max-width:400px;background:#fff;border-radius:16px;padding:32px 28px;
    box-shadow:0 8px 40px rgba(16,24,40,.08);border:1px solid #e8ecf1}
  .brand{display:flex;align-items:center;gap:10px;margin-bottom:22px}
  .logo{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,#c8322b,#e2634f);
    display:grid;place-items:center;color:#fff;font-weight:700;font-size:17px}
  .brand h1{font-size:17px;font-weight:600;letter-spacing:.3px}
  .brand p{font-size:12px;color:#8b96a5;margin-top:1px}
  label{display:block;font-size:13px;color:#5b6675;margin:14px 0 6px}
  input{width:100%;height:44px;padding:0 13px;border:1px solid #dfe4ea;border-radius:9px;
    font-size:15px;background:#fbfcfd;transition:.15s;outline:none}
  input:focus{border-color:#c8322b;background:#fff;box-shadow:0 0 0 3px rgba(200,50,43,.1)}
  button{width:100%;height:44px;margin-top:22px;border:0;border-radius:9px;cursor:pointer;
    background:linear-gradient(135deg,#c8322b,#dd5342);color:#fff;font-size:15px;font-weight:600;
    letter-spacing:1px;transition:.15s}
  button:hover{filter:brightness(1.06)}
  button:active{transform:translateY(1px)}
  .aux{display:flex;justify-content:space-between;margin-top:16px;font-size:13px}
  .aux a{color:#c8322b;text-decoration:none}
  .aux span{color:#8b96a5}
  .remember-option{display:flex;align-items:center;gap:8px;margin-top:14px;cursor:pointer}
  .remember-option input{width:16px;height:16px;accent-color:#c8322b}
  button.text-button{width:auto;height:auto;margin:0;padding:0;background:none;color:#c8322b;font-size:13px;font-weight:400;letter-spacing:0}
  .err{margin-top:14px;padding:9px 12px;border-radius:8px;background:#fdeceb;color:#b3261e;font-size:13px}
  .hint{margin-top:18px;padding:11px 13px;border-radius:9px;background:#f5f7fa;border:1px dashed #dde3ea;
    font-size:12px;color:#7a8494;line-height:1.7}
  .hint b{color:#4a5563}
  .hint code{font-family:ui-monospace,Menlo,monospace;background:#fff;padding:1px 5px;border-radius:4px;
    border:1px solid #e6eaf0;color:#c8322b}
  .spin{width:34px;height:34px;border:3px solid #e8ecf1;border-top-color:#c8322b;border-radius:50%;
    animation:sp .8s linear infinite;margin:0 auto 18px}
  @keyframes sp{to{transform:rotate(360deg)}}
  .center{text-align:center}
  .center h2{font-size:16px;font-weight:600;margin-bottom:6px}
  .center p{font-size:13px;color:#8b96a5}
  .dev{margin-top:20px;border-top:1px solid #eef1f5;padding-top:14px}
  .dev h3{font-size:12px;color:#98a2b0;font-weight:600;letter-spacing:.5px;margin-bottom:8px}
  .kv{font-family:ui-monospace,Menlo,monospace;font-size:11px;color:#5b6675;word-break:break-all;
    background:#f7f9fb;padding:8px 10px;border-radius:7px;margin-bottom:6px;line-height:1.5}
  .kv b{color:#1c2430}
  .mini{width:100%;height:34px;font-size:12px;margin-top:8px;background:#1c2430}
  pre.out{margin-top:8px;font-family:ui-monospace,Menlo,monospace;font-size:10px;background:#1c2430;
    color:#a8e6a1;padding:10px;border-radius:7px;max-height:180px;overflow:auto;white-space:pre-wrap;
    word-break:break-all;display:none}
  .goods{display:grid;gap:10px;margin-top:6px}
  .good{display:flex;justify-content:space-between;align-items:center;padding:13px 15px;
    border:1px solid #e8ecf1;border-radius:10px;background:#fff}
  .good b{font-size:14px;font-weight:600}
  .good small{display:block;color:#98a2b0;font-size:11px;margin-top:2px}
  .price{color:#c8322b;font-weight:700;font-size:15px}
  .ok-wrap{text-align:center;margin-bottom:18px}
  .ok-badge{width:46px;height:46px;border-radius:50%;margin:0 auto 12px;
    background:#e8f6ef;color:#0f8a54;display:grid;place-items:center;
    font-size:22px;font-weight:700;border:1px solid #cbe9da}
  .ok-wrap h2{font-size:17px;font-weight:600;margin-bottom:5px}
  .ok-wrap p{font-size:12.5px;color:#8b96a5}
  .steps{list-style:none;margin:0 0 16px;padding:0;border-top:1px solid #eef1f5}
  .steps li{display:flex;align-items:center;gap:9px;padding:9px 2px;
    border-bottom:1px solid #eef1f5;font-size:12.5px;color:#5b6675}
  .steps li i{width:17px;height:17px;border-radius:50%;background:#f0f3f7;color:#98a2b0;
    display:grid;place-items:center;font-size:10px;font-style:normal;flex-shrink:0}
  .steps li span{flex:1}
  .steps li em{font-style:normal;font-size:11px;color:#98a2b0}
  .steps li.done{color:#1c2430}
  .steps li.done i{background:#e8f6ef;color:#0f8a54}
  .steps li.done em{color:#0f8a54}
  .steps li.fail i{background:#fdeceb;color:#c8322b}
  .steps li.fail em{color:#c8322b}
  .token-box{background:#f7f9fb;border:1px solid #eef1f5;border-radius:9px;padding:4px 11px;margin-bottom:14px}
  .token-row{display:flex;gap:10px;padding:6px 0;font-size:11.5px;border-bottom:1px dashed #e8ecf1}
  .token-row:last-child{border-bottom:0}
  .token-row span{color:#98a2b0;width:70px;flex-shrink:0}
  .token-row b{color:#1c2430;font-weight:500;word-break:break-all;font-family:ui-monospace,Menlo,monospace;font-size:10.5px}
  .btn-row{display:flex;gap:8px}
  .btn-row .mini{flex:1}
  .mini.ghost{background:#fff;color:#5b6675;border:1px solid #dfe4ea}
  a.mini{display:flex;align-items:center;justify-content:center;text-decoration:none;
    background:#1c2430;color:#fff;font-weight:600;letter-spacing:.5px}
`;

function shell(title, body, extraHead = '', css = BASE_CSS, bodyClass = '') {
  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0b0c0e">
<title>${esc(title)}</title>${extraHead}
<style>${css}</style></head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>${body}</body></html>`;
}

const SDK_CSS = `
:root{
    --gold:#d9b25f;--gold-hi:#f6e3a8;--gold-lo:#9a7532;--crimson:#a8271f;--crimson-hi:#d84a3a;
    --text:#f4ecd8;--text-2:#b8ad93;--text-3:#827a69;
  }
  *{box-sizing:border-box;margin:0;padding:0}
  [hidden]{display:none !important}
  html{-webkit-text-size-adjust:100%}
  body.sdk{
    position:relative;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;
    padding:34px 18px 30px;overflow-x:hidden;background:#08090b;color:var(--text);
    font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;
    -webkit-tap-highlight-color:transparent;letter-spacing:.02em;
  }
  .sdk-bg{position:fixed;inset:0;z-index:0;overflow:hidden;pointer-events:none;
    background:radial-gradient(125% 75% at 50% -8%,#2a2219 0%,#14120f 40%,#08090b 78%),#08090b;}
  .sdk-bg::before{content:"";position:absolute;inset:0;
    background-image:linear-gradient(rgba(217,178,95,.055) 1px,transparent 1px),linear-gradient(90deg,rgba(217,178,95,.045) 1px,transparent 1px);
    background-size:54px 54px;opacity:.75;
    -webkit-mask-image:radial-gradient(82% 62% at 50% 38%,#000 0%,transparent 78%);
    mask-image:radial-gradient(82% 62% at 50% 38%,#000 0%,transparent 78%);}
  .sdk-bg::after{content:"";position:absolute;inset:0;
    background:radial-gradient(120% 105% at 50% 50%,transparent 52%,rgba(0,0,0,.7) 100%);}
  .bg-glow{position:absolute;border-radius:50%;filter:blur(72px);opacity:.6}
  .bg-glow.g1{width:560px;height:560px;left:50%;top:-300px;margin-left:-280px;
    background:radial-gradient(circle,rgba(226,178,90,.36),transparent 65%)}
  .bg-glow.g2{width:460px;height:460px;right:-190px;bottom:-220px;
    background:radial-gradient(circle,rgba(170,40,32,.45),transparent 65%)}
  .bg-glow.g3{width:380px;height:380px;left:-170px;bottom:-160px;
    background:radial-gradient(circle,rgba(60,92,148,.3),transparent 66%)}
  .bg-ring{position:absolute;left:50%;top:50%;border-radius:50%;border:1px solid rgba(217,178,95,.1);
    transform:translate(-50%,-50%)}
  .bg-ring.r1{width:620px;height:620px}
  .bg-ring.r2{width:860px;height:860px;border-style:dashed;border-color:rgba(217,178,95,.075)}
  .bg-ring.r3{width:1140px;height:1140px;border-color:rgba(217,178,95,.05)}
  .ember{position:absolute;bottom:-8px;width:4px;height:4px;border-radius:50%;opacity:0;
    background:radial-gradient(circle,#ffe9b0 0%,rgba(255,196,90,.45) 45%,transparent 72%);
    animation:emberRise linear infinite}
  .ember:nth-of-type(1){left:12%;animation-duration:12s;animation-delay:0s}
  .ember:nth-of-type(2){left:27%;animation-duration:15s;animation-delay:3.5s;width:3px;height:3px}
  .ember:nth-of-type(3){left:48%;animation-duration:13s;animation-delay:6s;width:5px;height:5px}
  .ember:nth-of-type(4){left:68%;animation-duration:16s;animation-delay:1.8s;width:3px;height:3px}
  .ember:nth-of-type(5){left:84%;animation-duration:12.5s;animation-delay:5s}
  .ember:nth-of-type(6){left:92%;animation-duration:17s;animation-delay:8s;width:3px;height:3px}
  @keyframes emberRise{0%{transform:translate3d(0,0,0) scale(.6);opacity:0}
    12%{opacity:.85}70%{opacity:.45}100%{transform:translate3d(28px,-108vh,0) scale(1.15);opacity:0}}
  @keyframes fadeUp{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
  @keyframes spin{to{transform:rotate(360deg)}}

  .sdk-wrap{position:relative;z-index:1;width:100%;max-width:430px;display:flex;flex-direction:column;align-items:center}
  .sdk-hero{text-align:center;margin-bottom:24px;animation:fadeUp .5s ease both}
  .hero-seal{position:relative;width:76px;height:76px;margin:0 auto 14px;border-radius:17px;display:grid;place-items:center;
    background:linear-gradient(155deg,#b02c22 0%,#7d1611 58%,#5a0d0a 100%);
    font:700 42px/1 "STKaiti","Kaiti SC","KaiTi","Songti SC","Noto Serif SC",serif;color:#f9e6b4;
    text-shadow:0 2px 8px rgba(0,0,0,.55);
    box-shadow:0 14px 34px -6px rgba(168,39,31,.55),inset 0 0 0 1px rgba(255,222,165,.4),inset 0 0 20px rgba(0,0,0,.4);}
  .hero-seal::after{content:"";position:absolute;inset:5px;border:1px solid rgba(249,230,180,.42);border-radius:11px;pointer-events:none}
  .hero-title{font:700 31px/1.2 "STKaiti","Kaiti SC","KaiTi","Songti SC","Noto Serif SC",serif;
    letter-spacing:.3em;margin-right:-.3em;text-align:center;
    background:linear-gradient(180deg,#fff5d4 0%,#ecca80 46%,#b58532 100%);
    -webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;
    filter:drop-shadow(0 2px 14px rgba(226,178,90,.28));}
  .hero-sub{display:flex;align-items:center;justify-content:center;gap:10px;margin-top:10px;
    font-size:10.5px;letter-spacing:.36em;color:var(--text-3);text-indent:.36em}
  .hero-sub .line{display:block;width:32px;height:1px;background:linear-gradient(90deg,transparent,var(--gold))}
  .hero-sub .line:last-child{transform:scaleX(-1)}

  .sdk-card{position:relative;width:100%;border-radius:18px;padding:30px 26px 22px;
    background:linear-gradient(180deg,rgba(32,29,25,.93) 0%,rgba(18,18,20,.95) 100%);
    border:1px solid rgba(217,178,95,.24);
    box-shadow:0 34px 64px -22px rgba(0,0,0,.9),0 0 0 1px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,236,190,.08);
    -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
    animation:fadeUp .55s .07s ease both;}
  .sdk-card::before{content:"";position:absolute;left:12%;right:12%;top:-1px;height:1px;pointer-events:none;
    background:linear-gradient(90deg,transparent,rgba(246,227,168,.8),transparent)}
  .corner{position:absolute;width:18px;height:18px;border:1px solid rgba(217,178,95,.55);pointer-events:none}
  .corner.tl{top:8px;left:8px;border-right:0;border-bottom:0;border-top-left-radius:7px}
  .corner.tr{top:8px;right:8px;border-left:0;border-bottom:0;border-top-right-radius:7px}
  .corner.bl{bottom:8px;left:8px;border-right:0;border-top:0;border-bottom-left-radius:7px}
  .corner.br{bottom:8px;right:8px;border-left:0;border-top:0;border-bottom-right-radius:7px}

  .card-head{text-align:center;margin-bottom:22px}
  .card-head h2{font:600 21px/1.4 "STKaiti","Kaiti SC","KaiTi","Songti SC","Noto Serif SC",serif;
    letter-spacing:.22em;margin-right:-.22em;color:#f9edd2}
  .card-head p{margin-top:7px;font-size:12px;color:var(--text-3);letter-spacing:.08em}

  .field{margin-top:15px}
  .field label{display:block;font-size:12px;color:var(--text-2);letter-spacing:.14em;margin-bottom:7px}
  .control{position:relative;display:flex;align-items:center}
  .control .ico{position:absolute;left:13px;width:18px;height:18px;display:grid;place-items:center;color:#bb995c;pointer-events:none}
  .control .ico svg{width:18px;height:18px;display:block}
  .control input{width:100%;height:48px;padding:0 14px 0 40px;border-radius:10px;outline:none;
    background:rgba(8,9,11,.62);border:1px solid rgba(217,178,95,.22);color:var(--text);
    font:15px/1 inherit;letter-spacing:.02em;caret-color:var(--gold);
    transition:border-color .18s,box-shadow .18s,background .18s}
  .control.has-eye input{padding-right:46px}
  .control input::placeholder{color:#6d6657;letter-spacing:.04em}
  .control input:focus{border-color:rgba(246,227,168,.78);background:rgba(8,9,11,.86);
    box-shadow:0 0 0 3px rgba(217,178,95,.14),inset 0 0 14px rgba(217,178,95,.06)}
  .control input:-webkit-autofill{-webkit-text-fill-color:var(--text);
    -webkit-box-shadow:0 0 0 1000px #101216 inset;transition:background-color 99999s}
  .eye{position:absolute;right:7px;width:34px;height:34px;border:0;border-radius:8px;background:transparent;
    display:grid;place-items:center;color:#8f836a;cursor:pointer;transition:color .15s}
  .eye:hover{color:var(--gold-hi)}
  .eye svg{width:19px;height:19px;display:block}
  .eye.on{color:var(--gold)}

  .form-row{display:flex;align-items:center;justify-content:space-between;margin-top:16px}
  .remember-option{display:inline-flex;align-items:center;gap:9px;cursor:pointer;user-select:none;
    font-size:12.5px;color:var(--text-2);letter-spacing:.04em}
  .remember-option input{position:relative;-webkit-appearance:none;appearance:none;width:16px;height:16px;flex-shrink:0;
    border-radius:4px;border:1px solid rgba(217,178,95,.45);background:rgba(8,9,11,.6);cursor:pointer;transition:.15s}
  .remember-option input:checked{background:linear-gradient(135deg,#f6e3a8,#c89a45);border-color:#e8c87e}
  .remember-option input:checked::after{content:"";position:absolute;left:4.4px;top:1.4px;width:5px;height:9px;
    border:solid #1b1408;border-width:0 2px 2px 0;transform:rotate(45deg)}
  .remember-option em{font-style:normal;font-size:11px;color:var(--text-3)}

  .err{margin-top:15px;padding:10px 13px;border-radius:9px;display:flex;gap:9px;align-items:flex-start;
    font-size:12.5px;line-height:1.55;color:#ffb9ae;
    background:rgba(168,39,31,.17);border:1px solid rgba(216,74,58,.46);
    box-shadow:inset 0 0 18px rgba(168,39,31,.12)}
  .err::before{content:"!";flex-shrink:0;width:17px;height:17px;margin-top:1px;border-radius:50%;display:grid;place-items:center;
    font:700 11px/1 sans-serif;color:#2a0b08;background:#e07464}

  .btn-gold{position:relative;width:100%;height:50px;margin-top:22px;border:0;border-radius:10px;overflow:hidden;
    display:flex;align-items:center;justify-content:center;cursor:pointer;font:700 16px/1 inherit;
    letter-spacing:.34em;text-indent:.34em;color:#241805;
    background:linear-gradient(180deg,#fceab8 0%,#e6c271 38%,#c7933c 72%,#a9772b 100%);
    box-shadow:0 12px 28px -8px rgba(217,178,95,.55),inset 0 1px 0 rgba(255,255,255,.68),inset 0 -1px 0 rgba(92,56,10,.5);
    transition:transform .12s,filter .15s,box-shadow .15s}
  .btn-gold::after{content:"";position:absolute;top:0;bottom:0;left:-60%;width:38%;pointer-events:none;
    background:linear-gradient(100deg,transparent,rgba(255,255,255,.6),transparent);
    transform:skewX(-20deg);transition:left .55s ease}
  .btn-gold:hover{filter:brightness(1.05)}
  .btn-gold:hover::after{left:122%}
  .btn-gold:active{transform:translateY(1px) scale(.995)}

  .aux{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:18px;font-size:13px}
  .aux a,.link-btn{color:var(--gold);text-decoration:none;background:none;border:0;padding:0;cursor:pointer;
    font:inherit;letter-spacing:.05em;transition:color .15s}
  .aux a:hover,.link-btn:hover{color:var(--gold-hi)}
  .aux span{color:var(--text-3);letter-spacing:.05em}

  .remembered{display:flex;flex-direction:column;align-items:center;text-align:center;padding:4px 0 0}
  .remembered .avatar{width:66px;height:66px;border-radius:50%;display:grid;place-items:center;
    font:700 27px/1 "STKaiti","Songti SC",serif;color:#f9e6b4;
    background:radial-gradient(circle at 30% 24%,#bb3d30,#6e120e 76%);
    border:1px solid rgba(249,230,180,.42);box-shadow:0 10px 26px rgba(0,0,0,.55),inset 0 0 14px rgba(0,0,0,.3)}
  .remembered .who{margin-top:12px}
  .remembered .who small{display:block;font-size:11.5px;letter-spacing:.22em;color:var(--text-3)}
  .remembered .who b{display:block;margin-top:5px;font-size:19px;font-weight:600;letter-spacing:.06em;color:#f9edd2}
  .remembered form{width:100%}
  .remembered .btn-gold{margin-top:20px}
  .remembered .aux{width:100%;justify-content:center;gap:22px;flex-wrap:nowrap}
  .remembered .aux a{white-space:nowrap;flex-shrink:0}
  .remembered .aux form{width:auto;flex-shrink:0}

  .device-chip{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:7px;margin-top:20px;padding-top:15px;
    border-top:1px solid rgba(217,178,95,.13);font-size:11.5px;color:var(--text-3);letter-spacing:.06em}
  .device-chip code{font:10.5px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#cbb789;letter-spacing:.02em;
    padding:2px 8px;border-radius:6px;background:rgba(217,178,95,.08);border:1px solid rgba(217,178,95,.16);word-break:break-all}

  .sdk-foot{margin-top:20px;font-size:11px;letter-spacing:.28em;text-indent:.28em;color:#5f594c;text-align:center}

  /* 过渡页 */
  .center{text-align:center}
  .t-title{font:600 22px/1.4 "STKaiti","Kaiti SC","KaiTi","Songti SC","Noto Serif SC",serif;letter-spacing:.18em;margin-right:-.18em;color:#f9edd2}
  .t-sub{margin-top:7px;font-size:12.5px;color:var(--text-3);letter-spacing:.05em}
  .spin{position:relative;width:56px;height:56px;margin:4px auto 20px;border-radius:50%;
    border:2px solid rgba(217,178,95,.15);border-top-color:var(--gold-hi);border-right-color:var(--gold);
    animation:spin .9s linear infinite;box-shadow:0 0 26px rgba(217,178,95,.22)}
  .spin::after{content:"";position:absolute;inset:9px;border-radius:50%;border:1px dashed rgba(217,178,95,.25)}
  .ok-wrap{text-align:center;margin:2px 0 18px}
  .ok-badge{width:64px;height:64px;margin:0 auto 14px;border-radius:50%;display:grid;place-items:center;
    font:700 28px/1 sans-serif;color:#1a1305;
    background:radial-gradient(circle at 30% 24%,#ffedb8,#c6923b 76%);
    box-shadow:0 12px 30px -6px rgba(217,178,95,.55),inset 0 1px 0 rgba(255,255,255,.72)}
  .steps{list-style:none;margin:0 0 14px;padding:0;border-radius:12px;overflow:hidden;
    border:1px solid rgba(217,178,95,.17);background:rgba(8,9,11,.46)}
  .steps li{display:flex;align-items:center;gap:10px;padding:11px 14px;font-size:12.5px;color:var(--text-2);
    border-bottom:1px solid rgba(217,178,95,.1)}
  .steps li:last-child{border-bottom:0}
  .steps li i{width:20px;height:20px;flex-shrink:0;border-radius:50%;display:grid;place-items:center;font-style:normal;
    font-size:11px;color:var(--text-3);background:rgba(217,178,95,.1);border:1px solid rgba(217,178,95,.2)}
  .steps li span{flex:1;letter-spacing:.03em}
  .steps li em{font-style:normal;font-size:11px;color:var(--text-3)}
  .steps li.done{color:var(--text)}
  .steps li.done i{font-weight:700;color:#1b1408;border-color:transparent;background:linear-gradient(135deg,#f6e3a8,#c89a45)}
  .steps li.done em{color:var(--gold)}
  .steps li.fail i{color:#ffb9ae;border-color:rgba(216,74,58,.5);background:rgba(216,74,58,.24)}
  .steps li.fail em{color:#ff9a8a}
  .token-box{margin-bottom:14px;padding:2px 14px;border-radius:12px;border:1px solid rgba(217,178,95,.17);background:rgba(8,9,11,.46)}
  .token-row{display:flex;align-items:flex-start;gap:12px;padding:9px 0;border-bottom:1px dashed rgba(217,178,95,.13)}
  .token-row:last-child{border-bottom:0}
  .token-row span{width:72px;flex-shrink:0;font-size:11.5px;color:var(--text-3);letter-spacing:.06em}
  .token-row b{flex:1;font:500 10.5px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#ecdcb6;word-break:break-all}
  .btn-row{display:flex;gap:10px}
  .btn-row .mini{flex:1;margin-top:0}
  .mini{display:flex;align-items:center;justify-content:center;width:100%;height:42px;margin-top:12px;border-radius:9px;cursor:pointer;
    font:600 13px/1 inherit;letter-spacing:.1em;text-decoration:none;transition:filter .15s,color .15s,border-color .15s,background .15s;
    color:#1b1408;border:1px solid rgba(217,178,95,.5);background:linear-gradient(180deg,#fbe9b6,#e0b968 46%,#b8853a)}
  .mini:hover{filter:brightness(1.06)}
  .mini.ghost,a.mini{color:var(--text-2);font-weight:500;border-color:rgba(217,178,95,.22);background:rgba(8,9,11,.45)}
  .mini.ghost:hover,a.mini:hover{color:var(--gold-hi);border-color:rgba(246,227,168,.6);filter:none}
  pre.out{margin-top:10px;padding:12px;border-radius:10px;max-height:220px;overflow:auto;white-space:pre-wrap;word-break:break-all;
    background:rgba(0,0,0,.56);border:1px solid rgba(217,178,95,.16);color:#c9e7b2;
    font:10.5px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
  .hint{margin-top:15px;padding:12px 14px;border-radius:10px;font-size:12px;line-height:1.75;color:var(--text-3);
    background:rgba(217,178,95,.055);border:1px dashed rgba(217,178,95,.22)}
  .hint b{color:var(--gold)}
  .hint code{font:11px ui-monospace,Menlo,monospace;color:#cbb789}
  #err .mini{margin-top:14px}

  @media (max-width:380px){
    body.sdk{padding:26px 14px 24px}
    .sdk-card{padding:26px 18px 18px}
    .hero-title{font-size:26px}
    .hero-seal{width:66px;height:66px;font-size:36px;border-radius:14px}
  }
  @media (prefers-reduced-motion:reduce){*{animation:none !important;transition:none !important}}
`;

const ICO_USER =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.8"/><path d="M4.2 20c1.5-3.7 4.4-5.4 7.8-5.4s6.3 1.7 7.8 5.4"/></svg>';
const ICO_LOCK =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="9.8" rx="2.4"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/><circle cx="12" cy="15.4" r="1.25" fill="currentColor" stroke="none"/></svg>';
const ICO_EYE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2.6 12S6.1 5.6 12 5.6 21.4 12 21.4 12 17.9 18.4 12 18.4 2.6 12 2.6 12Z"/><circle cx="12" cy="12" r="2.7"/></svg>';

const SDK_BG = `
<div class="sdk-bg" aria-hidden="true">
  <i class="bg-glow g1"></i><i class="bg-glow g2"></i><i class="bg-glow g3"></i>
  <i class="bg-ring r1"></i><i class="bg-ring r2"></i><i class="bg-ring r3"></i>
  <i class="ember"></i><i class="ember"></i><i class="ember"></i><i class="ember"></i><i class="ember"></i><i class="ember"></i>
</div>`;

const SDK_HERO = `
<header class="sdk-hero">
  <div class="hero-seal">率</div>
  <h1 class="hero-title">率土之滨</h1>
  <div class="hero-sub"><span class="line"></span><span>UNISDK · G10</span><span class="line"></span></div>
</header>`;

const SDK_CORNERS = '<i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i>';

/* ---------------- ⑥ 登录过渡页 ----------------
 * 两条路：
 *   1. 游戏客户端（WebView 里有 NeteaseMpayJSBridge）→ 把 loginData 回传原生层，由 SDK 去换 token
 *   2. 浏览器 → 页面自己调 uni_sauth / check_enter，展示 token
 */
function transitionPage({ sessionId, deviceId, username, sdkuid, token, loginTime, rememberToken, clearRemember = false }) {
  const body = `
${SDK_BG}
<main class="sdk-wrap">
  ${SDK_HERO}
  <section class="sdk-card">
    ${SDK_CORNERS}
    <div id="loading" class="center">
      <div class="spin"></div>
      <h2 class="t-title">正在登录</h2>
      <p class="t-sub">正在校验通行证并进入游戏，请稍候…</p>
    </div>

    <div id="done" style="display:none" class="center" role="status">
      <div class="ok-badge">✓</div>
      <h2 class="t-title">登录成功</h2>
      <p class="t-sub">请返回游戏继续</p>
    </div>
    <div id="err" style="display:none" role="alert">
      <div class="err" id="err-msg">登录暂时失败，请重新登录。</div>
      <button class="mini ghost" onclick="relogin()">重新登录</button>
    </div>
  </section>
  <footer class="sdk-foot">率土之滨 · SDK 登录</footer>
</main>
<script>
try {
  ${rememberToken ? `localStorage.setItem(${scriptJson(REMEMBER_STORAGE)}, ${scriptJson(JSON.stringify({ username, token: rememberToken }))});` : clearRemember ? `localStorage.removeItem(${scriptJson(REMEMBER_STORAGE)});` : ''}
} catch (_) {}
const SESSION_ID = ${scriptJson(sessionId)};
const DEVICE_ID  = ${scriptJson(deviceId || '')};
const SDKUID     = ${scriptJson(String(sdkuid || ''))};
const USERNAME   = ${scriptJson(username || '')};
const TOKEN      = ${scriptJson(token || '')};
const LOGIN_TIME = ${JSON.stringify(Number(loginTime) || Math.floor(Date.now() / 1000))};

function relogin() { location.href = '/api/auth/login?device_id=' + encodeURIComponent(DEVICE_ID); }
async function post(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch (_) { throw new Error('响应不是 JSON：' + text.slice(0, 80)); }
  if (!r.ok) throw new Error(j.msg || ('HTTP ' + r.status));
  return j;
}

/* ---------- 原生桥：NeteaseMpayJSBridge.Common.onUserLogin ----------
 * 桥接对象注入可能晚于页面加载，所以要轮询等待（老服务器是每 700ms 重试一次）
 */
const LOGIN_DATA = {
  user: {
    login_channel: 'mpay_ticket',
    display_username: USERNAME,
    username: USERNAME,          // SDK 拿它当账号名，缺了用户对象就是空的
    client_username: USERNAME,
    nickname: USERNAME,
    account: USERNAME,
    token: TOKEN,
    login_time: LOGIN_TIME,
    id: SDKUID,
    login_type: 25,
    need_aas: false,
    mobile_bind_status: 0,
    need_mask: false,
    need_bind: 0,
    is_channel_adult: false,
    realname_status: 1,          // 1 = 已实名
    realname_verify_status: 2,
    force_realname: 0,
    detect_is_new_user: false,
    related_login_status: 0,
    avatar: '',
    mask_related_mobile: '',
    exit_popup_info: { ad: [] },
    pc_ext_info: {
      is_from_ticket_login: true,
      is_remember: true,
      src_client_type: 1,
    },
  },
  uid: SDKUID,
  force_pwd: false,
};

let notified = false;

function bridgeReady() {
  try {
    return (
      typeof NeteaseMpayJSBridge !== 'undefined' &&
      NeteaseMpayJSBridge.Common &&
      typeof NeteaseMpayJSBridge.Common.onUserLogin === 'function'
    );
  } catch (_) {
    return false;
  }
}

function showBridgeOk() {
  document.getElementById('loading').style.display = 'none';
  document.getElementById('done').style.display = 'block';
}

function notifyNative(attempt) {
  if (notified) return;
  const ua = navigator.userAgent || '';
  const isWebView =
    ua.indexOf('wv)') >= 0 || ua.indexOf('Version/4.0') >= 0 ||
    ua.indexOf('Netease') >= 0 || ua.indexOf('uni-app') >= 0;

  if (!bridgeReady()) {
    // 桥接对象注入依赖 WebView 进度回调，经常等不到。
    // 退路：直接 alert 原生约定的报文（原生在 onJsAlert 里拦截 dispatch）。
    // 只在 WebView 里做，避免普通浏览器弹窗。
    if (isWebView && attempt === 0) {
      try {
        alert(JSON.stringify({ method: 'onUserLogin', arg1: JSON.stringify(LOGIN_DATA) }));
        notified = true;
        showBridgeOk();
        return;
      } catch (e) {
        /* 继续轮询 */
      }
    }
    const maxAttempts = isWebView ? 28 : 3;
    if (attempt >= maxAttempts) { startBrowserFlow(); return; }
    setTimeout(function () { notifyNative(attempt + 1); }, 700);
    return;
  }
  notified = true;
  try {
    if (/Android/i.test(navigator.userAgent)) {
      NeteaseMpayJSBridge.Common.onUserLogin(JSON.stringify(LOGIN_DATA));
    } else {
      NeteaseMpayJSBridge.Common.onUserLogin(LOGIN_DATA);
    }
    showBridgeOk();
  } catch (e) {
    document.getElementById('loading').style.display = 'none';
    document.getElementById('err').style.display = 'block';
    document.getElementById('err-msg').textContent = '登录暂时失败，请重新登录。';
  }
}

/* ---------- 浏览器里：自己换 token ---------- */
async function startBrowserFlow() {
  if (notified) return;
  const t0 = Date.now();
  try {
    const sauth = await post('/gas3/g10/sdk/uni_sauth', {
      gameid: 'g10', login_channel: 'mpay_ticket', app_channel: '', platform: 'ad',
      sdkuid: '', udid: '0000000000000000', sessionid: SESSION_ID,
      sdk_version: '5.15.0', is_unisdk_guest: 0, get_access_token: '1',
      deviceid: DEVICE_ID,
    });

    const enter = await post('/gas3/g10/sdk/check_enter', {
      platform: 'ad', udid: '0000000000000000', aid: sauth.aid, sdkuid: sauth.sdkuid,
      login_channel: 'mpay_ticket', hostid: 0, roleid: '0',
    });
    // 浏览器登录只展示完成状态，凭据保留在请求处理过程中。
    // 至少转 600ms，避免闪一下就变，让人以为没反应
    setTimeout(() => {
      document.getElementById('loading').style.display = 'none';
      document.getElementById('done').style.display = 'block';
    }, Math.max(0, 600 - (Date.now() - t0)));
  } catch (e) {
    document.getElementById('loading').style.display = 'none';
    document.getElementById('err').style.display = 'block';
    document.getElementById('err-msg').textContent = '登录暂时失败，请重新登录。';
  }
}

// 页面加载后先等桥接对象（500ms 首试，之后每 700ms）
setTimeout(function () { notifyNative(0); }, 0);
</script>`;
  return shell('正在登录', body, '', SDK_CSS, 'sdk');
}

/* ---------------- ⑯ 商城页 ---------------- */
const MALL_CSS = `
body.mall{display:block;padding:0;background:linear-gradient(180deg,#edf2fa 0,#f2f4f7 300px);min-height:100vh}
.mall-wrap{max-width:520px;margin:0 auto;padding:16px 14px 44px}
.mall-top{display:flex;align-items:center;gap:12px;padding:16px 18px;border-radius:18px;color:#fff;
  background:linear-gradient(135deg,#20283a 0%,#3b4f6d 100%);box-shadow:0 12px 28px rgba(25,38,64,.22)}
.mall-top .m-logo{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;flex-shrink:0;
  background:linear-gradient(135deg,#d9b25f,#f6e3a8);color:#4a3512;font-size:19px;font-weight:700}
.mall-top h1{font-size:16px;font-weight:600;letter-spacing:.4px}
.mall-top p{font-size:12px;color:#b9c4d6;margin-top:2px}
.mall-wallets{margin-left:auto;display:flex;gap:16px;text-align:right}
.mall-wallet span{display:block;font-size:11px;color:#b9c4d6}
.mall-wallet b{font-size:18px;font-weight:700;color:#f6d98a}
.stat-bar{margin-top:10px;display:flex;flex-wrap:wrap;gap:6px 12px;padding:9px 12px;border-radius:12px;
  background:#fff;border:1px solid #e8ecf1;font-size:11.5px;color:#5b6675}
.stat-bar span{display:inline-block;white-space:nowrap}
.stat-bar i{font-style:normal;color:#98a2b0}
.stat-bar b{color:#1c2430;font-weight:600;margin-left:3px}
.mall-sec{margin-top:14px;background:#fff;border:1px solid #e8ecf1;border-radius:16px;padding:16px 14px;
  box-shadow:0 6px 22px rgba(16,24,40,.05)}
.mall-sec h2{font-size:14px;font-weight:600;margin:0 2px 10px;display:flex;justify-content:space-between;align-items:center}
.mall-sec h2 em{font-style:normal;font-size:11px;font-weight:400;color:#98a2b0}
.mall-sec.test{border-style:dashed;background:#fbfcff}
.mall-sec.paysec{padding:14px}
button.good{width:100%;height:auto;margin:0 0 9px;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;
  gap:10px;text-align:left;background:#fff;border:1.5px solid #e8ecf1;border-radius:12px;color:#1c2430;
  font-size:14px;font-weight:400;letter-spacing:0;position:relative;cursor:pointer}
button.good:last-child{margin-bottom:0}
button.good.sel{border-color:#c8322b;background:#fff7f6;box-shadow:0 0 0 3px rgba(200,50,43,.08)}
button.good.soldout,button.good.locked{opacity:.5;cursor:not-allowed}
button.good .g-l b{font-size:14.5px;font-weight:600}
button.good .g-l small{display:block;color:#98a2b0;font-size:11.5px;margin-top:3px;font-weight:400}
button.good .price{color:#c8322b;font-weight:700;font-size:16px;white-space:nowrap}
.tag{display:inline-block;margin-left:5px;padding:1px 6px;border-radius:5px;font-size:10px;font-weight:600;
  background:#fdf1e2;color:#b26a00;vertical-align:middle}
.tag.limit{background:#eef2f8;color:#5b6b82}
.tag.test{background:#e7f6ef;color:#0f8a54}
.tag.lock{background:#fdecec;color:#c8322b}
.hero-box{margin:2px 0 4px;padding:12px 12px 10px;border:1px dashed #d7dee8;border-radius:12px;background:#fafbfd}
.hero-box[hidden]{display:none}
.hero-box h3{font-size:12.5px;font-weight:600;color:#3a4658;margin:0 0 8px}
.hero-box input{width:100%;height:36px;border:1px solid #dfe5ee;border-radius:9px;padding:0 10px;font-size:13px;outline:none;
  background:#fff;color:#1c2430;box-sizing:border-box}
.hero-list{margin-top:8px;max-height:188px;overflow-y:auto;display:grid;grid-template-columns:1fr 1fr;gap:6px}
button.hero-item{height:auto;margin:0;padding:7px 8px;border:1px solid #e4e9f1;border-radius:8px;background:#fff;color:#1c2430;
  font-size:12.5px;font-weight:400;text-align:left;cursor:pointer;width:100%;letter-spacing:0;display:flex;justify-content:space-between;
  align-items:center;gap:4px;box-shadow:none}
button.hero-item small{color:#98a2b0;font-size:10.5px;font-weight:400}
button.hero-item.sel{border-color:#c8322b;background:#fff7f6;color:#c8322b}
.hero-empty{padding:10px 0;text-align:center;color:#98a2b0;font-size:12px;grid-column:1/-1}
#payBtn{margin-top:0}
#payBtn:disabled{opacity:.45;cursor:not-allowed}
.err{margin-top:10px}
.payres{margin-top:14px;background:#fff;border:1px solid #e8ecf1;border-radius:16px;padding:14px 16px;
  box-shadow:0 6px 22px rgba(16,24,40,.05)}
.pr-head{display:flex;align-items:center;gap:8px;margin-bottom:9px}
.pr-head b{font-size:14px;font-weight:600}
.pr-dot{width:9px;height:9px;border-radius:50%;background:#d9b25f;flex-shrink:0}
.payres.ok .pr-dot{background:#0f8a54}
.payres.ok .pr-head b{color:#0f8a54}
.pr-row{display:flex;justify-content:space-between;gap:12px;padding:5px 0;font-size:12px;border-top:1px dashed #eef1f5}
.pr-row span{color:#98a2b0;flex-shrink:0}
.pr-row i{font-style:normal;color:#3a4658;word-break:break-all;text-align:right}
.mask{position:fixed;inset:0;background:rgba(12,18,28,.55);display:flex;align-items:flex-end;justify-content:center;z-index:9}
.mask[hidden]{display:none}
.cashier{width:100%;max-width:520px;background:#fff;border-radius:20px 20px 0 0;padding:22px 20px 26px;
  animation:up .22s ease-out}
@keyframes up{from{transform:translateY(24px);opacity:.4}to{transform:none;opacity:1}}
.cs-title{display:flex;justify-content:space-between;align-items:center;font-size:13px;color:#5b6675}
.cs-title span{font-size:11px;color:#98a2b0;background:#f2f4f7;padding:2px 8px;border-radius:20px}
.cs-amt{text-align:center;font-size:15px;color:#5b6675;margin:18px 0 14px}
.cs-amt b{font-size:38px;color:#1c2430;font-weight:700;letter-spacing:-.5px}
.cs-row{display:flex;justify-content:space-between;gap:10px;padding:7px 0;font-size:12.5px;border-top:1px solid #f0f3f7}
.cs-row span{color:#98a2b0;flex-shrink:0}
.cs-row b{font-weight:500;color:#1c2430;word-break:break-all;text-align:right}
.btn-row{display:flex;gap:10px;margin-top:16px}
.btn-row .mini{flex:1;height:44px;margin:0;font-size:14px;border-radius:10px}
.mini.ghost{background:#f2f4f7;color:#5b6675;border:0}
.mall-foot{margin-top:16px;text-align:center;font-size:11px;color:#98a2b0;line-height:1.8}
`;

function mallPage(opts) {
  // 新版充值中心：整页由 lib/mall-page.js 渲染（深色鎏金 / 商品分类 / 不展示入口参数）
  // 保留原签名，routes 侧无需改动；下单/模拟支付/轮询发货全部走 lib/routes-mall.js。
  return require('./mall-page').page(opts || {});
}

module.exports = { ...require('./sdk-auth-ui'), transitionPage, mallPage, esc };
