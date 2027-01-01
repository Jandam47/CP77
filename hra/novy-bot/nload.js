// Načte engine se sítí do jednoho kontextu a spustí v něm kód. Oprava reakcí je už přímo v engine.js a net.js (volba fx: 1).
const fs = require('fs'), vm = require('vm');
module.exports = (code, extra) => { const src = ['cards.js', 'engine.js', 'effects.js', 'decks.js', 'habits.js', 'train.js', 'learn.js', 'net.js'].map(f => fs.readFileSync(__dirname + '/' + f, 'utf8').replace("'use strict';", '')).join('\n').replace('let DK = 4, DR = 2;', 'let DK = 3, DR = 1;');
  const c = { console, performance, process, fs, Buffer, require, setTimeout, btoa, atob, A: process.argv, ...extra }; vm.createContext(c);
  return vm.runInContext(src + `;const lite=d=>({legs:d.legs,main:d.main,prof:d.prof,...(isO7(d)?{o7:1}:{})});PGD=PRE.map(p=>lite(parseDeck(p[1])));\n;(()=>{` + code + `\n})()`, c, { filename: 'n.js' }); };
