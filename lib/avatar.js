'use strict';

function avatar(char) {
  const raw = Number(char?.headIcon || char?.head_icon);
  const icon = Number.isSafeInteger(raw) && raw > 0 ? raw : 301;
  const frame = typeof char?.headFrame === 'string' && char.headFrame.trim()
    ? char.headFrame : '0,0';
  const savedHero = Number(char?.headIconHero);
  const hero = icon < 10000 ? 0 : (Number.isSafeInteger(savedHero) && savedHero >= 100000 && savedHero < 1000000
    ? savedHero : Math.floor(icon / 100));
  const bound = require('./cosmetic-bundle').boundFrame(char, icon);
  return { icon, frame: bound || frame, hero };
}

function avatarRow(char) {
  const { icon, frame } = avatar(char);
  return [icon, frame, 0, ''];
}

function setAvatar(char, icon, list) {
  icon = Number(icon);
  if (!Number.isSafeInteger(icon) || icon <= 0) return false;
  const cosmetics = require('./cosmetic-bundle');
  const target = cosmetics.ownedBundles(char).find(b => b.icon === icon);
  if (!target && require('./appearance-skin').isDynamicSkinEnabled(Math.floor(icon / 100)) && icon % 100 === 1) return false;
  const oldBound = cosmetics.boundFrame(char, Number(char.headIcon || char.head_icon));
  if (target) char.headFrame = String(target.frame) + ',0';
  else if (oldBound && char.headFrame === oldBound) char.headFrame = '0,0';
  char.headIcon = icon;
  char.headIconHero = icon < 10000 ? 0 : Math.floor(icon / 100);
  if (Array.isArray(list)) {
    char.headIconList = list.map(Number).filter(n => Number.isSafeInteger(n) && n > 0).slice(0, 50);
  }
  return true;
}

module.exports = { avatar, avatarRow, setAvatar };
