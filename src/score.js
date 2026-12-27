import { MODES, QSUF, chordIvs } from "./theory.js";
/* score — the Score tab: a song written out bar by bar on a grand staff, rather than a loop.

   Everything else in the app is built round the chord loop and the sections that repeat it, which
   is how dance music is made and not how most songs are. A song has a melody that runs for sixty
   bars without repeating itself and a left hand that changes its mind, so the Score is its own
   document: a treble part, a bass part, and a chord lane on the bass clef — as many bars of each as
   the song needs, added at the end or anywhere in the middle.

   Notes are written exactly as on the melody grid: one cell per grid column, a cell holding a list
   of pitches, and the same pitch in neighbouring cells is one held note. A pitch is a semitone
   above the part's own base (the key's tonic in that part's register), so changing key transposes
   the whole score with the rest of the song — and a chromatic note can still be written, unlike on
   the diatonic melody grid, because a song needs the odd one. The score remembers which mode it was
   written in (`mode`), so changing mode moves its notes to the new scale too: see scoreInMode.

   The chord lane is one token per column: "" for nothing new, "x" for silence, or "r:q" — a root
   in semitones above the tonic and a chord quality — taken from the chords the chord picker holds.
   A chord rings from where it is placed until the next token in the lane, across barlines, so one
   chord at the top of a bar holds the whole bar without having to be painted across it. */

const SCORE_ROWS = 25;                       // two octaves and the top tonic, per part
/* A bar moved by an octave can leave those two octaves, so a note may sit up to one octave either side
   of them. The grid grows rows to show it; the melody tools, which work inside the two, leave it be. */
const SCORE_LOW = -12, SCORE_HIGH = SCORE_ROWS - 1 + 12;
const inRows = s => s >= 0 && s < SCORE_ROWS;
const SCORE_PARTS = ["treble", "bass"];
const SCORE_BEATS = [2, 3, 4, 5, 6];
const SCORE_SUBS = [[2, "8ths"], [4, "16ths"]];
const SCORE_MAX_BARS = 512;

/* Voices, with a level each: a sampled instrument when the real sounds are loaded, a synth voice
   (or the sampled one's synth stand-in) when not. The synth bass voices are far quieter per note
   than a sampled bass — they are built to sit under a whole mix — so they carry their own lift. */
const SCORE_VOICES = {
  treble: [["acoustic_grand_piano", "Piano"], ["flute", "Flute"], ["violin", "Violin"], ["clarinet", "Clarinet"],
    ["alto_sax", "Alto sax"], ["trumpet", "Trumpet"], ["choir_aahs", "Choir"], ["electric_guitar_clean", "Clean guitar"],
    ["electric_piano_1", "Electric piano"], ["synth", "Synth lead"], ["sine", "Soft sine"], ["bell", "Bell"]],
  bass: [["acoustic_grand_piano", "Piano"], ["acoustic_bass", "Upright bass"], ["electric_bass_finger", "Electric bass"],
    ["cello", "Cello"], ["synth_bass_1", "Synth bass"], ["sub", "Sub (synth)"], ["moog", "Moog (synth)"]],
  chords: [["acoustic_grand_piano", "Piano"], ["electric_piano_1", "Electric piano"], ["acoustic_guitar_steel", "Acoustic guitar"],
    ["string_ensemble_1", "Strings"], ["drawbar_organ", "Organ"], ["pad_2_warm", "Warm pad"], ["ep", "EP (synth)"], ["warmpad", "Pad (synth)"]],
};
const SCORE_SYNTH_LIFT = { sub: 2.9, moog: 1.6 };
// how the chord lane plays a chord it holds: one sustained stack, a stack on every beat, or broken
const SCORE_CHORD_STYLES = [["hold", "Held"], ["beats", "On the beat"], ["arp", "Broken (arpeggio)"]];

const blankScoreBars = (n, cols) => Array.from({ length: n }, () => Array.from({ length: cols }, () => []));
const blankChordBars = (n, cols) => Array.from({ length: n }, () => Array.from({ length: cols }, () => ""));
const scoreCols = sc => sc.beats * sc.sub;
const scoreBars = sc => sc.treble.bars.length;

function newScore(beats = 4, sub = 2, n = 8) {
  const cols = beats * sub;
  return {
    beats, sub,
    treble: { bars: blankScoreBars(n, cols), instr: "acoustic_grand_piano", oct: 0, vol: 1, mute: false },
    bass: { bars: blankScoreBars(n, cols), instr: "acoustic_grand_piano", oct: 0, vol: 1, mute: false },
    chords: { bars: blankChordBars(n, cols), instr: "acoustic_grand_piano", vol: 0.8, mute: false, style: "hold" },
  };
}
const scoreEmpty = sc => !sc.treble.bars.some(b => b.some(c => c.length))
  && !sc.bass.bars.some(b => b.some(c => c.length)) && !sc.chords.bars.some(b => b.some(t => t && t !== "x"));

/* ---- bar operations ----
   Every one returns a new score and leaves the one it was handed alone, so the undo history (which
   compares serialised documents) always sees a fresh object and a held reference never changes
   under it. All three lanes move together: a bar is a bar of the whole song. */
