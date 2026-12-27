import { QSUF, modeFamily } from "./theory.js";
import { ALS_COLORS } from "./als.js";
import { chordHits, chordSpans, chordVoicing, formSpans, partMidi, playedNotes, scoreBars, scoreCols, scoreStaffBars, scoreWritten } from "./score.js";
import { barAccidentals, noteValues, staffKey, staffStep } from "./notation.js";

/* score-export — the Score tab's song as an Ableton Live Set and as MusicXML. Both are data in, data
   out: alsXml in als.js writes the set from what scoreAlsSpec returns, and scoreMusicXml is the file. */

// how many bars there are to write: all of a structure, else up to the last bar with anything in it
const exportBars = sc => sc.form ? scoreBars(sc) : scoreWritten(sc);

/* ---- Live ----
   Three tracks, played the way the app plays them (note length, chord style, level). Every section is a
   locator on the timeline and a scene in the Session view; sections that play the same share a scene. */
function scoreAlsSpec(sc, tonic, { bpm, name = "song" }) {
  const n = exportBars(sc), B = sc.beats, end = n * B, tracks = [];
  const line = part => sc[part].mute ? [] : playedNotes(sc, part).map(nt => ({
    t: nt.col / sc.sub, dur: nt.cols / sc.sub, note: partMidi(sc, part, tonic, nt.semi), vel: 96 }));
  const chords = sc.chords.mute ? [] : chordSpans(sc.chords.bars).flatMap(ch => chordHits(sc, ch).flatMap(ev =>
    chordVoicing(ch.r, ch.q, tonic).filter((_, j) => ev.arp == null || ev.arp === j)
      .map(note => ({ t: ev.col / sc.sub, dur: ev.dur / sc.sub, note, vel: 72 }))));
  for (const [label, notes, color, lane] of [["Melody", line("treble"), ALS_COLORS.part, sc.treble],
    ["Bass", line("bass"), ALS_COLORS.bass, sc.bass], ["Chords", chords, ALS_COLORS.chords, sc.chords]]) {
    const fit = notes.filter(x => x.t < end).map(x => ({ ...x, dur: Math.min(x.dur, end - x.t) }));
    if (fit.length) tracks.push({ name: label, color, vol: 0.8 * Math.min(1.25, lane.vol == null ? 1 : lane.vol), instrument: true,
      notes: fit, end, note: "was " + lane.instr });
  }
  // a note already sounding when the section starts is in its clip from the first beat
  const cut = (notes, from, to) => notes.filter(x => x.t < to - 1e-6 && x.t + x.dur > from + 1e-6)
    .map(x => { const t = Math.max(x.t, from); return { ...x, t: +(t - from).toFixed(6), dur: +(Math.min(x.t + x.dur, to) - t).toFixed(6) }; })
    .sort((a, b) => a.t - b.t || a.note - b.note || a.dur - b.dur);
  const spans = formSpans(sc), scenes = [], seen = {};
  for (const sp of spans.length ? spans : [{ name: "Song", t: "song", from: 0, to: n }]) {
    const clips = tracks.map(t => cut(t.notes, sp.from * B, sp.to * B));
    const sig = JSON.stringify([sp.to - sp.from, clips]), had = seen[sp.t] = seen[sp.t] || [];
    if (had.includes(sig)) continue;
    had.push(sig);
    scenes.push({ name: sp.name.replace(/ \d+$/, "") + (had.length > 1 ? " " + had.length : ""), beats: (sp.to - sp.from) * B, clips });
  }
  tracks.forEach((t, i) => { t.slots = scenes.map(s => s.clips[i].length ? { name: s.name, notes: s.clips[i], length: s.beats } : null); });
  return { bpm, tsNum: B, tsDen: 4, tracks, name, scenes: scenes.map(s => ({ name: s.name })),
    locators: spans.map(s => ({ beat: s.from * B, name: s.name })) };
}

/* ---- MusicXML ----
   The stave as the app draws it, for MuseScore and the rest: a grand staff with the melody above and the
   chords and bassline below as two voices, spelled for the key, tied, beamed, with the chord names and
   the section names over the bars they belong to. */
const xmlText = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "");
const XML_KINDS = { maj: "major", min: "minor", dom: "dominant", maj7: "major-seventh", m7: "minor-seventh", maj9: "major-ninth",
  m9: "minor-ninth", dom9: "dominant-ninth", add9: "major", madd9: "minor", six: "major-sixth", m6: "minor-sixth",
  sus2: "suspended-second", sus4: "suspended-fourth", dom7sus4: "suspended-fourth", dim: "diminished", aug: "augmented" };
