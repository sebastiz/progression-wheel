import { FLAT_NAMES, MAJOR_SIG, MODES, SHARP_NAMES, modeId } from "./theory.js";

/* notation — what a stave needs to know before anything is drawn: how the key spells each note, which
   accidentals have to be written, and which note values and rests a length on the grid is made of. */

/* Clefs, rests and accidentals as outlines rather than text: a phone's own music font puts them
   wherever it likes, and these always sit on their lines. Units are 244 to a stave space with the
   bottom line at 12. Outlines from Noto Music, © 2022 The Noto Project Authors, SIL Open Font
   License 1.1 (https://github.com/notofonts/music). */
const GLYPHS = {
  G: "M314 801Q300 854 291 906Q282 958 282 1012Q282 1059 288 1100Q295 1142 307 1177Q320 1217 341 1252Q362 1288 386 1311Q409 1334 427 1334Q451 1334 493 1249Q514 1206 524 1156Q534 1106 534 1049Q534 978 515 908Q496 837 460 775Q423 713 372 666L407 498Q422 500 432 501Q442 502 447 502Q508 502 556 468Q604 433 632 377Q661 321 661 254Q661 177 622 116Q582 54 503 25Q508 8 532 -117Q538 -147 541 -164Q544 -182 545 -195Q546 -208 546 -225Q546 -275 522 -314Q497 -354 456 -376Q414 -398 363 -398Q311 -398 271 -378Q231 -359 208 -324Q185 -290 185 -245Q185 -197 212 -165Q238 -133 287 -133Q329 -133 356 -164Q382 -194 382 -236Q382 -272 357 -299Q332 -326 292 -326H282Q308 -365 364 -365Q433 -365 472 -320Q511 -275 511 -205Q511 -188 507 -160Q503 -131 493 -91Q483 -51 478 -25Q472 1 470 12Q436 2 390 2Q304 2 222 52Q142 102 96 184Q50 266 50 361Q50 451 91 530Q132 609 192 675Q253 741 314 801ZM341 826Q364 838 390 870Q416 903 440 945Q464 987 479 1030Q494 1072 494 1106Q494 1142 483 1163Q472 1184 445 1184Q421 1184 398 1162Q376 1140 358 1104Q341 1067 331 1022Q321 977 321 930Q321 898 328 872Q334 846 341 826ZM495 55Q593 97 593 227Q593 270 571 306Q549 341 512 362Q475 383 429 383ZM398 379Q371 373 347 354Q323 334 308 306Q294 279 294 248Q294 223 307 196Q320 170 339 154Q352 142 365 136Q380 129 380 123Q380 120 370 117Q332 126 302 151Q271 176 254 212Q236 247 236 287Q236 330 254 370Q271 410 302 442Q334 474 374 490L345 641Q229 547 174 456Q120 366 120 277Q120 212 154 156Q188 100 247 66Q306 31 380 31Q400 31 420 35Q441 39 464 45Z",
  F: "M50 123Q216 231 288 301Q336 348 373 408Q410 469 432 536Q453 603 453 669Q453 728 435 774Q417 819 383 845Q349 871 302 871Q284 871 264 867Q245 863 224 855Q181 839 158 814Q135 788 135 765Q135 756 143 752Q151 748 158 748Q168 748 183 752Q190 754 196 755Q203 756 210 756Q248 756 272 734Q296 711 296 674Q296 638 266 612Q236 586 195 586Q146 586 111 617Q76 648 76 697Q76 756 109 802Q142 848 198 874Q255 900 324 900Q400 900 460 867Q520 834 556 776Q591 719 591 646Q591 551 538 464Q511 419 476 379Q442 339 389 298Q336 256 256 208Q176 160 57 101ZM687 809Q710 809 726 793Q742 777 742 754Q742 731 726 716Q710 700 687 700Q664 700 648 716Q632 731 632 754Q632 777 648 793Q664 809 687 809ZM687 589Q710 589 726 573Q742 557 742 534Q742 511 726 496Q710 480 687 480Q664 480 648 496Q632 511 632 534Q632 557 648 573Q664 589 687 589Z",
  whole: "M50 488V512H733V488H573V378H210V488Z",
  half: "M50 244V268H210V378H573V268H733V244Z",
  quarter: "M147 878 307 683Q257 624 230 581Q203 538 203 494Q203 457 227 416Q251 376 303 314L287 292Q243 320 205 320Q177 320 163 302Q149 283 149 257Q149 225 162 196Q176 168 199 142L186 123Q117 173 84 214Q51 255 51 303Q51 346 78 366Q105 386 143 386Q173 386 221 363V365L67 570Q168 659 168 736Q168 797 104 878Z",
  eighth: "M155 269 251 609Q230 590 204 582Q177 574 151 574Q108 574 79 597Q50 620 50 663Q50 691 70 710Q90 730 121 730Q150 730 168 712Q187 693 187 662Q187 640 177 623Q177 617 189 617Q244 617 294 703H312L191 269Z",
  sixteenth: "M155 147 251 487Q230 468 204 460Q177 452 151 452Q108 452 79 475Q50 498 50 541Q50 569 70 588Q89 608 121 608Q150 608 168 590Q187 571 187 540Q187 518 177 501Q177 495 189 495Q230 495 267 541L319 731Q298 712 272 704Q245 696 219 696Q176 696 147 719Q118 742 118 785Q118 813 138 832Q158 852 189 852Q219 852 237 833Q255 814 255 784Q255 774 252 764Q249 753 245 745Q245 739 257 739Q312 739 362 825H380L191 147Z",
  sharp: "M97 46V189L50 177V277L97 290V486H128V298L195 314V509H226V322L275 333V234L226 220V77L275 89V-14L226 -26V-214H195V-34L128 -52V-247H97V-59L50 -71V32ZM195 70V214L128 197V54Z",
  flat: "M50 615H81V225Q118 262 165 262Q197 262 223 240Q249 219 249 178Q249 146 230 119Q211 92 179 65L110 6Q91 -10 76 -26Q61 -41 50 -55ZM81 12Q107 40 125 64Q143 87 153 105Q164 124 170 140Q175 156 175 170Q175 198 162 210Q149 223 134 223Q118 223 102 212Q87 200 81 180Z",
  nat: "M226 316V-221H195V-9L50 -46V486H83V279ZM197 84V212L81 183V56Z"
};
const GLYPH_GAP = 244, GLYPH_BASE = 12;