const mapLanes = (sc, fn) => ({
  ...sc,
  treble: { ...sc.treble, bars: fn(sc.treble.bars, () => []) },
  bass: { ...sc.bass, bars: fn(sc.bass.bars, () => []) },
  chords: { ...sc.chords, bars: fn(sc.chords.bars, () => "") },
});
const copyBar = (bar, blank) => bar.map(c => (typeof blank() === "string" ? c : [...c]));
function addBars(sc, count = 1, at = null) {
  const n = scoreBars(sc), cols = scoreCols(sc);
  const k = Math.max(0, Math.min(count, SCORE_MAX_BARS - n));
  if (!k) return sc;
  const i = at == null ? n : Math.max(0, Math.min(n, at));
  const out = mapLanes(sc, (bars, blank) => [...bars.slice(0, i),
    ...Array.from({ length: k }, () => Array.from({ length: cols }, blank)), ...bars.slice(i)]);
  /* Bars added at the end arrive silent. The last chord would otherwise ring on through all of
     them — a chord holds until the next token — so they open on a stop. Bars inserted in the middle
     carry the chord before them instead, which is what a bar slipped into a phrase usually wants. */
  if (i === n) {
    const last = sc.chords.bars.flat().filter(Boolean).pop();
    if (last && last !== "x") out.chords.bars[n][0] = "x";
  }
  return out;
}
function removeBars(sc, at, count = 1) {
  const n = scoreBars(sc);
  const k = Math.max(0, Math.min(count, n - 1 - 0, n - at));   // a score always keeps one bar
  if (k <= 0 || at < 0 || at >= n) return sc;
  return mapLanes(sc, bars => [...bars.slice(0, at), ...bars.slice(at + k)]);
}
// copy bars at..at+count-1 and insert the copy straight after them
function duplicateBars(sc, at, count = 1) {
  const n = scoreBars(sc);
  if (at < 0 || at >= n) return sc;
  const k = Math.max(0, Math.min(count, n - at, SCORE_MAX_BARS - n));
  if (!k) return sc;
  return mapLanes(sc, (bars, blank) => [...bars.slice(0, at + k),
    ...bars.slice(at, at + k).map(b => copyBar(b, blank)), ...bars.slice(at + k)]);
}
function clearBars(sc, at, count = 1) {
  return mapLanes(sc, (bars, blank) => bars.map((b, i) =>
    (i >= at && i < at + count) ? b.map(() => blank()) : copyBar(b, blank)));
}
// move one bar to another position (the bars between shift up or down to make room)
function moveBar(sc, from, to) {
  const n = scoreBars(sc);
  if (from < 0 || from >= n || to < 0 || to >= n || from === to) return sc;
  return mapLanes(sc, bars => { const out = [...bars]; const [b] = out.splice(from, 1); out.splice(to, 0, b); return out; });
}
/* A new time signature or grid resolution. Columns are rescaled by position in the beat, so a note
   on beat 3 stays on beat 3 when the grid goes from eighths to sixteenths; beats past the end of a
   shorter bar are dropped, and a longer bar gains empty ones. */
function setScoreMeter(sc, beats, sub) {
  if (beats === sc.beats && sub === sc.sub) return sc;
  const cols = beats * sub, ratio = sub / sc.sub;
  const remap = (bars, blank) => bars.map(bar => {
    const out = Array.from({ length: cols }, blank);
    bar.forEach((cell, c) => {
      // a finer grid spreads each old cell over the columns it now covers, so a held note stays
      // held; a coarser one keeps only what lands on its own columns
      if (ratio < 1 && (c * sub) % sc.sub) return;
      const from = Math.round(c * ratio), span = typeof cell === "string" ? 1 : Math.max(1, ratio);
      for (let j = 0; j < span; j++) {
        const nc = from + j; if (nc >= cols) break;
        out[nc] = typeof cell === "string" ? (cell || out[nc]) : [...new Set([...out[nc], ...cell])];
      }
    });
    return out;
  });
  return { ...mapLanes(sc, remap), beats, sub };
}

/* ---- chords and the key ----
   A chord belongs to a mode when all its notes are in the scale. Taken to another mode, one that
   already belongs there stays; one that belonged to the old mode becomes the chord on the same degree
   (the C♯m of A major is the C of A minor), of the same kind where the new scale has it, else the plain
   triad. One that belongs to neither was borrowed on purpose: its root moves, its kind stays. */
const pc12 = s => ((s % 12) + 12) % 12;
const modeOrder = id => {
  const inn = MODES[id].semis;
  return [...inn, ...[...Array(12).keys()].filter(s => !inn.includes(s))];
};
const chordFits = (r, q, mode) => chordIvs(q).every(iv => MODES[mode].semis.includes(pc12(r + iv)));
function modeChord(r, q, from, to) {
  if (from === to || !MODES[from] || !MODES[to] || chordFits(r, q, to)) return { r, q };
  const a = MODES[from].semis, b = MODES[to].semis, root = modeOrder(to)[modeOrder(from).indexOf(pc12(r))];
  if (!chordFits(r, q, from)) return { r: root, q };
  const d = a.indexOf(pc12(r)), ivsAt = steps => steps.map(k => pc12(b[(d + k) % 7] - b[d])).join();
  const kind = steps => Object.keys(QSUF).find(k => chordIvs(k).map(pc12).join() === ivsAt(steps));
  return { r: root, q: kind(chordIvs(q).map(iv => (a.indexOf(pc12(r + iv)) - d + 7) % 7)) || kind([0, 2, 4]) || q };
}
/* Both parts and the chord lane, moved together. A note of the chord it is under goes wherever that
   chord's note goes, so a line that fitted its chords still does; any other is left to `other`. */
function moveWithChords(sc, from, to, other) {
  const lane = sc.chords ? sc.chords.bars : [], cols = (lane[0] || []).length, under = [];
  for (const c of chordSpans(lane)) {
    const n = modeChord(c.r, c.q, from, to), was = chordIvs(c.q), now = chordIvs(n.q), at = {};
    was.forEach((iv, k) => { if (k < now.length) at[pc12(c.r + iv)] = pc12(n.r + now[k]); });
    for (let i = 0; i < c.dur; i++) under[c.col + i] = at;
  }
  const move = (s, at) => {
    const p = pc12(s), t = at && at[p];
    if (t === undefined) return other(s);
    const out = s - p + t + (t - p > 6 ? -12 : t - p < -6 ? 12 : 0);
    return out < SCORE_LOW ? out + 12 : out > SCORE_HIGH ? out - 12 : out;
  };
  const part = p => ({ ...p, bars: p.bars.map((b, i) => b.map((c, j) => [...new Set(c.map(s => move(s, under[i * cols + j])))])) });
  const tok = t => { const c = parseChordTok(t); if (!c) return t; const n = modeChord(c.r, c.q, from, to); return `${n.r}:${n.q}`; };
  return { ...sc, mode: to, treble: part(sc.treble), bass: part(sc.bass),
    ...(sc.chords ? { chords: { ...sc.chords, bars: lane.map(b => b.map(tok)) } } : {}) };
}
/* The score in another mode. Every note keeps its scale degree — the third of C major becomes the
   third of C minor — and the five notes outside the old scale pair off, in order, with the five
   outside the new one, so two notes never land on each other and going back to the first mode gives
   back what was written. The placed chords move the same way, and the notes under a chord with it. A
   score that has no mode yet is simply taken to be in this one. */
