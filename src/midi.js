/* midi — Writing a Standard MIDI File by hand, and reading a melody back out of one.
*/
import { DRUM_MIDI, PERC_MIDI, KIT_PROGRAM, accentAt } from "./patterns.js";
import { chordIvs } from "./theory.js";

/* ===== midi export ===== */
const vlq = n => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
// meloCols (optional): flat list of eighth-columns aligned to bars × (beatsPerBar*2),
// each column a list of absolute MIDI note numbers. Runs of the same note across
// adjacent columns are merged into one held note (legato) so the exported line
// flows the way it plays.
// `melParts` is a list of { cols, program, gain } — one per melody part, each getting its own MIDI
// channel, General MIDI program and velocity scale. `chordProgram` voices the chord track.
// `meta` carries what a DAW needs to lay the file out: { beatUnit, sharps, minor, markers } — the
// time signature, the key signature, and a marker at each section boundary. Without these a
// waltz opens as 4/4 with the barlines wrong, and the arrangement arrives as an undifferentiated
// run of bars with no Intro/Verse/Drop anywhere on the timeline.
function midiBytes(bpm, beatsPerBar, bars, drumPat, melParts, kit, sub = 2, chordProgram = null, meta = {}) {
  const T = 480, ev = (arr, dt, ...bytes) => arr.push(...vlq(dt), ...bytes);
  const trk = arr => {
    const body = [...arr, 0, 0xff, 0x2f, 0];
    return [0x4d,0x54,0x72,0x6b, (body.length>>>24)&255,(body.length>>>16)&255,(body.length>>>8)&255,body.length&255, ...body];
  };
  const uspq = Math.round(60000000 / bpm);
  const tempo = [];
  ev(tempo, 0, 0xff, 0x51, 3, (uspq>>16)&255, (uspq>>8)&255, uspq&255);
  // time signature: numerator = beats per bar, denominator as a power of two (4 = quarter note).
  // 24 MIDI clocks per metronome click, 8 32nds per quarter — the conventional values.
  /* `meta.tsNum` is the numerator to write when it differs from the engine's beats-per-bar: 6/8 is
     three quarter-note beats to the scheduler but has to reach a DAW as 6/8, or the barlines are
     right and every accent is in the wrong place. */
  const den = Math.log2(meta.beatUnit || 4);
  ev(tempo, 0, 0xff, 0x58, 4, meta.tsNum || beatsPerBar, den, 24, 8);
  // key signature: sharps as a signed byte (-7..7), then 0 major / 1 minor
  if (meta.sharps != null)
    ev(tempo, 0, 0xff, 0x59, 2, meta.sharps < 0 ? 256 + meta.sharps : meta.sharps, meta.minor ? 1 : 0);
  // section markers, so the arrangement shows up on the DAW's timeline ruler
  let markAt = 0;
  for (const mk of (meta.markers || [])) {
    const txt = [...String(mk.name).slice(0, 60)].map(c => c.charCodeAt(0) & 0x7f);
    ev(tempo, Math.max(0, mk.bar * beatsPerBar * T - markAt), 0xff, 0x06, txt.length, ...txt);
    markAt = mk.bar * beatsPerBar * T;
  }
  const chordsT = [];
  ev(chordsT, 0, 0xff, 0x03, 6, 0x43, 0x68, 0x6f, 0x72, 0x64, 0x73);          // track name "Chords"
  if (chordProgram != null) ev(chordsT, 0, 0xc0, chordProgram & 0x7f);        // voice the chord track
  /* `meta.chordRhythm`, when present, is one entry per bar: null for the plain whole-bar chord,
     or a pass's own written rhythm — step tokens on the strum's vocabulary. A rhythm bar writes
     each hit held to the next, accented by stroke, with upstrokes losing the low root exactly as
     playback plays them; a rhythm bar with every step cleared is deliberate silence. */
  const chordRh = meta.chordRhythm || null;
  const CVEL = { ">": 96, "D": 78, "U": 58 };
  let cpend = 0;                                       // delta owed before the next chord event
  bars.forEach((b, bi) => {
    const notes = [36 + b.chord.root - 12, ...chordIvs(b.chord.quality).map(x => 60 + b.chord.root + x)];
    const barT = beatsPerBar * T;
    const rh = chordRh ? chordRh[bi] : null;
    if (!rh || !rh.length) {
      notes.forEach((n, i) => ev(chordsT, i ? 0 : cpend, 0x90, n, 78));
      notes.forEach((n, i) => ev(chordsT, i ? 0 : barT, 0x80, n, 0));
      cpend = 0;
      return;
    }
    if (!rh.some(x => x && x !== "-")) { cpend += barT; return; }
    const steps = rh.length, stepT = barT / steps;
    let cursor = 0;
    for (let s2 = 0; s2 < steps; s2++) {
      const tok = rh[s2];
      if (!tok || tok === "-") continue;
      let gap = 1;
      while (s2 + gap < steps && (!rh[s2 + gap] || rh[s2 + gap] === "-")) gap++;
      const at = Math.round(s2 * stepT);
      const durT = Math.max(30, Math.round(Math.min(gap * stepT * 0.92, barT - at)));
      const use = tok === "U" ? notes.slice(1) : notes;
      use.forEach((n, i) => ev(chordsT, i ? 0 : cpend + (at - cursor), 0x90, n, CVEL[tok] || 78));
      use.forEach((n, i) => ev(chordsT, i ? 0 : durT, 0x80, n, 0));
      cursor = at + durT;
      cpend = 0;
    }
    cpend += barT - cursor;
  });
  // drumPat may be one pattern (array) shared by every bar, or a function (barIndex) → pattern|null
  // so each section can carry its own kit (or fall silent) in the exported file. Written through
  // `buildKitTrack`, the shared shape drums, perc and their extra tracks (meta.drumsExtra /
  // meta.percExtra — the same pat/fn shape, one entry per track beyond the first) all use, so an
  // extra track lands in the file exactly the way the first one always has.
  const buildKitTrack = (pat, label, noteMap, velOf, program) => {
    const fn = typeof pat === "function" ? pat : () => pat;
    const has = typeof pat === "function" ? bars.some((_, i) => fn(i)) : !!pat;
    if (!has) return null;
    const arr = [];
    let pend = 0;
    ev(arr, 0, 0xff, 0x03, label.length, ...[...label].map(c => c.charCodeAt(0) & 0x7f));
    if (program != null) ev(arr, 0, 0xc9, program);   // channel 10 — shared by every kit-ish track
    for (let bar = 0; bar < bars.length; bar++) {
      const pat2 = fn(bar);
      // each bar's pattern sets its own step count, so a sixteenth-note kit and an eighth-note
      // one can sit in the same exported file and both come out at the right speed
      const steps = (pat2 && pat2.length) || beatsPerBar * 2;
      const stepT = beatsPerBar * T / steps;
      const gate = Math.min(60, stepT * 0.5);            // note length; short enough to fit a 16th step
      for (let s = 0; s < steps; s++) {
        const notes = [...((pat2 && pat2[s]) || "")].map(noteMap);
        if (!notes.length) { pend += stepT; continue; }
        // the same positional accent the app plays, so the file grooves rather than sitting flat
        const acc = accentAt(s, steps / beatsPerBar);
        notes.forEach((n, i) => ev(arr, i ? 0 : pend, 0x99, n, Math.max(1, Math.round(velOf(n) * acc))));
        notes.forEach((n, i) => ev(arr, i ? 0 : gate, 0x89, n, 0));
        pend = stepT - gate;
      }
    }
    return arr;
  };
  // cymbals and rim sit behind the kick/snare/clap, as they do in the app
  const drumNoteMap = c => DRUM_MIDI[c] || 42;
  const drumVel = n => ([42,46,51,37].includes(n) ? 62 : 92);
  const percNoteMap = c => PERC_MIDI[c] || DRUM_MIDI[c] || 70;
  const percVel = () => 68;                                          // under the kit
  const NAMES = "ABCDEF";
  const drumsT = buildKitTrack(drumPat, "Drums", drumNoteMap, drumVel, KIT_PROGRAM[kit]);
  const drumHas = !!drumsT;
  // extra drums tracks (#1, #2, …) — a second, third… pattern on the same kit and channel, exactly
  // the way the perc layer already rides alongside the drums
  const drumsExtraT = (meta.drumsExtra || [])
    .map((pat, i) => buildKitTrack(pat, "Drums " + (NAMES[i + 1] || (i + 2)), drumNoteMap, drumVel, null))
    .filter(Boolean);
  /* The bass and pad tracks, when the song has them: each is { notes: [{ t, dur, note, vel }],
     program } with times in beats — already resolved against patterns and per-section mutes, so
     this writer only lays the notes out. Channels 11 and 12: clear of the melody parts (1..8)
     and of percussion (9), so several exported files opened together stay on their own channels.
     Extra tracks (meta.bassExtra / meta.padExtra, same spec shape) share their instrument's
     channel — several tracks on one channel, the same way drums and perc already do. */
  const noteTrack = (spec, ch, label) => {
    const arr = [];
    if (!spec || !spec.notes || !spec.notes.length) return null;
    ev(arr, 0, 0xff, 0x03, label.length, ...[...label].map(c => c.charCodeAt(0) & 0x7f));
    if (spec.program != null) ev(arr, 0, 0xc0 | ch, spec.program & 0x7f);
    const evs = [];
    for (const n of spec.notes) {
      evs.push({ t: Math.round(n.t * T), on: 1, note: n.note & 0x7f,
        vel: Math.max(1, Math.min(127, Math.round(n.vel == null ? 96 : n.vel))) });
      evs.push({ t: Math.round((n.t + n.dur) * T), on: 0, note: n.note & 0x7f, vel: 0 });
    }
    evs.sort((a, b) => a.t - b.t || a.on - b.on);               // note-offs before note-ons at a tick
    let last = 0;
    for (const e of evs) { ev(arr, e.t - last, e.on ? 0x90 | ch : 0x80 | ch, e.note, e.vel); last = e.t; }
    return arr;
  };
  const bassT = noteTrack(meta.bass, 11, "Bass");
  const padT = noteTrack(meta.pad, 12, meta.padName || "Pad");
  const bassExtraT = (meta.bassExtra || [])
    .map((spec, i) => noteTrack(spec, 11, "Bass " + (NAMES[i + 1] || (i + 2)))).filter(Boolean);
  const padExtraT = (meta.padExtra || [])
    .map((spec, i) => noteTrack(spec, 12, "Pad " + (NAMES[i + 1] || (i + 2)))).filter(Boolean);
  /* The percussion layer: a second channel-10 track from its own bar-by-bar pattern, written
     exactly the way the drums are so the two layers land on one drum kit in a DAW. */
  const percT = buildKitTrack(meta.perc || null, "Percussion", percNoteMap, percVel, null);
  const percHas = !!percT;
  const percExtraT = (meta.percExtra || [])
    .map((pat, i) => buildKitTrack(pat, "Percussion " + (NAMES[i + 1] || (i + 2)), percNoteMap, percVel, null))
    .filter(Boolean);
  // build one melody track from its grid columns; each layer gets its own channel
  const buildMelo = (cols, chOn, chOff, gain = 1, lenOf = null) => {
    const colsPerBar = Math.max(1, beatsPerBar * sub);
    const arr = []; let has = false;
    if (cols && cols.length) {
      const EI = T / sub, N = cols.length;                        // ticks per grid column
      const at = (i, note) => (cols[i] || []).includes(note);
      const evs = [];
      for (let i = 0; i < N; i++) for (const note of (cols[i] || [])) {
        if (i > 0 && at(i - 1, note)) continue;                   // continuation of a held note
        let run = 1;
        while (i + run < N && at(i + run, note)) run++;
        evs.push({ t: i * EI, on: 1, note, vel: Math.max(1, Math.min(127,
          Math.round(96 * gain * accentAt(i % colsPerBar, sub)))) });
        // a part played shorter or longer than it is written says so itself
        const len = (lenOf && lenOf(i, note)) || run;
        evs.push({ t: Math.round((i + len) * EI), on: 0, note });
      }
      has = evs.length > 0;
      evs.sort((a, b) => a.t - b.t || a.on - b.on);               // note-offs before note-ons at a tick
      let last = 0;
      for (const e of evs) { ev(arr, e.t - last, e.on ? chOn : chOff, e.note, e.on ? e.vel : 0); last = e.t; }
    }
    return { arr, has };
  };
  // one track per melody part, on its own channel. Channels 1.. skip 9 (percussion is channel 10
  // in 1-based terms, 9 here), so a part is never voiced as a drum kit by mistake.
  const chanFor = p => { const c = p + 1; return c >= 9 ? c + 1 : c; };
  const mels = (melParts || []).map((part, p) => {
    const ch = chanFor(p) & 0x0f;
    const cols = part && part.cols !== undefined ? part.cols : part;      // a bare column list still works
    const m = buildMelo(cols, 0x90 | ch, 0x80 | ch, (part && part.gain) == null ? 1 : part.gain, part && part.lenOf);
    if (!m.has) return m;
    // name the track and voice it, so a DAW opens the arrangement already assigned
    const label = [...((part && part.name) || ("Part " + (NAMES[p] || p + 1)))].map(c => c.charCodeAt(0));
    const head = [...vlq(0), 0xff, 0x03, label.length, ...label];
    if (part && part.program != null) head.push(...vlq(0), 0xc0 | ch, part.program & 0x7f);
    return { ...m, arr: [...head, ...m.arr] };
  }).filter(m => m.has);
  /* `meta.skipChords` leaves the chord track out. Used by the per-track export, where each file is
     meant to hold exactly one thing — the tempo map and markers still go in, so dropping the file
     on a timeline still lands it at the right speed and with the sections marked. */
  const withChords = !meta.skipChords;
  const nTrk = 1 + (withChords ? 1 : 0) + (drumHas ? 1 : 0) + (percHas ? 1 : 0)
    + (bassT ? 1 : 0) + (padT ? 1 : 0) + mels.length
    + drumsExtraT.length + percExtraT.length + bassExtraT.length + padExtraT.length;
  const head = [0x4d,0x54,0x68,0x64, 0,0,0,6, 0,1, 0, nTrk, (T>>8)&255, T&255];
  return new Uint8Array([...head, ...trk(tempo), ...(withChords ? trk(chordsT) : []),
    ...(drumHas ? trk(drumsT) : []), ...drumsExtraT.flatMap(trk),
    ...(percHas ? trk(percT) : []), ...percExtraT.flatMap(trk),
    ...(bassT ? trk(bassT) : []), ...bassExtraT.flatMap(trk),
    ...(padT ? trk(padT) : []), ...padExtraT.flatMap(trk),
    ...mels.flatMap(m => trk(m.arr))]);
}

