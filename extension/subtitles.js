// Subtitle parsers: WebVTT and TTML/DFXP/IMSC -> [{id, start, end, text}]
// Loaded as a content script (isolated world) and by the popup.
(function (root) {
  "use strict";

  function clock(s) {
    // "01:02:03.456", "02:03.456", "02:03,456", "12.5s", "1234567t", "12ms"
    s = String(s).trim();
    let m;
    if ((m = s.match(/^(\d+)t$/))) return null; // ticks: needs tickRate, handled by caller
    if ((m = s.match(/^([\d.]+)(h|m|s|ms|f)$/))) {
      const v = parseFloat(m[1]);
      return { h: v * 3600, m: v * 60, s: v, ms: v / 1000, f: v / 30 }[m[2]];
    }
    const parts = s.replace(",", ".").split(":");
    const frames = parts.length === 4 ? parseFloat(parts.pop()) / 30 : 0; // hh:mm:ss:ff
    let t = 0;
    for (const p of parts) t = t * 60 + parseFloat(p);
    t += frames;
    return isNaN(t) ? null : t;
  }

  function cleanText(t) {
    return t
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/[ \t]+/g, " ")
      .split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  }

  function parseVTT(src) {
    const blocks = src.replace(/\r/g, "").split(/\n{2,}/);
    const raw = [];
    for (const b of blocks) {
      const lines = b.split("\n");
      const i = lines.findIndex((l) => l.includes("-->"));
      if (i < 0) continue;
      const [a, rest] = lines[i].split("-->");
      const start = clock(a);
      const end = clock(rest.trim().split(/\s+/)[0]);
      if (start == null || end == null) continue;
      raw.push({ start, end, lines: lines.slice(i + 1) });
    }
    // YouTube auto-captions: rolling two-line cues with word timings; keep only the new line.
    const rolling = /<\d\d:\d\d[:.\d]*>/.test(src);
    const out = [];
    for (const r of raw) {
      let text;
      if (rolling) {
        if (r.end - r.start < 0.05) continue;
        const ls = r.lines.filter((l) => l.trim());
        text = cleanText(ls[ls.length - 1] || "");
      } else {
        text = cleanText(r.lines.join("\n"));
      }
      if (text) out.push({ start: r.start, end: r.end, text });
    }
    return number(out);
  }

  function parseTTML(src) {
    const doc = new DOMParser().parseFromString(src, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("bad TTML");
    const tt = doc.documentElement;
    const attr = (el, name) => el.getAttribute(name) ?? el.getAttribute("ttp:" + name) ??
      Array.from(el.attributes).find((a) => a.localName === name)?.value;
    const tickRate = parseFloat(attr(tt, "tickRate")) || 10000000;
    const frameRate = parseFloat(attr(tt, "frameRate")) || 30;
    const time = (v) => {
      if (v == null) return null;
      let m;
      if ((m = String(v).trim().match(/^(\d+)t$/))) return parseInt(m[1], 10) / tickRate;
      if ((m = String(v).trim().match(/^([\d.]+)f$/))) return parseFloat(m[1]) / frameRate;
      return clock(v);
    };
    const out = [];
    for (const p of Array.from(doc.getElementsByTagNameNS("*", "p"))) {
      const start = time(p.getAttribute("begin"));
      let end = time(p.getAttribute("end"));
      if (end == null && p.getAttribute("dur") != null) end = start + time(p.getAttribute("dur"));
      if (start == null || end == null) continue;
      const text = cleanText(textOf(p));
      if (text) out.push({ start, end, text });
    }
    out.sort((a, b) => a.start - b.start);
    return number(out);
  }

  function textOf(node) {
    let s = "";
    for (const c of Array.from(node.childNodes)) {
      if (c.nodeType === 3) s += c.nodeValue.replace(/\s*\n\s*/g, " ");
      else if (c.nodeType === 1) s += c.localName === "br" ? "\n" : textOf(c);
    }
    return s;
  }

  function number(cues) {
    return cues.map((c, i) => ({
      id: "c" + (i + 1),
      start: Math.round(c.start * 1000) / 1000,
      end: Math.round(c.end * 1000) / 1000,
      text: c.text,
    }));
  }

  function parseSubtitles(src) {
    src = String(src).replace(/^\uFEFF/, "");
    const head = src.trimStart().slice(0, 200);
    if (head.startsWith("WEBVTT")) return parseVTT(src);
    if (head.startsWith("<")) return parseTTML(src);
    if (/-->/.test(src)) return parseVTT(src); // SRT works too
    throw new Error("unknown subtitle format");
  }

  root.AJSubs = { parseSubtitles, parseVTT, parseTTML };
})(typeof self !== "undefined" ? self : this);
