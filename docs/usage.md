# adobepy Usage

## Broker

```powershell
$env:ADOBEPY_TOKEN = "choose-a-local-token"
adobepy broker --token $env:ADOBEPY_TOKEN
```

The broker listens on `127.0.0.1:47391` and exposes `/health`,
`/v1/broker-identity`, `/v1/capabilities`, `/v1/rpc`, and bridge/client
WebSocket routes. Authenticated routes use `x-adobepy-token`; `/health` is the
only unauthenticated route and carries no identity.

## Python

```powershell
$env:ADOBEPY_TOKEN = "choose-a-local-token"
python -c "import os; from adobe.photoshop import Photoshop; print(Photoshop(token=os.environ['ADOBEPY_TOKEN']).version)"
```

Photoshop exposes JS-shaped aliases such as `activeDocument`,
`executeAsModal()`, and `action.batchPlay()`, plus Pythonic aliases such as
`active_document` and `batch_play()`.

The MVP facade modules are `adobe.photoshop`, `adobe.indesign`,
`adobe.premiere`, `adobe.after_effects`, and `adobe.illustrator`. Legacy CEP
hosts expose typed convenience properties for version/current project or
document, plus raw ExtendScript through `adobe.raw`.

InDesign mirrors common DOM names while keeping Pythonic aliases:

```python
from adobe.indesign import InDesign

app = InDesign()
doc = app.active_document

for swatch in doc.swatches:
    print(swatch.name, swatch.color_value)

doc.add_color_swatch("Brand Blue", [10, 20, 200], space="RGB")

for link in doc.links:
    if link.status != "normal":
        link.update()

doc.getLink("hero.png").relink("C:/assets/hero-new.png")
doc.exports.pdf("C:/out/layout.pdf")
doc.package.for_print("C:/out/package")
```

After Effects exposes typed project item metadata for compositions, footage, and
folders while keeping raw ExtendScript available for host-specific operations
that are not modeled yet:

```python
from adobe.after_effects import AfterEffects

app = AfterEffects()
app.open_project("C:/templates/intro.aep")

for comp in app.project.compositions:
    print(comp.name, comp.width, comp.height, comp.duration, comp.frame_rate)

for footage in app.project.footage_items:
    print(footage.name, footage.file_path, footage.missing_footage)

active = app.active_item
selected = app.selected_items

comp = app.project.compositions[0]
for layer in comp.layers:
    print(layer.index, layer.name, layer.enabled)
    for effect in layer.effects:
        print(effect.name, effect.match_name)
    for mask in layer.masks:
        print(mask.name, mask.mask_mode)

text = comp.get_layer_by_id(11).source_text
comp.selected_layers[0].set_source_text("Updated title")

footage = app.project.import_file("C:/assets/logo.png")
intro = app.project.create_composition("DCC-MCP Intro", duration=6, frame_rate=30)
title = intro.add_text_layer("DCC-MCP", name="Headline")
title.set_transform(position=[960, 540], scale=[100, 100], opacity=100)
title.set_keyframes("scale", [
    {"time": 0, "value": [0, 0]},
    {"time": 0.8, "value": [100, 100]},
])
intro.add_footage_layer(footage)

render_queue = app.project.render_queue
queued = render_queue.queue_selected_compositions(
    output_directory="C:/renders/review",
    command_name="Queue selected comps",
)

item = queued[0] if queued else comp.add_to_render_queue(output_path="C:/renders/main.mov")
module = item.output_module(1)
module.apply_template("Lossless")
module.set_output_path("C:/renders/main.mov")
```

In AE 24.0+ `app.fonts` (also `app.app.fonts`) separates confirmed
`availableFonts` from `missingOrSubstitutedFonts`. A missing font's
`location` is deliberately null, even when After Effects supplies a fallback
file path; an installed font may have an empty location. Font IDs are
session-local.

Omit text to edit the existing Source Text style, including every existing
Source Text keyframe, without changing the original words or key times:

```python
inventory = app.fonts
result = title.set_source_text(font_size=42)
for key in result.keyframes:
    print(key["index"], key["time"], key["value"]["text"])
```

Whole-document style-only edits require stable composition/layer IDs, the new
bridge, an unlocked layer, no active Source Text expression, and (for
multi-character style checks) AE 24.3+. The requested fields must not be mixed
within any value; font replacement requires a uniquely available PostScript
name. Explicit empty text remains a text replacement, not a style-only edit.
Every key is preflighted before writes. Host write/readback failure may leave
earlier values changed, so inspect before retrying.

Use `get_keyframes` to read transform key times in seconds, values, interpolation
and temporal ease. Omit `value` to adjust an existing key without changing its value.

```python
title.set_keyframes("opacity", [{"time": 0, "value": 0}, {"time": 1, "value": 100}])
title.set_keyframes("opacity", [{"time": 0, "outEase": {"speed": 0, "influence": 65}}])
keys = title.get_keyframes("opacity")
```

