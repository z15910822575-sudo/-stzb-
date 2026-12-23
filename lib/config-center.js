'use strict';
/**
 * 配置中心：统一管理 data/ 下的运营可配置 JSON。
 *
 * 设计目标：
 *   1) 白名单暴露——只有列在这里的文件才能被后台读写，避免误改存档/日志。
 *   2) 每次保存自动备份到 data/_config_backups/<key>/<时间戳>.json，可一键回滚。
 *   3) 读带 mtime 缓存，配合业务代码的 mtime 热加载，改完立即生效。
 *   4) 可挂校验器，挡住会让客户端崩溃的脏配置。
 */
const fs = require('fs');
const path = require('path');

const DATA = path.join(__dirname, '..', 'data');
const BACKUPS = path.join(DATA, '_config_backups');

// ★ 卡包开放列表的兜底值（与重做前 world.js 里写死的 12 包完全一致）
const DEFAULT_ACTIVE_PACKS = [801, 101, 1910, 725, 281, 901, 902, 903, 904, 905, 906, 907];

/**
 * 配置项元数据。
 *   key      后台 API 使用的标识
 *   file     data/ 下的文件名
 *   title    展示名
 *   group    分组（前端归类）
 *   desc     说明
 *   danger   true = 改错影响大，前端二次确认
 *   ui       'form' 自动表单（输入框） | 'packs' 卡包勾选
 *   validate 可选校验函数 (obj) => string[]  返回错误数组
 */