function scoreInMode(sc, mode) {
  if (sc.mode === mode) return sc;
  if (!MODES[sc.mode] || !MODES[mode]) return { ...sc, mode };
  const from = modeOrder(sc.mode), to = modeOrder(mode);
  return moveWithChords(sc, sc.mode, mode, s => 12 * Math.floor(s / 12) + to[from.indexOf(pc12(s))]);
}
/* Scores written before placed chords followed the mode can hold the chords of A major over the notes
   of A minor. This says which key such chords are in — or null, for a chord or two borrowed on purpose:
   it takes two that are only at home in the other key, and the wrong chord on the tonic. */
function chordsOtherKey(sc) {
  const other = sc.mode === "aeolian" ? "ionian" : sc.mode === "ionian" ? "aeolian" : null;
  if (!other) return null;
  const all = [...new Set(sc.chords.bars.flat())].map(parseChordTok).filter(Boolean);
  const stray = all.filter(c => !chordFits(c.r, c.q, sc.mode) && chordFits(c.r, c.q, other));
  const home = all.some(c => c.r === 0 && chordFits(0, c.q, sc.mode));
  return stray.length >= 2 && (stray.some(c => c.r === 0) || !home) && (!home || stray.length >= 3) ? other : null;
}
/* …and brings chords and notes into one key, `mode`, whichever of the two is wanted. What is in it
   already stays put; only what is not moves over from the other. */
function scoreToKey(sc, from, mode) {
  const a = modeOrder(from), b = modeOrder(mode), inn = MODES[mode].semis;
  return moveWithChords(sc, from, mode, s => inn.includes(pc12(s)) ? s : 12 * Math.floor(s / 12) + b[a.indexOf(pc12(s))]);
}

/* ---- song form ----
   A score can be divided into sections: `form` is the running order, one { t, n, own } per section —
   its type, its length in bars, and whether it has gone its own way. The bars stay one flat list, so
   playback, the staff, MIDI and every tool read the score exactly as they do without a form.

   Sections of one type are the same music. Chorus 2 is not a copy of Chorus 1 that has to be kept up
   to date by hand: syncForm carries every edit made in one across to the others, and the operations
   that change a section's length change all of them. `own` takes one out of that — a last chorus with
   a different ending, a second verse with a new tune — and only that one. */
const SCORE_SECTIONS = { I: ["Intro", 4], V: ["Verse", 8], P: ["Pre-chorus", 4], C: ["Chorus", 8], B: ["Bridge", 8],
  S: ["Solo", 8], K: ["Break", 4], T: ["Tag", 4], O: ["Outro", 4], A: ["A section", 8], E: ["B section", 8], F: ["C section", 8],
  G: ["Groove", 8], R: ["Refrain", 4], U: ["Build", 8], D: ["Drop", 8], H: ["Head", 8], L: ["Loop", 8] };
// what ＋ Section offers; the rest arrive only from a structure made elsewhere in the app
const SCORE_ADD_SECTIONS = ["I", "V", "P", "C", "B", "S", "K", "T", "O"];
const SCORE_FORMS = [
  { id: "vc", name: "Verse and chorus", seq: "I4 V8 C8 V8 C8 O4" },
  { id: "vcb", name: "Verse, chorus and bridge", seq: "I4 V8 C8 V8 C8 B8 C8 O4" },
  { id: "vpcb", name: "With a pre-chorus", seq: "I4 V8 P4 C8 V8 P4 C8 B8 C8 C8 O4" },
  { id: "ballad", name: "Ballad — two verses first", seq: "I4 V8 V8 C8 V8 C8 B8 C8 O4" },
  { id: "hook", name: "Chorus first", seq: "C8 V8 C8 V8 C8 B8 C8" },
  { id: "folk", name: "Verses with a refrain", seq: "I4 V8 R4 V8 R4 V8 R4 O4" },
  { id: "aaba", name: "AABA, 32 bars", seq: "A8 A8 B8 A8" },
  { id: "blues", name: "12-bar blues, three times", seq: "V12 S12 V12" },
  { id: "aba", name: "ABA piano piece", seq: "A8 E8 A8" },
  { id: "rondo", name: "Rondo, ABACA", seq: "A8 E8 A8 F8 A8" },
];
const formOf = seq => seq.split(" ").map(x => ({ t: x[0], n: +x.slice(1) }));
const LANES = [...SCORE_PARTS, "chords"];
// each section with where it falls and what it is called: numbered when there is more than one
function formSpans(sc) {
  const total = {}, seen = {};
  const form = sc.form || [];
  form.forEach(s => { total[s.t] = (total[s.t] || 0) + 1; });
  let at = 0;
  return form.map((s, i) => {
    seen[s.t] = (seen[s.t] || 0) + 1;
    const from = at; at += s.n;
    return { ...s, i, from, to: at, name: (SCORE_SECTIONS[s.t] || ["Section"])[0] + (total[s.t] > 1 ? " " + seen[s.t] : ""),
      linked: !s.own && form.filter(o => o.t === s.t && !o.own).length > 1 };
  });
}
// one section's bars, every lane, as a list of sections that joinForm lays end to end again
const cutForm = sc => formSpans(sc).map(({ t, own, from, to }) =>
  ({ t, own: !!own, bars: Object.fromEntries(LANES.map(l => [l, sc[l].bars.slice(from, to)])) }));
const secLen = s => s.bars.chords.length;
const copyLanes = bars => Object.fromEntries(LANES.map(l => [l, bars[l].map(b => copyBar(b, l === "chords" ? () => "" : () => []))]));
function joinForm(sc, secs) {
  const n = secs.reduce((a, s) => a + secLen(s), 0);
  if (!secs.length || n > SCORE_MAX_BARS) return sc;
  const out = { ...sc, form: secs.map(s => ({ t: s.t, n: secLen(s), ...(s.own ? { own: true } : {}) })) };
  for (const l of LANES) out[l] = { ...sc[l], bars: secs.flatMap(s => s.bars[l]) };
  return out;
}
// an unwritten section opens on a stop, or the last chord before it would ring all the way through
const blankSection = (sc, t, n) => {
  const cols = scoreCols(sc), bars = { treble: blankScoreBars(n, cols), bass: blankScoreBars(n, cols), chords: blankChordBars(n, cols) };
  bars.chords[0][0] = "x";
  return { t, own: false, bars };
};
const sectionEmpty = s => !SCORE_PARTS.some(p => s.bars[p].some(b => b.some(c => c.length)))
  && !s.bars.chords.some(b => b.some(t => t && t !== "x"));