/* ===== midi import ===== */
// Parse a standard MIDI file and pull out the single most melodic track as a list
// of { midi, startE, durE } where positions are in eighth-notes. Chooses a track
// named "Melody" if present (the Tune Transcriber tags its line that way),
// otherwise the non-drum track with the most notes. Returns null on a bad file.
function parseMidiMelody(buf) {
  const d = new DataView(buf);
  let p = 0;
  const u32 = () => { const v = d.getUint32(p); p += 4; return v; };
  const u16 = () => { const v = d.getUint16(p); p += 2; return v; };
  const u8 = () => d.getUint8(p++);
  if (u32() !== 0x4d546864) return null;                 // "MThd"
  u32();                                                  // header length
  u16();                                                  // format
  const ntrk = u16();
  const ppq = u16();
  if (ppq <= 0) return null;                              // SMPTE division unsupported
  const tracks = [];
  for (let t = 0; t < ntrk && p < buf.byteLength; t++) {
    if (u32() !== 0x4d54726b) break;                     // "MTrk"
    const len = u32();
    const end = p + len;
    let tick = 0, status = 0, name = "";
    const open = {};                                       // "note" → startTick
    const notes = [];
    while (p < end) {
      let dt = 0, b;
      do { b = u8(); dt = (dt << 7) | (b & 0x7f); } while (b & 0x80);
      tick += dt;
      let ev = u8();
      if (ev < 0x80) { ev = status; p--; } else status = ev;
      const hi = ev & 0xf0, ch = ev & 0x0f;
      if (ev === 0xff) {                                   // meta
        const type = u8(); let ml = 0, mb;
        do { mb = u8(); ml = (ml << 7) | (mb & 0x7f); } while (mb & 0x80);
        if (type === 0x03) { let s = ""; for (let i = 0; i < ml; i++) s += String.fromCharCode(u8()); name = s; }
        else p += ml;
      } else if (ev === 0xf0 || ev === 0xf7) {             // sysex
        let sl = 0, sb; do { sb = u8(); sl = (sl << 7) | (sb & 0x7f); } while (sb & 0x80); p += sl;
      } else if (hi === 0x90 || hi === 0x80) {
        const note = u8(), vel = u8();
        if (hi === 0x90 && vel > 0) { if (open[note] == null) open[note] = tick; }
        else { const st = open[note]; if (st != null) { notes.push({ midi: note, startTick: st, durTick: Math.max(1, tick - st) }); delete open[note]; } }
      } else if (hi === 0xa0 || hi === 0xb0 || hi === 0xe0) { p += 2; }
      else if (hi === 0xc0 || hi === 0xd0) { p += 1; }
      else p = end;                                        // unknown — bail this track
    }
    p = end;
    tracks.push({ name, notes, drums: notes.length === 0 });
  }
  const named = tracks.find(t => /melody/i.test(t.name) && t.notes.length);
  const cand = named || tracks.filter(t => t.notes.length).sort((a, b) => b.notes.length - a.notes.length)[0];
  if (!cand || !cand.notes.length) return null;
  const eighth = ppq / 2;
  return cand.notes.map(n => ({
    midi: n.midi,
    startE: Math.round(n.startTick / eighth),
    durE: Math.max(1, Math.round(n.durTick / eighth)),
  })).sort((a, b) => a.startE - b.startE);
}

export { vlq, midiBytes, parseMidiMelody };