const LETTERS = "CDEFGAB";
// a stave step counts lines and spaces up from C: middle C is 28, the treble stave's middle line 34
const SIG_STEPS = { sharp: [38, 35, 39, 36, 33, 37, 34], flat: [34, 37, 33, 36, 32, 35, 31] };

/* The key as the stave writes it: `sig` sharps (or, below nought, flats), the steps they are drawn on in
   the treble clef, what each letter is in this key, and the letter and accidental of all twelve notes. */
function staffKey(tonic, mode) {
  const sig = MAJOR_SIG[(((tonic + MODES[modeId(mode)].rel) % 12) + 12) % 12] || 0;
  const steps = (sig < 0 ? SIG_STEPS.flat : SIG_STEPS.sharp).slice(0, Math.abs(sig));
  const inKey = Array(7).fill(0);
  steps.forEach(s => { inKey[s % 7] = Math.sign(sig); });
  const names = sig < 0 ? FLAT_NAMES : SHARP_NAMES, spelt = names.map(n => [LETTERS.indexOf(n[0]), n[1] === "♯" ? 1 : n[1] === "♭" ? -1 : 0]);
  // the key's own notes always take its own letters: F♯ major has an E♯, not an F
  [0, 2, 4, 5, 7, 9, 11].forEach((pc, l) => { spelt[(pc + inKey[l] + 12) % 12] = [l, inKey[l]]; });
  return { sig, steps, inKey, spelt };
}
const staffStep = (key, m) => (Math.floor(m / 12) - 1) * 7 + key.spelt[((m % 12) + 12) % 12][0];
const staffAcc = (key, m) => key.spelt[((m % 12) + 12) % 12][1];

/* Which notes of one bar, on one stave, need an accidental written: those that differ from the key
   signature or from the last one on that line in this bar. A note tied in from the bar before does not.
   `events` are { on, mids, tied }; the answer lines up with them, a Map of note → -1, 0 or 1 each. */
function barAccidentals(key, events) {
  const now = new Map(), out = events.map(() => new Map());
  events.map((e, i) => [e, i]).sort((a, b) => a[0].on - b[0].on).forEach(([e, i]) => e.mids.forEach(m => {
    if (e.tied && e.tied.has(m)) return;
    const s = staffStep(key, m), acc = staffAcc(key, m);
    if (acc !== (now.has(s) ? now.get(s) : key.inKey[((s % 7) + 7) % 7])) { out[i].set(m, acc); now.set(s, acc); }
  }));
  return out;
}

/* A length in grid columns as the note values it is written with, `sub` columns to a beat, `cols` to the
   bar: [{ on, dur }], to be tied together. A value starting on a beat may run on past others; one starting
   between beats stops at the next, unless it is a plain syncopation inside one half of the bar. */
function noteValues(on, dur, sub, cols, rest = false) {
  const out = [], end = Math.min(on + dur, cols), half = cols === 4 * sub ? 2 * sub : cols;
  const sizes = (rest ? [2, 1, 0.5, 0.25] : [4, 3, 2, 1.5, 1, 0.75, 0.5, 0.25]).map(x => x * sub).filter(Number.isInteger);
  if (rest && on === 0 && end === cols) return [{ on, dur: cols }];
  while (on < end) {
    const left = end - on, beat = sub - (on % sub);
    let room = left;
    if (on % sub) room = !rest && left === sub && on % half + left <= half ? left : Math.min(left, beat);
    // a rest or a half-bar note never hides the middle of the bar
    else if (on % half) room = Math.min(left, on % (2 * sub) && rest ? sub : half - on % half);
    const d = sizes.find(x => x <= room) || room;
    out.push({ on, dur: d }); on += d;
  }
  return out;
}
// the stretches of a bar where nothing sounds, as rests
function barRests(events, sub, cols) {
  const busy = Array(cols).fill(false), out = [];
  events.forEach(e => { for (let c = e.on; c < Math.min(cols, e.on + e.dur); c++) busy[c] = true; });
  for (let c = 0; c < cols; c++) if (!busy[c]) {
    let to = c; while (to < cols && !busy[to]) to++;
    out.push(...noteValues(c, to - c, sub, cols, true)); c = to;
  }
  return out;
}

export { GLYPHS, GLYPH_BASE, GLYPH_GAP, barAccidentals, barRests, noteValues, staffAcc, staffKey, staffStep };