const sameGroup = (a, b) => a.t === b.t && !a.own && !b.own;
/* After an edit: whichever section of each linked type changed, the rest of its type follow. When an
   edit covered several of them at once the first is the one they all take. */
function syncForm(prev, next) {
  if (!next.form || next === prev || next.form !== prev.form || scoreBars(next) !== scoreBars(prev)) return next;
  const spans = formSpans(next).filter(s => s.linked);
  const changed = s => LANES.some(l => next[l].bars !== prev[l].bars && next[l].bars.slice(s.from, s.to).some((b, k) =>
    b !== prev[l].bars[s.from + k] && JSON.stringify(b) !== JSON.stringify(prev[l].bars[s.from + k])));
  const src = {};
  for (const s of spans) if (!src[s.t] && changed(s)) src[s.t] = s;
  if (!Object.keys(src).length) return next;
  const secs = cutForm(next);
  return joinForm(next, secs.map((s, i) => {
    const from = !s.own && src[s.t];
    return from && from.i !== i ? { ...s, bars: copyLanes(secs[from.i].bars) } : s;
  }));
}
/* A bar operation inside section i. It is handed that section alone, as a little score of its own, so
   it cannot reach over the section's edges; the result goes back into every section linked to it. */
function sectionOp(sc, i, fn) {
  const secs = cutForm(sc), me = secs[i];
  if (!me) return sc;
  const alone = { ...sc, form: undefined };
  for (const l of LANES) alone[l] = { ...sc[l], bars: me.bars[l] };
  const res = fn(alone);
  if (res === alone) return sc;
  const bars = Object.fromEntries(LANES.map(l => [l, res[l].bars]));
  return joinForm(sc, secs.map((s, j) => j === i ? { ...s, bars } : sameGroup(s, me) ? { ...s, bars: copyLanes(bars) } : s));
}
/* Give the score a structure. Nothing written is ever thrown away:
   · a score with no form yet goes into the first verse, or, when it is longer than one, is laid along
     the new sections from the top, with whatever is left over kept at the end;
   · a score that has a form hands each section its music by type, and any written section the new
     structure has no place for is kept at the end. */
function applyForm(sc, form) {
  const secs = [];
  const count = {};
  if (!sc.form) {
    const n = scoreEmpty(sc) ? 0 : scoreWritten(sc);
    const v = Math.max(0, form.findIndex(s => s.t === "V" || s.t === "A"));
    const fits = n <= form[v].n;
    const lanes = (from, len) => copyLanes(Object.fromEntries(LANES.map(l => [l, sc[l].bars.slice(from, from + len)])));
    const place = (s, bars) => {                       // written bars at the head of an otherwise blank section
      const sec = blankSection(sc, s.t, Math.max(1, s.n));
      if (secLen({ bars }) < 1) return sec;
      const k = secLen({ bars });
      if (k < s.n) for (const l of LANES) sec.bars[l].splice(0, k, ...bars[l]);
      else sec.bars = bars;
      // stop a chord left ringing at the end of what was written, or one from the section before
      const last = bars.chords.flat().filter(Boolean).pop();
      if (k < s.n && last && last !== "x") sec.bars.chords[k][0] = "x";
      if (fits && !last) sec.bars.chords[0][0] = "x";
      return sec;
    };
    let at = 0;
    form.forEach((s, i) => {
      const twin = secs.find(o => o.t === s.t && !o.own);
      const take = fits ? (i === v ? n : 0) : Math.min(s.n, Math.max(0, n - at));
      const sec = place(s, lanes(fits ? 0 : at, take));
      at += s.n;
      if (!take && twin) secs.push({ ...sec, bars: copyLanes(twin.bars) });
      else secs.push({ ...sec, own: !!twin });
    });
    if (!fits && at < n) secs.push({ t: "T", own: true, bars: lanes(at, n - at) });
    return joinForm(sc, secs);
  }
  const old = cutForm(sc), used = new Set();
  const nth = {};
  old.forEach(s => { nth[s.t] = (nth[s.t] || 0) + 1; s.k = nth[s.t]; });
  form.forEach(s => {
    count[s.t] = (count[s.t] || 0) + 1;
    const own = old.find(o => o.t === s.t && o.own && o.k === count[s.t] && !sectionEmpty(o));
    const rep = old.find(o => o.t === s.t && !o.own && !sectionEmpty(o));
    const hit = own || rep;
    if (hit) { used.add(own || "=" + s.t); secs.push({ t: s.t, own: !!own, bars: copyLanes(hit.bars) }); }
    else secs.push(blankSection(sc, s.t, s.n));
  });
  old.forEach(o => {
    const id = o.own ? o : "=" + o.t;
    if (sectionEmpty(o) || used.has(id)) return;
    used.add(id); secs.push({ t: o.t, own: o.own, bars: copyLanes(o.bars) });
  });
  return joinForm(sc, secs);
}
// back to one unbroken run of bars, all of them kept
const dropForm = sc => { const { form, ...rest } = sc; return rest; };   // eslint-disable-line no-unused-vars
const editForm = fn => (sc, i, ...a) => { const secs = cutForm(sc); return secs[i] ? joinForm(sc, fn(secs, i, sc, ...a) || secs) : sc; };
// a new section after section i: the music of its type when there is some, blank when not
const addSection = editForm((secs, i, sc, t) => {
  const twin = secs.find(s => s.t === t && !s.own);
  return [...secs.slice(0, i + 1), twin ? { ...twin, bars: copyLanes(twin.bars) } : blankSection(sc, t, SCORE_SECTIONS[t][1]), ...secs.slice(i + 1)];
});
const removeSection = editForm((secs, i) => (secs.length > 1 ? secs.filter((_, j) => j !== i) : secs));
const moveSection = editForm((secs, i, sc, d) => {
  const to = i + d; if (to < 0 || to >= secs.length) return secs;
  const out = [...secs]; const [s] = out.splice(i, 1); out.splice(to, 0, s); return out;
});
/* Take a section out of its group, keeping its music, or put it back, taking on the group's. A group
   that is all on its own ways has nothing to rejoin, so the section simply becomes the first of it. */