const ITEMS = [
  {
    key: 'season_settlement', file: 'season_settlement_config.json', title: '赛季结算奖励', group: '运营 / 活动',
    desc: '配置经典赛季结算资格、征服首府门槛及同盟和个人奖励。奖励格式为 [资源ID, 数量]，5 铜钱、98 虎符、99 玉符。已冻结的结算不受修改影响。',
    ui: 'season-settlement', danger: true,
    validate: value => require('./season-settlement').validateConfig(value),
  },
  {
    key: 'market_settings', file: 'market_settings.json', title: '市井商品', group: '数值 / 战斗',
    desc: '配置市井商品池、初始商品、刷新格数、虎符消耗及兑换数值。客户端原生价格显示可能保持原值。',
    ui: 'market', danger: true,
    validate: o => require('./market-settings').validate(o),
  },
  {
    key: 'registration_invite', file: 'registration-invite.json', title: '注册邀请码', group: '运营 / 活动',
    desc: '设置新账号注册所需的邀请码。保存后立即生效，现有账号登录不受影响。',
    ui: 'form', danger: true,
    validate: o => o && typeof o.code === 'string' && o.code.trim() === o.code && o.code.length >= 1 && o.code.length <= 128
      ? [] : ['邀请码必须为 1 至 128 个字符，首尾不能有空格'],
  },

  {
    key: 'card_pack_active', file: 'card_pack_active.json', title: '卡包开放', group: '招募 / 抽卡',
    desc: '按适用范围区分 S1 专属与全赛季通用卡包。待分类卡包保留原有开放范围，保存后客户端重登生效。',
    ui: 'packs', danger: false,
    validate: (o) => {
      const errs = [];
      if (!o || !Array.isArray(o.ids)) return ['必须包含 ids 数组'];
      if (!o.ids.length) errs.push('至少开放 1 个卡包');
      if (o.ids.some((x) => !Number.isInteger(Number(x)) || Number(x) <= 0)) errs.push('ids 里的值必须是正整数');
      if (o.seasonIds !== undefined) {
        for (const season of ['s1', 'conquest']) {
          const ids = o.seasonIds && o.seasonIds[season];
          if (!Array.isArray(ids) || !ids.length || ids.some(x => !Number.isInteger(Number(x)) || Number(x) <= 0)) {
            errs.push((season === 's1' ? 'S1' : '征服') + '赛季需至少开放一个有效卡包');
          }
        }
      }
      if (o.scopes !== undefined) {
        if (!o.scopes || typeof o.scopes !== 'object' || Array.isArray(o.scopes) ||
            Object.entries(o.scopes).some(([id, scope]) => !/^\d+$/.test(id) || Number(id) <= 0 || !['s1','all','unclassified'].includes(scope))) {
          errs.push('卡包适用范围格式无效');
        }
      }
      if (o.legacyAvailability !== undefined) {
        const availability = o.legacyAvailability;
        if (!availability || typeof availability !== 'object' || Array.isArray(availability) ||
            Object.entries(availability).some(([id, v]) => !/^\d+$/.test(id) || !v || typeof v.s1 !== 'boolean' || typeof v.other !== 'boolean')) {
          errs.push('待分类卡包的原有开放范围格式无效');
        }
      }
      if (o.categories !== undefined) {
        const cats = o.categories;
        if (!cats || typeof cats !== 'object' || Array.isArray(cats) ||
            Object.entries(cats).some(([id, cat]) => !/^\d+$/.test(id) || Number(id) <= 0 || !['s1','conquest','common','unclassified'].includes(cat))) {
          errs.push('卡包分类格式无效');
        }
      }
      return errs;
    },
  },
  {
    key: 'star_weight', file: 'star_weight.json', title: '抽卡星级权重', group: '招募 / 抽卡',
    desc: '高/低星池的 3★/4★/5★ 相对权重。低星包 id 列表用 lowPackIds 指定。mtime 热加载，改完立即生效。',
    ui: 'form', danger: false,
    validate: (o) => {
      const errs = [];
      for (const k of ['high', 'low']) {
        const w = o && o[k];
        if (!w || typeof w !== 'object') { errs.push(`缺少 ${k} 权重对象`); continue; }
        const vals = Object.values(w).map(Number);
        if (vals.some((v) => !Number.isFinite(v) || v < 0)) errs.push(`${k} 权重必须是非负数`);
        if (vals.reduce((a, b) => a + b, 0) <= 0) errs.push(`${k} 权重和必须大于 0`);
      }
      return errs;
    },
  },
  {
    key: 'hero_star', file: 'hero_star.json', title: '武将星级', group: '招募 / 抽卡',
    desc: '武将 id → 星级映射。抽卡按星级权重选星后，从该星级的真实武将里抽。改完立即生效。',
    ui: 'form', danger: true,
    validate: (o) => {
      if (!o || typeof o !== 'object' || Array.isArray(o)) return ['必须是 { "武将id": 星级 } 对象'];
      const errs = [];
      for (const [k, v] of Object.entries(o)) {
        if (!/^\d+$/.test(k)) { errs.push(`键 ${k} 不是数字 id`); break; }
        const n = Number(v);
        if (!(n >= 3 && n <= 5)) { errs.push(`${k} 的星级 ${v} 不在 3~5`); break; }
      }
      return errs;
    },
  },
  {
    key: 'hero_pool', file: 'hero_pool.json', title: '真实武将池', group: '招募 / 抽卡',
    desc: '允许抽到的真实武将 id 白名单。客户端皮肤/特效卡不在此列，抽卡会过滤掉。',
    ui: 'form', danger: true,
    validate: (o) => (Array.isArray(o) && o.every((x) => Number.isInteger(Number(x)))) ? [] : ['必须是数字 id 数组'],
  },
  {
    key: 'game_config', file: 'game_config.json', title: '地图与战斗数值', group: '数值 / 战斗',
    desc: '土地等级权重、地块守军、城池守军、战斗系数、邮件资源映射。保存后立即生效。',
    ui: 'form', danger: false,
    validate: (o) => require('./game-config').validate(o),
  },
  {
    key: 'hero_hp', file: 'hero_hp.json', title: '武将兵力上限', group: '数值 / 战斗',
    desc: '兵力 = 等级 × perLevel + 兵营加成。兵营等级取 buildId 对应建筑。mtime 热加载。',
    ui: 'form', danger: false,
  },
  {
    key: 'recruit_cost', file: 'recruit_cost.json', title: '征兵消耗', group: '数值 / 战斗',
    desc: '每千兵消耗的资源串与折算到每 1 兵的单价。mtime 热加载。',
    ui: 'form', danger: false,
  },
  {
    key: 'skill_protocol', file: 'skill_protocol.json', title: '战法规则', group: '数值 / 战斗',
    desc: '战法等级上限、各品质学习/强化消耗、遗忘返还、觉醒门槛。',
    ui: 'form', danger: false,
  },
  {
    key: 'hero_advance', file: 'hero_advance.json', title: '武将进阶', group: '数值 / 战斗',
    desc: '进阶消耗的武将/素材与属性点规则。',
    ui: 'form', danger: false,
  },
  {
    key: 'march_rules', file: 'march_rules.json', title: '行军规则', group: '数值 / 战斗',
    desc: '行军相关开关。instantReturnHufu = 立即回城消耗的虎符。',
    ui: 'form', danger: false,
  },
  {
    key: 'land_production', file: 'land_production.json', title: '领地产出', group: '经济 / 世界',
    desc: '各地块类型的每小时资源产出与全局倍率。',
    ui: 'form', danger: false,
  },
  {
    key: 'build_res', file: 'build_res.json', title: '建筑资源产出', group: '经济 / 世界',
    desc: '建筑 id → 产出资源、每级产量、建筑名称。',
    ui: 'form', danger: false,
  },
  {
    key: 'build_cost', file: 'build_cost.json', title: '建筑升级消耗', group: '经济 / 世界',
    desc: '各建筑每级升级需要的资源。',
    ui: 'form', danger: false,
  },
  {
    key: 'fort_config', file: 'fort_config.json', title: '要塞建造', group: '经济 / 世界',
    desc: '要塞建造及共享关闭等待时间以秒为单位。保存后用于新操作。',
    ui: 'form', danger: false,
    validate: (o) => {
      const errors=[];
      if (!o || !Number.isSafeInteger(o.buildSeconds) || o.buildSeconds<1 || o.buildSeconds>604800)
        errors.push('建造时间必须是 1 至 604800 之间的整数秒');
      if (o && o.shareCloseSeconds !== undefined && (!Number.isSafeInteger(o.shareCloseSeconds) || o.shareCloseSeconds<0 || o.shareCloseSeconds>604800))
        errors.push('共享关闭等待时间必须是 0 至 604800 之间的整数秒');
      return errors;
    },
  },
  {
    key: 'power_value', file: 'power_value.json', title: '势力值分值', group: '经济 / 世界',
    desc: '土地等级、城池、建筑对应的势力值。顶栏势力值 = 名下领地分值之和。',
    ui: 'form', danger: false,
  },
  {
    key: 'tasks', file: 'tasks.json', title: '任务配置', group: '运营 / 活动',
    desc: '任务 id、客户端 taskId、事件类型、目标数与奖励。改完下一次请求生效。',
    ui: 'form', danger: false,
  },
  {
    key: 'custom_heroes', file: 'custom_heroes.json', title: '自定义武将', group: '运营 / 活动',
    desc: '嬴政等本服自定义武将的属性、战法与客户端版本门槛。',
    ui: 'form', danger: true,
  },
  {
    key: 'item_whitelist', file: 'item_whitelist.json', title: '道具白名单', group: '运营 / 活动',
    desc: '客户端配置里存在的道具 id。邮件发放只接受这里面的 id（资源域除外），否则客户端会卡在加载界面。',
    ui: 'form', danger: true,
  },
  {
    key: 'b_class', file: 'b_class.json', title: 'B 类回包配置', group: '运营 / 活动',
    desc: '原服未抓到、由本服生成的 B 类协议回包（聊天历史、赛季进度、要塞等）。按 mtime 热加载。',
    ui: 'form', danger: false,
  },
  {
    key: 'orig_scrub_rules', file: 'orig_scrub_rules.json', title: '原服数据清洗规则', group: '运营 / 活动',
    desc: '兜底路径下清洗原服残留数据的规则。按 mtime 热加载。',
    ui: 'form', danger: true,
  },
  {
    key: 'card_pack', file: 'card_pack.json', title: '卡包原始配置', group: '高级 / 原始表',
    desc: '从客户端还原的完整卡包表（含 raw 原值、heroes、消耗）。改动风险高，一般只查看。',
    ui: 'form', danger: true,
  },
];

