/* 角色存档页：读写 /api/world（模板 + 角色列表） */
let TPL = {};
let CHARS = [];

const $ = (id) => document.getElementById(id);

function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* 建筑数组 ↔ "37:1,38:1" */
function buildsToStr(builds) {
  return (builds || []).map((b) => `${b.buildId}:${b.level}`).join(',');
}
function strToBuilds(str) {
  return String(str || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s, i) => {
      const [buildId, level] = s.split(':');
      return { id: i + 1, buildId: Number(buildId), level: Number(level) || 1, state: 0 };
    })
    .filter((b) => b.buildId);
}

function renderTpl() {
  $('t-name').value = TPL.defaultName || '主公';
  $('t-wid').value = TPL.defaultCityWid || 3870472;
  $('t-type').value = TPL.defaultCityType || 2;
  $('t-dur').value = TPL.defaultDurability || 100;
  $('t-builds').value = buildsToStr(TPL.defaultBuilds);
}

function renderChars() {
  $('tb-chars').innerHTML = CHARS.map((c, i) => `
    <tr>
      <td><input type="number" value="${esc(c.userid)}" oninput="CHARS[${i}].userid=Number(this.value)"></td>
      <td><input type="number" value="${esc(c.serverId)}" oninput="CHARS[${i}].serverId=Number(this.value)"></td>
      <td><input value="${esc(c.name)}" oninput="CHARS[${i}].name=this.value"></td>
      <td><input type="number" value="${esc(c.createTime || 0)}" oninput="CHARS[${i}].createTime=Number(this.value)"></td>
      <td style="white-space:nowrap">
        <input type="number" value="${esc(c.cityWid)}" oninput="CHARS[${i}].cityWid=Number(this.value)" style="width:78px">
        <span class="link-btn" style="cursor:pointer;color:#3b82f6;font-size:12px" onclick="randWid(${i})">随机</span>
      </td>
      <td><input value="${esc(buildsToStr(c.builds))}" onchange="CHARS[${i}].builds=strToBuilds(this.value)"></td>
      <td>${c.createTime ? '<span class="tag old">老号</span>' : '<span class="tag new">新号</span>'}</td>
      <td><span class="row-del" onclick="delChar(${i})">删除</span></td>
    </tr>`).join('') || '<tr><td colspan="8" class="hint">还没有角色，账号第一次进大区时会自动创建</td></tr>';
}

function addChar() {
  CHARS.push({
    userid: 571286, serverId: 1, name: TPL.defaultName || '主公',
    createTime: 0, cityWid: Number(TPL.defaultCityWid) || 3870472,
    cityType: Number(TPL.defaultCityType) || 2,
    durability: Number(TPL.defaultDurability) || 100,
    durabilityMax: Number(TPL.defaultDurability) || 100,
    builds: strToBuilds(buildsToStr(TPL.defaultBuilds)),
  });
  renderChars();
}

function randWid(i) {
  // 1000×1000 地图内随机，避开列表里已有的主城
  const used = new Set(CHARS.map((c) => Number(c.cityWid)));
  let wid = 0;
  for (let n = 0; n < 500; n++) {
    const x = 1 + Math.floor(Math.random() * 998);
    const y = 1 + Math.floor(Math.random() * 998);
    wid = x * 10000 + y;
    if (!used.has(wid)) break;
  }
  CHARS[i].cityWid = wid;
  renderChars();
}

function delChar(i) {
  CHARS.splice(i, 1);
  renderChars();
}

async function load() {
  const r = await fetch('/api/world');
  const j = await r.json();
  TPL = j.template || {};
  CHARS = j.characters || [];
  renderTpl();
  renderChars();
  $('msg').textContent = '';
}

async function save() {
  const tpl = {
    defaultName: $('t-name').value || '主公',
    defaultCityWid: Number($('t-wid').value) || 3870472,
    defaultCityType: Number($('t-type').value) || 2,
    defaultDurability: Number($('t-dur').value) || 100,
    defaultBuilds: strToBuilds($('t-builds').value),
  };
  const chars = CHARS.map((c) => ({
    ...c,
    userid: Number(c.userid),
    serverId: Number(c.serverId),
    createTime: Number(c.createTime) || 0,
    cityWid: Number(c.cityWid),
    cityType: Number(c.cityType) || 2,
    durability: Number(c.durability) || 100,
    durabilityMax: Number(c.durabilityMax) || 100,
    builds: c.builds || [],
  }));
  const r = await fetch('/api/world', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ template: tpl, characters: chars }),
  });
  const j = await r.json();
  if (j.ok) {
    TPL = j.template;
    CHARS = j.characters;
    renderTpl();
    renderChars();
    $('msg').innerHTML = '<span class="ok">已保存，客户端重连后生效</span>';
  } else {
    $('msg').textContent = '保存失败：' + (j.error || '未知错误');
  }
}

$('btn-save').addEventListener('click', save);
load();