`inEase` and `outEase` imply `BEZIER` on the specified side. An explicit
`inInterpolation` or `outInterpolation` takes precedence over the shared
`interpolation` setting (`LINEAR`, `HOLD`, or `BEZIER`), which overrides that
default. An untouched side keeps its interpolation. Pass one ease object for
all components or an array with one object per component. Spatial position
uses one ease entry. Setting ease manually can turn off temporal Auto Bezier.

Curve-only batches target the keys at their original times, even if easing
retimes a roving key. Value changes can also retime spatial keys. Write the
values first, read the updated times with `get_keyframes`, then apply curves
at those times. A batch targeting a roving key after a value write is
rejected before editing. Curves require a bridge with `layer.setKeyframesWithOptions`;
plain time/value writes still work with older bridges.

For non-Transform properties, 3D rotation shorthand aliases (`x_rotation`,
`y_rotation`, `z_rotation`, `orientation`), and separated position shorthand
aliases (`x_position`, `y_position`, `z_position`), pass a non-empty property
path list of names, `matchName` values, or explicit 1-based indices (or the
shorthand alias). Property-path writes, those 7 new shorthand Transform aliases,
guarded string writes (`expected_project_path` or `undo_name`), and
`remove_keyframes` require stable composition/layer IDs, a saved
`expected_project_path`, an unlocked layer, and a bridge advertising
`layer.removeKeyframes` (each edit runs inside one native undo group, which is
not a rollback transaction on host error). Protected writes are converted to
explicit `path` payloads without the legacy `property` field so older
dispatchers cannot ignore the guard and execute a write. Legacy unguarded
Transform calls (including `anchor_point`, `position`, `scale`, `rotation`,
`opacity`, and native `"ADBE ..."` matchNames such as `ADBE Rotate X/Y`,
`ADBE Orientation`, and `ADBE Position_0/1/2`) remain backward-compatible
without the 10,000-key batch cap and keep camelCase precedence for duplicate
camel/snake fields:

```python
expected_path = "/path/to/saved_project.aep"
blur_path = ["ADBE Effect Parade", 1, "ADBE Gaussian Blur 2-0001"]
title.set_keyframes(
    blur_path,
    [{"time": 0, "value": 0}, {"time": 1, "value": 12, "interpolation": "BEZIER"}],
    expected_project_path=expected_path,
)
blur_keys = title.get_keyframes(blur_path)
removed = title.remove_keyframes(
    blur_path,
    indices=[1, 2],
    expected_project_path=expected_path,
)
```

Explicit 1-based effect indices bind the slot at call time; if two effects of
the same `matchName` are reordered, prefer a unique display name or re-query
the layer before editing. Keep a saved `expected_project_path` snapshot rather
than re-reading `ae.project.path` immediately before writing.

`remove_keyframes` accepts exactly one selector: `indices` (1-based, deleted in
descending order to prevent index drift), `times` (each must uniquely match a
key within `time_tolerance`, default `1e-4`), `start_time`/`end_time` (exact
inclusive closed interval `start_time <= keyTime <= end_time`; `time_tolerance`
is rejected for ranges and empty ranges perform zero writes without opening an
undo group), or `remove_all=True`. Separated dimension leaders
(`dimensionsSeparated=true`) reject direct keyframe reads/writes/removals;
target individual follower dimensions instead, while inactive followers on
unseparated layers are rejected. 3D-only Transform properties
(`ADBE Rotate X/Y`, `ADBE Orientation`, `ADBE Position_2`) require
`threeDLayer=true`. Only JSON-serializable numeric/index property value types
(`OneD`, `TwoD`, `ThreeD`, `TwoD_SPATIAL`, `ThreeD_SPATIAL`, `COLOR`,
`LAYER_INDEX`, `MASK_INDEX`) are supported for path-mode keyframe reads,
writes, and removals (opaque types such as `CUSTOM_VALUE`, `SHAPE`,
`TEXT_DOCUMENT`, `MARKER`, and `NO_VALUE` are rejected). `ADBE Orientation`
requires 3-element values and uses a 1-element temporal ease array; 2-element
values are only accepted on 2D `ADBE Position`, `ADBE Anchor Point`, and
`ADBE Scale`. `COLOR` values accept 4-element RGBA (without arbitrary HDR
clamping) or 3-element RGB (normalized explicitly to `[r, g, b, 1]`).

Create null, camera, light, and empty shape layers through the composition facade.
Camera and light center points default to the composition center; names are
optional for null and shape layers. Returned layers include read-back fields such
as `type_name`, `layer_type`, `three_d_layer`, `null_layer`, `parent_id`,
`parent_name`, `in_point`, `out_point`, and `start_time`.

```python
controller = intro.add_null_layer(name="Controller", duration=6)
shape = intro.add_shape_layer(name="Vector")
camera = intro.add_camera_layer(name="Camera", center_point=[960, 540])
light = intro.add_light_layer(name="Key Light", center_point=[100, 200])

shape.update_layer(
    three_d_layer=True,
    parent=controller,
    in_point=0,
    out_point=5,
    start_time=0,
    enabled=True,
    locked=False,
)
copy = shape.duplicate()
copy.remove()
```

