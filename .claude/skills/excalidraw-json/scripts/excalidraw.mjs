#!/usr/bin/env node
/**
 * excalidraw.mjs - build and validate Excalidraw JSON. Zero dependencies, Node 18+.
 *
 *   node excalidraw.mjs build <spec.json> <out.excalidraw> [--clipboard [out.json]] [--layout]
 *   node excalidraw.mjs validate <file>          (.excalidraw scene or excalidraw/clipboard JSON)
 *   node excalidraw.mjs measure "<text>" [--size 17] [--font 5] [--width N]
 *
 * Format facts mirror the Excalidraw source: packages/element/src/types.ts,
 * packages/excalidraw/data/restore.ts, packages/element/src/textElement.ts,
 * packages/element/src/binding.ts, packages/common/src/constants.ts.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FONTS = JSON.parse(readFileSync(resolve(HERE, "font-metrics.json"), "utf8")).fonts;

// ---------------------------------------------------------------- constants
const FONT_NAMES = {
  virgil: 1, helvetica: 2, cascadia: 3, excalifont: 5, nunito: 6, "lilita one": 7,
  "comic shanns": 8, "liberation sans": 9, assistant: 10,
  hand: 5, "hand-drawn": 5, normal: 6, code: 8,
};
const BOUND_TEXT_PADDING = 5; // text <-> container padding
const BINDING_GAP = 5; // arrow tip <-> shape outline, plus half the shape's stroke
const CONTAINERS = new Set(["rectangle", "ellipse", "diamond"]);
const BINDABLE = new Set(["rectangle", "stickynote", "diamond", "ellipse", "text", "image", "iframe", "embeddable", "frame", "magicframe"]);
const TEXT_CONTAINERS = new Set(["rectangle", "stickynote", "diamond", "ellipse", "arrow"]);
const KNOWN_TYPES = new Set(["rectangle", "ellipse", "diamond", "text", "arrow", "line", "freedraw", "image", "frame", "magicframe", "embeddable", "iframe", "stickynote"]);
const ARROWHEADS = new Set(["arrow", "bar", "circle", "circle_outline", "triangle", "triangle_outline", "diamond", "diamond_outline",
  "cardinality_one", "cardinality_many", "cardinality_one_or_many", "cardinality_exactly_one", "cardinality_zero_or_one", "cardinality_zero_or_many"]);
const LEGACY_ARROWHEADS = new Set(["dot", "crowfoot_one", "crowfoot_many", "crowfoot_one_or_many"]);
const SIDES = { top: [0.5001, 0], bottom: [0.5001, 1], left: [0, 0.5001], right: [1, 0.5001] };
const TITLE_INSET = [24, 15]; // where a panel title sits, from the panel's top-left
const SIDE_DIR = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

// House style: open-color shades. stroke/fill for shapes and lines, text for text.
const STYLES = {
  gray: { stroke: "#adb5bd", fill: "#f8f9fa", text: "#495057" },
  muted: { stroke: "#868e96", fill: "#f1f3f5", text: "#495057" },
  white: { stroke: "#ced4da", fill: "#ffffff", text: "#1e1e1e" },
  blue: { stroke: "#1971c2", fill: "#e7f5ff", text: "#1864ab" },
  green: { stroke: "#2b8a3e", fill: "#d3f9d8", text: "#2b8a3e" },
  red: { stroke: "#e03131", fill: "#fff5f5", text: "#c92a2a" },
  yellow: { stroke: "#f08c00", fill: "#fff9db", text: "#e67700" },
  orange: { stroke: "#e8590c", fill: "#fff4e6", text: "#d9480f" },
  violet: { stroke: "#6741d9", fill: "#f3f0ff", text: "#5f3dc4" },
  teal: { stroke: "#099268", fill: "#e6fcf5", text: "#087f5b" },
  pink: { stroke: "#c2255c", fill: "#fff0f6", text: "#a61e4d" },
  cyan: { stroke: "#0c8599", fill: "#e3fafc", text: "#0b7285" },
};
const DEFAULTS = {
  fontFamily: 5, fontSize: 17, strokeColor: "#1e1e1e", backgroundColor: "transparent", fillStyle: "solid",
  strokeWidth: 1.5, strokeStyle: "solid", roughness: 0.5, opacity: 100,
};
const STYLE_KEYS = ["strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity", "angle", "link", "locked", "customData", "groupIds"];
const COMMON_KEYS = ["id", "type", "style", "group", "roundness", ...STYLE_KEYS];
const ALLOWED = {
  rectangle: [...COMMON_KEYS, "x", "y", "cx", "cy", "width", "height", "label", "title", "around", "padding"],
  text: [...COMMON_KEYS, "x", "y", "text", "fontSize", "fontFamily", "align", "valign", "width", "in", "at", "padding"],
  arrow: [...COMMON_KEYS, "from", "to", "fromSide", "toSide", "via", "points", "label", "elbowed", "startArrowhead", "endArrowhead"],
  line: [...COMMON_KEYS, "points", "polygon"],
  frame: ["id", "type", "name", "children", "padding", "x", "y", "width", "height"],
  raw: ["type", "element"],
};
ALLOWED.ellipse = ALLOWED.diamond = ALLOWED.rectangle;

// Excalifont has no glyphs for most of these, and the house rule is English-only text.
const VIETNAMESE = /[ĂăĐđƠơƯưẠ-ỵ̃̀́̃̉]/;

// ------------------------------------------------------------- text metrics
const fontId = (f) => (typeof f === "number" ? f : FONT_NAMES[String(f).toLowerCase()] ?? f);
const fontTable = (f) => FONTS[fontId(f)] ?? FONTS[6]; // unknown/custom family: generic sans metrics
const lineHeightOf = (f) => fontTable(f).lineHeight;
const isWide = (cp) =>
  (cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
  (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xfe30 && cp <= 0xfe4f) || (cp >= 0xff00 && cp <= 0xff60) ||
  (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd);

function charUnits(ch, t) {
  const cp = ch.codePointAt(0);
  if (cp >= 32 && cp < 127) return t.ascii[cp - 32];
  if (ch in t.extra) return t.extra[ch];
  if (cp >= 0x300 && cp <= 0x36f) return 0;
  if (isWide(cp)) return 1000;
  const base = ch.normalize("NFD")[0];
  return base !== ch ? charUnits(base, t) : t.avg;
}
function lineWidth(line, size, family) {
  const t = fontTable(family);
  let units = 0;
  for (const ch of line.replace(/\t/g, "        ")) units += charUnits(ch, t);
  return (units * size) / 1000;
}
/** Same model as Excalidraw's measureText: widest line; height = lines * fontSize * lineHeight. */
function measureText(text, size, family) {
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  return {
    width: Math.max(...lines.map((l) => lineWidth(l || " ", size, family))),
    height: lines.length * size * lineHeightOf(family),
    lines: lines.length,
  };
}
function wrapText(text, size, family, maxWidth) {
  const fits = (s) => lineWidth(s, size, family) <= maxWidth;
  const out = [];
  for (const para of String(text).replace(/\r\n?/g, "\n").split("\n")) {
    if (fits(para)) { out.push(para); continue; }
    let line = "";
    for (const word of para.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(candidate)) { line = candidate; continue; }
      if (line) { out.push(line.trimEnd()); line = ""; }
      if (fits(word)) { line = word; continue; }
      for (const ch of word) { // a single word wider than the box: break inside it
        if (line && !fits(line + ch)) { out.push(line); line = ""; }
        line += ch;
      }
    }
    if (line) out.push(line.trimEnd());
  }
  return out.join("\n");
}