const ownSection = editForm((secs, i, sc, own) => secs.map((s, j) => {
  if (j !== i) return s;
  const twin = secs.find((o, k) => k !== i && o.t === s.t && !o.own);
  return own || !twin ? { ...s, own } : { ...s, own: false, bars: copyLanes(twin.bars) };
}));
// a section's length, and with it every section linked to it
const resizeSection = (sc, i, n) => sectionOp(sc, i, one => {
  const k = scoreBars(one);
  return n > k ? addBars(one, n - k) : removeBars(one, n, k - n);
});

/* ---- reading the parts out ---- */
const partBase = (part, tonic) => (part === "bass" ? 36 + tonic : (tonic >= 7 ? 48 : 60) + tonic);
const partMidi = (sc, part, tonic, semi) => partBase(part, tonic) + 12 * (sc[part].oct || 0) + semi;
// every note in a part as { col, dur, semi } — col counted from the top of the score, and a note
// held across a barline is one note, the way it plays
function partNotes(bars) {
  const flat = bars.flat();
  const out = [];
  flat.forEach((cell, i) => cell.forEach(s => {
    if (i > 0 && flat[i - 1].includes(s)) return;
    let run = 1; while (i + run < flat.length && flat[i + run].includes(s)) run++;
    out.push({ col: i, dur: run, semi: s });
  }));
  return out;
}
/* ---- how a part is played ----
   The grid says which notes and where; the feel says how long each is held. It is a way of playing,
   not an edit: the notes, the stave and every tool see what was drawn, and "As drawn" is always one
   tap back. `cols` is the length in columns; `extra` is seconds on top, for running into the next. */
const NOTE_FEELS = [
  { id: "written", name: "As drawn", desc: "Each note lasts exactly as long as you drew it." },
  { id: "short", name: "Short and bouncy", desc: "Under half length, with air after every note. Playful and dancey (staccato)." },
  { id: "light", name: "Light", desc: "A little shorter than drawn, so each note is separate without being clipped." },
  { id: "smooth", name: "Smooth", desc: "Every note melts into the next. Singing, gentle (legato)." },
  { id: "ring", name: "Let it ring", desc: "Each note carries on until the next one starts, filling the gaps. Dreamy, like holding the pedal." },
  { id: "groove", name: "Groove", desc: "Full notes on the beat, short ones in between. Gives a plain line some bounce." },
];
function feelLength(sc, part, nt, next) {
  const feel = sc[part].feel || "written", joined = next === nt.col + nt.dur;
  const drawn = { cols: nt.dur, extra: joined ? 0.12 : 0.05 };
  if (feel === "short") return { cols: nt.dur * 0.45, extra: 0 };
  if (feel === "light") return { cols: nt.dur * 0.72, extra: 0 };
  if (feel === "smooth") return { cols: nt.dur, extra: 0.3 };
  if (feel === "ring") return { cols: Math.max(nt.dur, Math.min((next == null ? Infinity : next) - nt.col, 2 * scoreCols(sc))), extra: 0.15 };
  if (feel === "groove" && nt.col % sc.sub) return { cols: nt.dur * 0.4, extra: 0 };
  return drawn;
}
// a part's notes with the length each is played for; the next onset is of any pitch
function playedNotes(sc, part) {
  const notes = partNotes(sc[part].bars), onsets = [...new Set(notes.map(n => n.col))];
  let k = 0;
  return notes.map(nt => {
    while (k < onsets.length && onsets[k] <= nt.col) k++;
    return { ...nt, ...feelLength(sc, part, nt, onsets[k]) };
  });
}
const parseChordTok = tok => {
  if (!tok || tok === "x") return null;
  const [r, q] = tok.split(":");
  return { r: +r, q: q || "maj" };
};
const chordTok = (root, quality, tonic) => `${((root - tonic) % 12 + 12) % 12}:${quality}`;
// every chord in the lane as { col, dur, r, q } — each rings until the next token or the end
function chordSpans(bars) {
  const flat = bars.flat();
  const out = [];
  let cur = null;
  flat.forEach((tok, i) => {
    if (!tok) return;
    if (cur) { cur.dur = i - cur.col; cur = null; }
    const ch = parseChordTok(tok);
    if (ch) { cur = { col: i, dur: flat.length - i, ...ch }; out.push(cur); }
  });
  return out;
}
/* The chord as the left hand plays it: root in the bass clef (E2 up to D♯3), the rest of the chord
   stacked closely above it — a 9th chord's ninth lands round middle C, still on the bass staff. */
function chordVoicing(r, q, tonic) {
  let root = 36 + ((tonic + r) % 12 + 12) % 12;
  if (root < 40) root += 12;
  return chordIvs(q).map(iv => root + iv);
}

/* One bar of one part, said again: copied over the `times` bars after it, adding bars at the end when
   there are not that many. The other parts keep what they have. */
function repeatBar(sc, part, at, times) {
  const short = at + 1 + times - scoreBars(sc);
  const out = short > 0 ? addBars(sc, short) : sc;
  if (scoreBars(out) < at + 1 + times) return sc;
  return { ...out, [part]: { ...out[part], bars: out[part].bars.map((b, i) =>
    i > at && i <= at + times ? sc[part].bars[at].map(c => [...c]) : b) } };
}
/* 🔁 under a bar. Nothing looping: loop that bar. A bar outside the loop: stretch to take it in, unless
   it is in another section, where a loop of its own is what was meant. A bar inside: only that bar;
   and that bar again: stop. */
function tapLoop(loop, bar, group = () => 0) {
  const one = { a: bar, b: bar };
  if (!loop || loop === "sec" || group(loop.a) !== group(bar)) return one;
  if (bar < loop.a || bar > loop.b) return { a: Math.min(loop.a, bar), b: Math.max(loop.b, bar) };
  return loop.a === loop.b ? null : one;
}
// one bar of one part, up or down an octave; unchanged when any of its notes has no further to go
function octaveBar(sc, part, at, dir) {
  const bar = sc[part].bars[at], all = bar.flat().map(s => s + 12 * dir);
  if (!all.length || all.some(s => s < SCORE_LOW || s > SCORE_HIGH)) return sc;
  return { ...sc, [part]: { ...sc[part], bars: sc[part].bars.map((b, i) => i === at ? b.map(c => c.map(s => s + 12 * dir)) : b) } };
}
/* Copy and paste. A copied bar remembers the mode it was written in, so pasted after a change of mode
   it lands in the new scale as if it had been there all along; the key needs nothing, because notes
   are kept as distances from it. It replaces the bar it lands on, in that part only. */