Before calling `add_null_layer`, `add_shape_layer`, `add_camera_layer`,
`add_light_layer`, or `duplicate()`, record the existing stable `layer.id`
values in the composition. `createNull` (`add_null_layer`) and `createShape`
(`add_shape_layer`) first add the layer to the composition, then set and verify
its name, so a naming or verification failure can leave the new layer in place
without returning a proxy. Likewise, if a create or `duplicate()` call times
out, the broker stops waiting without cancelling work already dispatched to
After Effects. After any such failure or timeout, do not blindly retry:
re-enumerate `comp.layers` and compare the actual stable `layer.id` values
against the pre-call set before deciding whether to retry or clean up. Do not
rely on matching names/properties alone, and do not rely on
`comp.get_layer_by_id(...)` alone for strict recovery: the legacy lookup keeps
its name/index fallback when a stable id is missing and can return a proxy for
a different layer.

`update_layer` validates every supplied property and the parent target before
writing. Use snake_case keywords with `update_layer` (`three_d_layer`, `parent`,
`in_point`, `out_point`, `start_time`, `enabled`, `locked`, `timeout_ms`) and
camelCase keywords with `updateLayer` (`threeDLayer`, `parent`, `inPoint`,
`outPoint`, `startTime`, `enabled`, `locked`, `timeoutMs`). Unknown or read-only
fields are rejected. Supplied times must be finite numbers within
`[-10800, 10800]`, and `in_point` must remain less than `out_point`. Timing
updates are preflighted against the layer endpoints projected after the
requested `start_time` delta; stored host endpoints must themselves be finite
numbers, but After Effects may extend them outside `[-10800, 10800]` as a side
effect. When both endpoints are supplied, the bridge writes `in_point` before
`out_point` (the order that keeps After Effects automatic in-point extension from
leaving a stale out point) and verifies both on read-back. `parent=None` unparents;
a `LayerProxy` parent must belong to the same session and composition, and
self-parenting or cycles are rejected. Camera and light layers are always 3D. If the
layer is already locked, changing any other property requires `locked=False` in
the same call; the bridge writes an unlock first and a new lock last. These
mutations and parent resolution address layers by stable id only: in Python a valid
stable id from the proxy snapshot is required before any request (missing, boolean,
or otherwise invalid ids raise locally), and a stale or missing id is rejected by
the bridge instead of falling back to an index or name. Legacy read/transform
helpers keep their existing fallback behavior.

Use arrays of property path segments for ordinary numeric/array properties,
expressions, and effect parameters. Prefer exact, locale-independent AE match
names. Display names are also accepted literally, including dots; ambiguous
names or incomplete indexed-group lookups are rejected. A positive integer
explicitly selects a 1-based child
index (for example, the second copy of an effect). Re-enumerate effects after
adding/removing them because the indices may change. Layer Control values are AE
layer indices (0 = None), not stable IDs. Layer insertion can shift existing
indices, so resolve the target's current index from its stable id before writing.

```python
controller_id = controller.id
controls = intro.add_null_layer(name="Property Controls")
opacity = ["ADBE Transform Group", "ADBE Opacity"]
controls.set_property(opacity, 60)
controls.set_expression(opacity, "value * 0.5")
state = controls.get_property(opacity)  # value == 30, baseValue == 60
expr = controls.get_expression(opacity)  # expressionEnabled, expressionError
controls.set_expression(opacity, "")  # clear an expression

slider = controls.add_effect("ADBE Slider Control")
controls.set_effect_parameter(slider.index, ["ADBE Slider Control-0001"], 50)
color = controls.add_effect("ADBE Color Control")
controls.set_effect_parameter(color.index, [1], [0.2, 0.5, 0.8, 1])
control = controls.add_effect("ADBE Layer Control")
current_controller = next(layer for layer in intro.layers if layer.id == controller_id)
controls.set_effect_parameter(control.index, [1], current_controller.index)
bound_index = controls.get_effect_parameter(control.index, [1])["value"]
assert any(layer.index == bound_index and layer.id == controller_id for layer in intro.layers)
controls.remove_effect(control.index)
```

The matching JS-shaped aliases are `getProperty`, `setProperty`,
`getExpression`, `setExpression`, `addEffect`, `removeEffect`,
`getEffectParameter`, and `setEffectParameter`. These methods require bridge
capabilities for the specific call and the stable composition/layer IDs from a
fresh layer snapshot. Writes to locked layers are rejected.

For read-only discovery before reading or editing properties and effects, use
`app.list_available_effects` (`listAvailableEffects`) to query `app.effects`
without mutating the project, and `layer.list_properties` (`listProperties`)
to inspect the layer's property tree and metadata with bounded traversal:

```python
catalog = app.list_available_effects(query="blur", limit=10)
tree = controls.list_properties(max_depth=3, max_nodes=200)
if tree["truncated"]:
    print(tree["truncatedReason"], tree["visitedCount"])
opacity_meta = controls.list_properties(["ADBE Transform Group", "ADBE Opacity"])
sampled = controls.list_properties(include_values=True, time=0.5)
```

