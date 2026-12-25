'use strict';

// GET_HOMEPAGE_INFO uses positional arrays. Keep the indices and types used
// by UserMainView._updateData together here.
const { avatar } = require('./avatar');
const count = value => Math.max(0, Number(value) || 0);

function recordVisit(char, viewer, world, now = Math.floor(Date.now() / 1000)) {
  if (!viewer || Number(viewer.userid) === Number(char.userid)) return;
  const social = char.homepageSocial || (char.homepageSocial = {});
  const visitors = Array.isArray(social.visitors) ? social.visitors : [];
  const previous = visitors.find(x => Number(x.uid) === Number(viewer.userid));
  if (previous && Math.floor(count(previous.time) / 86400) === Math.floor(now / 86400)) return;
  social.visitors = [
    { uid: Number(viewer.userid), headIcon: avatar(viewer).icon, time: now },
    ...visitors.filter(x => Number(x.uid) !== Number(viewer.userid)),
  ].slice(0, 100);
  world.saveChars(char);
}

function buildHomepage(char, { world, union, servers, viewerUid }) {
  const uid = Number(char.userid);
  const sid = Number(char.serverId);
  const name = String(char.name || '无名');
  const displayName = `${name}#${uid}`;
  const power = world.powerValue(uid, sid);
  const kills = count(char.killCount);
  const rank = kills ? world.rankList(sid, { selfUid: uid, limit: 1 })[1] : -1;
  const u = union.unionOfChar(char);
  const server = servers.get(sid);
  const serverName = server?.name || `${sid}区`;
  const social = char.homepageSocial || {};
  const visitors = Array.isArray(social.visitors) ? social.visitors : [];
  const likes = Array.isArray(social.likes) ? social.likes : [];
  const { icon: head, frame } = avatar(char);
  const personal = [
    displayName, String(char.introduction || ''), likes.length,
    require('./cosmetic-bundle').background(char), String(char.helpId || `${uid}@ad.netease.win.163.com`),
    head, frame, count(char.forceType),
    count(char.showTitleId), [], 0, '', false, '', power, kills, rank,
    count(char.nobility), 0, String(uid), [], null, 0, 0, '', '', uid,
    count(char.userTitleId), 1, count(char.cityType) || 1,
    ['', '', ''], serverName, 0, [], 0, 0, '', 0, 0,
    Number(char.cityWid) || 0, '', Number(char.cityWid) || 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, '', '0', String(uid),
  ];
  return [200, {
    server: [serverName, 1, sid, 0],
    area_rank_title: '',
    log: { role_name: displayName, server: sid, alliance_id: u ? Number(u.id) : 0,
      role_id: String(uid), visted: visitors.length, liked: likes.length },
    pay_new_year_record: [], populartiy: '', personal,
    pay_new_year_switch: 0,
    history: [1, 0, 0, power, 1, 0, [0, '', 0], 0, 0, 0],
    union: [0, '', u ? Number(u.id) : 0, u ? String(u.name || '') : '',
      '', '', 0, 0, 0, 0, '', 0, 0, 1],
    city_card: ['', 0, 0, 0, 0, 0, 0],
    zanAndvistor: [visitors.length, likes.some(x => Number(x?.uid ?? x) === Number(viewerUid)) ? 1 : 0,
      visitors.slice(0, 3).map(x => {
        const visitor = world.getCharacter(Number(x.uid), sid);
        return visitor ? avatar(visitor).icon : (Number(x.headIcon) || 301);
      })],
    show_type: 0, history_choice: '', fashion: '1,0;2,0;3,0;4,0;5,0;6,0;',
  }];
}

module.exports = { buildHomepage, recordVisit };
