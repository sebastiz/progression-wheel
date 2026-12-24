import { MODES, chordIvs } from "./theory.js";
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
  && !sc.bass.bars.some(b => b.some(c => c.length)) && !sc.chords.bars.some(b => b.some(Boolean));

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

/* The score in another mode. Every note keeps its scale degree — the third of C major becomes the
   third of C minor — and the five notes outside the old scale pair off, in order, with the five
   outside the new one. That makes it a one-to-one swap of the twelve semitones, so two notes never
   land on each other and going back to the first mode gives back exactly what was written. A score
   that has no mode yet is simply taken to be in this one. The chord lane is left alone, as the
   loop's own chords are: the mode is the scale the melody is written against. */
function scoreInMode(sc, mode) {
  if (sc.mode === mode) return sc;
  if (!MODES[sc.mode] || !MODES[mode]) return { ...sc, mode };
  const order = id => {
    const inn = MODES[id].semis;
    return [...inn, ...[...Array(12).keys()].filter(s => !inn.includes(s))];
  };
  const from = order(sc.mode), to = order(mode);
  const move = s => 12 * Math.floor(s / 12) + to[from.indexOf(((s % 12) + 12) % 12)];
  const part = p => ({ ...p, bars: p.bars.map(b => b.map(c => c.map(move))) });
  return { ...sc, mode, treble: part(sc.treble), bass: part(sc.bass) };
}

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

/* ---- per-bar view for the staff ----
   Each bar's treble events, bass events (single notes and chord stacks together) and the names of
   the chords sounding in it. A note held over a barline is shown in both bars, as the part it
   covers — there are no ties on this stave. */
function scoreStaffBars(sc, tonic, nameOf) {
  const cols = scoreCols(sc), n = scoreBars(sc);
  const out = Array.from({ length: n }, () => ({ tre: [], bas: [], names: [] }));
  const clip = (col, dur, push) => {
    for (let c = col; c < col + dur;) {
      const bar = Math.floor(c / cols), on = c % cols;
      if (bar >= n) break;
      const d = Math.min(col + dur - c, cols - on);
      push(bar, on, d, c === col);
      c += d;
    }
  };
  for (const part of SCORE_PARTS) {
    if (sc[part].mute) continue;
    for (const nt of partNotes(sc[part].bars)) {
      const midi = partMidi(sc, part, tonic, nt.semi);
      clip(nt.col, nt.dur, (bar, on, dur) =>
        out[bar][part === "treble" ? "tre" : "bas"].push({ on, dur, mids: [midi], kind: "note" }));
    }
  }
  for (const ch of chordSpans(sc.chords.bars)) {
    const mids = chordVoicing(ch.r, ch.q, tonic);
    clip(ch.col, ch.dur, (bar, on, dur, first) => {
      if (!sc.chords.mute) out[bar].bas.push({ on, dur, mids, kind: "chord" });
      const nm = nameOf(ch.r, ch.q);
      if (first || on === 0) out[bar].names.push(nm);
    });
  }
  // stack whatever shares an onset and a length, the way the melody stave does
  const merge = evs => {
    const g = {};
    evs.forEach(e => {
      const k = e.on + "_" + e.dur;
      const x = g[k] = g[k] || { on: e.on, dur: e.dur, mids: [], chordMids: new Set() };
      e.mids.forEach(m => { if (!x.mids.includes(m)) x.mids.push(m); if (e.kind === "chord") x.chordMids.add(m); });
    });
    return Object.values(g).map(x => ({ ...x, mids: x.mids.sort((a, b) => a - b) })).sort((a, b) => a.on - b.on || a.dur - b.dur);
  };
  return out.map(m => ({ tre: merge(m.tre), bas: merge(m.bas), names: m.names }));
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
const packPart = p => ({ c: packNotes(p.bars), i: p.instr, o: p.oct || 0, v: p.vol == null ? 1 : p.vol, m: p.mute ? 1 : 0 });
function packScore(sc) {
  if (!sc) return null;
  const p = packScoreRaw(sc);
  // an untouched score costs nothing in a link or a saved sketch
  if (JSON.stringify(p) === UNTOUCHED) return null;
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
    bars: unpackNotes(q.c, n, cols), instr: q.i || dflt.instr, oct: q.o || 0, vol: q.v == null ? 1 : q.v, mute: !!q.m };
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
  return { treble: colsOf("treble"), bass: colsOf("bass"), chordNotes: notes };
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

export { SCORE_BEATS, SCORE_CHORD_STYLES, SCORE_MAX_BARS, SCORE_PARTS, SCORE_ROWS, SCORE_SUBS, SCORE_SYNTH_LIFT, SCORE_VOICES, addBars, blankChordBars, blankScoreBars, chordHits, chordSpans, chordTok, chordVoicing, clearBars, duplicateBars, moveBar, newScore, packScore, parseChordTok, partBase, partMidi, partNotes, removeBars, scoreBars, scoreCols, scoreEmpty, scoreInMode, scoreMidiParts, scoreStaffBars, setScoreMeter, unpackScore };