const XML_ADDED = { add9: 9, madd9: 9, dom7sus4: 7 };
const XML_TYPES = [[4, "whole"], [2, "half"], [1, "quarter"], [0.5, "eighth"], [0.25, "16th"]];
const XML_MODES = ["ionian", "dorian", "phrygian", "lydian", "mixolydian", "aeolian", "locrian"];

/* Events that overlap go in different voices, up to `most`; past that the earlier note is cut short
   where the next one starts, since nothing that reads the file takes more. */
function intoVoices(events, most) {
  const voices = [];
  for (const ev of [...events].sort((a, b) => a.on - b.on || b.dur - a.dur)) {
    const free = v => { const l = v[v.length - 1]; return l.on + l.dur <= ev.on; };
    let v = voices.find(free);
    if (!v && voices.length < most) voices.push(v = []);
    if (!v) {
      v = voices.find(x => x[x.length - 1].on < ev.on);
      if (v) { const l = v.pop(); v.push({ ...l, dur: ev.on - l.on, out: new Set() }); }
      else {                                    // all of them start here: one stack, at the first one's length
        const l = voices[0].pop();
        voices[0].push({ ...l, mids: [...new Set([...l.mids, ...ev.mids])].sort((a, b) => a - b) });
        continue;
      }
    }
    v.push(ev);
  }
  return voices;
}

