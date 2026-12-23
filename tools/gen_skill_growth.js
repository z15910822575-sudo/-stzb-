#!/usr/bin/env node
/**
 * 把原服配置的「战法等级成长参数」合并进 data/skill_table.json。
 *
 * 原服机制（cfg/cfg_dump 实抓）：
 *   1) 战法发动率：tb_cfg_skill.probability_init → probability_max（1 级 / 满级）
 *   2) 效果成长  ：tb_cfg_skill_detail 每个 detail 行
 *        - init_effect_ratio  1 级效果比例
 *        - value_add_max      满级增量（每级 = value_add_max / 9）
 *        - prob_init_param → prob_max_param  控制/效果触发概率成长
 *   3) 满级：普通战法 10 级（quality_level_id 1xx~6xx 都是 1..10）
 *
 * 输出：给每个战法加两个字段，不动原有字段（保证 1 级行为完全不变）：
 *   probMax         满级发动率（0~1），等于 prob 时不成长
 *   growth          [{eid, initRatio, addMax, probInit, probMax}, ...]（只有成长的行）
 *
 * 只在本地跑（线上没有 cfg/cfg_dump），产物 skill_table.json 部署到线上。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKILL_FILE = path.join(ROOT, 'data', 'skill_table.json');
const CFG = (name) => path.join(ROOT, 'cfg', 'cfg_dump', name + '.json');

function loadJson(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(j) ? j : Object.values(j);
}

const skills = loadJson(CFG('tb_cfg_skill'));
const details = loadJson(CFG('tb_cfg_skill_detail'));
const table = JSON.parse(fs.readFileSync(SKILL_FILE, 'utf8'));

// detail_id 以 skill_id 开头（如 20001212 属于 200012），前缀匹配
function detailsOf(skillId) {
  const pre = String(skillId);
  return details.filter((d) => String(d.detail_id || '').startsWith(pre));
}

let nProb = 0;
let nGrowth = 0;
for (const [key, t] of Object.entries(table)) {
  const id = Number(key);
  const sc = skills.find((x) => x.skill_id === id);
  if (!sc) {
    t.probMax = t.prob;
    continue;
  }
  const pInit = Number(sc.probability_init) || 0;
  const pMax = Number(sc.probability_max) || pInit;
  t.probMax = Math.min(1, pMax / 100);
  if (pMax !== pInit) nProb++;

  const growth = [];
  for (const d of detailsOf(id)) {
    const initRatio = Number(d.init_effect_ratio) || 0;
    const addMax = Number(d.value_add_max) || 0;
    const probInit = Number(d.prob_init_param) || 0;
    const probMax = Number(d.prob_max_param) || probInit;
    if (!addMax && probMax === probInit) continue;
    growth.push({
      eid: d.effect_id,
      initRatio,
      addMax,
      probInit,
      probMax,
    });
  }
  if (growth.length) {
    t.growth = growth;
    nGrowth++;
  } else {
    delete t.growth;
  }
}

fs.writeFileSync(SKILL_FILE, JSON.stringify(table));
console.log(`已更新 ${Object.keys(table).length} 条战法`);
console.log(`  发动率成长 ${nProb} 条`);
console.log(`  效果/控制成长 ${nGrowth} 条`);
console.log(`  文件大小 ${fs.statSync(SKILL_FILE).size} 字节`);