`list_available_effects` supports optional `query`, `category`, and `limit`
(non-negative integer) filters. `list_properties` defaults to `max_depth=3`
(limit `0..16`), `max_nodes=200` (limit `1..2000`), `only_animated=False`,
`include_expressions=True`, `include_hidden=False`, `include_values=False`,
and `time=None`. When `include_values=True`, leaves carry `value` (and
`valueAtTime` when `time` is set); `time` samples via `valueAtTime(time, false)`
without changing composition time, and unsupported values are reported in
`metadataErrors`. Elided property groups (such as text animators) are
always traversed by default; `NO_VALUE` leaves and non-toggleable inactive
properties are filtered unless `include_hidden=True`. Always inspect
`truncated` and `truncatedReason` (`"maxDepth"`, `"maxNodes"`, `"readError"`, or
a comma-separated combination) before treating the returned tree as complete.
Returned `path` arrays use unique `matchName` segments (checked against both
`matchName` and display `name` of siblings) or explicit 1-based indices when
names collide or enumeration is incomplete. They can be passed directly back
into `list_properties`, or into `get_property` / `get_expression` for property
types supported by those existing methods (numeric/vector/color/index values
for `get_property`, expression-capable properties for `get_expression`; complex
native properties such as Source Text, Shape, and Marker can be discovered here
but stay outside the static value interface). Static writes
support finite scalar/vector/color values, including AE Layer/Mask Control
indices; they reject keyed or separated properties instead of changing
animation. The return reports the effective `value` at the current
composition time and the pre-expression `baseValue`. Complex native objects
such as Shape, TextDocument, MarkerValue and plug-in-private data are outside
this static value interface.

Expression writes use native AE assignment, which enables a valid nonempty
expression and disables an empty or invalid one. Inspect the returned
`expressionError` before treating the expression as valid; invalid input may
remain stored but disabled. Re-read properties/effects after a native error
or timeout before retrying; a response failure is not a rollback of an edit
already performed by AE.

The bridge verifies each written value on read-back. Boolean and `parent`
values must match directly; timing values (`in_point`/`out_point`/`start_time`)
allow a half-frame tolerance plus a small epsilon
(`max(1e-4, 0.5 / frame_rate + 1e-4)`) rather than requiring exact equality
(for example, at 30 fps a requested `start_time=0.01` passes when read back as
`0`), and fail when the read-back value is non-numeric or outside that
tolerance. All validation and preflight checks finish before the first write; an
unpredictable host setter exception during the write sequence can still leave
earlier properties applied (the error lists them), so this facade does not
promise unconditional full rollback. `add_shape_layer` creates an empty shape
layer; adding vector contents is outside this facade.
Use `adobe.raw.RawSession("after-effects").eval_extendscript(...)` for APIs
outside the typed composition, layer, transform, keyframe, and render-queue facade.

Premiere exposes project, sequence, timeline-edit, media, marker, and export helpers:

```python
from adobe.premiere import Premiere

app = Premiere()
project = app.project
media = project.import_files(["C:/assets/shot.mp4"])[0]
sequence = project.create_sequence("DCC-MCP Intro")
sequence.insert_project_item(media, time=0, video_track=0, audio_track=0)
sequence.overwrite_project_item(media, time=3.5, video_track=0, audio_track=0)
project.save_as("C:/projects/dcc-mcp-intro.prproj")
```

Use a fresh audio track or clip snapshot from the selected sequence. Both
operations require a matching project and bridge, and accept only booleans.
`project.set_audio_track_mute(sequence, track, muted=True)` calls
`AudioTrack.setMute` directly. No transaction or Undo is promised.
`project.set_audio_clip_enabled(sequence, clip, enabled=False)` disables the
clip with one `createSetDisabledAction` transaction. Use the opposite boolean
to restore either state. Avoid concurrent timeline changes.
`before` and `after` use the requested property (muted or enabled).
Check `readbackConfirmed` first. When true, `changed=False` means the state
already matched and no native write was needed. If confirmation fails,
`changed` reports the observed difference or `None` when readback was lost.
On an error or unconfirmed result, inspect the project before another edit.

For animated clip parameters, read a fresh clip and the component and parameter
indices from `sequence.get_clip_effects(clip, include_params=True)`. Use the
observed match name and parameter display name for writes. Confirm unknown track
locks visually before editing. Avoid concurrent edits.

```python
clip = sequence.video_tracks[0].clips[0]
# Example for a clip with its Opacity parameter at (0, 0).
curve = project.list_clip_keyframes(sequence, clip, component_index=0, param_index=0)
assert curve["component"]["matchName"] == "AE.ADBE Opacity"
target = dict(component_index=0, param_index=0,
              expected_match_name=curve["component"]["matchName"],
              expected_param_display_name=curve["parameter"]["displayName"])
receipt = project.set_clip_keyframes(
    sequence, clip, **target, enable_time_varying=True,
    keyframes=[{"sourceTicks": "381024000000", "value": 20},
               {"sourceTicks": "889056000000", "value": 80}],
)
if not receipt["readbackConfirmed"]:
    raise RuntimeError("Inspect the curve before making another edit")
```