// ----------------------------------------------------------------- geometry
const r2 = (n) => Math.round(n * 100) / 100;
const rotate = ([x, y], [cx, cy], a) => {
  if (!a) return [x, y];
  const c = Math.cos(a), s = Math.sin(a);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
};
const centerOf = (el) => [el.x + el.width / 2, el.y + el.height / 2];
const absPoints = (el) => el.points.map(([px, py]) => [el.x + px, el.y + py]);
function bboxOf(el) {
  if (Array.isArray(el.points) && el.points.length) {
    const xs = el.points.map((p) => el.x + p[0]), ys = el.points.map((p) => el.y + p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  if (!el.angle) return [el.x, el.y, el.x + el.width, el.y + el.height];
  const c = centerOf(el);
  const pts = [[el.x, el.y], [el.x + el.width, el.y], [el.x + el.width, el.y + el.height], [el.x, el.y + el.height]].map((p) => rotate(p, c, el.angle));
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}
const unionBox = (boxes) => [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))];

/** How far `local` (relative to the shape's center) is from the center, as a multiple of the outline: <1 inside, 1 on it. */
function radial(el, [lx, ly], gap = 0) {
  const a = el.width / 2, b = el.height / 2;
  if (a <= 0 || b <= 0) return Infinity;
  if (el.type === "ellipse") return Math.hypot(lx / (a + gap), ly / (b + gap));
  if (el.type === "diamond") {
    const L = Math.hypot(a, b);
    return Math.abs(lx) / (a + (gap * L) / b) + Math.abs(ly) / (b + (gap * L) / a);
  }
  return Math.max(Math.abs(lx) / (a + gap), Math.abs(ly) / (b + gap));
}
/** Where the ray from focus point F (inside the shape) toward T leaves the outline grown by `gap`. Null if T is inside too. */
function exitPoint(el, F, T, gap) {
  const c = centerOf(el);
  const f = rotate(F, c, -(el.angle || 0)), t = rotate(T, c, -(el.angle || 0));
  const at = (s) => [f[0] + (t[0] - f[0]) * s - c[0], f[1] + (t[1] - f[1]) * s - c[1]];
  if (radial(el, at(1), gap) <= 1) return null;
  let lo = 0, hi = 1;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (radial(el, at(mid), gap) <= 1) lo = mid; else hi = mid;
  }
  const p = at(hi);
  return rotate([p[0] + c[0], p[1] + c[1]], c, el.angle || 0);
}
const fixedToGlobal = (el, fp) => rotate([el.x + el.width * fp[0], el.y + el.height * fp[1]], centerOf(el), el.angle || 0);
const bindingGap = (el) => BINDING_GAP + (el.strokeWidth || 0) / 2;

// bound-text box inside a container (textElement.ts: getContainerCoords / getBoundTextMaxWidth / ...MaxHeight)
function textBox(c) {
  let ox = BOUND_TEXT_PADDING, oy = BOUND_TEXT_PADDING, w = c.width - 10, h = c.height - 10;
  if (c.type === "ellipse") {
    ox += (c.width / 2) * (1 - Math.SQRT2 / 2); oy += (c.height / 2) * (1 - Math.SQRT2 / 2);
    w = Math.round((c.width / 2) * Math.SQRT2) - 10; h = Math.round((c.height / 2) * Math.SQRT2) - 10;
  } else if (c.type === "diamond") {
    ox += c.width / 4; oy += c.height / 4;
    w = Math.round(c.width / 2) - 10; h = Math.round(c.height / 2) - 10;
  }
  return { x: c.x + ox, y: c.y + oy, width: w, height: h };
}
/** Container side length needed for a text side length (computeContainerDimensionForBoundText). */
function containerDim(dim, type) {
  dim = Math.ceil(dim);
  if (type === "ellipse") return Math.round(((dim + 10) / Math.SQRT2) * 2);
  if (type === "diamond") return 2 * (dim + 10);
  return dim + 10;
}
/** Size a shape gets when the spec gives none: the label wrapped (diamonds and ellipses wrap sooner, since
 *  they must be about 2x / 1.4x as wide as their text) plus breathing room, rounded up to 10px. */