const copyScoreBar = (sc, part, at) => ({ part, at, cols: scoreCols(sc), mode: sc.mode, bar: sc[part].bars[at].map(c => [...c]) });
function pasteBar(sc, part, at, clip) {
  if (!clip || clip.cols !== scoreCols(sc)) return sc;
  const [bar] = scoreInMode({ mode: clip.mode, treble: { bars: [clip.bar] }, bass: { bars: [] } }, sc.mode).treble.bars;
  return { ...sc, [part]: { ...sc[part], bars: sc[part].bars.map((b, i) => i === at ? bar.map(c => [...c]) : b) } };
}
/* ---- how much of the score is written ----
   Bars from the top to the last one with anything placed in it — what 🔁 Loop goes round when it is
   not told where to turn back, so the empty bars waiting at the end are not played as silence. A
   chord counts from where it is placed, not for as long as it would ring; a ✕ counts only when it
   is ending a chord. An empty score counts whole. */
function scoreWritten(sc) {
  let end = 0;
  for (const p of SCORE_PARTS) sc[p].bars.flat().forEach((c, i) => { if (c.length) end = Math.max(end, i + 1); });
  let ringing = false;
  sc.chords.bars.flat().forEach((tok, i) => {
    if (!tok) return;
    if (tok !== "x") { end = Math.max(end, i + 1); ringing = true; }
    else if (ringing) { end = Math.max(end, i); ringing = false; }
  });
  return Math.ceil(end / scoreCols(sc)) || scoreBars(sc);
}

/* ---- suggestions ----
   What a suggested line is written over: the chord sounding at every column, bar by bar, from the
   chord lane. A bar with no chord anywhere in it borrows the loop's own (one chord a bar, round and
   round), so a line can be suggested before any chord has been placed. `loop` is [{ r, q }]. */
function scoreChordMap(sc, loop = []) {
  const cols = scoreCols(sc), n = scoreBars(sc);
  const flat = Array.from({ length: n * cols }, () => null);
  for (const ch of chordSpans(sc.chords.bars)) for (let i = 0; i < ch.dur; i++) flat[ch.col + i] = { r: ch.r, q: ch.q };
  return Array.from({ length: n }, (_, b) => {
    const bar = flat.slice(b * cols, (b + 1) * cols);
    return bar.some(Boolean) || !loop.length ? bar : bar.map(() => loop[b % loop.length]);
  });
}
/* The melody tools work in scale steps, so the score's parts are handed to them that way: 0 is the
   tonic at the bottom of the grid, 7 the one above it, 14 the top. Notes outside the key have no
   step, and nor do notes moved outside the two octaves; they are left out on the way in and put back where they were on the way out. */
const SCORE_STEPS = 15;
const scoreSteps = (bars, semis) => bars.map(bar => bar.map(cell => cell
  .map(s => { const i = inRows(s) ? semis.indexOf(s % 12) : -1; return i < 0 ? null : i + 7 * Math.floor(s / 12); })
  .filter(d => d != null)));
const stepsToScore = (degBars, semis, old = []) => degBars.map((bar, b) => bar.map((cell, c) => [
  ...cell.map(d => semis[d % 7] + 12 * Math.floor(d / 7)),
  ...((old[b] && old[b][c]) || []).filter(s => !inRows(s) || !semis.includes(s % 12))]));
/* A melody pattern writes scale degrees inside one octave; the score has two. This lays each degree
   in whichever octave keeps the line moving smoothly, with a gentle pull to the middle of the grid
   so it does not drift off an end. Only the key's own notes can come out, because only the scale's
   semitones go in. */
function melodyToScore(degBars, semis) {
  let prev = 9;
  return degBars.map(bar => bar.map(cell => cell.map(d => {
    let best = semis[d], cost = Infinity;
    for (let s = semis[d]; s < SCORE_ROWS; s += 12) {
      const c = Math.abs(s - prev) + 0.35 * Math.abs(s - 9);
      if (c < cost) { cost = c; best = s; }
    }
    return (prev = best);
  })));
}
/* Basslines for the bass part. Each is given the length of one chord in beats and says where its
   notes fall — [beat, length, token] — with R the root, T the third, F the fifth, O the octave.
   Neighbouring cells of one pitch are one held note, so a repeated note always leaves a gap. */
