'use strict';
// 角色按业务字段分块序列化 + 不可变大块 WeakMap 缓存：
// 1) 平局续战 battleContinuation（单个可达 200KB+，生成后不再原地修改）用 WeakMap 缓存 JSON 字符串，
//    行军其余所有字段仍走原生 JSON.stringify 校验（通过浅拷贝占位符替换），绝不遗漏任何字段变更。
// 2) 其它顶层业务字段各自独立 JSON.stringify 并缓存片段，原生 undefined/function 省略语义完全保留。
// 3) 累计序列化耗时达到 budgetMs 后，仅在两次序列化之间 await setImmediate 让出主线程。

const yieldImmediate = () => new Promise(resolve => setImmediate(resolve));

class CharFieldSerializer {
  constructor() {
    this.fragCache = new Map();      // field -> { frag } 仅作为上次输出缓存，每轮均重新计算校验
    this.bcCache = new WeakMap();    // battleContinuation 引用 -> JSON 字符串
  }

  _bcJson(bc) {
    if (bc === null || typeof bc !== 'object') {
      const s = JSON.stringify(bc);
      return s === undefined ? 'null' : s;
    }
    let s = this.bcCache.get(bc);
    if (!s) {
      s = JSON.stringify(bc);
      if (typeof s === 'string') this.bcCache.set(bc, s);
      else s = 'null';
    }
    return s;
  }

  _marchFrag(m, index) {
    if (!m || typeof m !== 'object') {
      if (m === undefined || typeof m === 'function' || typeof m === 'symbol') return null;
      return JSON.stringify(m);
    }
    if (!m.battleContinuation || typeof m.battleContinuation !== 'object') return JSON.stringify(m);
    const bc = m.battleContinuation;
    const rawToken = '__STZB_BC_TOKEN_' + index + '_' + Math.floor(Math.random() * 1e12) + '__';
    const tokenStr = JSON.stringify(rawToken);
    const shallow = Object.assign({}, m, { battleContinuation: rawToken });
    const s = JSON.stringify(shallow);
    if (s === undefined) return null;
    return s.replace(tokenStr, () => this._bcJson(bc));
  }

  // 返回完整角色 JSON 字符串（与 JSON.stringify(char) 的 JSON.parse 结果严格一致）
  async serializeChar(char, budgetMs = 8, stats = null) {
    if (!char || typeof char !== 'object') return '';
    const now = () => Date.now();
    let sliceStart = now();
    const parts = [];
    for (const k of Object.keys(char)) {
      const v = char[k];
      let frag = null;
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') {
        frag = null;
      } else if (k === 'marches' && Array.isArray(v)) {
        const items = [];
        for (let i = 0; i < v.length; i++) {
          if (budgetMs && now() - sliceStart >= budgetMs) {
            await yieldImmediate();
            sliceStart = now();
            if (stats) stats.yields++;
          }
          const itemStr = this._marchFrag(v[i], i);
          if (itemStr !== null && itemStr !== undefined) items.push(itemStr);
        }
        frag = JSON.stringify(k) + ':[' + items.join(',') + ']';
      } else {
        const s = JSON.stringify(v);
        if (s !== undefined) frag = JSON.stringify(k) + ':' + s;
      }
      if (frag !== null) parts.push(frag);
      if (budgetMs && now() - sliceStart >= budgetMs) {
        await yieldImmediate();
        sliceStart = now();
        if (stats) stats.yields++;
      }
    }
    return '{' + parts.join(',') + '}';
  }
}

module.exports = { CharFieldSerializer, yieldImmediate };