function fitSize(type, text, size, family, width) {
  const wrapAt = type === "diamond" ? 120 : type === "ellipse" ? 170 : 220;
  const natural = measureText(wrapText(text, size, family, wrapAt), size, family);
  width ??= Math.max(120, Math.ceil((containerDim(natural.width, type) + 32) / 10) * 10);
  const fitted = measureText(wrapText(text, size, family, textBox({ type, x: 0, y: 0, width, height: 0 }).width), size, family);
  return { width, height: Math.max(60, Math.ceil((containerDim(fitted.height, type) + 24) / 10) * 10) };
}
function pathMidpoint(pts) {
  const n = pts.length;
  if (n % 2 === 1) return pts[(n - 1) / 2];
  const a = pts[n / 2 - 1], b = pts[n / 2];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

// -------------------------------------------------------------------- build
function makeRandom(seedText) {
  let a = createHash("sha1").update(seedText).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
/** i-th key of fractional-indexing's generateNKeysBetween(null, null, n): a0..az, b00..bzz, c000.. */
function indexKey(i) {
  for (let digits = 1, head = 97; ; digits++, head++) {
    const span = 62 ** digits;
    if (i < span) {
      let s = "";
      for (let d = 0; d < digits; d++) { s = B62[i % 62] + s; i = Math.floor(i / 62); }
      return String.fromCharCode(head) + s;
    }
    i -= span;
  }
}

function build(spec) {
  const errors = [], notes = [];
  if (!spec || !Array.isArray(spec.elements)) throw new Error('spec must be an object with an "elements" array');
  const rand = makeRandom(JSON.stringify(spec));
  const randInt = () => Math.floor(rand() * 2 ** 31);
  const randId = () => Array.from({ length: 21 }, () => (B62 + "_-")[Math.floor(rand() * 64)]).join("");
  const now = Number.isFinite(spec.timestamp) ? spec.timestamp : Date.now();
  const D = { ...DEFAULTS, ...(spec.defaults || {}) };
  D.fontFamily = fontId(D.fontFamily);
  const groupIdFor = new Map();
  const items = spec.elements.map((s, i) => ({ s, i, where: `elements[${i}]` }));

  // ids first, so references may point forward
  const byId = new Map();
  for (const it of items) {
    const s = it.s;
    if (!s || typeof s !== "object" || !s.type) { errors.push(`${it.where}: needs a "type"`); continue; }
    if (!ALLOWED[s.type]) { errors.push(`${it.where}: unknown type "${s.type}" (use ${Object.keys(ALLOWED).join(", ")})`); continue; }
    if (s.type === "raw") { it.id = s.element?.id; it.where += ` raw "${it.id}"`; }
    else {
      const bad = Object.keys(s).filter((k) => !ALLOWED[s.type].includes(k));
      if (bad.length) errors.push(`${it.where}: unknown key(s) ${bad.map((k) => `"${k}"`).join(", ")} for ${s.type}. Allowed: ${ALLOWED[s.type].join(", ")}`);
      it.id = s.id ?? randId();
      if (s.id != null) it.where += ` "${s.id}"`;
      for (const name of [s.style, s.label?.style, s.title?.style])
        if (name != null && !STYLES[name]) errors.push(`${it.where}: unknown style "${name}" (use ${Object.keys(STYLES).join(", ")})`);
    }
    if (it.id == null) { errors.push(`${it.where}: raw element needs an id`); continue; }
    if (byId.has(it.id)) errors.push(`${it.where}: duplicate id "${it.id}"`);
    byId.set(it.id, it);
    it.ok = true;
  }
  const refId = (v) => (typeof v === "string" ? v : v && !Array.isArray(v) && typeof v === "object" ? v.id : null);
  const depsOf = (s) => {
    if (s.type === "frame") return s.children || [];
    if (s.type === "arrow") return [refId(s.from), refId(s.to)].filter(Boolean);
    if (s.type === "text") return s.in ? [s.in] : [];
    return s.around || [];
  };
  for (const it of items) {
    if (!it.ok) continue;
    it.deps = depsOf(it.s);
    for (const d of it.deps) if (!byId.has(d)) { errors.push(`${it.where}: references unknown id "${d}"`); it.ok = false; }
  }
  if (errors.length) return { errors, notes };

  const styleProps = (s, kind) => {
    const preset = s.style != null ? STYLES[s.style] : null;
    const p = {
      strokeColor: preset ? (kind === "text" ? preset.text : preset.stroke) : D.strokeColor,
      backgroundColor: preset && kind === "shape" ? preset.fill : kind === "shape" ? D.backgroundColor : "transparent",
      fillStyle: D.fillStyle, strokeWidth: kind === "text" ? 1 : D.strokeWidth, strokeStyle: D.strokeStyle,
      roughness: D.roughness, opacity: D.opacity,
    };
    for (const k of STYLE_KEYS) if (s[k] !== undefined) p[k] = s[k];
    return p;
  };
  const groupsOf = (s) => {
    const names = s.group == null ? [] : Array.isArray(s.group) ? s.group : [s.group];
    return [...(s.groupIds || []), ...names.map((n) => { if (!groupIdFor.has(n)) groupIdFor.set(n, randId()); return groupIdFor.get(n); })];
  };
  const roundnessOf = (s, type, elbowed) => {
    const r = s.roundness;
    const auto = type === "rectangle" ? { type: 3 } : type === "diamond" || (type === "arrow" && !elbowed) ? { type: 2 } : null;
    if (r === undefined) return auto;
    if (r === null || r === "sharp" || r === false) return null;
    if (r === "round" || r === true) return auto ?? { type: 2 };
    return r;
  };
  const base = (type, id, s, kind, extra) => ({
    id, type, x: 0, y: 0, width: 0, height: 0, angle: 0,
    ...styleProps(s, kind),
    roundness: null, seed: randInt(), version: 1, versionNonce: randInt(), index: null, isDeleted: false,
    groupIds: groupsOf(s), frameId: null, boundElements: [], updated: now, created: now, link: null, locked: false,
    ...extra,
  });
  const textEl = (id, text, o) => {
    const m = measureText(text, o.fontSize, o.fontFamily);
    return {
      ...base("text", id, o.s || {}, "text", { strokeColor: o.strokeColor, groupIds: o.groupIds ?? groupsOf(o.s || {}) }),
      width: r2(o.width ?? m.width), height: r2(m.height),
      text, fontSize: o.fontSize, fontFamily: o.fontFamily, textAlign: o.textAlign, verticalAlign: o.verticalAlign,
      containerId: o.containerId ?? null, originalText: o.originalText ?? text, autoResize: o.autoResize ?? true,
      lineHeight: lineHeightOf(o.fontFamily),
    };
  };
  const labelOf = (l, fallbackSize) => {
    if (l == null) return null;
    if (typeof l === "string") l = { text: l };
    return { ...l, text: String(l.text ?? ""), fontSize: l.fontSize ?? fallbackSize, fontFamily: fontId(l.fontFamily ?? D.fontFamily) };
  };
  /** Bound label: centered in the container by default, wrapped to the room the container offers. */
  const bindLabel = (container, label, it, userSized) => {
    const isArrow = container.type === "arrow";
    const { fontSize, fontFamily } = label;
    const room = isArrow ? { width: Math.max(0.7 * container.width, 11 * fontSize), height: Infinity } : textBox(container);
    let wrapped = wrapText(label.text, fontSize, fontFamily, room.width);
    let m = measureText(wrapped, fontSize, fontFamily);
    if (!isArrow && (m.width > room.width + 0.01 || m.height > room.height + 0.01)) {
      const from = `${container.width}x${container.height}`;
      if (m.width > room.width) container.width = containerDim(m.width, container.type);
      if (m.height > room.height) container.height = containerDim(m.height, container.type);
      if (userSized) notes.push(`${it.where}: label did not fit ${from}; grew the ${container.type} to ${container.width}x${container.height}. Re-check its neighbours.`);
    }
    const box = isArrow ? null : textBox(container);
    const textAlign = label.textAlign ?? label.align ?? "center", verticalAlign = label.verticalAlign ?? label.valign ?? "middle";
    const t = textEl(randId(), wrapped, {
      fontSize, fontFamily, textAlign, verticalAlign, containerId: container.id, originalText: label.text,
      strokeColor: label.strokeColor ?? (label.style ? STYLES[label.style]?.text : null) ?? (isArrow || container.strokeColor === "transparent" ? D.strokeColor : container.strokeColor),
      groupIds: [...container.groupIds],
    });
    if (isArrow) {
      const pts = absPoints(container);
      let mid = pathMidpoint(pts);
      if (pts.length > 2) {
        // a bent arrow: put the label mid-way along its longest segment, not on a corner.
        // labelPosition is the fraction of the path length (newest Excalidraw; older builds use the middle point)
        const segs = pts.slice(1).map((q, i) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]));
        const k = segs.indexOf(Math.max(...segs)), total = segs.reduce((a, b) => a + b, 0);
        t.labelPosition = Math.round(((segs.slice(0, k).reduce((a, b) => a + b, 0) + segs[k] / 2) / total) * 10000) / 10000;
        mid = [(pts[k][0] + pts[k + 1][0]) / 2, (pts[k][1] + pts[k + 1][1]) / 2];
      }
      t.x = r2(mid[0] - m.width / 2); t.y = r2(mid[1] - m.height / 2);
    } else {
      t.x = r2(textAlign === "left" ? box.x : textAlign === "right" ? box.x + box.width - m.width : box.x + (box.width - m.width) / 2);
      t.y = r2(verticalAlign === "top" ? box.y : verticalAlign === "bottom" ? box.y + box.height - m.height : box.y + (box.height - m.height) / 2);
      t.angle = container.angle;
    }
    container.boundElements.push({ type: "text", id: t.id });
    return t;
  };
  const pad4 = (p, dflt) => {
    if (p == null) p = dflt;
    if (typeof p === "number") return [p, p, p, p];
    if (p.length === 2) return [p[0], p[1], p[0], p[1]];
    return p; // [top, right, bottom, left]
  };
  const elOf = (id) => byId.get(id).els?.[0];

  const builders = {
    shape(it) {
      const s = it.s, el = base(s.type, it.id, s, "shape", { roundness: roundnessOf(s, s.type) });
      const label = labelOf(s.label, D.fontSize), title = labelOf(s.title, 20);
      const titleSize = title && title.text ? measureText(title.text, title.fontSize, title.fontFamily) : null;
      let { width, height } = s;
      if (s.around) {
        const b = unionBox(s.around.flatMap((id) => byId.get(id).els.map(bboxOf)));
        const p = pad4(s.padding, 24);
        if (label) p[0] += measureText(label.text, label.fontSize, label.fontFamily).height + 12;
        if (titleSize) p[0] = Math.max(p[0], TITLE_INSET[1] + titleSize.height + 14);
        el.x = b[0] - p[3]; el.y = b[1] - p[0]; width = b[2] - b[0] + p[1] + p[3]; height = b[3] - b[1] + p[0] + p[2];
        if (label) { label.textAlign ??= label.align ?? "left"; label.verticalAlign ??= label.valign ?? "top"; }
      } else if (label) {
        const fit = fitSize(s.type, label.text, label.fontSize, label.fontFamily, width);
        width ??= fit.width; height ??= fit.height;
      }
      el.width = width ?? 160; el.height = height ?? 80;
      const els = [el];
      if (label && label.text) els.push(bindLabel(el, label, it, s.width != null || s.height != null));
      if (!s.around) {
        el.x = s.cx != null ? s.cx - el.width / 2 : s.x; el.y = s.cy != null ? s.cy - el.height / 2 : s.y;
        if (!Number.isFinite(el.x) || !Number.isFinite(el.y)) { errors.push(`${it.where}: needs x/y (or cx/cy), or "around"`); el.x = el.y = 0; }
        if (els[1]) { // label was placed while the shape sat at 0,0
          els[1].x = r2(els[1].x + el.x); els[1].y = r2(els[1].y + el.y);
        }
      }
      if (titleSize) {
        const t = textEl(randId(), title.text, {
          fontSize: title.fontSize, fontFamily: title.fontFamily, textAlign: "left", verticalAlign: "top", groupIds: [...el.groupIds],
          strokeColor: title.strokeColor ?? (title.style ? STYLES[title.style]?.text : null) ?? D.strokeColor,
        });
        t.x = r2(el.x + TITLE_INSET[0]); t.y = r2(el.y + TITLE_INSET[1]);
        if (titleSize.width + TITLE_INSET[0] * 2 > el.width) notes.push(`${it.where}: title (${Math.ceil(titleSize.width)}px) is wider than the shape (${el.width}px).`);
        els.push(t);
      }
      return els;
    },
    text(it) {
      const s = it.s;
      const fontSize = s.fontSize ?? D.fontSize, fontFamily = fontId(s.fontFamily ?? D.fontFamily);
      const align = s.align ?? "left", valign = s.valign ?? "top";
      if (typeof s.text !== "string" || !s.text) errors.push(`${it.where}: text needs a non-empty "text"`);
      const original = String(s.text ?? "");
      const text = s.width != null ? wrapText(original, fontSize, fontFamily, s.width) : original;
      const el = textEl(it.id, text, {
        s, fontSize, fontFamily, textAlign: align, verticalAlign: valign, originalText: original,
        strokeColor: styleProps(s, "text").strokeColor, width: s.width, autoResize: s.width == null,
      });
      // x/y is the anchor: which point of the text sits there depends on align/valign
      let ax = s.x, ay = s.y;
      if (s.in) {
        const c = elOf(s.in), p = pad4(s.padding, 16);
        if (s.group == null && s.groupIds == null) el.groupIds = [...(c.groupIds || [])];
        if (s.at) { ax = c.x + s.at[0]; ay = c.y + s.at[1]; }
        else {
          ax = align === "left" ? c.x + p[3] : align === "right" ? c.x + c.width - p[1] : c.x + c.width / 2;
          ay = valign === "top" ? c.y + p[0] : valign === "bottom" ? c.y + c.height - p[2] : c.y + c.height / 2;
        }
        const b = bboxOf(c), w = el.width, h = el.height;
        const x0 = ax - (align === "center" ? w / 2 : align === "right" ? w : 0), y0 = ay - (valign === "middle" ? h / 2 : valign === "bottom" ? h : 0);
        if (x0 < b[0] - 0.5 || y0 < b[1] - 0.5 || x0 + w > b[2] + 0.5 || y0 + h > b[3] + 0.5)
          notes.push(`${it.where}: text (${Math.ceil(w)}x${Math.ceil(h)}) does not fit inside "${s.in}" (${c.width}x${c.height}) at that position.`);
      }
      if (!Number.isFinite(ax) || !Number.isFinite(ay)) { errors.push(`${it.where}: text needs x/y, or "in"`); ax = ay = 0; }
      el.x = r2(ax - (align === "center" ? el.width / 2 : align === "right" ? el.width : 0));
      el.y = r2(ay - (valign === "middle" ? el.height / 2 : valign === "bottom" ? el.height : 0));
      return [el];
    },
    frame(it) {
      const s = it.s, kids = s.children || [];
      const el = base("frame", it.id, {}, "shape", { strokeColor: "#bbb", backgroundColor: "transparent", strokeWidth: 2, roughness: 0, groupIds: [], name: s.name ?? null });
      if (s.x != null && s.y != null && s.width != null && s.height != null) Object.assign(el, { x: s.x, y: s.y, width: s.width, height: s.height });
      else if (kids.length) {
        const b = unionBox(kids.flatMap((id) => byId.get(id).els.map(bboxOf))), p = pad4(s.padding, 30);
        Object.assign(el, { x: b[0] - p[3], y: b[1] - p[0], width: b[2] - b[0] + p[1] + p[3], height: b[3] - b[1] + p[0] + p[2] });
      } else errors.push(`${it.where}: frame needs "children", or x/y/width/height`);
      return [el];
    },
    line(it) {
      const s = it.s;
      let pts = (s.points || []).map((p) => [...p]);
      if (pts.length < 2) { errors.push(`${it.where}: line needs "points": [[x,y],[x,y],...] in canvas coordinates`); pts = [[0, 0], [100, 0]]; }
      if (s.polygon && (pts[0][0] !== pts.at(-1)[0] || pts[0][1] !== pts.at(-1)[1])) pts.push([...pts[0]]);
      const el = base("line", it.id, s, s.polygon ? "shape" : "line", { roundness: roundnessOf(s, "line") });
      Object.assign(el, linear(pts), { startBinding: null, endBinding: null, startArrowhead: null, endArrowhead: null, polygon: !!s.polygon });
      return [el];
    },
    arrow(it) {
      const s = it.s, elbowed = !!s.elbowed;
      const end = (v, side, key) => {
        if (Array.isArray(v)) return { point: v };
        const id = refId(v);
        if (!id) return null;
        const target = elOf(id);
        if (!BINDABLE.has(target.type)) { errors.push(`${it.where}: cannot attach an arrow to ${target.type} "${id}"`); return null; }
        side = (typeof v === "object" && v.side) || side;
        if (side && !SIDES[side]) errors.push(`${it.where}: ${key} must be top, bottom, left or right`);
        return { el: target, side: SIDES[side] ? side : null };
      };
      let A = end(s.from, s.fromSide, "fromSide"), B = end(s.to, s.toSide, "toSide");
      let via = (s.via || []).map((p) => [...p]);
      if (s.points) {
        if (s.points.length < 2) errors.push(`${it.where}: "points" needs at least two [x,y] pairs`);
        else { A = { point: s.points[0] }; B = { point: s.points.at(-1) }; via = s.points.slice(1, -1).map((p) => [...p]); }
      }
      if (!A || !B) { errors.push(`${it.where}: arrow needs "from" and "to" (an element id or an [x,y] point), or "points"`); return []; }
      const el = base("arrow", it.id, s, "line", { roundness: roundnessOf(s, "arrow", elbowed) });
      for (const k of ["startArrowhead", "endArrowhead"]) if (s[k] != null && !ARROWHEADS.has(s[k])) errors.push(`${it.where}: unknown ${k} "${s[k]}"`);
      const binding = (e, p) => {
        if (!e.el) return null;
        const fixedPoint = elbowed
          ? (() => { const q = rotate(p, centerOf(e.el), -(e.el.angle || 0)); return [r2x((q[0] - e.el.x) / e.el.width), r2x((q[1] - e.el.y) / e.el.height)]; })()
          : e.side ? SIDES[e.side] : [0.5001, 0.5001];
        e.el.boundElements.push({ type: "arrow", id: el.id });
        // fixedPoint + mode is the current schema; focus/gap keep older Excalidraw builds working
        return { elementId: e.el.id, fixedPoint, mode: "orbit", focus: 0, gap: bindingGap(e.el) };
      };
      let pts;
      if (elbowed) pts = elbowRoute(A, B, via);
      else {
        const focus = (e) => (e.el ? fixedToGlobal(e.el, e.side ? SIDES[e.side] : [0.5, 0.5]) : e.point);
        const fa = focus(A), fb = focus(B);
        const tip = (e, f, toward) => (e.el ? exitPoint(e.el, f, toward, bindingGap(e.el)) ?? f : e.point);
        const p0 = tip(A, fa, via[0] ?? fb), p1 = tip(B, fb, via.at(-1) ?? fa);
        if (A.el && B.el && Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 10) notes.push(`${it.where}: the two shapes are touching or overlapping, so the arrow has no room. Move them apart.`);
        pts = [p0, ...via, p1];
      }
      Object.assign(el, linear(pts), {
        startBinding: binding(A, pts[0]), endBinding: binding(B, pts.at(-1)),
        startArrowhead: s.startArrowhead ?? null, endArrowhead: s.endArrowhead === undefined ? "arrow" : s.endArrowhead, elbowed,
        ...(elbowed ? { fixedSegments: null, startIsSpecial: null, endIsSpecial: null } : {}),
      });
      const els = [el], label = labelOf(s.label, Math.min(D.fontSize, 16));
      if (label && label.text) els.push(bindLabel(el, label, it, false));
      return els;
    },
    raw(it) { return [{ ...it.s.element }]; },
  };
  const r2x = (n) => Math.round(n * 10000) / 10000;
  function linear(pts) {
    const [x0, y0] = pts[0];
    const points = pts.map(([x, y]) => [r2(x - x0), r2(y - y0)]);
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    return { x: r2(x0), y: r2(y0), width: r2(Math.max(...xs) - Math.min(...xs)), height: r2(Math.max(...ys) - Math.min(...ys)), points };
  }
  /** Orthogonal route between two ends. Excalidraw re-routes it itself as soon as either shape moves. */
  function elbowRoute(A, B, via) {
    const ca = A.el ? centerOf(A.el) : A.point, cb = B.el ? centerOf(B.el) : B.point;
    const dx = cb[0] - ca[0], dy = cb[1] - ca[1];
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const sideA = A.side ?? (horizontal ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top");
    const sideB = B.side ?? (horizontal ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom");
    const port = (e, side) => {
      if (!e.el) return e.point;
      const g = bindingGap(e.el), d = SIDE_DIR[side], c = centerOf(e.el);
      return [c[0] + d[0] * (e.el.width / 2 + g), c[1] + d[1] * (e.el.height / 2 + g)];
    };
    const S = port(A, sideA), E = port(B, sideB);
    if (via.length) return [S, ...via, E];
    const hA = sideA === "left" || sideA === "right", hB = sideB === "left" || sideB === "right";
    let mid;
    if (hA && hB) mid = Math.abs(S[1] - E[1]) < 1 ? [] : [[(S[0] + E[0]) / 2, S[1]], [(S[0] + E[0]) / 2, E[1]]];
    else if (!hA && !hB) mid = Math.abs(S[0] - E[0]) < 1 ? [] : [[S[0], (S[1] + E[1]) / 2], [E[0], (S[1] + E[1]) / 2]];
    else mid = hA ? [[E[0], S[1]]] : [[S[0], E[1]]];
    return [S, ...mid, E];
  }

  // build in dependency order (shapes -> text placed "in" them -> zones around them -> frames -> arrows)
  const kindOf = (s) => (CONTAINERS.has(s.type) ? "shape" : s.type);
  let pending = items.filter((it) => it.ok);
  while (pending.length) {
    const ready = pending.filter((it) => it.deps.every((d) => byId.get(d).els));
    if (!ready.length) { errors.push(`circular references between: ${pending.map((it) => it.where).join("; ")}`); break; }
    for (const it of ready) {
      try { it.els = builders[kindOf(it.s)](it); } catch (e) { errors.push(`${it.where}: ${e.message}`); it.els = []; }
    }
    pending = pending.filter((it) => !it.els);
  }
  if (errors.length) return { errors, notes };

  // z-order = spec order, except: text placed "in" a shape is drawn right after (on top of) that shape,
  // and frame children go right before their frame
  const elements = [], emitted = new Set(), attached = new Map(), childOf = new Map();
  for (const it of items) {
    if (it.s.type === "text" && it.s.in) attached.set(it.s.in, [...(attached.get(it.s.in) || []), it]);
    if (it.s.type === "frame") for (const id of it.s.children || []) {
      if (childOf.has(id)) errors.push(`${it.where}: "${id}" is already a child of another frame`);
      childOf.set(id, it);
    }
  }
  const emit = (it, frame = childOf.get(it.id)) => {
    if (emitted.has(it)) return;
    emitted.add(it);
    if (frame) it.els.forEach((e) => (e.frameId = frame.id));
    elements.push(...it.els);
    for (const t of attached.get(it.id) || []) emit(t, frame);
  };
  for (const it of items) {
    if (childOf.has(it.id) || (it.s.type === "text" && it.s.in)) continue; // drawn with their frame / host shape
    if (it.s.type === "frame") for (const id of it.s.children || []) emit(byId.get(id), it);
    emit(it, null);
  }
  for (const it of items) emit(it); // anything left (e.g. text "in" a frame)
  if (errors.length) return { errors, notes };
  elements.forEach((el, i) => { el.index = indexKey(i); for (const k of ["x", "y", "width", "height"]) el[k] = r2(el[k]); });

  const scene = {
    type: "excalidraw", version: 2, source: "https://excalidraw.com",
    elements, appState: { gridSize: 20, gridStep: 5, gridModeEnabled: false, viewBackgroundColor: "#ffffff", ...(spec.appState || {}) }, files: spec.files || {},
  };
  return { errors, notes, scene };
}

// ----------------------------------------------------------------- validate
function validate(doc) {
  const errors = [], warnings = [];
  const E = (m) => errors.push(m), W = (m) => warnings.push(m);
  if (!doc || typeof doc !== "object") return { errors: ["not a JSON object"], warnings };
  if (!["excalidraw", "excalidraw/clipboard"].includes(doc.type)) E(`top-level "type" is ${JSON.stringify(doc.type)}; must be "excalidraw" (file) or "excalidraw/clipboard" (paste)`);
  if (!Array.isArray(doc.elements)) { E('"elements" must be an array'); return { errors, warnings }; }
  if (doc.appState != null && typeof doc.appState !== "object") E('"appState" must be an object');
  const files = doc.files && typeof doc.files === "object" ? doc.files : {};

  const live = doc.elements.filter((e) => e && typeof e === "object" && !e.isDeleted);
  const map = new Map();
  const name = (e) => {
    const label = e.type === "text" ? e.text : live.find((t) => t.type === "text" && t.containerId === e.id)?.text;
    const short = label ? String(label).replace(/\s+/g, " ").slice(0, 32) : "";
    // arrows are named by what they connect, so a message can be traced back to the spec
    if (e.type === "arrow") return `arrow ${e.startBinding?.elementId ?? "(free)"} -> ${e.endBinding?.elementId ?? "(free)"}${short ? ` "${short}"` : ""}`;
    return `${e.type} "${e.id}"${short ? ` (${short})` : ""}`;
  };
  const num = (v) => typeof v === "number" && Number.isFinite(v);
  doc.elements.forEach((e, i) => {
    if (!e || typeof e !== "object") return E(`elements[${i}] is not an object`);
    if (typeof e.id !== "string" || !e.id) return E(`elements[${i}] has no string "id"`);
    if (map.has(e.id)) E(`duplicate id "${e.id}": Excalidraw re-ids the copy and every reference to it breaks`);
    map.set(e.id, e);
  });

  for (const e of live) {
    const n = name(e);
    if (!KNOWN_TYPES.has(e.type)) { E(`${n}: unknown type; Excalidraw silently drops the element`); continue; }
    for (const k of ["x", "y", "width", "height"]) if (!num(e[k])) E(`${n}: "${k}" must be a finite number`);
    if (e.angle != null && !num(e.angle)) E(`${n}: "angle" must be a number (radians)`);
    if (e.groupIds != null && !Array.isArray(e.groupIds)) E(`${n}: "groupIds" must be an array`);
    if (e.boundElements != null && !Array.isArray(e.boundElements)) E(`${n}: "boundElements" must be an array or null`);
    if (e.opacity != null && (!num(e.opacity) || e.opacity < 0 || e.opacity > 100)) E(`${n}: "opacity" is 0-100`);
    if (e.fillStyle != null && !["solid", "hachure", "cross-hatch", "zigzag"].includes(e.fillStyle)) W(`${n}: unusual fillStyle "${e.fillStyle}"`);
    if (e.strokeStyle != null && !["solid", "dashed", "dotted"].includes(e.strokeStyle)) E(`${n}: strokeStyle must be solid, dashed or dotted`);
    if (e.roundness != null && (typeof e.roundness !== "object" || ![1, 2, 3].includes(e.roundness.type))) E(`${n}: roundness must be null or {"type": 1|2|3}`);
    if (e.type === "stickynote") W(`${n}: stickynote only exists in the newest Excalidraw; older builds drop it`);
    if (e.frameId != null) {
      const f = map.get(e.frameId);
      if (!f || f.isDeleted || !["frame", "magicframe"].includes(f.type)) E(`${n}: frameId "${e.frameId}" is not a frame in this file`);
      else if (doc.elements.indexOf(f) < doc.elements.indexOf(e)) W(`${n}: frame children must come before their frame in "elements"`);
    }
    for (const b of e.boundElements || []) {
      const o = map.get(b?.id);
      if (!o || o.isDeleted) { E(`${n}: boundElements lists "${b?.id}", which does not exist`); continue; }
      if (b.type === "text" && o.containerId !== e.id) E(`${n}: boundElements lists text "${o.id}", but that text's containerId is ${JSON.stringify(o.containerId)}`);
      if (b.type === "arrow" && o.startBinding?.elementId !== e.id && o.endBinding?.elementId !== e.id) E(`${n}: boundElements lists arrow "${o.id}", but that arrow is not bound to it`);
      if (b.type === "text" && !TEXT_CONTAINERS.has(e.type)) E(`${n}: a ${e.type} cannot contain bound text`);
    }

    if (e.type === "text") {
      if (typeof e.text !== "string" || !e.text) E(`${n}: empty text; Excalidraw deletes it on load`);
      else if (VIETNAMESE.test(e.text.normalize("NFC")) || VIETNAMESE.test(e.text)) E(`${n}: Vietnamese text. Diagram text must be English (Excalifont has no Vietnamese glyphs)`);
      else if (/[À-ɏ]/.test(e.text)) W(`${n}: accented letters. Diagram text must be English`);
      if (!num(e.fontSize) || e.fontSize <= 0) E(`${n}: "fontSize" must be a positive number`);
      if (e.fontFamily == null) E(`${n}: "fontFamily" is missing (5 = Excalifont)`);
      if (e.textAlign && !["left", "center", "right"].includes(e.textAlign)) E(`${n}: textAlign must be left, center or right`);
      if (e.verticalAlign && !["top", "middle", "bottom"].includes(e.verticalAlign)) E(`${n}: verticalAlign must be top, middle or bottom`);
      if (!num(e.lineHeight)) W(`${n}: no "lineHeight" (1.25 for Excalifont); Excalidraw guesses it from height`);
      const c = e.containerId != null ? map.get(e.containerId) : null;
      if (e.containerId != null) {
        if (!c || c.isDeleted) E(`${n}: containerId "${e.containerId}" does not exist`);
        else if (!TEXT_CONTAINERS.has(c.type)) E(`${n}: container is a ${c.type}, which cannot hold bound text`);
        else if (!(c.boundElements || []).some((b) => b.id === e.id)) E(`${n}: containerId points at "${c.id}", but that element's boundElements does not list this text (pasting does not repair it)`);
      }
      if (typeof e.text === "string" && e.text && num(e.fontSize) && FONTS[fontId(e.fontFamily)] && num(e.width) && num(e.height)) {
        const m = measureText(e.text, e.fontSize, e.fontFamily);
        if (e.autoResize !== false && Math.abs(e.width - m.width) > Math.max(6, m.width * 0.12)) W(`${n}: width ${r2(e.width)} but the text measures about ${Math.round(m.width)}; its box and alignment will be off`);
        const lh = num(e.lineHeight) ? e.lineHeight : lineHeightOf(e.fontFamily), h = m.lines * e.fontSize * lh;
        if (Math.abs(e.height - h) > 2) W(`${n}: height ${r2(e.height)} but ${m.lines} line(s) at fontSize ${e.fontSize} is ${r2(h)}`);
        if (c && !c.isDeleted && CONTAINERS.has(c.type)) {
          const box = textBox(c);
          if (m.width > box.width + 2 || h > box.height + 2) W(`${n}: label (${Math.round(m.width)}x${Math.round(h)}) overflows its ${c.type} (room ${Math.round(box.width)}x${Math.round(box.height)})`);
          const ex = e.textAlign === "left" ? box.x : e.textAlign === "right" ? box.x + box.width - e.width : box.x + (box.width - e.width) / 2;
          const ey = e.verticalAlign === "top" ? box.y : e.verticalAlign === "bottom" ? box.y + box.height - e.height : box.y + (box.height - e.height) / 2;
          if (!c.angle && (Math.abs(e.x - ex) > 3 || Math.abs(e.y - ey) > 3)) W(`${n}: bound label sits at (${r2(e.x)}, ${r2(e.y)}) but its container puts it at (${r2(ex)}, ${r2(ey)})`);
        }
      }
    } else if (e.type !== "arrow" && e.type !== "line" && e.type !== "freedraw") {
      if (e.width === 0 && e.height === 0) E(`${n}: zero size; Excalidraw deletes it on load`);
      if (e.width < 0 || e.height < 0) W(`${n}: negative width/height`);
    }

    if (e.type === "arrow" || e.type === "line") {
      const pts = e.points;
      if (!Array.isArray(pts) || pts.length < 2 || pts.some((p) => !Array.isArray(p) || !num(p[0]) || !num(p[1]))) { E(`${n}: "points" must be at least two [x, y] pairs`); continue; }
      if (pts[0][0] !== 0 || pts[0][1] !== 0) W(`${n}: points[0] should be [0, 0]; x/y is where the first point sits`);
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
      if (num(e.width) && num(e.height) && (Math.abs(e.width - w) > 1 || Math.abs(e.height - h) > 1)) W(`${n}: width/height ${r2(e.width)}x${r2(e.height)} do not match the points' extent ${r2(w)}x${r2(h)}`);
      if (pts.length === 2 && Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) < 0.1) E(`${n}: zero length; Excalidraw deletes it on load`);
      for (const k of ["startArrowhead", "endArrowhead"]) {
        if (e[k] != null && LEGACY_ARROWHEADS.has(e[k])) W(`${n}: ${k} "${e[k]}" is a legacy name`);
        else if (e[k] != null && !ARROWHEADS.has(e[k])) E(`${n}: unknown ${k} "${e[k]}"`);
      }
      if (e.type === "arrow" && e.elbowed && pts.slice(1).some((p, i) => Math.abs(p[0] - pts[i][0]) > 1 && Math.abs(p[1] - pts[i][1]) > 1)) E(`${n}: elbow arrow has a diagonal segment; every segment must be horizontal or vertical`);
      const ends = absPoints(e);
      for (const [key, tip] of [["startBinding", ends[0]], ["endBinding", ends.at(-1)]]) {
        const b = e[key];
        if (b == null) continue;
        if (e.type === "line") { E(`${n}: lines cannot have ${key}; only arrows bind`); continue; }
        const t = map.get(b.elementId);
        if (!t || t.isDeleted) { E(`${n}: ${key}.elementId "${b.elementId}" does not exist; the binding is dropped`); continue; }
        if (!BINDABLE.has(t.type)) { E(`${n}: ${key} targets a ${t.type}, which arrows cannot bind to`); continue; }
        if (!(t.boundElements || []).some((x) => x.id === e.id)) E(`${n}: ${key} targets ${name(t)}, but that element's boundElements does not list this arrow, so the arrow will not follow it`);
        if (b.mode == null) W(`${n}: ${key} uses the old {focus, gap} schema; add "fixedPoint": [0.5001, 0.5001] and "mode": "orbit"`);
        else if (!["orbit", "inside", "skip"].includes(b.mode)) E(`${n}: ${key}.mode must be orbit, inside or skip`);
        if (b.mode != null && !(Array.isArray(b.fixedPoint) && b.fixedPoint.length === 2 && b.fixedPoint.every(num))) E(`${n}: ${key}.fixedPoint must be [x, y] ratios such as [0.5001, 0.5001]`);
        if (num(t.width) && num(t.height) && t.width > 0 && t.height > 0) {
          const c = centerOf(t), local = rotate(tip, c, -(t.angle || 0)), k = radial(t, [local[0] - c[0], local[1] - c[1]]);
          const off = Math.abs(k - 1) * Math.hypot(local[0] - c[0], local[1] - c[1]) / Math.max(k, 1e-6);
          if (off > 25 && (k > 1 || b.mode !== "inside")) W(`${n}: ${key === "startBinding" ? "start" : "end"} point is ~${Math.round(off)}px ${k > 1 ? "away from" : "inside"} ${name(t)}; it should sit just outside the outline`);
        }
      }
    }
    if (e.type === "image") {
      if (!e.fileId) W(`${n}: no fileId; the image renders as a placeholder`);
      else if (!files[e.fileId]) W(`${n}: fileId "${e.fileId}" is not in "files"`);
      else if (typeof files[e.fileId].dataURL !== "string" || !files[e.fileId].mimeType) E(`${n}: files["${e.fileId}"] needs "mimeType" and "dataURL"`);
    }
  }

  // layout lint: things that are valid JSON but look wrong
  const solid = live.filter((e) => (CONTAINERS.has(e.type) || e.type === "image" || e.type === "frame" || (e.type === "text" && e.containerId == null)) && num(e.x) && num(e.y) && num(e.width) && num(e.height));
  const boxes = new Map(solid.map((e) => [e, bboxOf(e)]));
  const contains = (o, i, tol = 1) => o[0] <= i[0] + tol && o[1] <= i[1] + tol && o[2] >= i[2] - tol && o[3] >= i[3] - tol;
  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const a = solid[i], b = solid[j], A = boxes.get(a), B = boxes.get(b);
    const ox = Math.min(A[2], B[2]) - Math.max(A[0], B[0]), oy = Math.min(A[3], B[3]) - Math.max(A[1], B[1]);
    if (ox <= 4 || oy <= 4 || contains(A, B) || contains(B, A) || a.frameId === b.id || b.frameId === a.id) continue;
    W(`${name(a)} and ${name(b)} overlap by ${Math.round(ox)}x${Math.round(oy)}px`);
  }
  for (const e of live) if (e.frameId != null && map.get(e.frameId) && e.type !== "arrow" && num(e.width)) {
    const f = map.get(e.frameId);
    if (num(f.width) && !contains(bboxOf(f), bboxOf(e), 2)) W(`${name(e)} sticks out of frame "${f.name ?? f.id}" and will be clipped`);
  }
  const segHitsBox = (p, q, b) => { // Liang-Barsky
    let t0 = 0, t1 = 1;
    const d = [q[0] - p[0], q[1] - p[1]];
    for (const [pp, qq] of [[-d[0], p[0] - b[0]], [d[0], b[2] - p[0]], [-d[1], p[1] - b[1]], [d[1], b[3] - p[1]]]) {
      if (pp === 0) { if (qq < 0) return false; continue; }
      const r = qq / pp;
      if (pp < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
    }
    return t1 - t0 > 1e-9;
  };
  for (const e of live) {
    if (e.type !== "arrow" || !Array.isArray(e.points) || e.points.length < 2 || e.points.some((p) => !Array.isArray(p))) continue;
    const pts = absPoints(e), bound = new Set([e.startBinding?.elementId, e.endBinding?.elementId]);
    for (const s of solid) {
      if (bound.has(s.id) || !CONTAINERS.has(s.type)) continue;
      const B = boxes.get(s), inner = [B[0] + 6, B[1] + 6, B[2] - 6, B[3] - 6];
      if (inner[2] <= inner[0] || inner[3] <= inner[1]) continue;
      const inside = (p) => p[0] > B[0] && p[0] < B[2] && p[1] > B[1] && p[1] < B[3];
      if (inside(pts[0]) || inside(pts.at(-1))) continue; // a zone that encloses the arrow's ends
      if ([...bound].some((id) => id && map.get(id) && num(map.get(id).width) && contains(B, bboxOf(map.get(id))))) continue;
      if (pts.slice(1).some((q, i) => segHitsBox(pts[i], q, inner))) W(`${name(e)} runs through ${name(s)}; reroute it with "via" points or move the shape`);
    }
  }
  // an arrow label that does not fit between the two shapes its arrow connects
  for (const t of live) {
    const a = t.type === "text" && t.containerId != null ? map.get(t.containerId) : null;
    if (!a || a.type !== "arrow" || !num(t.x) || !num(t.y) || !num(t.width) || !num(t.height)) continue;
    const probes = [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]].map(([u, v]) => [t.x + t.width * u, t.y + t.height * v]);
    for (const id of new Set([a.startBinding?.elementId, a.endBinding?.elementId])) {
      const sh = id != null ? map.get(id) : null;
      if (!sh || !num(sh.width) || !num(sh.height) || sh.width <= 0 || sh.height <= 0) continue;
      const c = centerOf(sh);
      if (probes.some((p) => { const l = rotate(p, c, -(sh.angle || 0)); return radial(sh, [l[0] - c[0], l[1] - c[1]]) < 1; }))
        W(`${name(a)}: the label overlaps ${name(sh)}; the gap between the two shapes is too small for it (needs the label's length + 40px)`);
    }
  }
  return { errors, warnings, count: live.length };
}