const BY_KEY = new Map(ITEMS.map((x) => [x.key, x]));
const cache = new Map(); // key -> { mtimeMs, value }

function filePath(key) {
  const it = BY_KEY.get(key);
  if (!it) return null;
  return path.join(DATA, it.file);
}

function read(key, force) {
  const it = BY_KEY.get(key);
  const file = filePath(key);
  if (!file) throw new Error('未知配置项: ' + key);
  let st;
  try { st = fs.statSync(file); } catch (e) { return null; }
  const hit = cache.get(key);
  if (!force && hit && hit.mtimeMs === st.mtimeMs) return hit.value;
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (hit) return hit.value; // 文件写坏时保留上次的好值
    throw new Error('JSON 解析失败: ' + e.message);
  }
  cache.set(key, { mtimeMs: st.mtimeMs, value });
  return value;
}

function meta() {
  return ITEMS.map((it) => {
    const file = filePath(it.key);
    let size = 0, mtime = 0, exists = false;
    try {
      const st = fs.statSync(file);
      size = st.size; mtime = st.mtimeMs; exists = true;
    } catch (_) {}
    return {
      key: it.key, title: it.title, group: it.group, desc: it.desc,
      ui: it.ui, danger: !!it.danger, file: it.file,
      size, mtime, exists,
    };
  });
}