function scoreMusicXml(sc, tonic, mode, { bpm, title = "" }) {
  const n = exportBars(sc), cols = scoreCols(sc), sub = sc.sub, key = staffKey(tonic, mode);
  const bars = scoreStaffBars(sc, tonic, () => "").slice(0, n), spans = formSpans(sc);
  const spelt = pc => { const [l, a] = key.spelt[((pc % 12) + 12) % 12]; return ["CDEFGAB"[l], a]; };
  const typeOf = d => {
    const [size, name] = XML_TYPES.find(([x]) => x * sub <= d) || XML_TYPES[4];
    return `<type>${name}</type>` + (d > size * sub ? "<dot/>" : "");
  };
  const flags = d => d >= sub ? 0 : d >= sub / 2 ? 1 : 2;
  // the beams over one voice: runs of short notes inside a beat, and the second beam for sixteenths
  const beamsOf = pieces => {
    const out = pieces.map(() => "");
    let run = [];
    const flush = () => {
      if (run.length > 1) run.forEach((p, i) => {
        out[p] += `<beam number="1">${!i ? "begin" : i === run.length - 1 ? "end" : "continue"}</beam>`;
        const two = k => run[k] != null && flags(pieces[run[k]].dur) > 1;
        if (two(i)) out[p] += `<beam number="2">${two(i - 1) ? two(i + 1) ? "continue" : "end" : two(i + 1) ? "begin" : i ? "backward hook" : "forward hook"}</beam>`;
      });
      run = [];
    };
    pieces.forEach((p, i) => {
      const prev = run.length ? pieces[run[run.length - 1]] : null;
      if (prev && Math.floor(prev.on / sub) !== Math.floor(p.on / sub)) flush();
      if (p.ev && flags(p.dur)) run.push(i); else flush();
    });
    flush();
    return out;
  };
  const harmony = (c, offset) => `<harmony><root><root-step>${spelt(tonic + c.r)[0]}</root-step>`
    + (spelt(tonic + c.r)[1] ? `<root-alter>${spelt(tonic + c.r)[1]}</root-alter>` : "")
    + `</root><kind text="${xmlText(QSUF[c.q] || "")}">${XML_KINDS[c.q] || "major"}</kind>`
    + (XML_ADDED[c.q] ? `<degree print-object="no"><degree-value>${XML_ADDED[c.q]}</degree-value><degree-alter>${c.q === "dom7sus4" ? -1 : 0}</degree-alter><degree-type>add</degree-type></degree>` : "")
    + (offset ? `<offset>${offset}</offset>` : "") + "<staff>1</staff></harmony>";

  /* One voice across one bar. The first voice of a stave is written out whole, with its rests hidden
     where another voice is sounding; the others skip over what they do not play. */
  const voiceXml = (events, no, staff, accs, busy, marks) => {
    const main = no === 1 || no === 5, pieces = [];
    let at = 0;
    const gap = to => { if (to > at) noteValues(at, to - at, sub, cols, true).forEach(p => pieces.push(p)); at = to; };
    events.forEach(ev => {
      gap(ev.on);
      const parts = noteValues(ev.on, ev.dur, sub, cols);
      parts.forEach((p, i) => pieces.push({ ...p, ev, first: !i, last: i === parts.length - 1 }));
      at = ev.on + ev.dur;
    });
    gap(cols);
    const beams = beamsOf(pieces), todo = [...marks];
    return pieces.map((p, pi) => {
      let out = "";
      while (todo.length && todo[0].on < p.on + p.dur) { const c = todo.shift(); out += harmony(c, c.on - p.on); }
      const tail = `<voice>${no}</voice>`, where = `<staff>${staff}</staff>`;
      if (!p.ev) {
        if (!main) return out + `<forward><duration>${p.dur}</duration>${tail}${where}</forward>`;
        const hidden = busy.slice(p.on, p.on + p.dur).some(Boolean), whole = p.dur === cols;
        return out + `<note${hidden ? ' print-object="no"' : ""}><rest${whole ? ' measure="yes"' : ""}/><duration>${p.dur}</duration>${tail}`
          + (whole ? "" : typeOf(p.dur)) + where + "</note>";
      }
      const acc = accs.get(p.ev);
      return out + p.ev.mids.map((m, i) => {
        const step = staffStep(key, m), [name, alter] = spelt(m);
        const stop = !p.first || (p.ev.tied && p.ev.tied.has(m)), start = !p.last || (p.ev.out && p.ev.out.has(m));
        const ties = f => (stop ? f("stop") : "") + (start ? f("start") : "");
        const sign = p.first && acc && acc.has(m) ? `<accidental>${{ "-1": "flat", 0: "natural", 1: "sharp" }[acc.get(m)]}</accidental>` : "";
        return "<note>" + (i ? "<chord/>" : "") + `<pitch><step>${name}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${Math.floor(step / 7)}</octave></pitch>`
          + `<duration>${p.dur}</duration>` + ties(t => `<tie type="${t}"/>`) + tail + typeOf(p.dur) + sign + where + (i ? "" : beams[pi])
          + (stop || start ? `<notations>${ties(t => `<tied type="${t}"/>`)}</notations>` : "") + "</note>";
      }).join("");
    }).join("");
  };

  const measures = bars.map((b, i) => {
    const staves = [b.tre, b.bas].map(evs => i < n - 1 ? evs : evs.map(e => ({ ...e, out: new Set() })));
    const section = spans.find(s => s.from === i), closes = spans.find(s => s.to === i + 1);
    let out = "";
    if (!i) out += `<attributes><divisions>${sub}</divisions><key><fifths>${key.sig}</fifths><mode>${XML_MODES.includes(mode) ? { ionian: "major", aeolian: "minor" }[mode] || mode : modeFamily(mode)}</mode></key>`
      + `<time><beats>${sc.beats}</beats><beat-type>4</beat-type></time><staves>2</staves>`
      + '<clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>'
      + `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type><staff>1</staff><sound tempo="${bpm}"/></direction>`;
    if (section) out += `<direction placement="above"><direction-type><rehearsal>${xmlText(section.name)}</rehearsal></direction-type><staff>1</staff></direction>`;
    const written = [];
    staves.forEach((evs, si) => {
      const signs = barAccidentals(key, evs), accs = new Map(evs.map((e, k) => [e, signs[k]]));
      const busy = Array(cols).fill(false);
      evs.forEach(e => { for (let c = e.on; c < e.on + e.dur; c++) busy[c] = true; });
      const chord = si ? evs.filter(e => e.chordMids.size) : [], line = evs.filter(e => !chord.includes(e));
      const top = intoVoices(chord, 1), voices = si ? [...top, ...intoVoices(line, 4 - top.length)] : intoVoices(line, 4);
      if (!voices.length) voices.push([]);
      // a note cut short by intoVoices is a new object: it keeps the accidentals of the one it came from
      const signOf = { get: e => accs.get(e) || accs.get(evs.find(x => x.on === e.on && x.mids.some(m => e.mids.includes(m)))) };
      voices.forEach((v, k) => written.push(voiceXml(v, si * 4 + k + 1, si + 1, signOf, busy, !si && !k ? b.marks : [])));
    });
    out += written.join(`<backup><duration>${cols}</duration></backup>`);
    if (i === n - 1) out += '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
    else if (closes) out += '<barline location="right"><bar-style>light-light</bar-style></barline>';
    return `<measure number="${i + 1}">${out}</measure>`;
  });
  return '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'
    + '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n'
    + `<score-partwise version="4.0"><work><work-title>${xmlText(title || "Untitled")}</work-title></work>`
    + "<identification><encoding><software>The Progression Wheel</software></encoding></identification>"
    + '<part-list><score-part id="P1"><part-name>Piano</part-name><score-instrument id="P1-I1"><instrument-name>Piano</instrument-name></score-instrument>'
    + '<midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>1</midi-program></midi-instrument></score-part></part-list>\n'
    + `<part id="P1">\n${measures.join("\n")}\n</part></score-partwise>\n`;
}

export { exportBars, intoVoices, scoreAlsSpec, scoreMusicXml };
