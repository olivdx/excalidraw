---
name: excalidraw-json
description: Use when asked to create, generate or draw an Excalidraw diagram, a .excalidraw file, or Excalidraw JSON to paste onto a canvas (excalidraw/clipboard) - flowcharts, architecture diagrams, tables, data-structure illustrations - or when Excalidraw JSON fails to load, loses its arrow bindings, or shows misplaced or overflowing text.
---

# Excalidraw JSON

## Overview

Write a short **spec**; `scripts/excalidraw.mjs` (in this skill's base directory) expands it into valid Excalidraw JSON and lints the result. Do not hand-write element JSON: ids, seeds, text sizes, two-way bindings and arrow geometry are what break, and the script owns all of them.

## Workflow

1. Write `<name>.spec.json` in the folder the output should go to.
2. `node <skill-dir>/scripts/excalidraw.mjs build <name>.spec.json <name>.excalidraw --clipboard --layout`
   It writes `<name>.excalidraw` and `<name>.clipboard.json`, and prints every element's final box.
3. Fix every `ERROR` and `WARN` (each names the element), rebuild until there are none.
4. Tell the user both ways in: open `<name>.excalidraw` with Open, or copy the whole content of `<name>.clipboard.json` and press Ctrl+V on a canvas (it lands at the cursor, so it drops into an existing drawing). Nothing here renders the diagram, so say it was lint-checked, not viewed. If you translated their labels, say so.

## House rules

- **English only.** Every string in the diagram is English, also when the request is in another language: translate it. Excalifont has no Vietnamese glyphs, and the build fails on Vietnamese text. Symbols such as `→ — ⇅` are fine.
- **Font:** Excalifont (`fontFamily: 5`), the default. Sizes: 28 diagram title, 20 panel title (default for `title`), 18 table header, 17 body (default), 16 arrow label (default).
- **Look:** keep the defaults: `roughness: 0.5`, `strokeWidth: 1.5`, rounded rectangles, solid fill. Set `"strokeWidth": 1` on panels and table body rows.
- **Color:** only through `style`. Panels `gray`, table rows `white`, neutral bits `muted`; one accent per kind of thing: `blue green red yellow orange violet teal pink cyan`. In a flowchart: steps `blue`, decisions `yellow`, start/end `muted`, success `green`, failure `red`. On text, `style` picks the matching dark shade.
- **Text in cards, panels and tables is free-standing**, left/top aligned, placed with `in`. Use `label` only for a single centered caption, as in flowchart nodes.

## Spec

```json
{
  "elements": [
    { "type": "text", "x": 251, "y": -120, "align": "center", "text": "Hash Index", "fontSize": 28 },

    { "id": "panel", "type": "rectangle", "style": "gray", "strokeWidth": 1, "around": ["rec0", "rec1"],
      "title": { "text": "Data File", "style": "blue" } },
    { "id": "rec0", "type": "rectangle", "style": "blue", "x": 0, "y": 0, "width": 235, "height": 105 },
    { "type": "text", "in": "rec0", "at": [24, 20], "text": "OFFSET 0\nvalue = London\nkey = 123456" },
    { "id": "rec1", "type": "rectangle", "style": "blue", "x": 267, "y": 0, "width": 235, "height": 105 },
    { "type": "text", "in": "rec1", "at": [24, 20], "text": "OFFSET 35\nvalue = Tokyo\nkey = 42" },

    { "id": "row", "type": "rectangle", "style": "white", "strokeWidth": 1, "x": 0, "y": 240, "width": 502, "height": 38 },
    { "type": "text", "in": "row", "at": [30, 19], "valign": "middle", "text": "123456" },
    { "type": "text", "in": "row", "at": [472, 19], "valign": "middle", "align": "right", "text": "0", "style": "green" },

    { "id": "ok", "type": "diamond", "style": "yellow", "cx": 760, "cy": 52, "label": "Key found?" },
    { "type": "arrow", "from": "rec1", "to": "ok" },
    { "type": "arrow", "from": "ok", "fromSide": "bottom", "to": "row", "toSide": "right", "elbowed": true, "label": "Yes" }
  ]
}
```

| Type | Keys |
|---|---|
| `rectangle` `ellipse` `diamond` | `x`,`y` (top-left) or `cx`,`cy` (center); `width`,`height`; `label` centered bound caption; `title` heading inside the top-left corner; `around: [ids]` (+ `padding`, default 24) sizes it around other elements and leaves room for its `title` |
| `text` | `text`; `x`,`y`, or `in: id` with `at: [dx, dy]` measured from that shape's top-left (without `at`: `padding`, default 16, from the edge that `align`/`valign` name); `align` left/center/right and `valign` top/middle/bottom (default left, top) say which point of the text sits on that position; `width` to wrap; `fontSize` |
| `arrow` | `from`, `to`: an id or an `[x, y]` point; `fromSide`/`toSide`: top/bottom/left/right; `via: [[x,y],...]`; `elbowed: true`; `label`; `startArrowhead`/`endArrowhead` (`null` for none) |
| `line` | `points: [[x,y],...]` in canvas coordinates; `polygon: true` closes and fills it |
| `frame` | `name`, `children: [ids]`, `padding` (default 30) |
| all | `id` (only if referenced), `style`, `group: "name"` (same name moves together), and Excalidraw's own `strokeColor backgroundColor fillStyle strokeWidth strokeStyle roughness opacity angle link locked` |

`label` and `title` take a string or `{ "text", "fontSize", "style" }`. `spec.defaults` changes a default for the whole diagram; `spec.appState.viewBackgroundColor` sets the canvas color. More complete specs: `examples/`.

## Sizes

- Units are px, y grows downward. A `title` sits 24px in and 15px down; put content 55px or more below the top of a titled shape, and inset body text 24px to line up with it.
- A shape with a `label` and no `width`/`height` is sized to fit. The label is wrapped for you (sooner in diamonds and ellipses, which need about 2x and 1.4x the text's width); your own `\n` breaks are kept.
- `node <skill-dir>/scripts/excalidraw.mjs measure "line one\nline two" --size 17` prints the text's width and height and the size each shape type would be auto-fitted to. For free text in a box, add 45px across and 40px down.

## Arrows and layout

- Array order is draw order: a panel goes before what sits on it. Text placed `in` a shape is always drawn on top of it. One shape fully inside another is nesting and is fine; partial overlap is flagged. Arrows may cross a panel border to reach something inside.
- An arrow aims at the center of each shape and stops at its outline. `fromSide`/`toSide` attach it to the middle of that side instead; several arrows may share a side.
- `elbowed` routes with right angles between the two sides (picked for you if omitted) and re-routes itself in Excalidraw when a shape moves. With `via` on an elbowed arrow you supply every corner.
- A label sits mid-arrow, on the longest segment of a bent one. Between the two shapes, measured edge to edge, leave the label's length + 40px along the arrow (60px across it is enough for a vertical arrow); 60px for an unlabeled arrow; 30px between unrelated shapes. On a vertical arrow a label wider than 176px (`measure` it) wraps onto two lines and hides the arrow: use free text 18px to the right of the arrow instead (`valign: "middle"`).
- When an arrow would cross another shape, pick sides, add `via`, or use `elbowed`. Table rows sit 6px apart; for an arrow between two rows, attach both ends to the same side and bow it out with one `via` point 50px beyond that side. A `label` does not fit on such an arrow: caption it with free text 12px past the `via` point (`valign: "middle"`).

## Common mistakes

| Mistake | Fix |
|---|---|
| Writing or patching element JSON by hand | Put it in the spec and rebuild; the output is a build product |
| Leaving a `WARN` because the file was written anyway | Overlaps and overflow are real: move or resize, rebuild |
| Vietnamese, or transliterated Vietnamese, in a label | Translate to English |
| Centered `label` holding several lines of data | Free text with `in` and `at` |
| Setting `fontFamily`, `roughness` or raw colors "to look nicer" | Leave the defaults; use `style` |
| Guessing sizes, then nudging numbers build after build | `measure` first; read the `--layout` table |

## Checking or repairing JSON that already exists

`node <skill-dir>/scripts/excalidraw.mjs validate <file>` accepts `.excalidraw` scenes and `excalidraw/clipboard` JSON, and reports broken references, one-way bindings, wrong text sizes, overlaps and arrows through shapes. For the raw element format (fields, enums, what Excalidraw repairs on load and what it silently drops), read `reference.md`.