function get(key) {
  const it = BY_KEY.get(key);
  if (!it) return { ok: false, error: '未知配置项' };
  const value = read(key);
  return {
    ok: true,
    meta: { key: it.key, title: it.title, group: it.group, desc: it.desc, ui: it.ui, danger: !!it.danger, file: it.file },
    value,
  };
}

function backupDir(key) {
  const d = path.join(BACKUPS, key);
  try { fs.mkdirSync(d, { recursive: true }); } catch (_) {}
  return d;
}

function backup(key, raw) {
  const d = backupDir(key);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const name = `${stamp}.json`;
  fs.writeFileSync(path.join(d, name), raw, { encoding: 'utf8', mode: 0o600 });
  // 只保留最近 20 份
  try {
    const list = fs.readdirSync(d).sort().reverse();
    for (const f of list.slice(20)) {
      try { fs.unlinkSync(path.join(d, f)); } catch (_) {}
    }
  } catch (_) {}
  return name;
}

function listBackups(key) {
  if (!BY_KEY.has(key)) return [];
  const d = path.join(BACKUPS, key);
  try {
    return fs.readdirSync(d).filter((f) => f.endsWith('.json')).sort().reverse().map((f) => {
      const st = fs.statSync(path.join(d, f));
      return { name: f, size: st.size, mtime: st.mtimeMs };
    });
  } catch (_) { return []; }
}

function save(key, value) {
  const it = BY_KEY.get(key);
  const file = filePath(key);
  if (!it || !file) return { ok: false, error: '未知配置项' };
  const errs = it.validate ? it.validate(value) : [];
  if (errs.length) return { ok: false, errors: errs };
  const raw = JSON.stringify(value, null, 2) + '\n';
  // 先写临时文件再原子替换，避免写一半被读取到
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, raw, { encoding: 'utf8', mode: 0o600 });
  const oldRaw = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}';
  const name = backup(key, oldRaw);
  fs.renameSync(tmp, file);
  cache.delete(key);
  // 通知 game-config 模块清缓存（它自己有独立 cache）
  if (key === 'game_config') {
    try { require('./game-config').reload(); } catch (_) {}
  }
  return { ok: true, backup: name, mtime: fs.statSync(file).mtimeMs };
}

function restore(key, backupName) {
  const file = filePath(key);
  if (!file) return { ok: false, error: '未知配置项' };
  const src = path.join(BACKUPS, key, path.basename(backupName || ''));
  let raw;
  try { raw = fs.readFileSync(src, 'utf8'); } catch (e) { return { ok: false, error: '备份不存在' }; }
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return { ok: false, error: '备份内容不是合法 JSON' }; }
  const errs = BY_KEY.get(key).validate ? BY_KEY.get(key).validate(parsed) : [];
  if (errs.length) return { ok: false, errors: errs };
  backup(key, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '{}');
  fs.writeFileSync(file, raw, 'utf8');
  cache.delete(key);
  if (key === 'game_config') {
    try { require('./game-config').reload(); } catch (_) {}
  }
  return { ok: true, restoredFrom: backupName };
}

/** 卡包开放列表（供 world.js 使用），带 mtime 缓存；文件缺失时回退到兜底值 */
function activePackIds(season) {
  try {
    const value = read('card_pack_active');
    if (Array.isArray(value?.ids)) return require('./card-pack-seasons').resolvePackIds(value, season);
  } catch (_) {}
  return DEFAULT_ACTIVE_PACKS.slice();
}

/** 首次启动时确保卡包配置文件存在（内容与重做前代码里的 12 包一致） */
function ensureCardPackActive() {
  const file = filePath('card_pack_active');
  if (!file) return;
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify({
      _note: '招募页开放的卡包 id。在后台「配置中心 → 卡包开放」勾选即可，改完重登客户端生效。',
      ids: DEFAULT_ACTIVE_PACKS.slice(),
    }, null, 2) + '\n', 'utf8');
  }
}

module.exports = {
  ITEMS, meta, get, read, save, restore, listBackups, activePackIds, ensureCardPackActive,
  DEFAULT_ACTIVE_PACKS,
};
