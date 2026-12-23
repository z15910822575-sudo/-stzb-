'use strict';
/**
 * 区服存储：内存 + 落盘（data/servers.json）
 *
 * 一条区服长这样：
 *   { id: 3209, name: '1服 黄天当立', status: 'smooth', openTime: 1795679000, note: '' }
 *
 * 下发给客户端时（TCP 99992）按文档格式转成：
 *   [3209, '1服 黄天当立', 1, '流畅', 1795679000]
 *                            ↑ 1=开放 0=维护
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'servers.json');

const STATUS = {
  smooth: { code: 1, text: '流畅' },
  busy: { code: 1, text: '繁忙' },
  maintenance: { code: 0, text: '维护中' },
};

const DEFAULT_ID_START = 3209;

class ServerStore {
  constructor() {
    this.servers = [];
    this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(FILE, 'utf8');
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        this.servers = arr.filter((s) => s && Number.isInteger(s.id) && s.name);
        return;
      }
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn('[servers] 读取失败，使用默认区服：', e.message);
    }
    // 首次启动：给一个示例区服，避免列表全空
    this.servers = [
      {
        id: DEFAULT_ID_START,
        name: '1服 黄天当立',
        status: 'smooth',
        openTime: Math.floor(Date.now() / 1000),
        note: '默认区服',
        createdAt: Date.now(),
      },
    ];
    this.save();
  }

  save() {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.servers, null, 2), 'utf8');
      fs.renameSync(tmp, FILE);
    } catch (e) {
      console.warn('[servers] 保存失败：', e.message);
    }
  }

  list() {
    return [...this.servers].sort((a, b) => a.id - b.id);
  }

  get(id) {
    return this.servers.find((s) => s.id === Number(id)) || null;
  }

  nextId() {
    if (!this.servers.length) return DEFAULT_ID_START;
    return Math.max(...this.servers.map((s) => s.id)) + 1;
  }

  /** 校验并创建；返回 { ok, server } 或 { ok:false, error } */
  create(input = {}) {
    const name = String(input.name || '').trim();
    if (name.length < 2 || name.length > 24) return { ok: false, error: '区服名称需要 2–24 个字' };
    if (this.servers.some((s) => s.name === name)) return { ok: false, error: '这个区服名称已经存在' };

    let id = input.id === undefined || input.id === '' ? this.nextId() : Number(input.id);
    if (!Number.isInteger(id) || id < 1 || id > 99999) {
      return { ok: false, error: '区服 ID 需要是 1–99999 的整数' };
    }
    if (this.get(id)) return { ok: false, error: `区服 ID ${id} 已被占用` };

    const status = STATUS[input.status] ? input.status : 'smooth';
    if (input.season !== undefined && !require('./season-rules').CREATABLE_SEASONS.includes(input.season)) return { ok: false, error: '赛季只能是 S1、S2 或备战区' };
    if (input.season === 'prep' && this.servers.some(s => s.season === 'prep')) return { ok:false, error:'备战区已存在' };
    const end=Number(input.seasonEndTime)||0;
    if(end && (input.season!=='s2' || !Number.isSafeInteger(end) || end<=(Number(input.openTime)||Math.floor(Date.now()/1000))))
      return {ok:false,error:'S2 结束时间须晚于开服时间'};
    const server = {
      ...(end?{seasonEndTime:end}:{}),
      season: input.season || 's1',
      id,
      name,
      status,
      openTime: Number(input.openTime) || Math.floor(Date.now() / 1000),
      note: String(input.note || '').slice(0, 80),
      createdAt: Date.now(),
    };
    this.servers.push(server);
    this.save();
    return { ok: true, server };
  }

  update(id, patch = {}) {
    const server = this.get(id);
    if (!server) return { ok: false, error: '区服不存在' };

    if (patch.season !== undefined && !require('./season-rules').CREATABLE_SEASONS.includes(patch.season)) return { ok: false, error: '赛季只能是 S1、S2 或备战区' };
    if (server.season==='s2' && require('./war-preparation').sourceLocked(server.id) &&
        ((patch.season !== undefined && patch.season !== 's2') ||
         (patch.openTime !== undefined && Number(patch.openTime) !== Number(server.openTime))))
      return {ok:false,error:'已结算的 S2 区服不可更改赛季或开服时间'};
    if (patch.season !== undefined && patch.season !== (server.season || 's1') &&
        (patch.season === 'prep' || server.season === 'prep')) return {ok:false,error:'备战区不可转换赛季'};
    if (patch.seasonEndTime !== undefined) {
      const end=Number(patch.seasonEndTime);
      if(!Number.isSafeInteger(end) || end<0 ||
         (end && ((patch.season||server.season)!=='s2' || end<=(Number(patch.openTime)||server.openTime))))
        return {ok:false,error:'S2 结束时间须晚于开服时间'};
      if(server.season==='s2' && require('./war-preparation').sourceLocked(server.id) && end!==(Number(server.seasonEndTime)||0))
        return {ok:false,error:'已结算区服不可更改结束时间'};
    }
    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (name.length < 2 || name.length > 24) return { ok: false, error: '区服名称需要 2–24 个字' };
      if (this.servers.some((s) => s.name === name && s.id !== server.id)) {
        return { ok: false, error: '这个区服名称已经存在' };
      }
      server.name = name;
    }
    if (patch.status !== undefined) {
      if (!STATUS[patch.status]) return { ok: false, error: '状态只能是 smooth / busy / maintenance' };
      server.status = patch.status;
    }
    if (patch.season !== undefined) server.season = patch.season;
    if (patch.seasonEndTime !== undefined) server.seasonEndTime=Number(patch.seasonEndTime);
    if(server.season!=='s2') delete server.seasonEndTime;
    if (patch.note !== undefined) server.note = String(patch.note).slice(0, 80);
    if (patch.openTime !== undefined) server.openTime = Number(patch.openTime) || server.openTime;

    this.save();
    return { ok: true, server };
  }

  remove(id) {
    const i = this.servers.findIndex((s) => s.id === Number(id));
    if (i < 0) return { ok: false, error: '区服不存在' };
    if (this.servers[i].season==='s2' && require('./war-preparation').sourceLocked(id))
      return {ok:false,error:'已结算的来源区服不可删除'};
    if (this.servers[i].season === 'prep') return {ok:false,error:'备战区为常驻区服，不能删除'};
    const [removed] = this.servers.splice(i, 1);
    this.save();
    return { ok: true, server: removed };
  }

  /** 转成 TCP 99992 的下发格式 */
  toTcpList() {
    return this.list().map((s) => {
      const st = STATUS[s.status] || STATUS.smooth;
      return [s.id, s.name, st.code, st.text, s.openTime];
    });
  }

  stats() {
    const all = this.servers;
    return {
      total: all.length,
      open: all.filter((s) => s.status !== 'maintenance').length,
      maintenance: all.filter((s) => s.status === 'maintenance').length,
      nextId: this.nextId(),
    };
  }

  statusMeta() {
    return STATUS;
  }
}

module.exports = new ServerStore();
module.exports.STATUS = STATUS;