const stepsOf = (len, step, f) => Array.from({ length: Math.ceil(len / step) }, (_, i) => f(i * step, i));
const SCORE_BASSLINES = [
  { id: "root", name: "Held roots", desc: "One long root under each chord. The plainest thing that works, and the right choice under a busy tune.",
    cells: len => [[0, len, "R"]] },
  { id: "pulse", name: "Pulsing roots", desc: "The root on every beat, cut short so each one is heard. Steady, and good under held chords.",
    cells: len => stepsOf(len, 1, b => [b, 0.5, "R"]) },
  { id: "rootfifth", name: "Root and fifth", desc: "Root, then fifth, two beats each: the left hand of country, folk and most campfire songs.",
    cells: len => stepsOf(len, 2, (b, i) => [b, 2, i % 2 ? "F" : "R"]) },
  { id: "octave", name: "Octave bounce", desc: "Root and octave, turn about, in eighths. The house and disco line, and a strong piano left hand.",
    cells: len => stepsOf(len, 0.5, (b, i) => [b, 0.5, i % 2 ? "O" : "R"]) },
  { id: "rolling", name: "Rolling left hand", desc: "Root, fifth, octave, fifth in eighths: the flowing piano-ballad accompaniment.",
    cells: len => stepsOf(len, 0.5, (b, i) => [b, 0.5, "RFOF"[i % 4]]) },
  { id: "push", name: "3 + 3 + 2 push", desc: "Three uneven notes a bar, leaning over the beat. The pulse under a great deal of modern pop.",
    cells: len => stepsOf(len, 4, b => [[b, 1.5, "R"], [b + 1.5, 1.5, "O"], [b + 3, 1, "F"]]).flat() },
  { id: "arp", name: "Up the chord", desc: "Root, third, fifth, octave, one a beat. Spells the harmony out when the chords are sparse.",
    cells: len => stepsOf(len, 1, (b, i) => [b, 1, "RTFO"[i % 4]]) },
  { id: "walk", name: "Walking bass", desc: "A note on every beat, the last one a step away from the next chord's root, so each bar leads into the next.",
    cells: len => stepsOf(len, 1, (b, i) => [b, 1, b > 0 && b + 1 >= len ? "W" : "RTFT"[i % 4]]) },
];
function suggestBassline(sc, id, from, count, semis, loop = []) {
  const line = SCORE_BASSLINES.find(x => x.id === id) || SCORE_BASSLINES[0];
  const cols = scoreCols(sc), map = scoreChordMap(sc, loop).flat();
  const same = (a, b) => a && b && a.r === b.r && a.q === b.q;
  const out = blankScoreBars(count, cols);
  const end = Math.min(map.length, (from + count) * cols);
  for (let i = from * cols; i < end;) {
    // one chord, within one bar: the line starts again at every barline and every change
    const ch = map[i], barEnd = (Math.floor(i / cols) + 1) * cols;
    let j = i + 1; while (j < barEnd && j < end && same(map[j], ch)) j++;
    if (!ch) { while (i < j) i++; continue; }
    const iv = chordIvs(ch.q), at = { R: ch.r, T: ch.r + iv[1], F: ch.r + iv[2], O: ch.r + 12 };
    const len = j - i;
    let prev = null;
    for (const [beat, dur, tok] of line.cells(len / sc.sub)) {
      const c = Math.round(beat * sc.sub);
      if (c >= len) continue;
      let s = at[tok];
      if (tok === "W") {
        // step into the next root from whichever neighbouring scale note is nearer the line
        const next = (map[j] || ch).r;
        const steps = [];
        for (let k = 0; k < SCORE_ROWS; k++) if (semis.includes(k % 12) && k !== prev
          && (Math.abs(k - next) === 1 || Math.abs(k - next) === 2)) steps.push(k);
        s = steps.sort((a, b) => Math.abs(a - prev) - Math.abs(b - prev))[0];
        if (s == null) s = at.R;               // nothing beside it in the scale: come home instead
      }
      prev = s;
      for (let k = 0; k < Math.max(1, Math.round(dur * sc.sub)) && c + k < len; k++) {
        const col = i - from * cols + c + k;
        out[Math.floor(col / cols)][col % cols] = [s];
      }
    }
    i = j;
  }
  return out;
}
// put suggested bars into a part from bar `from` on; `gapsOnly` leaves bars that already have notes
function writeScoreBars(sc, part, from, bars, gapsOnly = false) {
  return { ...sc, [part]: { ...sc[part], bars: sc[part].bars.map((b, i) => {
    const nb = bars[i - from];
    return !nb || (gapsOnly && b.some(c => c.length)) ? b : nb;
  }) } };
}

/* ---- per-bar view for the staff ----
   Each bar's treble events, bass events (single notes and chord stacks together) and the names of
   the chords sounding in it, with the column each starts at (`marks`). A note held over a barline is
   in both bars as the part each covers, listed in `out` of the first and `tied` of the second. */
function scoreStaffBars(sc, tonic, nameOf) {
  const cols = scoreCols(sc), n = scoreBars(sc);
  const out = Array.from({ length: n }, () => ({ tre: [], bas: [], names: [], marks: [] }));
  const clip = (col, dur, push) => {
    for (let c = col; c < col + dur;) {
      const bar = Math.floor(c / cols), on = c % cols;
      if (bar >= n) break;
      const d = Math.min(col + dur - c, cols - on);
      push(bar, on, d, c === col, c + d < col + dur && bar + 1 < n);
      c += d;
    }
  };
  for (const part of SCORE_PARTS) {
    if (sc[part].mute) continue;
    for (const nt of partNotes(sc[part].bars)) {
      const midi = partMidi(sc, part, tonic, nt.semi);
      clip(nt.col, nt.dur, (bar, on, dur, first, more) =>
        out[bar][part === "treble" ? "tre" : "bas"].push({ on, dur, mids: [midi], kind: "note", first, more }));
    }
  }
  for (const ch of chordSpans(sc.chords.bars)) {
    const mids = chordVoicing(ch.r, ch.q, tonic);
    clip(ch.col, ch.dur, (bar, on, dur, first, more) => {
      if (!sc.chords.mute) out[bar].bas.push({ on, dur, mids, kind: "chord", first, more });
      const nm = nameOf(ch.r, ch.q);
      if (first || on === 0) { out[bar].names.push(nm); out[bar].marks.push({ on, name: nm, r: ch.r, q: ch.q }); }
    });
  }
  // stack whatever shares an onset and a length, the way the melody stave does
  const merge = evs => {
    const g = {};
    evs.forEach(e => {
      const k = e.on + "_" + e.dur;
      const x = g[k] = g[k] || { on: e.on, dur: e.dur, mids: [], chordMids: new Set(), out: new Set(), tied: new Set() };
      e.mids.forEach(m => { if (!x.mids.includes(m)) x.mids.push(m); if (e.kind === "chord") x.chordMids.add(m);
        if (e.more) x.out.add(m); if (!e.first) x.tied.add(m); });
    });
    return Object.values(g).map(x => ({ ...x, mids: x.mids.sort((a, b) => a - b) })).sort((a, b) => a.on - b.on || a.dur - b.dur);
  };
  return out.map(m => ({ tre: merge(m.tre), bas: merge(m.bas), names: m.names, marks: m.marks }));
}

/* ---- save / link packing ----
   Parts pack to flat [bar, col, semi] triples and the chord lane to one dot-joined string per bar,
   the same tricks that keep a whole song inside a link. */
const packNotes = bars => {
  const c = [];
  bars.forEach((bar, bi) => bar.forEach((cell, ci) => cell.forEach(s => c.push(bi, ci, s))));
  return c;
};
const unpackNotes = (c, n, cols) => {
  const out = blankScoreBars(n, cols);
  for (let i = 0; i + 2 < (c || []).length; i += 3) {
    const cell = out[c[i]] && out[c[i]][c[i + 1]];
    if (cell && !cell.includes(c[i + 2])) cell.push(c[i + 2]);
  }
  return out;
};
const packPart = p => ({ c: packNotes(p.bars), i: p.instr, o: p.oct || 0, v: p.vol == null ? 1 : p.vol, m: p.mute ? 1 : 0,
  ...(p.feel && p.feel !== "written" ? { f: p.feel } : {}) });