Use exact non-negative **source media** tick strings (254016000000 per second).
The example targets source seconds 1.5 and 3.5. For normal forward playback,
source time equals the clip in-point plus elapsed time since its sequence start.
No implicit conversion or clamping to the visible trim occurs. Volume Level
accepts raw values in [0, 1]. Readback checks the keys only. On Premiere
25.6.3, values sampled between unchanged audio keys differed after reopening
a project. Verify audio output separately.

A batch uses one transaction. Reusing a tick updates that key. Set
`enable_time_varying=True` explicitly for static parameters. Use finite numbers
or a PointF pair written as `[x, y]`. Interpolation accepts `linear`, `hold` or
`bezier` and can be changed alone at an existing tick. A multi-key request
that specifies `hold` for any new tick is rejected before the transaction.
Premiere 25.6.3 can leave some of those keys linear even after a successful
commit. For one new HOLD key, or any scalar value update that sets or preserves an
interpolation mode, the bridge sets and checks the mode on the detached key
before adding it. A missing setter or unverifiable mode stops the write. Check
`readbackConfirmed` after commit. On 25.6.3, combining a time-based mode action
with `createAddKeyframeAction` in the same transaction can change the key at
tick zero (new key) or revert the updated value (existing key).

For multiple new HOLD keys, explicitly add values without modes first. After
confirmed readback, list the keys again and verify every target tick before a
separate mode-only edit on existing keys. These are two transactions with
independent outcomes. Never retry an unconfirmed write automatically.

Premiere 25.6 does not expose the temporal mode on PointKeyframe.
Its mode reads as null and requested
point interpolation stays unconfirmed. Updating the value of an existing key
whose interpolation reads as null requires an explicit interpolation; otherwise
the edit is rejected before the transaction rather than resetting an unreadable
mode. An optional `clear_range=[start, end]`
removes other keys in the half-open interval before the final curve is verified.

`project.remove_clip_keyframes(sequence, clip, **target, source_ticks=["381024000000"])`
removes exact existing keys. Alternatively use `source_range=[start, end]` to
remove keys with start <= sourceTicks < end. Set `disable_time_varying=True`
only when no keys will remain. A matching no-op needs no transaction. Check
`readbackConfirmed` even if `committed` is true. Never automatically replay
a write after an error or uncertain outcome.

Use `sequence.open()` to activate a sequence and read back the active sequence.
`project.delete_sequence(sequence)` (alias `deleteSequence`) takes a sequence
proxy or its stable ID. Select by ID from `project.sequences` when names repeat.
Deletion checks the project's GUID/path, the sequence's project item and all
other sequences' video and audio clips. Unknown IDs, incomplete reads or scans
over 10,000 project items (including the root) or clips block deletion.
The scan cross-checks the sequence list against project items and rejects
iterators that disagree with a declared collection count.
Avoid concurrent manual edits during the scan. If the host accepted a delete
but `readbackConfirmed` is false, inspect the project before retrying.

Use `project.move_item(media, target_bin)` (`moveItem`) to move one media
clip, including a clip in use, to a different bin. Pass the root item explicitly
to move to the root. `project.remove_item(media)` (`removeItem`) removes one
unused clip from the project only. Neither operation modifies files on disk.
Pass project item proxies or stable IDs. Bins, sequences, merged or multicam
clips and items without a media path cannot be edited. Removal checks audio
and video references across all sequences with the scan limits above. Avoid
concurrent edits. Inspect `readbackConfirmed` and any `readbackWarnings` before
retrying a transaction.

For native video transitions, choose an exact match name returned by
`project.get_video_transition_match_names()`. This lists available types.
Check the target edge in Premiere first. The SDK cannot detect occupancy at
a specific edge. The same native Add action can add a transition at a hard
cut or replace the type of an existing transition.

```python
# Choose one call based on the cut you inspected. Use a fresh clip snapshot.
left = sequence.video_tracks[0].clips[0]
# New transition at a hard cut
receipt = project.add_video_transition(sequence, left, "end", match_name, duration_frames=12)
# To replace an existing transition instead, omit the optional settings
# receipt = project.add_video_transition(sequence, left, "end", match_name)
print(receipt["trackTransitionCountBefore"], receipt["trackTransitionCountAfter"])
print(receipt["readbackWarnings"])
```

Specify `"start"` or `"end"` on a fresh video clip. A shared cut needs two
touching clips on the same track. Use `force_single_sided=True` for an
isolated edge. Check source handles and track lock in Premiere. If supplied,
`duration_frames` must be a positive whole number of sequence frames that
fits the involved clips, and `alignment` must be a number from 0 to 1.
Omitted options are left unset. The SDK verifies only requested options.

