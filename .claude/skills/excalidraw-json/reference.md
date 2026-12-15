# Excalidraw raw JSON reference

For reading, validating or repairing JSON that already exists. To create a diagram, write a spec and run the builder (see SKILL.md). Taken from the excalidraw/excalidraw source: `packages/element/src/types.ts`, `packages/excalidraw/data/restore.ts`, `packages/excalidraw/clipboard.ts`, `packages/common/src/constants.ts`.

## Envelopes

```json
{ "type": "excalidraw", "version": 2, "source": "https://excalidraw.com",
  "elements": [], "appState": { "viewBackgroundColor": "#ffffff", "gridSize": 20 }, "files": {} }
```

```json
{ "type": "excalidraw/clipboard", "elements": [], "files": {} }
```

The first is a `.excalidraw` file. The second is what Ctrl+C puts on the clipboard; pasting that text onto a canvas inserts the elements centered on the cursor with fresh ids. Pasting the text of a `.excalidraw` file works the same way. Both hold the same element objects.

## Every element

| Field | Value |
|---|---|
| `id` | unique string |
| `type` | `rectangle` `ellipse` `diamond` `text` `arrow` `line` `freedraw` `image` `frame` `magicframe` `embeddable` `iframe` `stickynote` |
| `x` `y` `width` `height` | px; top-left corner and size, before rotation |
| `angle` | radians, about the center |
| `strokeColor` `backgroundColor` | CSS color, or `"transparent"` |
| `fillStyle` | `solid` `hachure` `cross-hatch` `zigzag` |
| `strokeWidth` | UI offers 1, 2, 4; any number works |
| `strokeStyle` | `solid` `dashed` `dotted` |
| `roughness` | 0 architect, 1 artist, 2 cartoonist; fractions work |
| `opacity` | 0-100 |
| `roundness` | `null` sharp; `{"type": 3}` rounded rectangle; `{"type": 2}` rounded diamond, curved line or arrow |
| `seed` `versionNonce` | random integers; `seed` fixes the hand-drawn wobble |
| `version` | integer, 1 or more |
| `index` | fractional-index string (`"a0"`, `"a1"`, ...) in array order, or `null` |
| `isDeleted` | `false` |
| `groupIds` | group ids, innermost first; bound text copies its container's |
| `frameId` | id of the frame it belongs to, or `null` |
| `boundElements` | `[{ "id", "type": "text" \| "arrow" }]`: text bound inside it and arrows attached to it |
| `updated` `created` | epoch ms (`created` may be `null`) |
| `link` `locked` | `null`, `false` |

Array order is draw order. Frame children must come immediately before their frame.

## Text

`text`, `originalText` (the unwrapped string), `fontSize`, `fontFamily`, `textAlign` (`left` `center` `right`), `verticalAlign` (`top` `middle` `bottom`), `lineHeight`, `autoResize`, `containerId`.

- `fontFamily`: 5 Excalifont (hand-drawn, default), 6 Nunito (normal), 8 Comic Shanns (code), 7 Lilita One, 9 Liberation Sans; older 1 Virgil, 2 Helvetica, 3 Cascadia.
- `lineHeight`: 1.25, except 1.15 for families 2, 7, 9 and 1.2 for 3.
- `height` = number of lines x `fontSize` x `lineHeight`. `width` = the widest line as the browser measures it.
- Excalidraw does **not** re-measure text when it loads or pastes; it trusts `width` and `height`. A wrong `width` shifts centered and right-aligned text and misplaces the selection box. Get real numbers from `excalidraw.mjs measure`.
- `autoResize: true`: the box follows the text. `false`: the text wraps to `width`; `text` then holds the wrapped lines and `originalText` the original.

**Bound text** (a label inside a shape or on an arrow) needs both directions: the text's `containerId` and a `{ "type": "text", "id" }` entry in the container's `boundElements`. Containers: rectangle, ellipse, diamond, arrow. The text's `x`/`y` must already be the centered position: inside a rectangle the text box is the shape inset by 5px; a diamond's is its middle half; an ellipse's is the inscribed rectangle (about 71%).

## Arrow and line

`points`: `[[0, 0], [dx, dy], ...]` relative to `x`/`y`; the first is always `[0, 0]`. `width`/`height` are the extent of the points. `startArrowhead` / `endArrowhead`: `null`, `arrow`, `bar`, `circle`, `circle_outline`, `triangle`, `triangle_outline`, `diamond`, `diamond_outline`. Lines also take `polygon` (closed shape, first point equals last).

Arrows also have `elbowed` and the two bindings:

```json
"startBinding": { "elementId": "box-a", "fixedPoint": [0.5001, 0.5001], "mode": "orbit" },
"endBinding": null
```

- `fixedPoint` is the point the arrow aims at, as a ratio of the target's width and height. `[0.5001, 0.5001]` is the center (exactly 0.5 is avoided), `[0.5001, 1]` the middle of the bottom edge.
- `mode`: `orbit` stops the arrow just outside the outline (5px plus half the target's stroke width); `inside` runs it to the fixed point.
- The target must list the arrow: `{ "type": "arrow", "id" }` in its `boundElements`. Without that entry the arrow looks attached but stays behind when the shape moves.
- The points must already end at the outlines; Excalidraw only recomputes them when a bound shape moves.
- Older builds (npm 0.18 and before, and apps embedding it) read `focus` and `gap` instead. Writing `"focus": 0, "gap": 5` next to `fixedPoint` and `mode` satisfies both; current builds drop the extra fields.
- Elbow arrows (`"elbowed": true`): every segment horizontal or vertical, `roundness: null`, `fixedSegments: null`, `startIsSpecial: null`, `endIsSpecial: null`. Their `fixedPoint` is the exact attach point, slightly outside the edge, such as `[1.03, 0.5001]`.
- Only arrows bind. A `line` with bindings has them stripped.

## Frame, image

Frame: `name`, and children point at it through `frameId`. Children are clipped to the frame; arrows are not.

Image: `fileId`, `status: "saved"`, `scale: [1, 1]`, `crop: null`, plus an entry in top-level `files`:

```json
"files": { "<fileId>": { "id": "<fileId>", "mimeType": "image/png", "dataURL": "data:image/png;base64,...", "created": 1700000000000 } }
```

## What Excalidraw does with bad input

| Input | Result |
|---|---|
| Unknown `type` | element dropped, no message |
| Text with empty `text`; shape with zero width and height; zero-length 2-point arrow | marked deleted |
| Duplicate `id` | the copy gets a new id; references to it now point at the wrong element |
| Missing style fields | defaults filled in |
| Binding whose target is missing | binding removed |
| `containerId` set but container does not list the text | repaired when opening a file only if the container's `boundElements` is an array; **not** repaired on paste |
| Arrow bound to a shape that does not list the arrow | **not** repaired; the arrow will not follow the shape |
| Wrong text `width`/`height`, or bound text at the wrong `x`/`y` | kept as written until someone edits the text |
| `stickynote`, `cardinality_*` arrowheads, `created` | newest builds only |