function packScore(sc) {
  if (!sc) return null;
  const p = packScoreRaw(sc);
  // an untouched score costs nothing in a link or a saved sketch
  if (JSON.stringify(p) === UNTOUCHED && !sc.form) return null;
  if (sc.form) p.f = sc.form.map(s => [s.t, s.n, s.own ? 1 : 0]);
  return sc.mode ? { ...p, k: sc.mode } : p;
}
function packScoreRaw(sc) {
  return {
    b: sc.beats, s: sc.sub, n: scoreBars(sc),
    t: packPart(sc.treble), l: packPart(sc.bass),
    h: { c: sc.chords.bars.map(b => b.join(".")), i: sc.chords.instr, v: sc.chords.vol, m: sc.chords.mute ? 1 : 0, y: sc.chords.style },
  };
}
const UNTOUCHED = JSON.stringify(packScoreRaw(newScore()));
function unpackScore(p) {
  if (!p || !p.n) return newScore();
  const beats = SCORE_BEATS.includes(p.b) ? p.b : 4, sub = p.s === 4 ? 4 : 2, cols = beats * sub;
  const n = Math.max(1, Math.min(SCORE_MAX_BARS, p.n | 0));
  const base = newScore(beats, sub, n);
  const part = (q, dflt) => !q ? dflt : {
    bars: unpackNotes(q.c, n, cols), instr: q.i || dflt.instr, oct: q.o || 0, vol: q.v == null ? 1 : q.v, mute: !!q.m,
    ...(NOTE_FEELS.some(f => f.id === q.f) ? { feel: q.f } : {}) };
  const h = p.h || {};
  const chordBars = Array.from({ length: n }, (_, bi) => {
    const row = String((h.c || [])[bi] || "").split(".");
    return Array.from({ length: cols }, (_, ci) => row[ci] || "");
  });
  return {
    beats, sub,
    treble: part(p.t, base.treble), bass: part(p.l, base.bass),
    chords: { bars: chordBars, instr: h.i || base.chords.instr, vol: h.v == null ? base.chords.vol : h.v,
      mute: !!h.m, style: SCORE_CHORD_STYLES.some(([k]) => k === h.y) ? h.y : "hold" },
    ...(MODES[p.k] ? { mode: p.k } : {}),
    // a running order that does not add up to the bars there are is no use to anything
    ...(Array.isArray(p.f) && p.f.length && p.f.every(s => SCORE_SECTIONS[s[0]] && s[1] > 0) && p.f.reduce((a, s) => a + s[1], 0) === n
      ? { form: p.f.map(([t, len, own]) => ({ t, n: len, ...(own ? { own: true } : {}) })) } : {}),
  };
}

/* ---- MIDI ----
   The score as three tracks for midiBytes: the two parts as column lists of absolute notes, and
   the chord lane as timed notes (beats), played the way the chord style plays them. */
function scoreMidiParts(sc, tonic) {
  const cols = scoreCols(sc), n = scoreBars(sc);
  const colsOf = part => {
    const out = Array.from({ length: n * cols }, () => []);
    if (!sc[part].mute) sc[part].bars.flat().forEach((cell, i) => cell.forEach(s => out[i].push(partMidi(sc, part, tonic, s))));
    return out;
  };
  const notes = [];
  if (!sc.chords.mute) for (const ch of chordSpans(sc.chords.bars))
    for (const ev of chordHits(sc, ch)) chordVoicing(ch.r, ch.q, tonic).forEach((note, j) => {
      if (ev.arp != null && ev.arp !== j) return;
      notes.push({ t: ev.col / sc.sub, dur: ev.dur / sc.sub, note, vel: 72 });
    });
  // the length each note is played for, looked up by where it starts
  const lensOf = part => {
    if ((sc[part].feel || "written") === "written") return null;
    const at = new Map(playedNotes(sc, part).map(nt => [nt.col + ":" + partMidi(sc, part, tonic, nt.semi), nt.cols]));
    return (col, note) => at.get(col + ":" + note);
  };
  return { treble: colsOf("treble"), bass: colsOf("bass"), trebleLen: lensOf("treble"), bassLen: lensOf("bass"), chordNotes: notes };
}
/* Where a held chord actually sounds, per its style: one hit for the whole span, a hit on every
   beat, or one chord tone a column, walking up and down the stack (arp: the index of the tone). */
function chordHits(sc, ch) {
  const style = sc.chords.style || "hold";
  if (style === "hold") return [{ col: ch.col, dur: ch.dur, arp: null }];
  const out = [];
  if (style === "beats") {
    for (let c = ch.col; c < ch.col + ch.dur;) {
      const nextBeat = (Math.floor(c / sc.sub) + 1) * sc.sub;
      const d = Math.min(nextBeat, ch.col + ch.dur) - c;
      out.push({ col: c, dur: d, arp: null });
      c += d;
    }
    return out;
  }
  const size = chordIvs(ch.q).length;
  const walk = [...Array(size).keys(), ...[...Array(size).keys()].slice(1, -1).reverse()];
  // a broken chord moves in eighths whatever the grid, so sixteenths don't make it twice as busy
  const step = Math.max(1, sc.sub / 2);
  for (let c = ch.col, k = 0; c < ch.col + ch.dur; c += step, k++)
    out.push({ col: c, dur: Math.min(step, ch.col + ch.dur - c), arp: walk[k % walk.length] });
  return out;
}

export { SCORE_ADD_SECTIONS, SCORE_FORMS, SCORE_SECTIONS, addSection, applyForm, dropForm, formOf, formSpans, moveSection, ownSection, removeSection, resizeSection, sectionOp, syncForm, SCORE_BASSLINES, SCORE_BEATS, SCORE_STEPS, SCORE_CHORD_STYLES, SCORE_MAX_BARS, SCORE_PARTS, SCORE_ROWS, SCORE_SUBS, SCORE_SYNTH_LIFT, SCORE_VOICES, addBars, blankChordBars, blankScoreBars, chordHits, chordSpans, chordTok, chordVoicing, clearBars, duplicateBars, melodyToScore, moveBar, newScore, packScore, parseChordTok, partBase, partMidi, partNotes, playedNotes, NOTE_FEELS, removeBars, repeatBar, octaveBar, tapLoop, copyScoreBar, pasteBar, SCORE_LOW, SCORE_HIGH, scoreBars, scoreChordMap, scoreCols, scoreEmpty, scoreInMode, modeChord, chordFits, chordsOtherKey, scoreToKey, scoreMidiParts, scoreStaffBars, scoreSteps, scoreWritten, setScoreMeter, stepsToScore, suggestBassline, unpackScore, writeScoreBars };