// ---------------------------------------------------------------------- CLI
function layoutTable(elements) {
  const rows = elements.map((e) => [e.type, e.id.length > 21 ? e.id.slice(0, 20) + "…" : e.id, r2(e.x), r2(e.y), r2(e.width), r2(e.height),
    e.type === "text" ? JSON.stringify(e.text.length > 44 ? e.text.slice(0, 43) + "…" : e.text)
      : e.type === "arrow" ? `${e.startBinding?.elementId ?? "(free)"} -> ${e.endBinding?.elementId ?? "(free)"}` : ""]);
  const head = ["type", "id", "x", "y", "width", "height", "text"];
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  return [head, ...rows].map((r) => r.map((c, i) => String(c).padEnd(w[i])).join("  ")).join("\n");
}
function report({ errors, warnings }) {
  for (const m of errors) console.log(`ERROR  ${m}`);
  for (const m of warnings) console.log(`WARN   ${m}`);
}
function main(argv) {
  const [cmd, ...rest] = argv;
  const flags = {}, pos = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith("--")) { const k = rest[i].slice(2); flags[k] = rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[++i] : true; }
    else pos.push(rest[i]);
  }
  if (cmd === "build" && pos.length === 2) {
    const [specPath, outPath] = pos;
    const spec = JSON.parse(readFileSync(specPath, "utf8").replace(/^﻿/, ""));
    const res = build(spec);
    if (res.errors.length) { report({ errors: res.errors, warnings: [] }); console.log(`\nNothing written: fix the ${res.errors.length} error(s) in the spec.`); return 1; }
    const check = validate(res.scene);
    check.warnings.unshift(...res.notes);
    report(check);
    if (check.errors.length) { console.log(`\nNothing written: fix the ${check.errors.length} error(s) above in the spec.`); return 1; }
    mkdirSync(dirname(resolve(outPath)), { recursive: true });
    writeFileSync(outPath, JSON.stringify(res.scene, null, 2) + "\n");
    const b = unionBox(res.scene.elements.map(bboxOf));
    console.log(`${check.warnings.length ? "\n" : ""}Wrote ${outPath}: ${res.scene.elements.length} elements, ${Math.round(b[2] - b[0])}x${Math.round(b[3] - b[1])}px, ${check.warnings.length} warning(s).`);
    if (flags.clipboard) {
      const clip = flags.clipboard === true ? outPath.replace(/(\.excalidraw)?$/, ".clipboard.json") : flags.clipboard;
      writeFileSync(clip, JSON.stringify({ type: "excalidraw/clipboard", elements: res.scene.elements, files: res.scene.files }));
      console.log(`Wrote ${clip}: copy its whole content and paste it onto an Excalidraw canvas.`);
    }
    if (flags.layout) console.log("\n" + layoutTable(res.scene.elements));
    return 0;
  }
  if (cmd === "validate" && pos.length === 1) {
    const res = validate(JSON.parse(readFileSync(pos[0], "utf8").replace(/^﻿/, "")));
    report(res);
    console.log(`${res.errors.length || res.warnings.length ? "\n" : ""}${pos[0]}: ${res.count ?? 0} elements, ${res.errors.length} error(s), ${res.warnings.length} warning(s).`);
    return res.errors.length ? 1 : 0;
  }
  if (cmd === "measure" && pos.length === 1) {
    const size = Number(flags.size ?? DEFAULTS.fontSize), family = fontId(flags.font ?? DEFAULTS.fontFamily);
    const text = flags.width ? wrapText(pos[0].replace(/\\n/g, "\n"), size, family, Number(flags.width)) : pos[0].replace(/\\n/g, "\n");
    const m = measureText(text, size, family);
    const t = fontTable(family);
    const unknown = [...new Set([...text].filter((ch) => { const cp = ch.codePointAt(0); return cp > 126 && !(ch in t.extra); }))];
    const fit = Object.fromEntries([...CONTAINERS].map((type) => { const f = fitSize(type, text, size, family); return [type, [f.width, f.height]]; }));
    console.log(JSON.stringify({
      text, width: r2(m.width), height: r2(m.height), lines: m.lines, fontSize: size,
      sizeOfShapeAutoFittedToThisLabel: fit,
      ...(unknown.length ? { widthIsAGuessFor: unknown.join(" ") } : {}),
    }));
    return 0;
  }
  console.log(`usage:
  node excalidraw.mjs build <spec.json> <out.excalidraw> [--clipboard [out.json]] [--layout]
  node excalidraw.mjs validate <file.excalidraw | clipboard.json>
  node excalidraw.mjs measure "<text>" [--size 17] [--font 5] [--width N]`);
  return 2;
}

export { build, validate, measureText, wrapText };
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