For replacement, leave duration and alignment to Premiere. Adobe's
[Replace transitions](https://helpx.adobe.com/premiere/desktop/add-video-effects/apply-video-transitions/replace-transitions.html)
describes keeping both in the UI. Passing a duration to Add does not
guarantee a duration change on an occupied edge. The SDK never removes
the existing transition first.

For removal, `project.remove_video_transition(sequence, left, "end")`
targets only that clip and edge. In a direct UXP test on Premiere Pro
25.6.3, removing a shared 12-frame Dip to Black at the left clip's end worked.
A separate request at the right clip's start committed but left it in place.
Inspect the cut and avoid automatic retries or switching sides.

`editCommitted` records transaction acknowledgement. Premiere can return
`[null]` for transitions. Counts cover the entire track, and a missing
post-edit count is null. A new transition normally adds one and removal
subtracts one. An unchanged count after Add on a nonempty track cannot
distinguish replacement from no change. Inspect `readbackWarnings`.
`readbackConfirmed` and `readbackDetailAvailable` remain false even when the
count changes as expected. Verify the edge, type, duration and alignment
in Premiere.

Timeline edits use Premiere's `SequenceEditor`, `TickTime`, and undoable project
transactions. Use `adobe.raw.RawSession("premiere").eval_js(...)` for long-tail
host APIs that have not yet earned a typed facade method.

Illustrator exposes common document, artboard, layer, and page-item collections
with JavaScript-shaped names and Pythonic aliases:

```python
from adobe.illustrator import Illustrator

app = Illustrator()
doc = app.active_document

print(doc.name, doc.active_artboard.name, doc.active_artboard_index)

for artboard in doc.artboards:
    print(artboard.index, artboard.name, artboard.artboard_rect)

for layer in doc.layers:
    print(layer.name, layer.visible, layer.locked)
    for child in layer.layers:
        print("child", child.name)
    for item in layer.page_items:
        print(item.typename, item.name, item.geometric_bounds)

for item in doc.selection:
    print(item.name, item.layer_name)

logo = doc.get_page_item_by_name("Logo")

for path in doc.path_items:
    print(path.name, path.closed, path.fill_color, path.stroke_width)

logo_path = doc.get_path_item_by_name("Logo Path")
logo_path.set_entire_path([[0, 0], [100, 0], [100, 100], [0, 100]])
logo_path.translate(12, 8, transform_fill_patterns=False)
logo_path.resize(125, 125, change_positions=True, change_line_widths=100)
logo_path.rotate(15, change_positions=True)

for compound in doc.compound_path_items:
    print(compound.name, compound.path_item_count)
    for child_path in compound.path_items:
        print(child_path.name, child_path.path_point_count)

for placed in doc.placed_items:
    print(placed.name, placed.file_path)

for raster in doc.selected_raster_items:
    print(raster.name, raster.file_path, raster.image_color_space)

for frame in doc.text_frames:
    print(frame.name, frame.contents, frame.kind)
    frame.set_contents("Updated headline", command_name="Set headline")

story = doc.get_story("Story 1")
swatch = doc.get_swatch("Brand Red")
print(story.contents if story else None)
print(swatch.color if swatch else None)

doc.exports.png24("C:/out/poster", options={"artBoardClipping": True})
doc.exports.svg("C:/out/poster-svg", options={"coordinatePrecision": 2})
doc.exports.pdf("C:/out/poster.pdf", options={"preserveEditability": False})
```

Use `adobe.raw.RawSession("illustrator").eval_extendscript(...)` for Illustrator
APIs outside the typed document/artboard/layer/page-item/path/placed/raster/text/
swatch/export facade. `PathItem.setEntirePath`, `translate`, `resize`, and `rotate`
are available through the typed facade with their official optional parameters.
Advanced text styling, custom color creation, print presets, and specialized
export option objects remain available through structured DOM access or raw
ExtendScript until they are promoted into typed facades.

## After Effects folder and composition edits

These four typed writes use native AE operations and stable native item/layer IDs
in a saved project. Obtain current project and composition proxies before editing.
Each call checks its known input and host capability before mutation, executes a
single native undo group, and verifies its result. An undo group is not an
atomic rollback transaction: if a write throws, readback fails, or the bridge
times out, the edit may have happened. Inspect the project before undoing or
retrying; never blindly repeat a write.

```python
project = ae.project
folder = project.create_folder("Shots")
nested = project.create_folder("Assets", parent_folder_id=folder.id)
comp = project.compositions[0]
copy = comp.duplicate(expected_project_path=project.path, new_name="Shot duplicate")
updated = copy.update_settings(
    {"width": 1920, "height": 1080, "frame_rate": 24,
     "duration": 5, "work_area_start": 0, "work_area_duration": 5},
    expected_project_path=project.path,
)
layers = updated.layers
if layers:
    receipt = updated.precompose([layers[0].id], "Precomp",
                                 expected_project_path=project.path)
    assert receipt["parentLayer"]["sourceId"] == receipt["composition"]["id"]
```

- `project.createFolder` creates under the root or an existing folder ID;
  existing rename/move/removal continue to use the project edit API.
- `comp.duplicate` calls native `CompItem.duplicate()`, optionally renaming the
  new comp. Layer sources remain shared; this is not recursive deep duplication.
- `comp.updateSettings` accepts only `name`, `width`, `height`, `duration`,
  `frameRate`, `pixelAspect`, `bgColor`, `workAreaStart`, `workAreaDuration`,
  `displayStartTime`, `motionBlur`, `shutterAngle`, and `renderer`. Python
  accepts snake_case setting names too; conflicting aliases are rejected.
  Width/height are integers (1-30000); frameRate 1-99; duration and work area
  seconds 0-10800; pixelAspect 0.01-100; bgColor three numbers from 0 to 1;
  shutterAngle integer 0-720. Negative display start time requires AE 17.1+.
  Shortening a composition requires the final work area to fit; explicitly
  supply new work area bounds when needed. Requested values must read back
  within a numeric tolerance of 1e-6; host normalization beyond this tolerance
  is reported unconfirmed. Use frame-aligned times when changing frame rate or
  timing. `renderer` takes `classic3d`, `advanced3d`, or `cinema4d` and resolves
  only a recognized match-name family present in the native `comp.renderers`
  list. Unavailable/ambiguous renderer families are rejected before editing.
  The fresh composition exposes the raw renderer match name and list.
  A renderer transition must be a separate `update_settings` call from other
  setting changes: After Effects can fail native Undo for a combined renderer
  and settings edit, even when both setters succeed. A mixed actual change is
  rejected before any write or undo group (host-script error); the caller can
  update the other settings, inspect the returned composition, and then call
  `update_settings({"renderer": "advanced3d"}, expected_project_path=...)`.
  Each call has its own native undo group. Same-valued requested fields are
  allowed as no-ops; a renderer transition never writes the other fields in
  that group, and the host still verifies the full requested result.
- `comp.precompose` accepts nonempty distinct native layer IDs, not cached
  indices or names. All selected layers must be unlocked and belong to the
  target composition. It resolves current 1-based indices during the host call
  and uses `moveAllAttributes=true` only; leave-attributes and unprecompose are
  not part of this API. Success returns the new composition, the parent
  composition ID, the replacement parent layer with its source ID, and
  `undoGroupClosed=true`. The moved child layers are checked in stack order
  against their source item IDs (known source-less classes use class/name);
  unselected parent layers are also checked. Missing/unknown AV source IDs
  fail closed, and no whole-render equivalence is promised. Native layer IDs
  inside the new comp may differ.

The script-facing methods use the `project.createFolder` and `comp` namespaces.
Python exposes `create_folder` / `createFolder`, `duplicate`,
`update_settings` / `updateSettings`, and `precompose`. This feature requires
the matching AE CEP panel and dispatcher; an older dispatcher is rejected before
advertising the new capabilities.

## After Effects project edits

Read a fresh `ae.project` to inspect `dirty`; the flag is an optional host
property and is `None` when unavailable. `project.save(path)` retains its
existing behavior (including the native prompt for a previously unsaved project
without a path). The returned project's `save_verified` is true only when
After Effects reports a clean project at the intended path and its file exists
with nonzero length. This is a readback check, not a byte-for-byte save proof.
Older bridges may return no verification flag.

For project-item writes, use a fresh saved project proxy and IDs from its
`items` and composition layers, never list positions or names:

```python
from adobe.after_effects import AfterEffects

ae = AfterEffects()
project = ae.project
project.edit_items([
    {"operation": "rename", "itemId": 42, "name": "Plate"},
    {"operation": "move", "itemId": 42, "parentFolderId": 10},
], undo_name="Organize plates")
```

The supported operation dictionaries are:

- `rename`: `itemId`, `name`.
- `move`: `itemId`, `parentFolderId` (null for the project root).
- `remove`: `itemId`; only an empty folder or an item with no composition
  usages (and no render queue references for compositions). This removes a
  project item, not files on disk.
- `replaceFootage`: `itemId`, `path`, optionally `sequence` and
  `forceAlphabetical` (for sequences). Uses native footage replacement to
  retain interpretation rather than re-importing or replacing layers.
- `replaceSource`: `compositionId`, `layerId`, `sourceItemId`, optionally
  `fixExpressions`. Supply an existing, correctly imported footage item or
  composition. For layered PSD/PSB/AI artwork, import the layers separately and
  select the matching item by ID; direct file replacement of layered formats
  is refused. This changes the existing AV layer's source, not a flattened
  import, and does not promise automatic matching of artwork layers.

The single-operation helpers are `rename_item`, `move_item`, `remove_item`,
`replace_footage` and `replace_layer_source`. These use the same bounded RPC.
The bridge checks the saved project path and stable IDs before edits, opens
and closes one native undo group in the same ExtendScript call, and verifies
each operation's observable identity or source readback. A native failure can
leave earlier changes in the group; this is not an atomic rollback transaction.
Inspect the project before retrying or using Undo. The group does not span
separate RPC calls. A saved project's path guards against editing another open
project; reopen/refresh a proxy when the project changes.

## Complete official DOM access

InDesign, Premiere, After Effects, and Illustrator expose their complete installed
official object model through structured `DomObject` references. This layer is for
Adobe APIs that have not yet been promoted into the handwritten high-frequency
facades above. Unlike `eval_js` or `eval_extendscript`, it does not execute
caller-provided JavaScript: every operation is a root lookup, property read/write,
method call, constructor call, key listing, or snapshot over an object owned by the
connected bridge.

Premiere's official static APIs can be traversed exactly as they appear in Adobe's
JavaScript documentation:

```python
from adobe.premiere import Premiere

premiere = Premiere()
module = premiere.dom.root("module")
project_api = module.get("Project")
project = project_api.call("getActiveProject")

print(project.snapshot("name", "path"))
root_item = project.call("getRootItem")
print(root_item.keys())

# Returned host objects can be passed back as arguments without serialization loss.
project_utils = module.get("ProjectUtils")
selected_items = project_utils.call("getSelection", project)

# Mark writes so host command/undo boundaries can be applied where supported.
project.call("save", mutating=True, command_name="Save Premiere project")

project.release()
```

InDesign exposes both the `indesign` module and its `app` object:

```python
from adobe.indesign import InDesign

indesign = InDesign()
app = indesign.dom.root("app")
document = app.get("activeDocument")
print(document.snapshot("name", "fullName"))
document.set("label", "Automated", command_name="Label document")
```

After Effects and Illustrator expose `app`, `global`, and the current `project` or
`document`. The `global` root provides official ExtendScript constructors while
blocking prototype and eval traversal:

```python
from adobe.after_effects import AfterEffects

after_effects = AfterEffects()
app = after_effects.dom.root("app")
project = after_effects.dom.root("project")
print(project.snapshot("file", "numItems", "activeItem"))

global_object = after_effects.dom.root("global")
file = global_object.construct("File", "C:/media/plate.exr")
import_options = global_object.construct("ImportOptions", file)
project.call("importFile", import_options, mutating=True, command_name="Import plate")
```

Available operations are `root`, `get`, `set`, `call`, `construct`, `keys`,
`snapshot`, and `release`, with async siblings such as `root_async` and
`call_async`. References are scoped to the live bridge connection and become
invalid after release or host/bridge restart. The installed Adobe host version is
still authoritative: a member absent from that version returns a host-script error.

## Bridges

```powershell
adobepy install-bridge photoshop --dest C:\Temp\adobepy-photoshop-bridge --token $env:ADOBEPY_TOKEN --json
```

`install-bridge` requires the same token as the running broker. With `--json`,
it returns the host, bridge kind, destination, generated config path, and a
`token_configured` boolean without printing the secret.

UXP templates cover Photoshop, InDesign, and Premiere. CEP templates cover After
Effects and Illustrator. Host-specific loading, signing, and marketplace flows
remain Adobe workflows.

### Find the bridge panel

| Host | Requirement | Native entry after loading the bridge |
| --- | --- | --- |
| After Effects | CEP range in `CSXS/manifest.xml` | **Window > Extensions > DCC-MCP / AdobePy Bridge** |
| Premiere Pro | **25.6+**, manifest v5 | **Window > UXP Plugins**, then the **DCC-MCP / AdobePy Bridge** panel |

These are panels in Adobe's existing menus, not a new top-level DCC-MCP menu.
Python and DCC-MCP clients use the same bridge. Opening a panel does not verify
its broker connection or trusted runtime identity.

AE and Premiere panels show bridge startup, broker connection attempts,
disconnects and failures. **Bridge service ready** means the host runtime has
initialized and sent its hello over an open WebSocket. The current protocol has
no accepted-hello or client-connection acknowledgement, so the panel explicitly
keeps the broker/client connection **not verified**, even after a host request.
Use the client's typed readiness and runtime-identity checks for acceptance.
Error text stays generic; detailed diagnostics remain in bridge/broker logs.

The visible label belongs to the installed manifest. Older AE templates,
including adobepy 0.12.0, use **adobepy Bridge**. Editing a source template does
not update an installed extension or a running host. An adapter pinned to an
older audited SDK/CLI keeps that template until a matched upgrade; do not edit
a receipted extension in place.

For a missing entry, distinguish an unloaded/uninstalled bridge, an unsupported
host version, a cached older payload, and a reported load failure. Premiere
23.x cannot load this 25.6+ bridge. A directory on disk alone does not prove
loading, and a UI tool error does not prove a plugin load failure. Use the
approved loading workflow and separate connection/identity verification.

Adobe documents [Premiere's menu](https://developer.adobe.com/premiere-pro/uxp/plugins/distribution/install/),
[UXP entrypoints](https://developer.adobe.com/premiere-pro/uxp/plugins/concepts/entrypoints/),
and [CEP panels](https://github.com/Adobe-CEP/CEP-Resources/blob/master/UXP-Migration-Guide/README.md#plugin-types).
See [host identity and custom locations](host-identity.md) for the separate
signature, path, version and runtime checks.

The UXP manifests allow the default local broker WebSocket endpoints on
`127.0.0.1:47391` and `localhost:47391`. If you run the broker on a different
port or host, add its exact WebSocket origin to the template manifest's
`requiredPermissions.network.domains` before staging the plugin. Both installers
reject an undeclared broker origin before copying files; they do not broaden
the template's network permissions.
