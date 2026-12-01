#!/usr/bin/env node
// Make Daily/Unlimited feel open: drop number limits from prompt wording (answer lists already accept smaller
// places/brands) and move narrow prompts (few answers most players know) from easy to medium, so they only show
// up in Themed Packs. Writes data/wording.js and data/difficulty.js. Usage: node tools/loosen.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const r = n => Array.from({ length: n[1] - n[0] + 1 }, (_, i) => n[2] + String(n[0] + i).padStart(4, '0'));

const WORD = {
  // cities
  ...Object.fromEntries(r([46, 55, 'yabc-']).map((id, i) => [id, `Name a city that starts with ${'SLBMPDTCRA'[i]}.`])),
  'yabc-0056': 'Name a US city that starts with H.', 'yabc-0057': 'Name a US city that starts with N.', 'yabc-0058': 'Name a US city that starts with O.',
  'cat-0170': 'Name a US city.', 'xgeo-0072': 'Name a US city starting with San or Santa.',
  'geo-0063': 'Name a city in Texas.', 'geo-0064': 'Name a city in California.', 'geo-0065': 'Name a city in Florida.',
  'geo-0066': 'Name a city in Japan.', 'geo-0070': 'Name a city in Italy.', 'geo-0073': 'Name a city in Australia.',
  'geo-0074': 'Name a city in Canada.', 'geo-0075': 'Name a city in France.', 'geo-0082': 'Name a city in Mexico.',
  'xgeo-0088': 'Name a big city in Africa.', 'xgeo-0089': 'Name a big city in the Middle East.', 'xgeo-0090': 'Name a big city in the Southern Hemisphere.',
  // games, creators, apps
  'cat-0010': 'Name a first-person shooter game.', 'cat-0011': 'Name an open-world video game.', 'cat-0014': 'Name a fighting video game.',
  'cat-0015': 'Name a PlayStation exclusive game.', 'cat-0021': 'Name a YouTuber known for Minecraft videos.', 'cat-0022': 'Name a survival video game.',
  'cat-0023': 'Name a video game with zombies.', 'cat-0025': 'Name a Nintendo Wii game.', 'cat-0026': 'Name a superhero video game.',
  'fun-0113': 'Name a Nintendo Switch game.', 'pop-0128': 'Name a mobile game.',
  'gen-0147': 'Name a video streaming service.', 'gen-0148': 'Name a messaging or chat app.', 'gen-0152': 'Name an AI chatbot or voice assistant.',
  // chains and stores
  'fun-0133': 'Name a sit-down restaurant chain.', 'gen-0104': 'Name a fast-food chain.', 'gen-0105': 'Name a pizza chain.',
  'gen-0116': 'Name a supermarket or grocery store chain.', 'gen-0123': 'Name a coffee shop chain.',
  'cat-0164': 'Name a gas station or convenience store chain.', 'cat-0165': 'Name a gym or fitness chain.',
  'yabc-0137': 'Name a store chain that starts with W.', 'yabc-0138': 'Name a store chain that starts with T.',
  'yabc-0139': 'Name a restaurant chain that starts with C.', 'yabc-0140': 'Name a restaurant chain that starts with W.',
  'yabc-0141': 'Name a restaurant chain that starts with T.', 'yabc-0142': 'Name a restaurant chain that starts with B.',
  // TV and travel
  'pop-0042': 'Name a reality competition show.', 'pop-0043': 'Name a dating reality show.',
  'pop-0044': 'Name a cooking competition show.', 'pop-0046': 'Name a TV game show.',
  'zout-0044': 'Name a major US airport (by name, city or code).', 'zout-0048': 'Name a cruise line.',
};

const NARROW = [
  // cities in smaller states/countries, letter cities, capitals and countries with few well-known answers
  ...r([58, 87, 'xgeo-']), ...r([103, 124, 'xgeo-']), ...r([46, 58, 'yabc-']), ...r([91, 94, 'xgeo-']),
  'xgeo-0004', 'xgeo-0005', 'xgeo-0007', 'xgeo-0009', 'xgeo-0010', 'yabc-0059', 'yabc-0060', 'yabc-0061', 'geo-0057',
  'xgeo-0088', 'xgeo-0089', 'xgeo-0090', 'xgeo-0095', 'xgeo-0096', 'geo-0189', 'geo-0169', 'geo-0171', 'geo-0173',
  'xgeo-0030', 'xgeo-0056', 'xgeo-0140', 'zout-0044', 'zout-0048',
  // letter prompts over small sets
  'yabc-0040', 'yabc-0063', 'yabc-0064', 'yabc-0129', 'yabc-0130', 'yabc-0131', 'yabc-0136', 'yabc-0177',
  // niche knowledge
  'cat-0124', 'cat-0164', 'cat-0165', 'gen-0003', 'gen-0146', 'gen-0170', 'sci-0059', 'sci-0064', 'sci-0084', 'sci-0124',
  'ytec-0044', 'ytec-0111', 'zspo-0003', 'zspo-0076', 'zgam-0097', 'xsch-0086', 'xsch-0079',
];

const wfile = path.join(root, 'data', 'wording.js'), dfile = path.join(root, 'data', 'difficulty.js');
let wsrc = fs.readFileSync(wfile, 'utf8');
const wm = /KRILLION\.wording = (\{[\s\S]*\});\s*$/.exec(wsrc);
const wording = JSON.parse(wm[1].replace(/,\s*\}$/, '}'));
Object.assign(wording, WORD);
fs.writeFileSync(wfile, wsrc.slice(0, wm.index) + 'KRILLION.wording = {\n' + Object.entries(wording).map(([k, v]) => JSON.stringify(k) + ': ' + JSON.stringify(v)).join(',\n') + '\n};\n');

let dsrc = fs.readFileSync(dfile, 'utf8');
const dm = /KRILLION\.difficulty = (\{[\s\S]*\});?\s*$/.exec(dsrc);
const diff = JSON.parse(dm[1]);
// only everyday, wide-open prompts (data/breadth.js rating 5) stay in the easy pool
const bctx = { KRILLION: {} }; require('vm').runInNewContext(fs.readFileSync(path.join(root, 'data', 'breadth.js'), 'utf8'), bctx);
for (const [id, b] of Object.entries(bctx.KRILLION.breadth)) if (b <= 4) NARROW.push(id);
let moved = 0;
for (const id of new Set(NARROW)) if (diff[id] !== 'medium' && diff[id] !== 'hard') { diff[id] = 'medium'; moved++; }
// everyday prompts (rating 5) belong in the easy pool even if an earlier pass moved them out
const NARROW_SET = new Set(NARROW); let restored = 0;
for (const [id, b] of Object.entries(bctx.KRILLION.breadth)) if (b >= 5 && !NARROW_SET.has(id) && diff[id] !== 'easy') { diff[id] = 'easy'; restored++; }
fs.writeFileSync(dfile, dsrc.slice(0, dm.index) + 'KRILLION.difficulty = ' + JSON.stringify(diff) + ';\n');
console.log(`reworded ${Object.keys(WORD).length} prompts, moved ${moved} narrow prompts from easy to medium, kept ${restored} everyday prompts easy`);
