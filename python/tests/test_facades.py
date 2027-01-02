import unittest

from adobe.after_effects import AfterEffects
from adobe.after_effects.session import LayerProxy
from adobe.core.errors import CapabilityError, HostScriptError, MethodNotFoundError
from adobe.indesign import InDesign
from adobe.illustrator import Illustrator
from adobe.photoshop import Photoshop, PhotoshopSession, connect as connect_photoshop
from adobe.photoshop.session import LayerProxy as PhotoshopLayerProxy
from adobe.premiere import Premiere
from adobe.premiere.session import ClipProxy
from adobe.raw import RawSession


class CapturingClient:
    target = "default"

    def __init__(self):
        self.calls = []
        self.async_calls = []

    def call(self, host, namespace, method, args=None, options=None, target=None):
        self.calls.append({"host": host, "namespace": namespace, "method": method, "args": list(args or []), "options": options or {}})
        if host == "photoshop" and namespace in {"layer", "text", "filter"} and args and isinstance(args[0], dict):
            args = [args[0]["layerId"], *args[1:]]
        if namespace == "app":
            if method == "getDocuments":
                return [{"id": 7, "name": "demo", "path": "C:/demo", "width": 100, "height": 50}]
            if host == "after-effects" and method == "openProject":
                return {"name": "template.aep", "path": args[0], "itemCount": 3}
            return {"photoshop": "26.0", "indesign": "19.5", "premiere": "25.6", "after-effects": "24.4", "illustrator": "28.2"}[host]
        if namespace == "document" and method == "getActive":
            payload = {"id": 7, "name": "demo", "path": "C:/demo", "width": 100, "height": 50}
            if host == "indesign":
                payload.update({"pageCount": 2, "spreadCount": 1, "typename": "Document"})
            if host == "illustrator":
                payload.update(
                    {
                        "artboardCount": 2,
                        "layerCount": 1,
                        "pageItemCount": 4,
                        "pathItemCount": 1,
                        "compoundPathItemCount": 1,
                        "placedItemCount": 1,
                        "rasterItemCount": 1,
                        "textFrameCount": 1,
                        "storyCount": 1,
                        "swatchCount": 1,
                        "selectionCount": 3,
                        "typename": "Document",
                    }
                )
            return payload
        if namespace == "document" and method == "getById":
            return {"id": args[0], "name": "demo", "width": 100, "height": 50}
        if namespace == "document" and method in {"getLayers", "getActiveLayers"}:
            return [{"id": 11, "name": "Layer 1", "kind": "pixel", "opacity": 80, "visible": True, "isSmartObject": False}]
        if host == "photoshop" and namespace == "layer":
            if method == "getChildren":
                return [{"id": 12, "name": "Child", "kind": "pixel"}]
            return {"id": 11, "documentId": 7, "name": "Layer 1", "kind": "text", "isSmartObject": False}
        if namespace == "selection":
            if method == "get":
                return {"bounds": {"top": 1, "left": 2, "bottom": 40, "right": 50}, "docId": args[0], "solid": True, "typename": "Selection"}
            bounds = args[1] if method in {"selectRectangle", "selectEllipse"} else {"top": 0, "left": 0, "bottom": 50, "right": 50}
            return {"bounds": bounds, "docId": args[0], "solid": method in {"selectAll", "selectRectangle"}, "typename": "Selection"}
        if namespace == "channel":
            channel = {"id": 21, "name": "Alpha 1", "kind": "maskedArea", "opacity": 50, "visible": True, "typename": "Channel"}
            if method in {"getChannels", "getActiveChannels", "getComponentChannels"}:
                return [channel]
            if method == "getByName":
                return channel if args[1] == "Alpha 1" else None
            if method == "add":
                return {**channel, "name": args[1] or "Alpha 2"}
            if method == "remove":
                return channel
        if host == "indesign" and namespace == "text":
            text_frame = {
                "id": 51,
                "name": "Frame 1",
                "index": 0,
                "contents": "Hello",
                "overflows": False,
                "geometricBounds": [0, 0, 100, 200],
                "parentStoryId": 61,
                "parentStoryName": "Story 1",
                "parentPageId": 31,
                "parentPageName": "1",
                "isValid": True,
                "typename": "TextFrame",
            }
            if method == "getTextFrames":
                return [text_frame]
            if method == "getTextFrameByName":
                return text_frame if args[1] == "Frame 1" else None
            if method == "getSelectedText":
                return {
                    "contents": "selected",
                    "parentStoryId": 61,
                    "parentStoryName": "Story 1",
                    "index": 3,
                    "length": 8,
                    "isValid": True,
                    "typename": "Text",
                }
            if method == "setFrameContents":
                return {**text_frame, "contents": args[2]}
        if namespace == "text":
            payload = {
                "layerId": args[0] if args else 11,
                "contents": "Hello",
                "isParagraphText": False,
                "isPointText": True,
                "orientation": "horizontal",
                "textClickPoint": {"x": 12, "y": 24},
                "typename": "TextItem",
                "characterStyle": {"font": "ArialMT", "size": 24, "tracking": 10},
                "paragraphStyle": {"justification": "left", "hyphenation": False},
            }
            if method == "getActive":
                return {"documentId": 7, **payload}
            if method == "getByLayerId":
                return payload if args[0] == 11 else None
            if method == "setContents":
                return {**payload, "contents": args[1]}
            if method == "setCharacterStyle":
                return {**payload, "characterStyle": {**payload["characterStyle"], **args[1]}}
            if method == "setParagraphStyle":
                return {**payload, "paragraphStyle": {**payload["paragraphStyle"], **args[1]}}
            if method == "setTextClickPoint":
                return {**payload, "textClickPoint": args[1]}
            if method == "setOrientation":
                return {**payload, "orientation": args[1]}
            if method in {"resetCharacterStyle", "convertToParagraphText", "convertToPointText", "convertToShape", "createWorkPath"}:
                return payload
        if namespace == "filter":
            return {"id": args[0], "name": "Layer 1", "kind": "pixel", "lastFilter": method}
        if namespace == "smartObject":
            return {"id": 13 if method == "newSmartObjectViaCopy" else args[0]["layerId"], "name": "Layer 1", "kind": "smartObject", "isSmartObject": True}
        if namespace == "export":
            if method == "getPresets":
                return [
                    {"name": "png", "format": "png", "asCopy": True, "options": {"compression": 6}},
                    {"name": "jpg_high", "format": "jpg", "asCopy": True, "options": {"quality": 12}},
                ]
            if method == "exportWithPreset":
                return {"id": args[0]["id"], "name": "demo", "path": args[0]["path"], "width": 100, "height": 50}
        if namespace == "page":
            page = {
                "id": 31,
                "name": "1",
                "index": 0,
                "documentOffset": 0,
                "side": "rightHand",
                "bounds": [0, 0, 800, 600],
                "parentId": 41,
                "parentName": "Spread 1",
                "isValid": True,
                "typename": "Page",
            }
            if method == "getPages":
                return [page, {**page, "id": 32, "name": "2", "index": 1, "documentOffset": 1}]
            if method == "getActive":
                return page
            if method == "getByName":
                return page if args[1] == "1" else None
            if method == "select":
                return page
        if namespace == "spread":
            spread = {
                "id": 41,
                "name": "Spread 1",
                "label": "Spread 1",
                "index": 0,
                "pageCount": 2,
                "pageNames": ["1", "2"],
                "parentId": 7,
                "parentName": "demo",
                "isValid": True,
                "typename": "Spread",
            }
            if method == "getSpreads":
                return [spread]
            if method == "getActive":
                return spread
            if method == "getByName":
                return spread if args[1] == "Spread 1" else None
        if host == "indesign" and namespace == "story":
            story = {
                "id": 61,
                "name": "Story 1",
                "index": 0,
                "contents": "Hello story",
                "length": 11,
                "textContainerCount": 1,
                "paragraphCount": 2,
                "isValid": True,
                "typename": "Story",
            }
            if method == "getStories":
                return [story]
            if method in {"getByName", "getByTextFrameId"}:
                return story if args[1] in {"Story 1", 51} else None
            if method == "setContents":
                return {**story, "contents": args[2], "length": len(args[2])}
        if host == "indesign" and namespace == "style":
            paragraph_style = {
                "id": 71,
                "name": "Body",
                "index": 0,
                "isValid": True,
                "typename": "ParagraphStyle",
                "appliedFont": "Minion Pro",
                "fontStyle": "Regular",
                "pointSize": 10,
                "leading": 12,
                "tracking": 0,
                "justification": "left",
            }
            character_style = {
                "id": 81,
                "name": "Emphasis",
                "index": 0,
                "isValid": True,
                "typename": "CharacterStyle",
                "appliedFont": "Minion Pro",
                "fontStyle": "Italic",
                "pointSize": 10,
                "leading": 12,
                "tracking": 5,
            }
            if method == "getParagraphStyles":
                return [paragraph_style]
            if method == "getCharacterStyles":
                return [character_style]
            if method == "getParagraphStyleByName":
                return paragraph_style if args[1] == "Body" else None
            if method == "getCharacterStyleByName":
                return character_style if args[1] == "Emphasis" else None
            if method == "setParagraphStyleProperties":
                return {**paragraph_style, **args[2]}
            if method == "setCharacterStyleProperties":
                return {**character_style, **args[2]}
        if host == "indesign" and namespace == "swatch":
            swatch = {
                "id": 91,
                "name": "Brand Blue",
                "model": "process",
                "space": "RGB",
                "colorValue": [10, 20, 200],
                "isValid": True,
                "typename": "Color",
            }
            if method == "getSwatches":
                return [swatch]
            if method == "getByName":
                return swatch if args[1] == "Brand Blue" else None
            if method == "addColor":
                return {**swatch, **args[1], "id": 92}
        if host == "indesign" and namespace == "link":
            link = {
                "id": 101,
                "name": "hero.png",
                "filePath": "C:/assets/hero.png",
                "status": "normal",
                "linkType": "PNG",
                "isValid": True,
                "typename": "Link",
            }
            if method == "getLinks":
                return [link]
            if method == "getByName":
                return link if args[1] == "hero.png" else None
            if method == "update":
                return {**link, "status": "updated"}
            if method == "relink":
                return {**link, "filePath": args[2], "status": "normal"}
        if host == "indesign" and namespace == "export":
            if method == "exportFile":
                return {"id": args[0]["id"], "path": args[0]["path"], "format": args[0]["format"], "options": args[0]["options"]}
        if host == "indesign" and namespace == "package":
            if method == "packageForPrint":
                return {"ok": True, "path": args[0]["path"], "document": {"id": args[0]["id"], "name": "demo"}}
        if host == "illustrator" and namespace == "artboard":
            artboards = [
                {
                    "index": 0,
                    "name": "Artboard 1",
                    "artboardRect": [0, 500, 500, 0],
                    "rulerOrigin": [0, 0],
                    "rulerPAR": 1,
                    "showCenter": True,
                    "showCrossHairs": False,
                    "showSafeAreas": False,
                    "typename": "Artboard",
                },
                {
                    "index": 1,
                    "name": "Artboard 2",
                    "artboardRect": [500, 500, 1000, 0],
                    "rulerOrigin": [0, 0],
                    "rulerPAR": 1,
                    "showCenter": False,
                    "showCrossHairs": True,
                    "showSafeAreas": True,
                    "typename": "Artboard",
                },
            ]
            if method == "getArtboards":
                return artboards
            if method == "getActive":
                return artboards[1]
            if method == "getActiveIndex":
                return 1
        if host == "illustrator" and namespace == "layer":
            layer = {
                "id": "layer-1",
                "index": 0,
                "name": "Artwork",
                "visible": True,
                "locked": False,
                "printable": True,
                "preview": True,
                "opacity": 85,
                "hasSelectedArtwork": True,
                "parentName": "demo",
                "parentTypename": "Document",
                "layerCount": 1,
                "pageItemCount": 2,
                "typename": "Layer",
            }
            child = {**layer, "id": "layer-2", "index": 0, "name": "Icons", "parentName": "Artwork", "parentTypename": "Layer", "layerCount": 0, "pageItemCount": 1}
            if method == "getLayers":
                return [layer]
            if method == "getByName":
                return layer if args[0] == "Artwork" else None
            if method == "getChildren":
                return [child] if args[0] in {"layer-1", "Artwork", 0} else []
        if host == "illustrator" and namespace == "pageItem":
            item = {
                "id": "item-1",
                "index": 0,
                "name": "Logo",
                "itemType": "PathItem",
                "hidden": False,
                "locked": False,
                "selected": True,
                "editable": True,
                "sliced": False,
                "position": [10, 490],
                "geometricBounds": [10, 490, 110, 390],
                "visibleBounds": [8, 492, 112, 388],
                "controlBounds": [5, 495, 115, 385],
                "width": 100,
                "height": 100,
                "opacity": 100,
                "parentName": "Artwork",
                "parentTypename": "Layer",
                "layerName": "Artwork",
                "note": "brand",
                "url": "https://example.com",
                "typename": "PathItem",
            }
            compound = {**item, "id": "compound-1", "index": 1, "name": "Compound Logo", "itemType": "CompoundPathItem", "selected": True, "typename": "CompoundPathItem"}
            placed = {**item, "id": "placed-1", "index": 2, "name": "Placed", "itemType": "PlacedItem", "selected": False, "typename": "PlacedItem"}
            raster = {**item, "id": "raster-1", "index": 3, "name": "Raster", "itemType": "RasterItem", "selected": True, "typename": "RasterItem"}
            if method == "getPageItems":
                return [item, compound, placed, raster]
            if method == "getSelected":
                return [item, compound, raster]
            if method == "getByName":
                return item if args[0] == "Logo" else None
            if method == "getLayerItems":
                return [item] if args[0] in {"layer-1", "Artwork", 0} else []
        if host == "illustrator" and namespace == "pathItem":
            path = {
                "id": "path-1",
                "index": 0,
                "name": "Logo Path",
                "itemType": "PathItem",
                "hidden": False,
                "locked": False,
                "selected": True,
                "editable": True,
                "sliced": False,
                "position": [10, 490],
                "geometricBounds": [10, 490, 110, 390],
                "visibleBounds": [8, 492, 112, 388],
                "controlBounds": [5, 495, 115, 385],
                "width": 100,
                "height": 100,
                "opacity": 100,
                "parentName": "Artwork",
                "parentTypename": "Layer",
                "layerName": "Artwork",
                "note": "brand",
                "url": "https://example.com",
                "area": 1024.5,
                "closed": True,
                "clipping": False,
                "evenodd": True,
                "filled": True,
                "fillColor": {"typename": "RGBColor", "red": 255, "green": 0, "blue": 0},
                "fillOverprint": False,
                "stroked": True,
                "strokeColor": {"typename": "CMYKColor", "cyan": 0, "magenta": 0, "yellow": 0, "black": 100},
                "strokeWidth": 2,
                "strokeCap": "RoundEndCap",
                "strokeJoin": "RoundEndJoin",
                "strokeDashes": [4, 2],
                "strokeDashOffset": 1,
                "strokeMiterLimit": 10,
                "strokeOverprint": False,
                "guides": False,
                "length": 128.5,
                "pathPointCount": 4,
                "selectedPathPointCount": 2,
                "pixelAligned": True,
                "polarity": "Positive",
                "typename": "PathItem",
            }
            if method == "getPathItems":
                return [path]
            if method == "getSelected":
                return [path]
            if method == "getByName":
                return path if args[0] == "Logo Path" else None
            if method == "getLayerItems":
                return [path] if args[0] in {"layer-1", "Artwork", 0} else []
            if method in {"setEntirePath", "translate", "resize", "rotate"}:
                if method == "setEntirePath":
                    path["pathPointCount"] = len(args[1])
                return path
        if host == "illustrator" and namespace == "compoundPath":
            compound = {
                "id": "compound-1",
                "index": 0,
                "name": "Compound Logo",
                "itemType": "CompoundPathItem",
                "hidden": False,
                "locked": False,
                "selected": True,
                "editable": True,
                "sliced": False,
                "position": [10, 490],
                "geometricBounds": [10, 490, 110, 390],
                "visibleBounds": [8, 492, 112, 388],
                "controlBounds": [5, 495, 115, 385],
                "width": 100,
                "height": 100,
                "opacity": 100,
                "parentName": "Artwork",
                "parentTypename": "Layer",
                "layerName": "Artwork",
                "note": "compound",
                "url": "https://example.com/compound",
                "pathItemCount": 1,
                "typename": "CompoundPathItem",
            }
            child_path = {
                "id": "path-2",
                "index": 0,
                "name": "Compound Child",
                "itemType": "PathItem",
                "hidden": False,
                "locked": False,
                "selected": False,
                "editable": True,
                "sliced": False,
                "position": [20, 480],
                "geometricBounds": [20, 480, 100, 400],
                "visibleBounds": [18, 482, 102, 398],
                "controlBounds": [15, 485, 105, 395],
                "width": 80,
                "height": 80,
                "opacity": 100,
                "parentName": "Compound Logo",
                "parentTypename": "CompoundPathItem",
                "layerName": "Artwork",
                "area": 512,
                "closed": True,
                "clipping": False,
                "evenodd": False,
                "filled": True,
                "fillColor": {"typename": "GrayColor", "gray": 50},
                "stroked": False,
                "pathPointCount": 3,
                "selectedPathPointCount": 0,
                "typename": "PathItem",
            }
            if method == "getCompoundPathItems":
                return [compound]
            if method == "getSelected":
                return [compound]
            if method == "getByName":
                return compound if args[0] == "Compound Logo" else None
            if method == "getLayerItems":
                return [compound] if args[0] in {"layer-1", "Artwork", 0} else []
            if method == "getPathItems":
                return [child_path] if args[0] in {"compound-1", "Compound Logo", 0} else []
        if host == "illustrator" and namespace == "placedItem":
            placed = {
                "id": "placed-1",
                "index": 0,
                "name": "Placed",
                "itemType": "PlacedItem",
                "hidden": False,
                "locked": False,
                "selected": False,
                "editable": True,
                "sliced": False,
                "position": [100, 400],
                "geometricBounds": [100, 400, 260, 240],
                "visibleBounds": [100, 400, 260, 240],
                "controlBounds": [98, 402, 262, 238],
                "width": 160,
                "height": 160,
                "opacity": 90,
                "parentName": "Artwork",
                "parentTypename": "Layer",
                "layerName": "Artwork",
                "note": "linked",
                "url": "https://example.com/placed",
                "filePath": "C:/assets/logo.pdf",
                "fileName": "logo.pdf",
                "boundingBox": [100, 400, 260, 240],
                "matrix": {"mValueA": 1, "mValueD": 1, "mValueTX": 0, "mValueTY": 0},
                "typename": "PlacedItem",
            }
            if method == "getPlacedItems":
                return [placed]
            if method == "getSelected":
                return []
            if method == "getByName":
                return placed if args[0] == "Placed" else None
            if method == "getLayerItems":
                return [placed] if args[0] in {"layer-1", "Artwork", 0} else []
        if host == "illustrator" and namespace == "rasterItem":
            raster = {
                "id": "raster-1",
                "index": 0,
                "name": "Raster",
                "itemType": "RasterItem",
                "hidden": False,
                "locked": False,
                "selected": True,
                "editable": True,
                "sliced": False,
                "position": [300, 300],
                "geometricBounds": [300, 300, 500, 100],
                "visibleBounds": [300, 300, 500, 100],
                "controlBounds": [298, 302, 502, 98],
                "width": 200,
                "height": 200,
                "opacity": 75,
                "parentName": "Artwork",
                "parentTypename": "Layer",
                "layerName": "Artwork",
                "note": "photo",
                "url": "https://example.com/raster",
                "filePath": "C:/assets/photo.png",
                "fileName": "photo.png",
                "boundingBox": [300, 300, 500, 100],
                "matrix": {"mValueA": 1, "mValueD": 1},
                "embedded": False,
                "bitsPerChannel": 8,
                "channels": 4,
                "colorants": ["Cyan", "Magenta", "Yellow", "Black"],
                "colorizedGrayscale": False,
                "imageColorSpace": "CMYK",
                "overprint": True,
                "typename": "RasterItem",
            }
            if method == "getRasterItems":
                return [raster]
            if method == "getSelected":
                return [raster]
            if method == "getByName":
                return raster if args[0] == "Raster" else None
            if method == "getLayerItems":
                return [raster] if args[0] in {"layer-1", "Artwork", 0} else []
        if host == "illustrator" and namespace == "textFrame":
            text_frame = {
                "id": "text-1",
                "index": 0,
                "name": "Headline",
                "contents": "Hello Illustrator",
                "kind": "PointText",
                "orientation": "Horizontal",
                "position": [120, 480],
                "geometricBounds": [120, 480, 320, 430],
                "visibleBounds": [118, 482, 322, 428],
                "width": 200,
                "height": 50,
                "selected": True,
                "layerName": "Artwork",
                "characterCount": 17,
                "wordCount": 2,
                "paragraphCount": 1,
                "typename": "TextFrame",
            }
            if method == "getTextFrames":
                return [text_frame]
            if method == "getSelected":
                return [text_frame]
            if method == "getByName":
                return text_frame if args[0] == "Headline" else None
            if method == "setContents":
                return {**text_frame, "contents": args[1], "characterCount": len(args[1])}
        if host == "illustrator" and namespace == "story":
            story = {
                "id": "story-1",
                "index": 0,
                "name": "Story 1",
                "contents": "Hello Illustrator",
                "length": 17,
                "textFrameCount": 1,
                "wordCount": 2,
                "paragraphCount": 1,
                "typename": "Story",
            }
            if method == "getStories":
                return [story]
            if method == "getByName":
                return story if args[0] == "Story 1" else None
        if host == "illustrator" and namespace == "swatch":
            swatch = {
                "index": 0,
                "name": "Brand Red",
                "color": {"typename": "RGBColor", "red": 255, "green": 12, "blue": 24},
                "colorTypename": "RGBColor",
                "typename": "Swatch",
            }
            if method == "getSwatches":
                return [swatch]
            if method == "getByName":
                return swatch if args[0] == "Brand Red" else None
        if host == "illustrator" and namespace == "export":
            if method == "save":
                return {"ok": True, "path": "C:/demo", "format": "ai", "preset": "save", "options": {}, "documentName": "demo", "typename": "ExportResult"}
            payload = args[0]
            if method == "saveAs":
                return {"ok": True, "path": payload["path"], "format": payload["format"], "preset": "saveAs", "options": payload["options"], "documentName": "demo", "typename": "ExportResult"}
            if method == "exportFile":
                return {"ok": True, "path": payload["path"], "format": payload["format"], "preset": payload["format"], "options": payload["options"], "documentName": "demo", "typename": "ExportResult"}
        if namespace == "raw" and method == "evalJs":
            return {"source": args[0], "args": list(args[1:])}
        if namespace == "raw" and method == "getPath":
            return {"path": list(args[0]), "depth": args[1]}
        if namespace == "raw" and method == "callPath":
            return {"path": list(args[0]), "args": list(args[1]), "depth": args[2]}
        if host == "premiere" and namespace == "project":
            sequence = {
                "id": "seq-1",
                "sequenceId": "sequence-1",
                "guid": "guid-1",
                "name": "Main edit",
                "duration": 120.0,
                "timebase": 25,
                "typename": "Sequence",
            }
            root_item = {
                "id": "root",
                "name": "Project Root",
                "itemType": "bin",
                "treePath": "/",
                "childCount": 2,
                "isBin": True,
                "typename": "FolderItem",
            }
            if method == "getActive":
                return {"id": "project-1", "guid": "project-1", "name": "cut", "path": "C:/cut", "itemCount": 3}
            if method == "getSequences":
                return [sequence]
            if method == "getActiveSequence":
                return sequence
            if method == "getRootItem":
                return root_item
            if method == "save":
                return {"id": "project-1", "name": "cut", "path": "C:/cut", "itemCount": 3}
            if method == "saveAs":
                return {"id": "project-1", "name": "cut", "path": args[0], "itemCount": 3}
            if method == "open":
                return {"id": "project-2", "guid": "project-2", "name": "other", "path": args[0]["path"], "itemCount": 1}
            if method == "createSequence":
                return {**sequence, "name": args[0]["name"]}
            if method == "importFiles":
                return [
                    {
                        "id": "media-2",
                        "name": "new.mov",
                        "itemType": "clip",
                        "mediaPath": args[0]["filePaths"][0],
                        "parentId": args[0]["targetBin"] or "root",
                        "isClip": True,
                        "isOffline": False,
                        "typename": "ClipProjectItem",
                    }
                ]
        if host == "premiere" and namespace == "projectItem":
            bin_item = {
                "id": "bin-1",
                "name": "Dailies",
                "itemType": "bin",
                "treePath": "/Dailies",
                "parentId": "root",
                "childCount": 1,
                "isBin": True,
                "typename": "FolderItem",
            }
            media_item = {
                "id": "media-1",
                "name": "shot.mov",
                "itemType": "clip",
                "mediaPath": "C:/media/shot.mov",
                "treePath": "/Dailies/shot.mov",
                "parentId": "bin-1",
                "isClip": True,
                "canProxy": True,
                "hasProxy": False,
                "isOffline": False,
                "typename": "ClipProjectItem",
            }
            if method == "getChildren":
                return [bin_item] if args[0] == "root" else [media_item]
            if method == "getSelected":
                return [media_item]
            if method == "findByMediaPath":
                return [media_item] if "shot" in args[1] else []
            if method == "changeMediaPath":
                return {
                    "item": {**media_item, "mediaPath": args[1]["path"], "isOffline": False},
                    "offlineBefore": True,
                    "offlineAfter": False,
                    "mediaPath": args[1]["path"],
                }
        if host == "premiere" and namespace == "bin" and method == "create":
            return {
                "id": "bin-2",
                "name": args[0]["name"],
                "itemType": "bin",
                "treePath": f"/{args[0]['name']}",
                "parentId": args[0]["parentId"],
                "childCount": 0,
                "isBin": True,
                "typename": "FolderItem",
            }
        if host == "premiere" and namespace == "sequence":
            if method == "getVideoTracks":
                return [{"id": "v1", "name": "V1", "index": 0, "mediaType": "video", "isLocked": False, "isMuted": False, "isTargeted": True}]
            if method == "getAudioTracks":
                return [{"id": "a1", "name": "A1", "index": 0, "mediaType": "audio", "isLocked": False, "isMuted": True, "isTargeted": False}]
            if method in {"insertProjectItem", "overwriteProjectItem", "insertProjectItemWithOptions", "overwriteProjectItemWithOptions"}:
                return {"edited": True, "mode": "insert" if method.startswith("insert") else "overwrite"}
        if host == "premiere" and namespace == "track" and method == "getClips":
            if args[1] == "audio":
                return [{"id": "clip-a", "idSource": "native", "sequenceId": "seq-1", "name": "dialog.wav", "mediaPath": "C:/media/dialog.wav", "start": 0, "end": 30, "duration": 30, "isEnabled": True}]
            return [{"id": "clip-v", "idSource": "native", "sequenceId": "seq-1", "name": "shot.mov", "projectItemId": "item-1", "mediaPath": "C:/media/shot.mov", "start": 0, "end": 30, "duration": 30, "isEnabled": True, "isSelected": True}]
        if host == "premiere" and namespace == "clip":
            if method == "getSelected":
                return [{"id": "clip-v", "name": "shot.mov", "projectItemId": "item-1", "mediaPath": "C:/media/shot.mov", "isSelected": True}]
            if method in {"setRange", "move"}:
                ref = args[1]
                return {"id": ref.get("id") if isinstance(ref, dict) else ref, "name": "shot.mov", "projectItemId": "item-1", "mediaPath": "C:/media/shot.mov", "start": 0, "end": 30, "duration": 30, "isEnabled": True, "editCommitted": True, "readbackConfirmed": True}
            if method == "clone":
                return {"cloned": True, "editCommitted": True, "readbackConfirmed": True, "trackIndex": 2, "sequence": {"id": "seq-1"}, "source": {"id": "clip-v"}, "copy": {"id": "seq-1/video/2/0", "idSource": "derived", "start": {"seconds": 20.00525}}, "start": {"seconds": 20.00525}, "requestedStart": {"seconds": 20}, "timeOffset": args[2].get("timeOffset", 0)}
            if method == "remove":
                ref = args[1]
                return {"removed": [{"id": ref.get("id") if isinstance(ref, dict) else ref}], "ripple": bool((args[2] or {}).get("ripple"))}
        if host == "premiere" and namespace == "marker":
            marker = {"id": "marker-1", "name": "Beat", "comments": "cut here", "start": 12, "duration": 1, "markerType": "comment", "typename": "Marker"}
            if method == "getMarkers":
                return [marker]
            if method == "create":
                return {**marker, **args[1], "id": "marker-2"}
        if host == "after-effects" and namespace == "project":
            comp = {
                "id": 1,
                "index": 1,
                "name": "Main Comp",
                "typeName": "Composition",
                "itemType": "composition",
                "width": 1920,
                "height": 1080,
                "duration": 12.5,
                "frameRate": 24,
                "numLayers": 3,
                "workAreaStart": 0,
                "workAreaDuration": 10,
                "selected": True,
                "isActive": True,
                "typename": "CompItem",
            }
            footage = {
                "id": 2,
                "index": 2,
                "name": "plate.mov",
                "typeName": "Footage",
                "itemType": "footage",
                "width": 1920,
                "height": 1080,
                "duration": 12.5,
                "frameRate": 24,
                "hasVideo": True,
                "hasAudio": False,
                "filePath": "C:/plates/plate.mov",
                "missingFootage": False,
                "parentFolderId": 3,
                "parentFolderName": "Plates",
                "typename": "FootageItem",
            }
            folder = {
                "id": 3,
                "index": 3,
                "name": "Plates",
                "typeName": "Folder",
                "itemType": "folder",
                "itemCount": 1,
                "typename": "FolderItem",
            }
            if method == "getActive":
                return {"name": "cut", "path": "C:/cut", "itemCount": 3}
            if method == "getItems":
                return [comp, footage, folder]
            if method == "getCompositions":
                return [comp]
            if method == "getFootageItems":
                return [footage]
            if method == "getFolders":
                return [folder]
            if method == "getActiveItem":
                return comp
            if method == "getSelectedItems":
                return [comp]
            if method == "save":
                return {"name": "cut", "path": args[0] or "C:/cut", "itemCount": 3}
            if method == "importFile":
                return {**footage, "filePath": args[0]["path"]}
            if method == "createComposition":
                return {**comp, **args[0]}
        if host == "after-effects" and namespace == "item":
            if method == "getById":
                return {"id": args[0], "index": 1, "name": "Main Comp", "typeName": "Composition", "itemType": "composition", "typename": "CompItem"}
            if method == "getByName":
                return [{"id": 1, "index": 1, "name": args[0], "typeName": "Composition", "itemType": "composition", "typename": "CompItem"}]
        if host == "after-effects" and namespace == "layer":
            text_layer = {
                "id": 11,
                "index": 1,
                "name": "Title",
                "typeName": "TextLayer",
                "layerType": "text",
                "compId": 1,
                "sourceId": None,
                "sourceName": None,
                "selected": True,
                "enabled": True,
                "solo": False,
                "locked": False,
                "shy": False,
                "isText": True,
                "threeDLayer": False,
                "nullLayer": False,
                "parentId": None,
                "parentName": None,
                "startTime": 0,
                "inPoint": 0,
                "outPoint": 12.5,
                "stretch": 100,
                "width": 1920,
                "height": 1080,
                "hasVideo": True,
                "hasAudio": False,
                "typename": "TextLayer",
            }
            if method == "getKeyframes":
                return [
                    {
                        "index": 1,
                        "time": 0,
                        "value": [0, 0],
                        "inInterpolation": "LINEAR",
                        "outInterpolation": "HOLD",
                        "inEase": [{"speed": 0, "influence": 33.333}],
                        "outEase": [{"speed": 0, "influence": 33.333}],
                    }
                ]
            if method == "createNull":
                options = args[1]
                return {
                    **text_layer,
                    "id": 21,
                    "index": 4,
                    "name": options.get("name") or "Null 1",
                    "typeName": "AVLayer",
                    "typename": "AVLayer",
                    "layerType": "avlayer",
                    "isText": False,
                    "nullLayer": True,
                    "hasVideo": True,
                    "hasAudio": False,
                }
            if method == "createCamera":
                options = args[1]
                return {
                    **text_layer,
                    "id": 22,
                    "index": 5,
                    "name": options.get("name") or "Camera",
                    "typeName": "CameraLayer",
                    "typename": "CameraLayer",
                    "layerType": "camera",
                    "isText": False,
                    "threeDLayer": True,
                    "hasVideo": False,
                    "hasAudio": False,
                }
            if method == "createLight":
                options = args[1]
                return {
                    **text_layer,
                    "id": 23,
                    "index": 6,
                    "name": options.get("name") or "Light",
                    "typeName": "LightLayer",
                    "typename": "LightLayer",
                    "layerType": "light",
                    "isText": False,
                    "threeDLayer": True,
                    "hasVideo": False,
                    "hasAudio": False,
                }
            if method == "createShape":
                options = args[1]
                return {
                    **text_layer,
                    "id": 24,
                    "index": 7,
                    "name": options.get("name") or "Shape Layer 1",
                    "typeName": "ShapeLayer",
                    "typename": "ShapeLayer",
                    "layerType": "shapelayer",
                    "isText": False,
                    "hasVideo": True,
                    "hasAudio": False,
                }
            if method == "updateLayer":
                updated = dict(text_layer)
                values = args[2]
                for key in ("threeDLayer", "enabled", "locked", "inPoint", "outPoint", "startTime"):
                    if key in values:
                        updated[key] = values[key]
                if "parent" in values:
                    updated["parentId"] = values["parent"]
                    updated["parentName"] = None if values["parent"] is None else "Title"
                return updated
            if method == "duplicate":
                return {**text_layer, "id": 41, "index": 4, "name": "Title 2"}
            if method == "remove":
                return True
            if method in {
                "createText",
                "createSolid",
                "createFootage",
                "setTransform",
                "setKeyframes",
                "setKeyframesWithOptions",
                "moveToBeginning",
                "moveToEnd",
                "moveBefore",
                "moveAfter",
            }:
                return text_layer
            av_layer = {
                **text_layer,
                "id": 12,
                "index": 2,
                "name": "Plate",
                "typeName": "AVLayer",
                "layerType": "av",
                "sourceId": 2,
                "sourceName": "plate.mov",
                "selected": False,
                "isText": False,
                "typename": "Layer",
            }
            if method == "getLayers":
                return [text_layer, av_layer]
            if method == "getSelected":
                return [text_layer]
            if method == "getById":
                return text_layer if args[1] in {11, "11", "Title"} else None
        if host == "after-effects" and namespace == "mask":
            if method == "getMasks":
                return [
                    {
                        "id": "mask-1",
                        "index": 1,
                        "name": "Mask 1",
                        "maskMode": "add",
                        "inverted": False,
                        "locked": False,
                        "rotoBezier": True,
                        "opacity": 100,
                        "feather": [2, 2],
                        "expansion": 0,
                        "typename": "MaskPropertyGroup",
                    }
                ]
        if host == "after-effects" and namespace == "effect":
            effect = {
                "id": "fx-1",
                "index": 1,
                "name": "Gaussian Blur",
                "matchName": "ADBE Gaussian Blur 2",
                "enabled": True,
                "active": True,
                "selected": False,
                "propertyCount": 2,
                "typename": "EffectPropertyGroup",
            }
            if method == "getEffects":
                return [effect]
            if method == "getByName":
                return effect if args[2] in {"Gaussian Blur", "ADBE Gaussian Blur 2"} else None
        if host == "after-effects" and namespace == "text":
            source_text = {
                "text": "Hello",
                "font": "ArialMT",
                "fontSize": 48,
                "fillColor": [1, 1, 1],
                "strokeColor": [0, 0, 0],
                "tracking": 10,
                "justification": "center",
                "typename": "TextDocument",
            }
            if method == "getSourceText":
                return source_text if args[1] in {11, "11", "Title"} else None
            if method == "setSourceText":
                return {**source_text, **args[2]}
        if host == "after-effects" and namespace == "renderQueue":
            render_queue = {
                "numItems": 1,
                "canQueueInAME": True,
                "queueNotify": False,
                "rendering": False,
                "typename": "RenderQueue",
            }
            render_item = {
                "id": "rq-1",
                "index": 1,
                "compId": 1,
                "compName": "Main Comp",
                "status": "QUEUED",
                "elapsedSeconds": None,
                "render": True,
                "skipFrames": 0,
                "queueItemNotify": False,
                "timeSpanStart": 0,
                "timeSpanDuration": 10,
                "numOutputModules": 1,
                "templates": ["Best Settings"],
                "settings": {"Quality": "Best"},
                "typename": "RenderQueueItem",
            }
            if method == "get":
                return render_queue
            if method == "getItems":
                return [render_item]
            if method == "getItemByIndex":
                return render_item if args[0] == 1 else None
            if method == "addComposition":
                return {**render_item, "compId": args[0]["comp"], "settings": args[0].get("settings") or render_item["settings"]}
            if method == "queueSelectedCompositions":
                return [render_item]
            if method in {"render", "pauseRendering", "stopRendering", "showWindow", "queueInAME"}:
                return render_queue
            if method == "setQueueNotify":
                return {**render_queue, "queueNotify": args[0]}
        if host == "after-effects" and namespace == "renderQueueItem":
            render_item = {
                "id": "rq-1",
                "index": args[0],
                "compId": 1,
                "compName": "Main Comp",
                "status": "QUEUED",
                "render": True,
                "skipFrames": 0,
                "queueItemNotify": False,
                "timeSpanStart": 0,
                "timeSpanDuration": 10,
                "numOutputModules": 1,
                "templates": ["Best Settings"],
                "settings": {"Quality": "Best"},
                "typename": "RenderQueueItem",
            }
            if method == "applyTemplate":
                return {**render_item, "settings": {"template": args[1]}}
            if method == "setSettings":
                return {**render_item, "settings": args[1]}
            if method == "setRender":
                return {**render_item, "render": args[1]}
            if method == "setQueueItemNotify":
                return {**render_item, "queueItemNotify": args[1]}
        if host == "after-effects" and namespace == "outputModule":
            output_module = {
                "itemIndex": args[0] if args else 1,
                "index": args[1] if len(args) > 1 else 1,
                "name": "Lossless",
                "filePath": "C:/renders/Main Comp.mov",
                "outputPath": "C:/renders/Main Comp.mov",
                "includeSourceXMP": True,
                "postRenderAction": "NONE",
                "templates": ["Lossless", "H.264"],
                "settings": {"Format": "QuickTime"},
                "typename": "OutputModule",
            }
            if method == "getModules":
                return [{**output_module, "index": 1}]
            if method == "getByIndex":
                return output_module if args[1] == 1 else None
            if method == "applyTemplate":
                return {**output_module, "name": args[2]}
            if method == "setSettings":
                return {**output_module, "settings": args[2]}
            if method == "setOutputPath":
                return {**output_module, "filePath": args[2], "outputPath": args[2]}
            if method == "saveAsTemplate":
                return {**output_module, "templates": [*output_module["templates"], args[2]]}
        if host == "premiere" and namespace == "encoder":
            if method == "getManager":
                return {"isAMEInstalled": True, "typename": "EncoderManager"}
            if method == "getPresets":
                return [
                    {
                        "name": "H.264 Match Source",
                        "path": "C:/presets/h264.epr",
                        "format": "H.264",
                        "extension": "mp4",
                        "typename": "EncoderPreset",
                    }
                ]
            if method == "getExportFileExtension":
                return "mp4"
            if method == "encodeFile":
                return {
                    "jobId": "job-file",
                    "status": "queued",
                    "outputPath": args[0]["outputPath"],
                    "presetPath": args[0]["presetPath"],
                    "sourceName": args[0]["sourcePath"],
                    "removeUponCompletion": args[0]["removeUponCompletion"],
                    "typename": "ExportJob",
                }
            if method == "encodeProjectItem":
                return {
                    "jobId": "job-item",
                    "status": "queued",
                    "outputPath": args[0]["outputPath"],
                    "presetPath": args[0]["presetPath"],
                    "sourceId": args[0]["projectItem"],
                    "typename": "ExportJob",
                }
            if method == "exportSequence":
                return {
                    "jobId": "job-sequence",
                    "status": "queued",
                    "outputPath": args[0]["outputPath"],
                    "presetPath": args[0]["presetPath"],
                    "sourceId": args[0]["sequence"],
                    "exportType": args[0]["exportType"],
                    "typename": "ExportJob",
                }
        if host == "premiere" and namespace == "export":
            if method == "exportFrame":
                return {
                    "jobId": "job-frame",
                    "status": "exported",
                    "outputPath": args[0]["outputPath"],
                    "sourceId": args[0]["sequence"],
                    "typename": "ExportJob",
                }
        if namespace == "project":
            return {"name": "cut", "path": "C:/cut", "itemCount": 3}
        return {"ok": True}

    async def call_async(self, host, namespace, method, args=None, options=None, target=None):
        self.async_calls.append({"host": host, "namespace": namespace, "method": method, "args": list(args or []), "options": options or {}})
        return {"method": method}


class FacadeTests(unittest.TestCase):
    def test_after_effects_segmented_properties_expressions_and_effects(self):
        class PropertyClient(CapturingClient):
            methods = {
                "layer": ["getProperty", "setProperty", "getExpression", "setExpression"],
                "effect": ["addEffect", "removeEffect", "getParameter", "setParameter"],
            }

            def capabilities(self):
                return [{"target": "default", "capabilities": {
                    "host": "after-effects", "namespaces": list(self.methods), "methods": self.methods
                }}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append({"host": host, "namespace": namespace, "method": method,
                                   "args": list(args or []), "options": options or {}})
                if method == "addEffect":
                    return {"name": "Slider Control", "matchName": args[2], "index": 1}
                if method == "removeEffect":
                    return True
                if method in ("getExpression", "setExpression"):
                    return {"expression": "bad(", "expressionEnabled": False, "expressionError": "SyntaxError"}
                return {"value": 0, "baseValue": 0, "numKeys": 0}

        client = PropertyClient()
        layer = LayerProxy(AfterEffects(client=client), {"id": 11, "compId": 101})
        path = ["ADBE Effect Parade", "Control.With.Dots", 1]
        self.assertEqual(layer.get_property(path)["value"], 0)
        self.assertEqual(layer.getProperty(path, timeoutMs=123)["value"], 0)
        self.assertEqual(client.calls[-1]["args"], [101, 11, path])
        self.assertEqual(client.calls[-1]["options"], {"timeoutMs": 123})
        self.assertEqual(layer.set_property(path, 0)["baseValue"], 0)
        self.assertEqual(layer.setProperty(path, 0)["value"], 0)
        self.assertEqual(client.calls[-1]["args"], [101, 11, path, 0])
        self.assertEqual(layer.get_expression(path)["expressionError"], "SyntaxError")
        self.assertEqual(layer.getExpression(path)["expressionEnabled"], False)
        self.assertEqual(layer.set_expression(path, "bad(")["expressionError"], "SyntaxError")
        self.assertEqual(layer.setExpression(path, "")["expressionError"], "SyntaxError")
        self.assertEqual(client.calls[-1]["args"], [101, 11, path, ""])
        self.assertEqual(layer.add_effect("ADBE Slider Control").match_name, "ADBE Slider Control")
        self.assertEqual(layer.addEffect("ADBE Slider Control").index, 1)
        self.assertTrue(layer.remove_effect(1))
        self.assertTrue(layer.removeEffect("Slider Control"))
        self.assertEqual(layer.get_effect_parameter(1, ["Slider"])["value"], 0)
        self.assertEqual(layer.getEffectParameter("Slider Control", [1])["value"], 0)
        self.assertEqual(client.calls[-1]["args"], [101, 11, "Slider Control", [1]])
        layer.set_effect_parameter(1, [1], [0, 1, 0, 1])
        layer.setEffectParameter("Slider Control", [1], 0, timeoutMs=456)
        self.assertEqual(client.calls[-1]["args"], [101, 11, "Slider Control", [1], 0])
        self.assertEqual(client.calls[-1]["options"], {"modal": False, "timeoutMs": 456})
        for index, expected in enumerate(["getProperty", "setProperty", "getExpression", "setExpression",
                                          "addEffect", "removeEffect", "getParameter", "setParameter"]):
            self.assertEqual([call["method"] for call in client.calls[2*index:2*index+2]], [expected, expected])

        previous_count = len(client.calls)
        for payload in ({"index": 1, "compId": 101}, {"id": 11}, {"id": True, "compId": 101}):
            stale = LayerProxy(AfterEffects(client=client), payload)
            with self.assertRaises(ValueError):
                stale.set_property(path, 1)
        client.methods = {"layer": ["getProperty"], "effect": ["getEffects"]}
        with self.assertRaises(CapabilityError):
            layer.set_property(path, 1)
        with self.assertRaises(CapabilityError):
            layer.add_effect("ADBE Slider Control")
        self.assertEqual(len(client.calls), previous_count)

    def test_ae_fonts_and_style_only_source_text(self):
        class FontClient(CapturingClient):
            methods = {"app": ["getFonts"], "text": ["setSourceText", "setSourceTextStyle"]}

            def capabilities(self):
                return [{"target": "default", "capabilities": {
                    "host": "after-effects", "namespaces": list(self.methods), "methods": self.methods,
                }}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                if method == "getFonts":
                    self.calls.append({"namespace": namespace, "method": method, "args": list(args or [])})
                    return {"availableFonts": [{"postScriptName": "Example-Regular"}], "missingOrSubstitutedFonts": []}
                if method in ("setSourceTextStyle", "setSourceText"):
                    self.calls.append({"namespace": namespace, "method": method, "args": list(args or []), "options": options or {}})
                    return {"text": args[2].get("text", "Original"), "keyframes": [{"index": 1, "time": 0, "value": {"text": "Original"}}]}
                return super().call(host, namespace, method, args, options, target)

        client = FontClient()
        session = AfterEffects(client=client)
        self.assertEqual(session.app.fonts["availableFonts"][0]["postScriptName"], "Example-Regular")
        self.assertEqual(session.fonts["availableFonts"][0]["postScriptName"], "Example-Regular")
        self.assertEqual(session.app.getFonts()["missingOrSubstitutedFonts"], [])
        layer = LayerProxy(session, {"id": 21, "compId": 301, "index": 1})
        style = layer.set_source_text(font="Example-Regular", font_size=42)
        self.assertEqual(style.text, "Original")
        self.assertEqual(style.keyframes[0]["value"]["text"], "Original")
        self.assertEqual(client.calls[-1]["method"], "setSourceTextStyle")
        self.assertEqual(client.calls[-1]["args"], [301, 21, {"font": "Example-Regular", "fontSize": 42}])
        layer.setSourceText(fontSize=41)
        self.assertEqual(client.calls[-1]["args"][2], {"fontSize": 41})
        layer.set_source_text("")
        self.assertEqual(client.calls[-1]["method"], "setSourceText")
        self.assertEqual(client.calls[-1]["args"][2], {"text": ""})
        count = len(client.calls)
        with self.assertRaises(ValueError):
            LayerProxy(session, {"index": 1, "compId": 301}).set_source_text(font="Example-Regular")
        with self.assertRaises(ValueError):
            layer.set_source_text(font_size=1, fontSize=2)
        self.assertEqual(len(client.calls), count)
        client.methods = {"text": ["setSourceText"]}
        with self.assertRaises(CapabilityError):
            layer.set_source_text(font="Example-Regular")
        with self.assertRaises(CapabilityError):
            session.app.get_fonts()
        self.assertEqual(len(client.calls), count, "older bridge must never receive an omitted text field")

    def test_ae_effect_catalog_and_property_discovery(self):
        class DiscoveryClient(CapturingClient):
            methods = {"app": ["getEffects"], "layer": ["listProperties"]}

            def capabilities(self):
                return [{"target": "default", "capabilities": {
                    "host": "after-effects", "namespaces": list(self.methods), "methods": self.methods,
                }}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append({"namespace": namespace, "method": method, "args": list(args or []), "options": options or {}})
                if method == "getEffects":
                    return {"totalCount": 1, "matchedCount": 1, "categories": ["Blur & Sharpen"],
                            "effects": [{"displayName": "Gaussian Blur", "matchName": "ADBE Gaussian Blur 2", "category": "Blur & Sharpen", "version": "2.0"}]}
                if method == "listProperties":
                    return {"compId": args[0], "layerId": args[1], "rootPath": args[2], "properties": [],
                            "maxDepth": args[3]["maxDepth"], "maxNodes": args[3]["maxNodes"],
                            "visitedCount": 0, "returnedCount": 0, "truncated": False, "truncatedReason": None}
                return super().call(host, namespace, method, args, options, target)

        client = DiscoveryClient()
        session = AfterEffects(client=client)
        self.assertEqual(session.list_available_effects()["totalCount"], 1)
        self.assertIsNone(client.calls[-1]["args"][0])
        self.assertEqual(session.listAvailableEffects(query="blur", category="Blur & Sharpen", timeoutMs=250)["matchedCount"], 1)
        self.assertEqual(client.calls[-1]["args"], [{"query": "blur", "category": "Blur & Sharpen"}])
        self.assertEqual(client.calls[-1]["options"], {"timeoutMs": 250})
        self.assertEqual(session.app.list_available_effects(category="")["matchedCount"], 1)
        self.assertEqual(client.calls[-1]["args"], [{"category": ""}])
        self.assertEqual(session.list_available_effects(limit=1)["matchedCount"], 1)
        self.assertEqual(client.calls[-1]["args"], [{"limit": 1}])
        self.assertEqual(session.listAvailableEffects(query="blur", limit=2)["matchedCount"], 1)
        self.assertEqual(client.calls[-1]["args"], [{"query": "blur", "limit": 2}])
        self.assertEqual(session.app.getEffects(limit=0)["matchedCount"], 1)
        self.assertEqual(client.calls[-1]["args"], [{"limit": 0}])
        self.assertEqual(session.get_effects(limit=1)["matchedCount"], 1)
        self.assertEqual(client.calls[-1]["args"], [{"limit": 1}])
        self.assertEqual(session.app.get_effects(limit=3)["matchedCount"], 1)
        self.assertEqual(client.calls[-1]["args"], [{"limit": 3}])

        layer = LayerProxy(session, {"id": 21, "compId": 201})
        res = layer.list_properties()
        self.assertFalse(res["truncated"])
        self.assertEqual(client.calls[-1]["method"], "listProperties")
        self.assertEqual(client.calls[-1]["args"], [201, 21, [], {
            "maxDepth": 3, "maxNodes": 200, "onlyAnimated": False,
            "includeExpressions": True, "includeHidden": False, "includeValues": False,
        }])
        layer.listProperties(
            ["ADBE Transform Group"], maxDepth=5, maxNodes=50,
            onlyAnimated=True, includeExpressions=False, includeHidden=True,
            includeValues=True, time=0.5, timeoutMs=400,
        )
        self.assertEqual(client.calls[-1]["args"], [201, 21, ["ADBE Transform Group"], {
            "maxDepth": 5, "maxNodes": 50, "onlyAnimated": True,
            "includeExpressions": False, "includeHidden": True,
            "includeValues": True, "time": 0.5,
        }])
        self.assertEqual(client.calls[-1]["options"], {"timeoutMs": 400})

        before = len(client.calls)
        for bad_call in (
            lambda: session.list_available_effects(query=123),  # type: ignore[arg-type]
            lambda: session.list_available_effects(category=[]),  # type: ignore[arg-type]
            lambda: session.list_available_effects(limit=-1),
            lambda: session.list_available_effects(limit=True),  # type: ignore[arg-type]
            lambda: session.list_available_effects(limit=1.5),  # type: ignore[arg-type]
            lambda: layer.list_properties(include_values=1),  # type: ignore[arg-type]
            lambda: layer.list_properties(time=True),  # type: ignore[arg-type]
            lambda: layer.list_properties(time=-0.1),
            lambda: layer.list_properties(time=float("nan")),
            lambda: layer.list_properties(time=float("inf")),
            lambda: layer.list_properties("Transform"),  # type: ignore[arg-type]
            lambda: layer.list_properties([""]),
            lambda: layer.list_properties([0]),
            lambda: layer.list_properties([True]),  # type: ignore[list-item]
            lambda: layer.list_properties(max_depth=True),  # type: ignore[arg-type]
            lambda: layer.list_properties(max_depth=-1),
            lambda: layer.list_properties(max_depth=17),
            lambda: layer.list_properties(max_nodes=0),
            lambda: layer.list_properties(max_nodes=2001),
            lambda: layer.list_properties(only_animated=1),  # type: ignore[arg-type]
            lambda: LayerProxy(session, {"index": 1, "compId": 201}).list_properties(),
            lambda: LayerProxy(session, {"id": 21}).list_properties(),
        ):
            with self.assertRaises((TypeError, ValueError)):
                bad_call()
        self.assertEqual(len(client.calls), before)

        client.methods = {"app": ["getVersion"], "layer": ["getProperty"]}
        with self.assertRaises(CapabilityError):
            session.list_available_effects()
        with self.assertRaises(CapabilityError):
            layer.list_properties()
        self.assertEqual(len(client.calls), before)

    def test_after_effects_property_path_keyframes_and_remove(self):
        class PathKeyframeClient:
            target = "default"

            def __init__(self):
                self.calls = []
                self.methods = {"layer": ["getKeyframes", "setKeyframes", "setKeyframesWithOptions", "removeKeyframes"]}

            def capabilities(self):
                return [{
                    "target": "default",
                    "capabilities": {"host": "after-effects", "namespaces": ["layer"], "methods": self.methods},
                }]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                call_args = list(args or [])
                self.calls.append({"host": host, "namespace": namespace, "method": method, "args": call_args, "options": options})
                if method == "getKeyframes":
                    return [{"index": 1, "time": 0.0, "value": 12.0, "inInterpolation": "LINEAR", "outInterpolation": "LINEAR", "inEase": [], "outEase": []}]
                if method == "removeKeyframes":
                    req = call_args[2]
                    if req.get("property") == "opacity" and "times" in req:
                        return {
                            "compId": 201,
                            "layerId": 21,
                            "path": ["ADBE Transform Group", "ADBE Opacity"],
                            "propertyName": "Opacity",
                            "matchName": "ADBE Opacity",
                            "removedCount": 2,
                            "removedIndices": [1, 2],
                            "removedTimes": [0.0, 1.0],
                            "remainingCount": 0,
                            "remainingKeyframes": [],
                        }
                    if req.get("property") == "opacity" and "startTime" in req:
                        return {
                            "compId": 201,
                            "layerId": 21,
                            "path": ["ADBE Transform Group", "ADBE Opacity"],
                            "propertyName": "Opacity",
                            "matchName": "ADBE Opacity",
                            "removedCount": 2,
                            "removedIndices": [1, 2],
                            "removedTimes": [0.0, 1.0],
                            "remainingCount": 0,
                            "remainingKeyframes": [],
                        }
                    return {
                        "compId": 201,
                        "layerId": 21,
                        "path": ["ADBE Effect Parade", 1, "ADBE Gaussian Blur 2-0001"],
                        "propertyName": "Blurriness",
                        "matchName": "ADBE Gaussian Blur 2-0001",
                        "removedCount": 2,
                        "removedIndices": [1, 2],
                        "removedTimes": [0.0, 1.0],
                        "remainingCount": 0,
                        "remainingKeyframes": [],
                    }
                return {"id": 21, "compId": 201, "name": "Layer"}

        client = PathKeyframeClient()
        ae = AfterEffects(client=client)
        layer = LayerProxy(ae, {"id": 21, "compId": 201})
        blur_path = ["ADBE Effect Parade", 1, "ADBE Gaussian Blur 2-0001"]
        project_path = "C:/work/a2a.aep"

        keys = layer.get_keyframes(blur_path, timeout_ms=300)
        self.assertEqual(len(keys), 1)
        self.assertEqual(client.calls[-1]["method"], "getKeyframes")
        self.assertEqual(client.calls[-1]["args"], [201, 21, blur_path])
        self.assertEqual(client.calls[-1]["options"], {"timeoutMs": 300})
        self.assertEqual(len(layer.getKeyframes(blur_path)), 1)

        layer.set_keyframes(
            blur_path,
            [{"time": 0.0, "value": 0.0}, {"time": 1.0, "value": 24.0, "interpolation": "BEZIER"}],
            expected_project_path=project_path,
            undo_name="Key blur",
            timeout_ms=500,
        )
        self.assertEqual(client.calls[-1]["method"], "setKeyframesWithOptions")
        self.assertEqual(client.calls[-1]["args"], [201, 21, {
            "path": blur_path,
            "keyframes": [{"time": 0.0, "value": 0.0}, {"time": 1.0, "value": 24.0, "interpolation": "BEZIER"}],
            "expectedProjectPath": project_path,
            "undoName": "Key blur",
        }])
        self.assertEqual(client.calls[-1]["options"]["timeoutMs"], 500)

        # P1-02: guarded string writes emit `path` without legacy `property` field.
        layer.set_keyframes(
            "scale",
            [{"time": 0.0, "value": [90, 90, 90]}],
            expected_project_path=project_path,
        )
        self.assertEqual(client.calls[-1]["method"], "setKeyframesWithOptions")
        self.assertEqual(client.calls[-1]["args"][2]["path"], ["ADBE Transform Group", "ADBE Scale"])
        self.assertNotIn("property", client.calls[-1]["args"][2])

        # P1-03: extended aliases use path + stable IDs on get and require expected_project_path on set.
        layer.get_keyframes("x_rotation")
        self.assertEqual(client.calls[-1]["args"], [201, 21, ["ADBE Transform Group", "ADBE Rotate X"]])

        layer.setKeyframes(
            blur_path,
            [{"time": 0.5, "value": 10.0}],
            expectedProjectPath=project_path,
            undoName="Key blur camel",
        )
        self.assertEqual(client.calls[-1]["args"][2]["undoName"], "Key blur camel")

        rm = layer.remove_keyframes(blur_path, indices=[2, 1], expected_project_path=project_path, undo_name="Rm blur")
        self.assertEqual(rm["removedCount"], 2)
        self.assertEqual(client.calls[-1]["method"], "removeKeyframes")
        self.assertEqual(client.calls[-1]["args"], [201, 21, {
            "expectedProjectPath": project_path,
            "path": blur_path,
            "undoName": "Rm blur",
            "indices": [2, 1],
        }])
        layer.removeKeyframes("opacity", times=[0.0, 1.0], timeTolerance=0.01, expectedProjectPath=project_path)
        self.assertEqual(client.calls[-1]["args"][2], {
            "expectedProjectPath": project_path,
            "property": "opacity",
            "timeTolerance": 0.01,
            "times": [0.0, 1.0],
        })
        layer.remove_keyframes("opacity", start_time=0.0, end_time=1.0, expected_project_path=project_path)
        self.assertEqual(client.calls[-1]["args"][2]["startTime"], 0.0)
        self.assertEqual(client.calls[-1]["args"][2]["endTime"], 1.0)
        layer.remove_keyframes(blur_path, remove_all=True, expected_project_path=project_path)
        self.assertTrue(client.calls[-1]["args"][2]["all"])

        before = len(client.calls)
        for bad_call in (
            lambda: layer.get_keyframes([]),
            lambda: layer.get_keyframes([""]),
            lambda: layer.get_keyframes([0]),
            lambda: layer.get_keyframes([True]),  # type: ignore[list-item]
            lambda: layer.get_keyframes(""),
            lambda: layer.set_keyframes(blur_path, [], expected_project_path=project_path),
            lambda: layer.set_keyframes(blur_path, [{"time": 0, "value": 1}]),
            lambda: layer.set_keyframes(blur_path, [{"time": 0, "value": 1}], expected_project_path="  "),
            lambda: layer.set_keyframes("opacity", [{"time": 0, "value": 1}], undo_name=" "),
            lambda: layer.set_keyframes("x_rotation", [{"time": 0, "value": 1}]),
            lambda: layer.set_keyframes("opacity", [{"time": 0, "value": 1}], undo_name="NoProj"),
            lambda: layer.remove_keyframes(blur_path, indices=[1]),
            lambda: layer.remove_keyframes(blur_path, expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, indices=[1], remove_all=True, expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, indices=[1, 1], expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, indices=[True], expected_project_path=project_path),  # type: ignore[list-item]
            lambda: layer.remove_keyframes(blur_path, indices=[0], expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, times=[], expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, start_time=1.0, expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, start_time=2.0, end_time=1.0, expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, start_time=0.0, end_time=1.0, time_tolerance=0.1, expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, remove_all=True, time_tolerance=0.9, expected_project_path=project_path),
            lambda: layer.remove_keyframes(blur_path, remove_all=1, expected_project_path=project_path),  # type: ignore[arg-type]
            lambda: LayerProxy(ae, {"index": 1, "compId": 201}).get_keyframes(blur_path),
            lambda: LayerProxy(ae, {"index": 1, "compId": 201}).get_keyframes("x_rotation"),
            lambda: LayerProxy(ae, {"id": 21}).remove_keyframes(blur_path, remove_all=True, expected_project_path=project_path),
        ):
            with self.assertRaises((TypeError, ValueError)):
                bad_call()
        self.assertEqual(len(client.calls), before)

        # P2-08: strict receipt validation rejects null, wrong type, wrong target IDs, and request-contradicting receipts.
        orig_call = client.call
        for bad_get in (
            None,
            {},
            True,
            [{}],
            [{"index": 1, "time": 0.0}],
            [{"index": 1, "time": 0.0, "value": None}],
            [{"index": 1, "time": 0.0, "value": 1.0}, {"index": 1, "time": 1.0, "value": 2.0}],
            [{"index": 1, "time": 1.0, "value": 1.0}, {"index": 2, "time": 1.0, "value": 2.0}],
            [{"index": 1, "time": 2.0, "value": 1.0}, {"index": 2, "time": 1.0, "value": 2.0}],
        ):
            client.call = lambda *a, _r=bad_get, **kw: _r
            with self.assertRaises(RuntimeError):
                layer.get_keyframes(blur_path)
        for bad_set in (None, {}, {"id": 999, "compId": 777}):
            client.call = lambda *a, _r=bad_set, **kw: _r
            with self.assertRaises(RuntimeError):
                layer.set_keyframes(blur_path, [{"time": 0, "value": 1}], expected_project_path=project_path)
        for bad_rm_kwargs, bad_rm in (
            ({"remove_all": True}, None),
            ({"remove_all": True}, {}),
            ({"remove_all": True}, {"compId": 777, "layerId": 999, "path": blur_path, "removedCount": 0, "removedIndices": [], "removedTimes": [], "remainingCount": 0, "remainingKeyframes": []}),
            ({"remove_all": True}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 1, "removedIndices": [1], "removedTimes": [], "remainingCount": 0, "remainingKeyframes": []}),
            # Explicit indices returning 0 removed, wrong indices, duplicate indices, out-of-range index.
            ({"indices": [1, 3]}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 0, "removedIndices": [], "removedTimes": [], "remainingCount": 0, "remainingKeyframes": []}),
            ({"indices": [1, 3]}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 2, "removedIndices": [2, 4], "removedTimes": [1.0, 3.0], "remainingCount": 2, "remainingKeyframes": [{"index": 1, "time": 0.0, "value": 0.0}, {"index": 2, "time": 2.0, "value": 2.0}]}),
            ({"indices": [1, 3]}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 2, "removedIndices": [1, 1], "removedTimes": [0.0, 1.0], "remainingCount": 2, "remainingKeyframes": [{"index": 1, "time": 2.0, "value": 2.0}, {"index": 2, "time": 3.0, "value": 3.0}]}),
            ({"indices": [1, 3]}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 2, "removedIndices": [1, 7], "removedTimes": [0.0, 7.0], "remainingCount": 2, "remainingKeyframes": [{"index": 1, "time": 1.0, "value": 1.0}, {"index": 2, "time": 2.0, "value": 2.0}]}),
            # remove_all=True with remaining keys.
            ({"remove_all": True}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 0, "removedIndices": [], "removedTimes": [], "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 0.0, "value": 0.0}]}),
            # times outside tolerance.
            ({"times": [1.0, 3.0], "time_tolerance": 0.0}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 2, "removedIndices": [1, 2], "removedTimes": [0.0, 2.0], "remainingCount": 0, "remainingKeyframes": []}),
            # range returning out-of-range removedTime or leaving in-range remaining key.
            ({"start_time": 1.0, "end_time": 1.5}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 2, "removedIndices": [1, 2], "removedTimes": [0.0, 2.0], "remainingCount": 0, "remainingKeyframes": []}),
            ({"start_time": 1.0, "end_time": 1.5}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 0, "removedIndices": [], "removedTimes": [], "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 1.25, "value": 5.0}]}),
            # Wrong path/slot/boolean path segment.
            ({"remove_all": True}, {"compId": 201, "layerId": 21, "path": ["ADBE Transform Group", "ADBE Scale"], "matchName": "ADBE Scale", "removedCount": 0, "removedIndices": [], "removedTimes": [], "remainingCount": 0, "remainingKeyframes": []}),
            ({"remove_all": True}, {"compId": 201, "layerId": 21, "path": ["ADBE Effect Parade", 2, "ADBE Gaussian Blur 2-0001"], "removedCount": 0, "removedIndices": [], "removedTimes": [], "remainingCount": 0, "remainingKeyframes": []}),
            ({"remove_all": True}, {"compId": 201, "layerId": 21, "path": [True], "removedCount": 0, "removedIndices": [], "removedTimes": [], "remainingCount": 0, "remainingKeyframes": []}),
            # Reconstructed timeline not strictly increasing.
            ({"indices": [1]}, {"compId": 201, "layerId": 21, "path": blur_path, "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0], "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 0.0, "value": 5.0}]}),
        ):
            client.call = lambda *a, _r=bad_rm, **kw: _r
            with self.assertRaises(RuntimeError):
                layer.remove_keyframes(blur_path, expected_project_path=project_path, **bad_rm_kwargs)
        # Positive receipt checks: empty list, empty range, empty remove_all, canonicalized display-name effect path.
        client.call = lambda *a, **kw: []
        self.assertEqual(layer.get_keyframes(blur_path), [])
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": 0, "removedIndices": [], "removedTimes": [],
            "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 0.0, "value": 1.0}],
        }
        self.assertEqual(layer.remove_keyframes(blur_path, start_time=1.0, end_time=1.5, expected_project_path=project_path)["removedCount"], 0)
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": 0, "removedIndices": [], "removedTimes": [],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        self.assertEqual(layer.remove_keyframes(blur_path, remove_all=True, expected_project_path=project_path)["removedCount"], 0)
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Effect Parade", 1, "ADBE Gaussian Blur 2-0001"],
            "matchName": "ADBE Gaussian Blur 2-0001",
            "removedCount": 0, "removedIndices": [], "removedTimes": [],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        self.assertEqual(
            layer.remove_keyframes(["ADBE Effect Parade", "BlurA", "ADBE Gaussian Blur 2-0001"], remove_all=True, expected_project_path=project_path)["removedCount"],
            0,
        )
        # R4 P2-08: effect display name starting with "ADBE " is accepted with or without resolvedSegments.
        adbe_red_path = ["ADBE Effect Parade", "ADBE red", "ADBE Fill-0002"]
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Effect Parade", "ADBE Fill", "ADBE Fill-0002"],
            "resolvedSegments": [
                {"matchName": "ADBE Effect Parade", "name": "Effects", "matchedBy": "matchName"},
                {"matchName": "ADBE Fill", "name": "ADBE red", "matchedBy": "name"},
                {"matchName": "ADBE Fill-0002", "name": "Color", "matchedBy": "matchName"},
            ],
            "matchName": "ADBE Fill-0002",
            "propertyName": "Color",
            "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        self.assertEqual(layer.remove_keyframes(adbe_red_path, indices=[1], expected_project_path=project_path)["removedCount"], 1)
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Effect Parade", "ADBE Fill", "ADBE Fill-0002"],
            "matchName": "ADBE Fill-0002",
            "propertyName": "Color",
            "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        self.assertEqual(layer.remove_keyframes(adbe_red_path, indices=[1], expected_project_path=project_path)["removedCount"], 1)
        # Unordered unique times request succeeds.
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": 2, "removedIndices": [1, 3], "removedTimes": [0.0, 2.0],
            "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 1.0, "value": 10.0}],
        }
        self.assertEqual(layer.remove_keyframes(blur_path, times=[2.0, 0.0], expected_project_path=project_path)["removedCount"], 2)
        # R4 P2-08 negative cases: bogus leaf, wrong resolvedSegments name, ambiguous/duplicate times, wrapped remainingKeyframes error.
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Effect Parade", 1, "ADBE Gaussian Blur 2-0002"],
            "matchName": "ADBE Gaussian Blur 2-0002",
            "propertyName": "Blur Dimensions",
            "removedCount": 0, "removedIndices": [], "removedTimes": [],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        with self.assertRaisesRegex(RuntimeError, "removal may have occurred"):
            layer.remove_keyframes(["ADBE Effect Parade", 1, "Blurriness"], remove_all=True, expected_project_path=project_path)
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Effect Parade", "ADBE Fill", "ADBE Fill-0002"],
            "resolvedSegments": [
                {"matchName": "ADBE Effect Parade", "name": "Effects", "matchedBy": "matchName"},
                {"matchName": "ADBE Fill", "name": "WrongName", "matchedBy": "name"},
                {"matchName": "ADBE Fill-0002", "name": "Color", "matchedBy": "matchName"},
            ],
            "matchName": "ADBE Fill-0002",
            "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        with self.assertRaisesRegex(RuntimeError, "removal may have occurred"):
            layer.remove_keyframes(adbe_red_path, indices=[1], expected_project_path=project_path)
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": 1, "removedIndices": [1], "removedTimes": [1.0],
            "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 1.25, "value": 20.0}],
        }
        with self.assertRaisesRegex(RuntimeError, "ambiguous"):
            layer.remove_keyframes(blur_path, times=[1.125], time_tolerance=0.25, expected_project_path=project_path)
        with self.assertRaisesRegex(RuntimeError, "ambiguous"):
            layer.removeKeyframes(blur_path, times=[1.125], timeTolerance=0.25, expectedProjectPath=project_path)
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": 2, "removedIndices": [1, 2], "removedTimes": [1.0, 1.25],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        with self.assertRaisesRegex(RuntimeError, "ambiguous"):
            layer.remove_keyframes(blur_path, times=[1.125, 1.125], time_tolerance=0.25, expected_project_path=project_path)
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0],
            "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 1.0, "value": 10.0, "inInterpolation": "UNKNOWN"}],
        }
        with self.assertRaisesRegex(RuntimeError, r"removal may have occurred; inspect the layer before retrying"):
            layer.remove_keyframes(blur_path, indices=[1], expected_project_path=project_path)
        # R5 P2-08a: exact boundary parity with dispatcher.jsx (no +1e-12 widening).
        for boundary_times, req_t, tol, rem_t in (
            ([2.0, 2.0001], [2.0], None, 2.0001),
            ([0.3, 0.4], [0.3], 0.1, 0.4),
            ([1.0, 1.1000000000005], [1.0], 0.1, 1.1000000000005),
        ):
            client.call = lambda *a, _bt=boundary_times, _rt=rem_t, **kw: {
                "compId": 201, "layerId": 21, "path": blur_path,
                "removedCount": 1, "removedIndices": [1], "removedTimes": [_bt[0]],
                "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": _rt, "value": 20.0}],
            }
            self.assertEqual(
                layer.remove_keyframes(blur_path, times=req_t, time_tolerance=tol, expected_project_path=project_path)["removedCount"],
                1,
            )
            self.assertEqual(
                layer.removeKeyframes(blur_path, times=req_t, timeTolerance=tol, expectedProjectPath=project_path)["removedCount"],
                1,
            )
        # Zero tolerance rejects 1.0000000000005 for requested 1.0.
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": 1, "removedIndices": [1], "removedTimes": [1.0000000000005],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        with self.assertRaisesRegex(RuntimeError, r"removal may have occurred"):
            layer.remove_keyframes(blur_path, times=[1.0], time_tolerance=0.0, expected_project_path=project_path)
        # Genuine ambiguity [0.3, 0.375] with tol=0.1 is rejected.
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": 1, "removedIndices": [1], "removedTimes": [0.3],
            "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 0.375, "value": 20.0}],
        }
        with self.assertRaisesRegex(RuntimeError, "ambiguous"):
            layer.remove_keyframes(blur_path, times=[0.3], time_tolerance=0.1, expected_project_path=project_path)
        # R5 P2-08b: contradictory leaf/top-level/path/resolvedSegments fields are rejected (both with & without resolvedSegments).
        for conflict_with_segs in (True, False):
            def _conflict_call(*a, _with=conflict_with_segs, **kw):
                res = {
                    "compId": 201, "layerId": 21,
                    "path": blur_path,
                    "matchName": "ADBE Gaussian Blur 2-0002",
                    "propertyName": "Blur Dimensions",
                    "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0],
                    "remainingCount": 1, "remainingKeyframes": [{"index": 1, "time": 1.0, "value": 20.0}],
                }
                if _with:
                    res["resolvedSegments"] = [
                        {"matchName": "ADBE Effect Parade", "name": "Effects", "matchedBy": "matchName"},
                        {"matchName": "ADBE Gaussian Blur 2", "name": "Gaussian Blur", "matchedBy": "index"},
                        {"matchName": "ADBE Gaussian Blur 2-0001", "name": "Blurriness", "matchedBy": "matchName"},
                    ]
                return res
            client.call = _conflict_call
            with self.assertRaisesRegex(RuntimeError, r"removal may have occurred"):
                layer.remove_keyframes(blur_path, indices=[1], expected_project_path=project_path)
            with self.assertRaisesRegex(RuntimeError, r"removal may have occurred"):
                layer.removeKeyframes(blur_path, indices=[1], expectedProjectPath=project_path)
        # Contradictory intermediate segment matchName vs path[1] on display-name match ("ADBE red").
        for seg_mn, p_seg in (("ADBE Other", "ADBE Fill"), ("ADBE Fill", "ADBE Other")):
            client.call = lambda *a, _sm=seg_mn, _ps=p_seg, **kw: {
                "compId": 201, "layerId": 21,
                "path": ["ADBE Effect Parade", _ps, "ADBE Fill-0002"],
                "resolvedSegments": [
                    {"matchName": "ADBE Effect Parade", "name": "Effects", "matchedBy": "matchName"},
                    {"matchName": _sm, "name": "ADBE red", "matchedBy": "name"},
                    {"matchName": "ADBE Fill-0002", "name": "Color", "matchedBy": "matchName"},
                ],
                "matchName": "ADBE Fill-0002",
                "propertyName": "Color",
                "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0],
                "remainingCount": 0, "remainingKeyframes": [],
            }
            with self.assertRaisesRegex(RuntimeError, r"removal may have occurred"):
                layer.remove_keyframes(adbe_red_path, indices=[1], expected_project_path=project_path)
        # Unhashable non-string matchedBy raises RuntimeError (not TypeError).
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Effect Parade", "ADBE Fill", "ADBE Fill-0002"],
            "resolvedSegments": [
                {"matchName": "ADBE Effect Parade", "name": "Effects", "matchedBy": []},
                {"matchName": "ADBE Fill", "name": "ADBE red", "matchedBy": "name"},
                {"matchName": "ADBE Fill-0002", "name": "Color", "matchedBy": "matchName"},
            ],
            "matchName": "ADBE Fill-0002",
            "propertyName": "Color",
            "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        with self.assertRaisesRegex(RuntimeError, r"removal may have occurred"):
            layer.remove_keyframes(adbe_red_path, indices=[1], expected_project_path=project_path)
        # Positive compatibility checks: display name -> numeric slot, numeric index leaf, legacy receipt without resolvedSegments.
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Effect Parade", 1, "ADBE Gaussian Blur 2-0001"],
            "resolvedSegments": [
                {"matchName": "ADBE Effect Parade", "name": "Effects", "matchedBy": "matchName"},
                {"matchName": "ADBE Gaussian Blur 2", "name": "Gaussian Blur", "matchedBy": "name"},
                {"matchName": "ADBE Gaussian Blur 2-0001", "name": "Blurriness", "matchedBy": "matchName"},
            ],
            "matchName": "ADBE Gaussian Blur 2-0001",
            "propertyName": "Blurriness",
            "removedCount": 0, "removedIndices": [], "removedTimes": [],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        self.assertEqual(
            layer.remove_keyframes(["ADBE Effect Parade", "Gaussian Blur", "ADBE Gaussian Blur 2-0001"], remove_all=True, expected_project_path=project_path)["removedCount"],
            0,
        )
        client.call = lambda *a, **kw: {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Effect Parade", 1, 1],
            "matchName": "ADBE Gaussian Blur 2-0001",
            "propertyName": "Blurriness",
            "removedCount": 0, "removedIndices": [], "removedTimes": [],
            "remainingCount": 0, "remainingKeyframes": [],
        }
        self.assertEqual(
            layer.remove_keyframes(["ADBE Effect Parade", 1, 1], remove_all=True, expected_project_path=project_path)["removedCount"],
            0,
        )
        # PR #191 Codex P2-2: retimedRemainingKeys validation for surviving roving spatial keyframes.
        pos_path = ["ADBE Transform Group", "ADBE Position"]
        for rm_kwargs, receipt in (
            # indices=[3] survivor retimes past removedTime 2.0 to 2.1.
            (
                {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 2.1, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 2.1}],
                },
            ),
            # times=[2.0] survivor lands exactly on deleted time 2.0.
            (
                {"times": [2.0]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 2.0, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 2.0}],
                },
            ),
            # range=[1.8, 2.2] survivor started at 1.0 (outside) and retimes to 1.9 (inside).
            (
                {"start_time": 1.8, "end_time": 2.2},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.9, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 1.9}],
                },
            ),
            # 3-key tail delete where interior key (pre_slot=2) retimes.
            (
                {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 2,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.1, "value": [100.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 1.1}],
                },
            ),
            # Fixed non-roving receipt without retimedRemainingKeys remains valid.
            (
                {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 2,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.0, "value": [100.0, 0.0, 0.0]},
                    ],
                },
            ),
        ):
            client.call = lambda *a, _r=receipt, **kw: _r
            self.assertEqual(
                layer.remove_keyframes(pos_path, expected_project_path=project_path, **rm_kwargs)["removedCount"],
                1,
            )

        for target_path, rm_kwargs, bad_receipt in (
            # Missing retimedRemainingKeys when survivor crossed removedTime / entered range / collided with times.
            (
                pos_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 2.1, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                },
            ),
            (
                pos_path, {"start_time": 1.8, "end_time": 2.2},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.9, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                },
            ),
            (
                pos_path, {"times": [2.0]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 2.0, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                },
            ),
            # Non-empty retimedRemainingKeys with removedCount == 0.
            (
                pos_path, {"start_time": 5.0, "end_time": 6.0},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 0, "removedIndices": [], "removedTimes": [],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.2, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 2.0, "value": [200.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 1.2}],
                },
            ),
            # Boundary key marked retimed (pre_slot == 1 and pre_slot == total_before).
            (
                pos_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 2,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.2, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.0, "value": [100.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 1, "previousTime": 0.0, "time": 0.2}],
                },
            ),
            (
                pos_path, {"indices": [1]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [1], "removedTimes": [0.0],
                    "remainingCount": 2,
                    "remainingKeyframes": [
                        {"index": 1, "time": 1.0, "value": [100.0, 0.0, 0.0]},
                        {"index": 2, "time": 2.2, "value": [200.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 2.0, "time": 2.2}],
                },
            ),
            # Non-spatial scalar (OneD) value claimed as retimed.
            (
                blur_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": blur_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": 0.0},
                        {"index": 2, "time": 1.2, "value": 10.0},
                        {"index": 3, "time": 3.0, "value": 30.0},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 1.2}],
                },
            ),
            # Mismatched time / unchanged previousTime / extra field / unsorted / duplicate / out-of-range.
            (
                pos_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.5, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 1.6}],
                },
            ),
            (
                pos_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.0, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 1.0}],
                },
            ),
            (
                pos_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.5, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 1.5, "extra": True}],
                },
            ),
            (
                pos_path, {"indices": [4]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [4], "removedTimes": [3.0],
                    "remainingCount": 4,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.1, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 2.1, "value": [200.0, 0.0, 0.0]},
                        {"index": 4, "time": 4.0, "value": [400.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [
                        {"index": 3, "previousTime": 2.0, "time": 2.1},
                        {"index": 2, "previousTime": 1.0, "time": 1.1},
                    ],
                },
            ),
            (
                pos_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.5, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [
                        {"index": 2, "previousTime": 1.0, "time": 1.5},
                        {"index": 2, "previousTime": 1.0, "time": 1.5},
                    ],
                },
            ),
            (
                pos_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.5, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 5, "previousTime": 1.0, "time": 1.5}],
                },
            ),
            # Reconstructed pre-removal timeline not strictly increasing / previousTime inside range / times ambiguity.
            (
                pos_path, {"indices": [3]},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.5, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 2.5, "time": 1.5}],
                },
            ),
            (
                pos_path, {"start_time": 1.8, "end_time": 2.2},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.2, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.9, "time": 1.2}],
                },
            ),
            (
                pos_path, {"times": [2.0], "time_tolerance": 0.1},
                {
                    "compId": 201, "layerId": 21, "path": pos_path,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.0, "value": [100.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
                    ],
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.95, "time": 1.0}],
                },
            ),
        ):
            client.call = lambda *a, _r=bad_receipt, **kw: _r
            with self.assertRaisesRegex(RuntimeError, r"removal may have occurred"):
                layer.remove_keyframes(target_path, expected_project_path=project_path, **rm_kwargs)
        # PR #191 roving R2 P2: reject retimedRemainingKeys on known non-spatial properties (Scale, Orientation, etc.)
        # across both remove_keyframes and removeKeyframes while preserving normal & spatial behavior.
        non_spatial_targets = (
            (["ADBE Transform Group", "ADBE Scale"], "ADBE Scale", "Scale"),
            ("scale", "ADBE Scale", "Scale"),
            ("orientation", "ADBE Orientation", "Orientation"),
        )
        non_spatial_conflicts = (
            ({"times": [2.0]}, {"times": [2.0]}, 2.0),
            ({"times": [2.0], "time_tolerance": 0.125}, {"times": [2.0], "timeTolerance": 0.125}, 1.9),
            ({"start_time": 1.8, "end_time": 2.2}, {"startTime": 1.8, "endTime": 2.2}, 1.9),
        )
        hint_pat = r"removal may have occurred; inspect the layer before retrying"
        for req_target, leaf_mn, leaf_nm in non_spatial_targets:
            base_segs = [
                {"matchName": "ADBE Transform Group", "name": "Transform", "matchedBy": "matchName"},
                {"matchName": leaf_mn, "name": leaf_nm, "matchedBy": "matchName"},
            ]
            for snake_kw, camel_kw, conflict_time in non_spatial_conflicts:
                normal_receipt = {
                    "compId": 201, "layerId": 21,
                    "path": ["ADBE Transform Group", leaf_mn],
                    "resolvedSegments": base_segs,
                    "matchName": leaf_mn,
                    "propertyName": leaf_nm,
                    "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                    "remainingCount": 3,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [10.0, 0.0, 0.0]},
                        {"index": 2, "time": 1.0, "value": [20.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [40.0, 0.0, 0.0]},
                    ],
                }
                client.call = lambda *a, _r=normal_receipt, **kw: _r
                self.assertEqual(
                    layer.remove_keyframes(req_target, expected_project_path=project_path, **snake_kw)["removedCount"],
                    1,
                )
                self.assertEqual(
                    layer.removeKeyframes(req_target, expectedProjectPath=project_path, **camel_kw)["removedCount"],
                    1,
                )
                conflict_no_retimed = {
                    **normal_receipt,
                    "remainingKeyframes": [
                        {"index": 1, "time": 0.0, "value": [10.0, 0.0, 0.0]},
                        {"index": 2, "time": conflict_time, "value": [20.0, 0.0, 0.0]},
                        {"index": 3, "time": 3.0, "value": [40.0, 0.0, 0.0]},
                    ],
                }
                client.call = lambda *a, _r=conflict_no_retimed, **kw: _r
                with self.assertRaisesRegex(RuntimeError, hint_pat):
                    layer.remove_keyframes(req_target, expected_project_path=project_path, **snake_kw)
                with self.assertRaisesRegex(RuntimeError, hint_pat):
                    layer.removeKeyframes(req_target, expectedProjectPath=project_path, **camel_kw)
                conflict_with_retimed = {
                    **conflict_no_retimed,
                    "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": conflict_time}],
                }
                client.call = lambda *a, _r=conflict_with_retimed, **kw: _r
                with self.assertRaisesRegex(RuntimeError, hint_pat):
                    layer.remove_keyframes(req_target, expected_project_path=project_path, **snake_kw)
                with self.assertRaisesRegex(RuntimeError, hint_pat):
                    layer.removeKeyframes(req_target, expectedProjectPath=project_path, **camel_kw)
        # Numeric-index non-spatial Transform target carrying matchName="ADBE Scale" must also be rejected.
        indexed_scale_receipt = {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Transform Group", 6],
            "resolvedSegments": [
                {"matchName": "ADBE Transform Group", "name": "Transform", "matchedBy": "matchName"},
                {"matchName": "ADBE Scale", "name": "Scale", "matchedBy": "index"},
            ],
            "matchName": "ADBE Scale",
            "propertyName": "Scale",
            "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
            "remainingCount": 3,
            "remainingKeyframes": [
                {"index": 1, "time": 0.0, "value": [100.0, 100.0, 100.0]},
                {"index": 2, "time": 1.9, "value": [120.0, 120.0, 120.0]},
                {"index": 3, "time": 3.0, "value": [140.0, 140.0, 140.0]},
            ],
            "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 1.9}],
        }
        client.call = lambda *a, _r=indexed_scale_receipt, **kw: _r
        with self.assertRaisesRegex(RuntimeError, hint_pat):
            layer.remove_keyframes(["ADBE Transform Group", 6], start_time=1.8, end_time=2.2, expected_project_path=project_path)
        with self.assertRaisesRegex(RuntimeError, hint_pat):
            layer.removeKeyframes(["ADBE Transform Group", 6], startTime=1.8, endTime=2.2, expectedProjectPath=project_path)
        # PR #191 roving R3 P2: Transform numeric leaf without canonical matchName must still reject Scale/Orientation
        # via verified resolvedSegments[-1].name or propertyName (paired numeric vs string path controls, dual entry).
        for disp_name in ("Scale", "Orientation"):
            base_segs_no_mn = [
                {"matchName": "ADBE Transform Group", "name": "Transform", "matchedBy": "matchName"},
                {"matchName": "", "name": disp_name, "matchedBy": "name"},
            ]
            base_segs_idx_no_mn = [
                {"matchName": "ADBE Transform Group", "name": "Transform", "matchedBy": "matchName"},
                {"matchName": "", "name": disp_name, "matchedBy": "index"},
            ]
            for req_target, rec_leaf, segs, top_prop in (
                # Display-name request normalized by bridge to numeric slot 9 vs string leaf.
                (["ADBE Transform Group", disp_name], 9, base_segs_no_mn, disp_name),
                (["ADBE Transform Group", disp_name], disp_name, base_segs_no_mn, disp_name),
                # Explicit numeric request with resolvedSegments + propertyName, resolvedSegments only, or propertyName only.
                (["ADBE Transform Group", 9], 9, base_segs_idx_no_mn, disp_name),
                (["ADBE Transform Group", 9], 9, base_segs_idx_no_mn, None),
                (["ADBE Transform Group", 9], 9, None, disp_name),
            ):
                for snake_kw, camel_kw, conflict_time in non_spatial_conflicts:
                    normal_rec: dict[str, Any] = {
                        "compId": 201, "layerId": 21,
                        "path": ["ADBE Transform Group", rec_leaf],
                        "matchName": "",
                        "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                        "remainingCount": 3,
                        "remainingKeyframes": [
                            {"index": 1, "time": 0.0, "value": [10.0, 0.0, 0.0]},
                            {"index": 2, "time": 1.0, "value": [20.0, 0.0, 0.0]},
                            {"index": 3, "time": 3.0, "value": [40.0, 0.0, 0.0]},
                        ],
                    }
                    if segs is not None:
                        normal_rec["resolvedSegments"] = segs
                    if top_prop is not None:
                        normal_rec["propertyName"] = top_prop
                    client.call = lambda *a, _r=normal_rec, **kw: _r
                    self.assertEqual(
                        layer.remove_keyframes(req_target, expected_project_path=project_path, **snake_kw)["removedCount"],
                        1,
                    )
                    self.assertEqual(
                        layer.removeKeyframes(req_target, expectedProjectPath=project_path, **camel_kw)["removedCount"],
                        1,
                    )
                    conflict_no_rt = {
                        **normal_rec,
                        "remainingKeyframes": [
                            {"index": 1, "time": 0.0, "value": [10.0, 0.0, 0.0]},
                            {"index": 2, "time": conflict_time, "value": [20.0, 0.0, 0.0]},
                            {"index": 3, "time": 3.0, "value": [40.0, 0.0, 0.0]},
                        ],
                    }
                    client.call = lambda *a, _r=conflict_no_rt, **kw: _r
                    with self.assertRaisesRegex(RuntimeError, hint_pat):
                        layer.remove_keyframes(req_target, expected_project_path=project_path, **snake_kw)
                    with self.assertRaisesRegex(RuntimeError, hint_pat):
                        layer.removeKeyframes(req_target, expectedProjectPath=project_path, **camel_kw)
                    conflict_with_rt = {
                        **conflict_no_rt,
                        "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": conflict_time}],
                    }
                    client.call = lambda *a, _r=conflict_with_rt, **kw: _r
                    with self.assertRaisesRegex(RuntimeError, hint_pat):
                        layer.remove_keyframes(req_target, expected_project_path=project_path, **snake_kw)
                    with self.assertRaisesRegex(RuntimeError, hint_pat):
                        layer.removeKeyframes(req_target, expectedProjectPath=project_path, **camel_kw)
        # Pure numeric Transform leaf with NO display/canonical leaf evidence stays allowed (no hard-coded slot).
        opaque_transform_slot_rec = {
            "compId": 201, "layerId": 21,
            "path": ["ADBE Transform Group", 9],
            "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
            "remainingCount": 3,
            "remainingKeyframes": [
                {"index": 1, "time": 0.0, "value": [0.0, 0.0, 0.0]},
                {"index": 2, "time": 2.1, "value": [100.0, 0.0, 0.0]},
                {"index": 3, "time": 3.0, "value": [300.0, 0.0, 0.0]},
            ],
            "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 2.1}],
        }
        client.call = lambda *a, _r=opaque_transform_slot_rec, **kw: _r
        self.assertEqual(
            layer.remove_keyframes(["ADBE Transform Group", 9], indices=[3], expected_project_path=project_path)["removedCount"],
            1,
        )
        self.assertEqual(
            layer.removeKeyframes(["ADBE Transform Group", 9], indices=[3], expectedProjectPath=project_path)["removedCount"],
            1,
        )
        # Legitimate spatial / effect (including effects named "Scale"/"Orientation") / numeric-index paths remain accepted.
        for spatial_target, receipt_path, leaf_mn, leaf_nm in (
            (["ADBE Transform Group", "ADBE Position"], ["ADBE Transform Group", "ADBE Position"], "ADBE Position", None),
            ("position", ["ADBE Transform Group", "ADBE Position"], "ADBE Position", None),
            ("anchor_point", ["ADBE Transform Group", "ADBE Anchor Point"], "ADBE Anchor Point", None),
            (
                ["ADBE Effect Parade", "ADBE Point Control", "ADBE Point Control-0001"],
                ["ADBE Effect Parade", "ADBE Point Control", "ADBE Point Control-0001"],
                "ADBE Point Control-0001",
                None,
            ),
            (["ADBE Effect Parade", 1, 1], ["ADBE Effect Parade", 1, 1], "ADBE Point Control-0001", None),
            (["ADBE Effect Parade", 1, 1], ["ADBE Effect Parade", 1, 1], "", "Scale"),
            (["ADBE Effect Parade", "CustomFx", "Scale"], ["ADBE Effect Parade", "CustomFx", "Scale"], "", "Scale"),
            (["ADBE Effect Parade", "CustomFx", "Orientation"], ["ADBE Effect Parade", "CustomFx", "Orientation"], "", "Orientation"),
        ):
            spatial_receipt = {
                "compId": 201, "layerId": 21,
                "path": receipt_path,
                "matchName": leaf_mn,
                "removedCount": 1, "removedIndices": [3], "removedTimes": [2.0],
                "remainingCount": 3,
                "remainingKeyframes": [
                    {"index": 1, "time": 0.0, "value": [0.0, 0.0]},
                    {"index": 2, "time": 2.1, "value": [100.0, 50.0]},
                    {"index": 3, "time": 3.0, "value": [200.0, 100.0]},
                ],
                "retimedRemainingKeys": [{"index": 2, "previousTime": 1.0, "time": 2.1}],
            }
            if leaf_nm is not None:
                spatial_receipt["propertyName"] = leaf_nm
            client.call = lambda *a, _r=spatial_receipt, **kw: _r
            self.assertEqual(
                layer.remove_keyframes(spatial_target, indices=[3], expected_project_path=project_path)["removedCount"],
                1,
            )
            self.assertEqual(
                layer.removeKeyframes(spatial_target, indices=[3], expectedProjectPath=project_path)["removedCount"],
                1,
            )
        # Large times selector receipt validation stays O(M log N).
        big_total = 12000
        big_half = 6000
        big_receipt = {
            "compId": 201, "layerId": 21, "path": blur_path,
            "removedCount": big_half,
            "removedIndices": list(range(big_half + 1, big_total + 1)),
            "removedTimes": [i / 24.0 for i in range(big_half, big_total)],
            "remainingCount": big_half,
            "remainingKeyframes": [
                {"index": i + 1, "time": i / 24.0, "value": float(i % 100)}
                for i in range(big_half)
            ],
        }
        client.call = lambda *a, _r=big_receipt, **kw: _r
        self.assertEqual(
            layer.remove_keyframes(
                blur_path,
                times=[i / 24.0 for i in range(big_half, big_total)],
                expected_project_path=project_path,
            )["removedCount"],
            big_half,
        )
        client.call = orig_call

        # Older bridge without removeKeyframes fails closed for path mode and guarded writes.
        client.methods = {"layer": ["getKeyframes", "setKeyframes", "setKeyframesWithOptions"]}
        with self.assertRaises(CapabilityError):
            layer.get_keyframes(blur_path)
        with self.assertRaises(CapabilityError):
            layer.get_keyframes("x_rotation")
        with self.assertRaises(CapabilityError):
            layer.set_keyframes(blur_path, [{"time": 0, "value": 1}], expected_project_path=project_path)
        with self.assertRaises(CapabilityError):
            layer.set_keyframes("opacity", [{"time": 0, "value": 1}], expected_project_path=project_path)
        with self.assertRaises(CapabilityError):
            layer.remove_keyframes("opacity", remove_all=True, expected_project_path=project_path)
        # P2-10: 6 native Transform matchNames remain usable unguarded on older bridges without removeKeyframes.
        for native_mn, native_val in (
            ("ADBE Rotate X", 15.0),
            ("ADBE Rotate Y", 25.0),
            ("ADBE Orientation", [10.0, 20.0, 30.0]),
            ("ADBE Position_0", 100.0),
            ("ADBE Position_1", 200.0),
            ("ADBE Position_2", 300.0),
        ):
            layer.get_keyframes(native_mn)
            self.assertEqual(client.calls[-1]["args"], [201, 21, native_mn])
            layer.set_keyframes(native_mn, [{"time": 0, "value": native_val}])
            self.assertEqual(client.calls[-1]["method"], "setKeyframes")
            self.assertEqual(client.calls[-1]["options"], {"modal": False})
        for new_alias in ("x_rotation", "y_rotation", "z_rotation", "orientation", "x_position", "y_position", "z_position"):
            with self.assertRaises(ValueError):
                layer.set_keyframes(new_alias, [{"time": 0, "value": 1}])
        # Capability switch mid-flight must still fail closed on the single snapshot.
        cap_calls = 0

        def flipping_caps():
            nonlocal cap_calls
            cap_calls += 1
            methods = (
                ["getKeyframes", "setKeyframes", "setKeyframesWithOptions", "removeKeyframes"]
                if cap_calls > 1
                else ["getKeyframes", "setKeyframes", "setKeyframesWithOptions"]
            )
            return [{"target": "default", "capabilities": {"host": "after-effects", "namespaces": ["layer"], "methods": {"layer": methods}}}]

        client.capabilities = flipping_caps
        before_flip = len(client.calls)
        with self.assertRaises(CapabilityError):
            layer.set_keyframes("scale", [{"time": 0, "value": [90, 90, 90]}], expected_project_path=project_path)
        self.assertEqual(len(client.calls), before_flip)

        # Legacy unguarded string transform keyframes keep original shape (modal=False, no 10,000 cap).
        client.capabilities = lambda: [{"target": "default", "capabilities": {"host": "after-effects", "namespaces": ["layer"], "methods": {"layer": ["getKeyframes", "setKeyframes", "setKeyframesWithOptions"]}}}]
        layer.set_keyframes("opacity", [{"time": 0, "value": 1}])
        self.assertEqual(client.calls[-1]["method"], "setKeyframes")
        self.assertEqual(client.calls[-1]["options"], {"modal": False})

    def test_all_photoshop_layer_calls_preserve_document_scope(self):
        client = CapturingClient()
        session = PhotoshopSession(client)
        layer = session.app.active_document.layers[0]
        child = layer.layers[0]
        self.assertEqual(client.calls[-1]["args"][0], {"layerId": 11, "documentId": 7})
        child.hide()
        self.assertEqual(client.calls[-1]["args"][0][0]["_target"], [{"_ref": "layer", "_id": 12}, {"_ref": "document", "_id": 7}])
        for operation in (lambda: layer.filters.apply_gaussian_blur(2), lambda: layer.filters.apply("applyHighPass", 2)):
            operation()
            self.assertEqual(client.calls[-1]["args"][0], {"layerId": 11, "documentId": 7})
        text = layer.text_item
        self.assertEqual(client.calls[-1]["args"][0], {"layerId": 11, "documentId": 7})
        for operation in (text.refresh, lambda: text.set_contents("Scoped"), lambda: text.character_style.update(size=32), lambda: text.paragraph_style.update(justification="center"), lambda: session.app.active_text.set_contents("Active")):
            operation()
            self.assertEqual(client.calls[-1]["args"][0], {"layerId": 11, "documentId": 7})
        layer.hide()
        self.assertIn({"_ref": "document", "_id": 7}, client.calls[-1]["args"][0][0]["_target"])
        for payload in ({"id": 11}, {"documentId": 7}):
            unbound = PhotoshopLayerProxy(session, payload)
            for operation in (lambda: unbound.layers, lambda: unbound.text_item, unbound.hide, lambda: unbound.filters.apply_sharpen(), lambda: unbound.smart_object.edit_contents()):
                before = len(client.calls)
                with self.assertRaisesRegex(ValueError, "identity"):
                    operation()
                self.assertEqual(len(client.calls), before)

    def test_smart_object_targets_owning_document_across_calls(self):
        client = CapturingClient()
        layer = PhotoshopLayerProxy(PhotoshopSession(client), {"id": 11, "documentId": 7})
        for method, args in (("convert_to_smart_object", ()), ("new_smart_object_via_copy", ()), ("edit_contents", ()), ("replace_contents", ("C:/replacement.psb",))):
            before_id = layer.id
            getattr(layer.smart_object, method)(*args)
            self.assertEqual(client.calls[-1]["args"][0], {"layerId": before_id, "documentId": 7})
            if method == "new_smart_object_via_copy":
                self.assertEqual(layer.id, 13)
        child = layer.layers[0]
        child.smart_object.edit_contents()
        self.assertEqual(client.calls[-1]["args"][0], {"layerId": 12, "documentId": 7})
        PhotoshopSession(client).app.active_document.layers[0].smart_object.edit_contents()
        self.assertEqual(client.calls[-1]["args"][0], {"layerId": 11, "documentId": 7})
        before = len(client.calls)
        with self.assertRaisesRegex(ValueError, "document"):
            PhotoshopLayerProxy(PhotoshopSession(client), {"id": 11}).smart_object.edit_contents()
        self.assertEqual(len(client.calls), before)

    def test_premiere_clip_id_source(self):
        for source in ("derived", "native", None):
            with self.subTest(source=source):
                payload = {"id": "sequence-1/video/0/0"}
                if source is not None:
                    payload["idSource"] = source
                clip = ClipProxy(payload)
                self.assertEqual(clip.id_source, source)
                self.assertEqual(clip.idSource, source)
                self.assertEqual(clip.id, payload["id"])

    def test_premiere_clip_id_source_snake_case(self):
        # Older hosts and the canonical wire form use snake_case; provenance
        # must survive that shape instead of silently becoming None.
        for source in ("derived", "native", None):
            with self.subTest(source=source):
                payload = {"id": "sequence-1/video/0/0"}
                if source is not None:
                    payload["id_source"] = source
                clip = ClipProxy(payload)
                self.assertEqual(clip.id_source, source)
                self.assertEqual(clip.idSource, source)

    def test_premiere_clip_id_source_prefers_camel_case(self):
        clip = ClipProxy({"id": "x", "idSource": "native", "id_source": "derived"})
        self.assertEqual(clip.id_source, "native")
        self.assertEqual(clip.idSource, "native")

    def test_premiere_clip_speed(self):
        clip = ClipProxy({"id": "c1", "speed": 1.5, "speedReversed": True})
        self.assertEqual(clip.speed, 1.5)
        self.assertIs(clip.speed_reversed, True)
        self.assertIs(clip.speedReversed, True)

        snake = ClipProxy({"id": "c2", "speed": 0.5, "speed_reversed": False})
        self.assertEqual(snake.speed, 0.5)
        self.assertIs(snake.speed_reversed, False)
        self.assertIs(snake.speedReversed, False)

        empty = ClipProxy({"id": "c3"})
        self.assertIsNone(empty.speed)
        self.assertIsNone(empty.speed_reversed)
        self.assertIsNone(empty.speedReversed)

    def test_photoshop_contract(self):
        client = CapturingClient()
        app = Photoshop(client=client)
        self.assertEqual(app.version, "26.0")
        self.assertEqual(app.documents[0].name, "demo")
        self.assertEqual(app.activeDocument.width, 100)
        self.assertEqual(app.activeDocument.layers[0].opacity, 80)
        self.assertEqual(app.activeDocument.activeLayers[0].name, "Layer 1")
        self.assertEqual(app.activeLayers[0].name, "Layer 1")
        self.assertEqual(app.active_layer.name, "Layer 1")
        self.assertFalse(app.active_layer.hasChildren)
        self.assertEqual(app.active_layer.layers[0].name, "Child")
        self.assertEqual(app.activeText.contents, "Hello")
        self.assertEqual(app.active_text.characterStyle.size, 24)
        self.assertEqual(app.exportPresets[0].format, "png")
        self.assertEqual(app.selection.bounds["top"], 1)
        self.assertEqual(app.channels[0].name, "Alpha 1")
        selection = app.activeDocument.selection
        self.assertEqual(selection.bounds["right"], 50)
        self.assertEqual(selection.doc_id, 7)
        self.assertEqual(selection.typename, "Selection")
        self.assertTrue(selection.selectRectangle({"top": 4, "left": 5, "bottom": 9, "right": 10}).solid)
        self.assertEqual(client.calls[-1]["method"], "selectRectangle")
        self.assertEqual(selection.select_all(command_name="All").docId, 7)
        self.assertEqual(client.calls[-1]["options"]["commandName"], "All")
        selection.select_ellipse({"top": 1, "left": 1, "bottom": 2, "right": 2})
        selection.selectPolygon([{"x": 1, "y": 2}], commandName="Poly")
        selection.select_row(4)
        selection.selectColumn(5)
        selection.expand(2)
        selection.contract(1)
        selection.feather(0.5)
        selection.smooth(2)
        selection.grow(12)
        selection.translateBoundary(1, 2)
        selection.inverse()
        selection.deselect()
        selection.save("Saved selection")
        channel = app.activeDocument.channels[0]
        self.assertEqual(channel.name, "Alpha 1")
        self.assertEqual(channel.kind, "maskedArea")
        self.assertEqual(app.activeDocument.activeChannels[0].opacity, 50)
        self.assertEqual(app.activeDocument.component_channels[0].typename, "Channel")
        self.assertEqual(app.activeDocument.getChannel("Alpha 1").visible, True)
        app.activeDocument.get_channel("Alpha 1").remove(command_name="Remove")
        self.assertEqual(client.calls[-1]["options"]["commandName"], "Remove")
        self.assertEqual(app.dom.app.activeDocument.get()["path"], ["app", "activeDocument"])
        self.assertEqual(app.dom.app.activeDocument.createLayer({"name": "x"}, modal=True)["path"], ["app", "activeDocument", "createLayer"])
        with app.executeAsModal(commandName="Hide"):
            app.action.batchPlay([{"_obj": "hide"}])
        self.assertEqual(client.calls[-1]["options"]["commandName"], "Hide")
        with app.execute_as_modal(command_name="Tone"):
            app.batch_play([{"_obj": "levels"}])
        self.assertEqual(client.calls[-1]["options"]["commandName"], "Tone")
        app.activeDocument.saveAs("C:/x.psd", commandName="Save")
        app.activeDocument.export("C:/x.png", timeout_ms=3)
        app.activeDocument.export_with_preset("jpg_high", "C:/x.jpg", options={"quality": 10})
        self.assertEqual(client.calls[-1]["namespace"], "export")
        self.assertEqual(client.calls[-1]["args"][0]["options"]["quality"], 10)
        app.activeDocument.exports.png("C:/x.png")
        self.assertEqual(client.calls[-1]["method"], "exportWithPreset")
        self.assertEqual(app.activeDocument.exports.presets[1].name, "jpg_high")
        text = app.activeLayer.text_item
        self.assertEqual(text.contents, "Hello")
        self.assertTrue(text.isPointText)
        self.assertEqual(text.textClickPoint["x"], 12)
        self.assertEqual(text.setContents("World", commandName="Text").contents, "World")
        self.assertEqual(client.calls[-1]["options"]["commandName"], "Text")
        self.assertEqual(text.set_character_style({"size": 36}).character_style.size, 36)
        self.assertEqual(text.characterStyle.update(tracking=25).characterStyle.tracking, 25)
        self.assertEqual(text.paragraph_style.update({"justification": "center"}).paragraphStyle.justification, "center")
        text.setTextClickPoint({"x": 1, "y": 2})
        text.set_orientation("vertical")
        text.characterStyle.reset()
        text.convertToParagraphText()
        text.convert_to_point_text()
        text.convert_to_shape()
        text.createWorkPath()
        layer = app.activeLayer
        self.assertFalse(layer.isSmartObject)
        self.assertEqual(layer.filters.apply_gaussian_blur(2, command_name="Blur").id, 11)
        self.assertEqual(client.calls[-1]["method"], "applyGaussianBlur")
        self.assertEqual(client.calls[-1]["options"]["commandName"], "Blur")
        layer.filters.apply("applyHighPass", 4)
        layer.filters.applySharpen()
        layer.filters.applySmartBlur(3, 12, "high")
        self.assertTrue(layer.smart_object.convert_to_smart_object(command_name="Smart").isSmartObject)
        self.assertEqual(client.calls[-1]["options"]["commandName"], "Smart")
        layer.smartObject.newSmartObjectViaCopy()
        layer.smartObject.editContents()
        layer.smartObject.replace_contents("C:/replacement.psb")
        app.activeLayer.hide()
        self.assertTrue(client.calls[-1]["options"]["modal"])
        self.assertIsInstance(connect_photoshop(broker_url="http://x"), Photoshop)

    def test_document_refresh_and_session_modal(self):
        client = CapturingClient()
        session = PhotoshopSession(client)
        doc = session.app.active_document
        self.assertIs(doc.refresh(), doc)
        with session.modal("Batch"):
            session.action.batch_play([{"_obj": "select"}])
        self.assertEqual(client.calls[-1]["options"]["commandName"], "Batch")

    def test_indesign_and_premiere(self):
        indesign_client = CapturingClient()
        indesign = InDesign(client=indesign_client)
        self.assertEqual(indesign.active_document.name, "demo")
        self.assertEqual(indesign.version, "19.5")
        self.assertEqual(indesign.activeDocument.pageCount, 2)
        self.assertEqual(indesign.activeDocument.spread_count, 1)
        self.assertEqual(indesign.activeDocument.path, "C:/demo")
        self.assertEqual(indesign.activeDocument.typename, "Document")
        self.assertEqual(indesign.active_page.bounds[2], 800)
        self.assertEqual(indesign.active_page.side, "rightHand")
        self.assertEqual(indesign.active_page.parent_id, 41)
        self.assertTrue(indesign.active_page.isValid)
        self.assertEqual(indesign.activePage.parentName, "Spread 1")
        self.assertEqual(indesign.active_spread.pageNames, ["1", "2"])
        self.assertEqual(indesign.activeSpread.label, "Spread 1")
        self.assertTrue(indesign.active_spread.is_valid)
        self.assertEqual(indesign.active_spread.parentId, 7)
        self.assertEqual(indesign.activeDocument.pages[1].documentOffset, 1)
        self.assertEqual(indesign.activeDocument.spreads[0].page_count, 2)
        self.assertEqual(indesign.activeDocument.get_page("1").typename, "Page")
        self.assertEqual(indesign.activeDocument.getPage("1").index, 0)
        self.assertIsNone(indesign.activeDocument.get_page("missing"))
        self.assertEqual(indesign.activeDocument.getSpread("Spread 1").name, "Spread 1")
        self.assertEqual(indesign.activeDocument.get_spread("Spread 1").page_names, ["1", "2"])
        page = indesign.activeDocument.get_page("1")
        self.assertIs(page.select(), page)
        self.assertEqual(indesign.selected_text.contents, "selected")
        self.assertEqual(indesign.selected_text.parent_story_id, 61)
        self.assertEqual(indesign.selected_text.index, 3)
        self.assertEqual(indesign.selected_text.length, 8)
        self.assertTrue(indesign.selected_text.is_valid)
        self.assertEqual(indesign.selected_text.typename, "Text")
        self.assertEqual(indesign.selectedText.parentStoryName, "Story 1")
        frame = indesign.activeDocument.text_frames[0]
        self.assertEqual(frame.id, 51)
        self.assertEqual(frame.name, "Frame 1")
        self.assertEqual(frame.index, 0)
        self.assertEqual(frame.contents, "Hello")
        self.assertFalse(frame.overflows)
        self.assertEqual(frame.geometricBounds[2], 100)
        self.assertEqual(frame.parentStoryId, 61)
        self.assertEqual(frame.parent_story_name, "Story 1")
        self.assertEqual(frame.parentPageId, 31)
        self.assertEqual(frame.parentPageName, "1")
        self.assertTrue(frame.isValid)
        self.assertEqual(frame.typename, "TextFrame")
        self.assertEqual(frame.story.contents, "Hello story")
        self.assertEqual(indesign.activeDocument.getTextFrame("Frame 1").parent_page_name, "1")
        self.assertEqual(frame.set_contents("World", command_name="Text").contents, "World")
        self.assertEqual(indesign_client.calls[-1]["options"]["commandName"], "Text")
        self.assertEqual(frame.setContents("Again", commandName="Text 2", timeoutMs=5).contents, "Again")
        self.assertEqual(indesign_client.calls[-1]["options"]["timeoutMs"], 5)
        story = indesign.activeDocument.stories[0]
        self.assertEqual(story.id, 61)
        self.assertEqual(story.name, "Story 1")
        self.assertEqual(story.index, 0)
        self.assertEqual(story.contents, "Hello story")
        self.assertEqual(story.length, 11)
        self.assertEqual(story.paragraph_count, 2)
        self.assertTrue(story.isValid)
        self.assertEqual(story.typename, "Story")
        self.assertEqual(indesign.activeDocument.getStory("Story 1").textContainerCount, 1)
        self.assertEqual(story.set_contents("Story snake", command_name="Story snake").contents, "Story snake")
        self.assertEqual(story.setContents("Story", commandName="Story").length, 5)
        self.assertEqual(indesign_client.calls[-1]["options"]["commandName"], "Story")
        paragraph_style = indesign.activeDocument.paragraphStyles[0]
        self.assertEqual(paragraph_style.id, 71)
        self.assertEqual(paragraph_style.name, "Body")
        self.assertEqual(paragraph_style.index, 0)
        self.assertTrue(paragraph_style.isValid)
        self.assertEqual(paragraph_style.typename, "ParagraphStyle")
        self.assertEqual(paragraph_style.appliedFont, "Minion Pro")
        self.assertEqual(paragraph_style.applied_font, "Minion Pro")
        self.assertEqual(paragraph_style.fontStyle, "Regular")
        self.assertEqual(paragraph_style.font_style, "Regular")
        self.assertEqual(paragraph_style.point_size, 10)
        self.assertEqual(paragraph_style.leading, 12)
        self.assertEqual(paragraph_style.tracking, 0)
        self.assertEqual(paragraph_style.justification, "left")
        self.assertEqual(paragraph_style.update({"tracking": 1}, command_name="Paragraph").tracking, 1)
        self.assertEqual(indesign_client.calls[-1]["options"]["commandName"], "Paragraph")
        self.assertEqual(indesign.activeDocument.get_paragraph_style("Body").update(pointSize=12).pointSize, 12)
        with self.assertRaises(AttributeError):
            _ = paragraph_style.missing
        character_style = indesign.activeDocument.character_styles[0]
        self.assertEqual(character_style.id, 81)
        self.assertEqual(character_style.name, "Emphasis")
        self.assertEqual(character_style.index, 0)
        self.assertTrue(character_style.is_valid)
        self.assertEqual(character_style.typename, "CharacterStyle")
        self.assertEqual(character_style.applied_font, "Minion Pro")
        self.assertEqual(character_style.fontStyle, "Italic")
        self.assertEqual(character_style.pointSize, 10)
        self.assertEqual(character_style.leading, 12)
        self.assertEqual(character_style.tracking, 5)
        self.assertEqual(indesign.activeDocument.getCharacterStyle("Emphasis").update({"tracking": 20}).tracking, 20)
        swatch = indesign.activeDocument.swatches[0]
        self.assertEqual(swatch.name, "Brand Blue")
        self.assertEqual(swatch.colorValue, [10, 20, 200])
        self.assertTrue(swatch.isValid)
        self.assertEqual(indesign.activeDocument.getSwatch("Brand Blue").space, "RGB")
        self.assertEqual(indesign.activeDocument.add_color_swatch("Accent", [255, 200, 0], space="RGB", command_name="Color").name, "Accent")
        self.assertEqual(indesign_client.calls[-1]["options"]["commandName"], "Color")
        link = indesign.activeDocument.links[0]
        self.assertEqual(link.filePath, "C:/assets/hero.png")
        self.assertEqual(indesign.activeDocument.get_link("hero.png").link_type, "PNG")
        self.assertEqual(link.update(command_name="Update link").status, "updated")
        self.assertEqual(indesign_client.calls[-1]["options"]["commandName"], "Update link")
        self.assertEqual(link.relink("C:/assets/hero-new.png", command_name="Relink").file_path, "C:/assets/hero-new.png")
        self.assertEqual(indesign.activeDocument.exportFile("PDF_TYPE", "C:/out/demo.pdf", options={"preset": "Press"}, commandName="Export")["options"]["preset"], "Press")
        self.assertEqual(indesign.activeDocument.exports.interactivePdf("C:/out/demo-interactive.pdf", options={"showingOptions": True})["format"], "INTERACTIVE_PDF")
        self.assertTrue(indesign.activeDocument.package.forPrint("C:/out/package", commandName="Package")["ok"])
        premiere_client = CapturingClient()
        premiere = Premiere(client=premiere_client)
        self.assertEqual(premiere.activeProject.name, "cut")
        self.assertEqual(premiere.project.itemCount, 3)
        self.assertEqual(premiere.version, "25.6")
        self.assertEqual(premiere.sequences[0].sequenceId, "sequence-1")
        self.assertEqual(premiere.active_sequence.name, "Main edit")
        self.assertEqual(premiere.project.getSequence("Main edit").duration, 120.0)
        self.assertEqual(premiere.project.get_sequence("guid-1").name, "Main edit")
        self.assertIsNone(premiere.project.get_sequence({"guid": "guid-1"}))
        self.assertEqual(premiere.project.save(command_name="Save project").path, "C:/cut")
        self.assertEqual(premiere_client.calls[-1]["options"]["commandName"], "Save project")
        self.assertEqual(premiere.project.save_as("C:/out/cut.prproj").path, "C:/out/cut.prproj")
        created_sequence = premiere.project.create_sequence("DCC Intro")
        self.assertEqual(created_sequence.name, "DCC Intro")
        sequence = premiere.project.activeSequence
        self.assertEqual(sequence.videoTracks[0].name, "V1")
        self.assertTrue(sequence.video_tracks[0].isTargeted)
        self.assertEqual(sequence.video_tracks[0].clips[0].mediaPath, "C:/media/shot.mov")
        self.assertEqual(sequence.audioTracks[0].clips[0].name, "dialog.wav")
        self.assertEqual(sequence.selected_clips[0].projectItemId, "item-1")
        self.assertEqual(sequence.markers[0].markerType, "comment")
        self.assertEqual(sequence.create_marker("Review", start=42, command_name="Add marker").name, "Review")
        self.assertEqual(premiere_client.calls[-1]["options"]["commandName"], "Add marker")
        root = premiere.project.root_item
        self.assertTrue(root.isBin)
        self.assertEqual(root.children[0].name, "Dailies")
        media_item = root.children[0].children[0]
        self.assertTrue(created_sequence.insert_project_item(media_item, time=1.5)["edited"])
        plain_insert_payload = premiere_client.calls[-1]["args"][1]
        self.assertNotIn("sourceIn", plain_insert_payload)
        self.assertNotIn("sourceOut", plain_insert_payload)
        self.assertNotIn("scaleToFrameSize", plain_insert_payload)
        self.assertEqual(created_sequence.overwrite_project_item(media_item)["mode"], "overwrite")
        plain_overwrite_payload = premiere_client.calls[-1]["args"][1]
        self.assertNotIn("sourceIn", plain_overwrite_payload)
        self.assertNotIn("sourceOut", plain_overwrite_payload)
        self.assertNotIn("scaleToFrameSize", plain_overwrite_payload)
        self.assertTrue(
            created_sequence.insert_project_item(
                media_item,
                time=2.0,
                source_in=1.0,
                source_out=3.5,
                scale_to_frame_size=True,
            )["edited"]
        )
        ranged_insert = premiere_client.calls[-1]["args"][1]
        self.assertEqual(ranged_insert["sourceIn"], 1.0)
        self.assertEqual(ranged_insert["sourceOut"], 3.5)
        self.assertIs(ranged_insert["scaleToFrameSize"], True)
        self.assertEqual(
            created_sequence.insertProjectItem(
                media_item,
                time=2.5,
                sourceIn=0.5,
                sourceOut=2.5,
                scaleToFrameSize=True,
            )["mode"],
            "insert",
        )
        self.assertEqual(premiere_client.calls[-1]["args"][1]["sourceIn"], 0.5)
        self.assertEqual(premiere_client.calls[-1]["args"][1]["sourceOut"], 2.5)
        self.assertIs(premiere_client.calls[-1]["args"][1]["scaleToFrameSize"], True)
        self.assertEqual(
            created_sequence.overwrite_project_item(
                media_item,
                time=4.0,
                source_in=1.2,
                source_out=4.2,
                scale_to_frame_size=True,
            )["mode"],
            "overwrite",
        )
        ranged_overwrite = premiere_client.calls[-1]["args"][1]
        self.assertEqual(ranged_overwrite["sourceIn"], 1.2)
        self.assertEqual(ranged_overwrite["sourceOut"], 4.2)
        self.assertIs(ranged_overwrite["scaleToFrameSize"], True)
        self.assertEqual(
            created_sequence.overwriteProjectItem(
                media_item,
                sourceIn=0.25,
                sourceOut=1.75,
                scaleToFrameSize=True,
            )["mode"],
            "overwrite",
        )
        self.assertEqual(premiere_client.calls[-1]["args"][1]["sourceIn"], 0.25)
        self.assertEqual(premiere_client.calls[-1]["args"][1]["sourceOut"], 1.75)
        self.assertIs(premiere_client.calls[-1]["args"][1]["scaleToFrameSize"], True)
        self.assertEqual(media_item.media_path, "C:/media/shot.mov")
        relinked = premiere.project.change_media_path(media_item, "C:/moved/shot.mov")
        self.assertEqual(relinked["mediaPath"], "C:/moved/shot.mov")
        relink_call = premiere_client.calls[-1]
        self.assertEqual((relink_call["namespace"], relink_call["method"]), ("projectItem", "changeMediaPath"))
        self.assertEqual(relink_call["args"], ["media-1", {"path": "C:/moved/shot.mov", "overrideCompatibilityCheck": False}])
        relinked_camel = premiere.project.changeMediaPath("media-1", "C:/moved2/shot.mov", overrideCompatibilityCheck=True)
        self.assertEqual(relinked_camel["mediaPath"], "C:/moved2/shot.mov")
        self.assertTrue(premiere_client.calls[-1]["args"][1]["overrideCompatibilityCheck"])
        opened = premiere.app.open_project("C:/edits/other.prproj", add_to_mru_list=False)
        self.assertEqual(opened.path, "C:/edits/other.prproj")
        open_call = premiere_client.calls[-1]
        self.assertEqual((open_call["namespace"], open_call["method"]), ("project", "open"))
        self.assertEqual(open_call["args"][0]["showLocateFileDialog"], False)
        self.assertEqual(open_call["args"][0]["addToMRUList"], False)
        opened_camel = premiere.app.openProject("C:/edits/other2.prproj", showLocateFileDialog=True)
        self.assertEqual(opened_camel.path, "C:/edits/other2.prproj")
        self.assertTrue(premiere_client.calls[-1]["args"][0]["showLocateFileDialog"])
        self.assertTrue(media_item.canProxy)
        self.assertFalse(media_item.isOffline)
        self.assertEqual(root.findItemsMatchingMediaPath("shot")[0].typename, "ClipProjectItem")
        self.assertEqual(premiere.project.selected_items[0].name, "shot.mov")
        self.assertEqual(root.create_bin("Plates", command_name="Create Plates").name, "Plates")
        self.assertEqual(premiere_client.calls[-1]["options"]["commandName"], "Create Plates")
        imported = premiere.project.import_files("C:/media/new.mov", target_bin=root, command_name="Import")
        self.assertEqual(imported[0].parentId, "root")
        self.assertEqual(imported[0].mediaPath, "C:/media/new.mov")
        self.assertTrue(premiere.encoder.is_ame_installed)
        self.assertEqual(premiere.encoder.presets[0].format, "H.264")
        self.assertEqual(premiere.encoder.get_export_file_extension(sequence, "C:/presets/h264.epr"), "mp4")
        self.assertEqual(
            premiere.encoder.encode_file(
                "C:/media/source.mov",
                "C:/out/source.mp4",
                preset_path="C:/presets/h264.epr",
                options={"workArea": 0},
                command_name="Encode File",
            ).jobId,
            "job-file",
        )
        self.assertEqual(premiere_client.calls[-1]["args"][0]["workArea"], 0)
        self.assertEqual(premiere_client.calls[-1]["options"]["commandName"], "Encode File")
        self.assertEqual(media_item.encode("C:/out/shot.mp4", preset_path="C:/presets/h264.epr").sourceId, "media-1")
        self.assertEqual(sequence.export("C:/out/main.mp4", preset_path="C:/presets/h264.epr", export_type="QUEUE_TO_AME").exportType, "QUEUE_TO_AME")
        self.assertEqual(sequence.export_frame("C:/out/frame.png", time=42).status, "exported")
        self.assertEqual(premiere.export.exportFrame(sequence, "C:/out/frame2.png", time=43).outputPath, "C:/out/frame2.png")

    def test_premiere_video_transitions(self):
        class Client(CapturingClient):
            methods = ["listVideoMatchNames", "addVideo", "removeVideo"]

            def capabilities(self):
                return [{"target": "default", "capabilities": {
                    "host": "premiere", "namespaces": ["transition"], "methods": {"transition": self.methods},
                }}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append((host, namespace, method, list(args or []), options))
                if method == "getActive":
                    return {"guid": "p1", "path": "C:/work.prproj"}
                if method == "getActiveSequence":
                    return {"guid": "s1", "name": "Cut"}
                if method == "listVideoMatchNames":
                    return ["Cross Dissolve"]
                return {"editCommitted": True, "readbackConfirmed": False, "trackTransitionCountAfter": 1}

        client = Client()
        project = Premiere(client=client).project
        sequence = project.active_sequence
        snapshot = {"id": "s1/video/0/0", "idSource": "derived", "projectItemId": "blue",
                    "start": 0, "end": 2, "inPoint": 1, "outPoint": 3}
        clip = ClipProxy({**snapshot, "ignored": 1})
        self.assertEqual(project.get_video_transition_match_names(), ["Cross Dissolve"])
        self.assertEqual(project.getVideoTransitionMatchNames(), ["Cross Dissolve"])
        self.assertEqual(client.calls[-1][:4], ("premiere", "transition", "listVideoMatchNames", []))
        scope = {"guid": "p1", "path": "C:/work.prproj"}
        result = project.add_video_transition(sequence, clip, "end", "Cross Dissolve", 12, alignment=0.5, timeout_ms=1500)
        self.assertTrue(result["editCommitted"])
        self.assertFalse(result["readbackConfirmed"])
        self.assertEqual(result["trackTransitionCountAfter"], 1)
        add = client.calls[-1]
        self.assertEqual(add, ("premiere", "transition", "addVideo", ["s1", snapshot, {
            "position": "end", "matchName": "Cross Dissolve", "durationFrames": 12,
            "alignment": 0.5,
        }, scope], {"modal": True, "commandName": "Add video transition", "timeoutMs": 1500}))
        project.addVideoTransition("s1", snapshot, "end", "Cross Dissolve", 12, alignment=0.5, timeoutMs=1500)
        self.assertEqual(client.calls[-1], add)
        project.add_video_transition(sequence, clip, "end", "Dip to Black")
        minimal = client.calls[-1]
        self.assertEqual(minimal[2:4], ("addVideo", ["s1", snapshot, {
            "position": "end", "matchName": "Dip to Black",
        }, scope]))
        project.addVideoTransition(sequence, clip, "end", "Dip to Black")
        self.assertEqual(client.calls[-1], minimal)
        project.add_video_transition(sequence, clip, "end", "Dip to Black", duration_frames=None)
        self.assertEqual(client.calls[-1], minimal)
        project.add_video_transition(sequence, clip, "end", "Cross Dissolve", force_single_sided=False, alignment=0)
        self.assertEqual(client.calls[-1][3][2], {
            "position": "end", "matchName": "Cross Dissolve", "forceSingleSided": False, "alignment": 0,
        })
        project.addVideoTransition(sequence, clip, "start", "Cross Dissolve", 6, forceSingleSided=True)
        self.assertNotIn("alignment", client.calls[-1][3][2])
        self.assertIs(client.calls[-1][3][2]["forceSingleSided"], True)
        project.remove_video_transition(sequence, clip, "start")
        remove = client.calls[-1]
        self.assertEqual(remove, ("premiere", "transition", "removeVideo",
                                  ["s1", snapshot, {"position": "start"}, scope],
                                  {"modal": True, "commandName": "Remove video transition"}))
        project.removeVideoTransition(sequence, clip, "start")
        self.assertEqual(client.calls[-1], remove)

        before = len(client.calls)
        for duration in [True, 0, -1, 1.5, "12"]:
            with self.assertRaises(ValueError):
                project.add_video_transition(sequence, clip, "end", "Cross Dissolve", duration)
        for kwargs in [{"alignment": True}, {"alignment": float("nan")}, {"force_single_sided": 1}]:
            with self.assertRaises(ValueError):
                project.add_video_transition(sequence, clip, "end", "Cross Dissolve", 12, **kwargs)
        with self.assertRaises(ValueError):
            project.add_video_transition(sequence, clip, "end", " ", 12)
        with self.assertRaises(ValueError):
            project.remove_video_transition(sequence, clip, "middle")
        with self.assertRaises(ValueError):
            project.remove_video_transition(Premiere(client=Client()).active_sequence, clip, "end")
        # A bridge advertising only the old draft method cannot handle an add.
        client.methods = ["setVideo"]
        with self.assertRaises(CapabilityError):
            project.add_video_transition(sequence, clip, "end", "Cross Dissolve", 12)
        client.methods = []
        with self.assertRaises(CapabilityError):
            project.remove_video_transition(sequence, clip, "end")
        self.assertEqual(len(client.calls), before)

    def test_premiere_single_clip_edits(self):
        client = CapturingClient()
        premiere = Premiere(client=client)
        sequence = premiere.project.activeSequence
        clip = sequence.video_tracks[0].clips[0]
        self.assertEqual(clip.id, "clip-v")
        self.assertEqual(clip.id_source, "native")
        self.assertEqual(clip._payload.get("sequenceId"), "seq-1")
        trimmed = sequence.set_clip_range(clip, in_point=1.5, out_point=9.5, command_name="Trim", timeout_ms=250)
        call = client.calls[-1]
        self.assertEqual((call["namespace"], call["method"]), ("clip", "setRange"))
        self.assertEqual(call["args"][0], "seq-1")
        ref = call["args"][1]
        self.assertEqual(ref["id"], "clip-v")
        self.assertEqual(ref["idSource"], "native")
        self.assertEqual(ref["projectItemId"], "item-1")
        self.assertEqual(ref["sequenceId"], "seq-1")
        self.assertEqual(ref["start"], 0)
        self.assertEqual(ref["end"], 30)
        self.assertNotIn("isEnabled", ref)
        self.assertEqual(call["args"][2], {"inPoint": 1.5, "outPoint": 9.5})
        self.assertEqual(call["options"]["commandName"], "Trim")
        self.assertEqual(call["options"]["timeoutMs"], 250)
        self.assertTrue(call["options"]["modal"])
        self.assertEqual(trimmed.id, "clip-v")
        self.assertTrue(trimmed.edit_committed)
        self.assertTrue(trimmed.editCommitted)
        self.assertTrue(trimmed.readback_confirmed)
        self.assertTrue(trimmed.readbackConfirmed)
        self.assertIsNone(trimmed.readback_warnings)
        sequence.setClipRange("seq-1/video/0/0", start=2, end=5)
        call = client.calls[-1]
        self.assertEqual((call["namespace"], call["method"]), ("clip", "setRange"))
        self.assertEqual(call["args"][1], "seq-1/video/0/0")
        self.assertEqual(call["args"][2], {"start": 2, "end": 5})
        self.assertEqual(call["options"]["commandName"], "Set clip range")
        sequence.set_clip_range({"mediaType": "audio", "track": 0, "index": 0}, out_point=5)
        self.assertEqual(client.calls[-1]["args"][1], {"mediaType": "audio", "track": 0, "index": 0})
        for kwargs in (
            {},
            {"in_point": 1, "start": 1},
            {"out_point": 2, "end": 2},
            {"in_point": 5, "end": 10},
            {"start": 8, "out_point": 3},
        ):
            with self.assertRaises(ValueError):
                sequence.set_clip_range(clip, **kwargs)
        moved = sequence.move_clip(clip, offset=1.5, command_name="Slide")
        call = client.calls[-1]
        self.assertEqual((call["namespace"], call["method"]), ("clip", "move"))
        self.assertEqual(call["args"][1]["projectItemId"], "item-1")
        self.assertEqual(call["args"][2], {"offset": 1.5})
        self.assertEqual(call["options"]["commandName"], "Slide")
        self.assertEqual(moved.id, "clip-v")
        sequence.moveClip("seq-1/video/0/0", start={"ticks": "254016000000"})
        self.assertEqual(client.calls[-1]["args"][1], "seq-1/video/0/0")
        self.assertEqual(client.calls[-1]["args"][2], {"start": {"ticks": "254016000000"}})
        with self.assertRaises(ValueError):
            sequence.move_clip(clip)
        with self.assertRaises(ValueError):
            sequence.move_clip(clip, offset=1, start=2)
        cloned = sequence.clone_clip(clip, time_offset=20, video_track_offset=2, target_sequence="Other", align_to_video=True, insert=True, command_name="Copy")
        call = client.calls[-1]
        self.assertEqual((call["namespace"], call["method"]), ("clip", "clone"))
        self.assertEqual(call["args"][1]["sequenceId"], "seq-1")
        self.assertEqual(call["args"][2]["timeOffset"], 20)
        self.assertEqual(call["args"][2]["videoTrackOffset"], 2)
        self.assertEqual(call["args"][2]["audioTrackOffset"], 0)
        self.assertTrue(call["args"][2]["alignToVideo"])
        self.assertTrue(call["args"][2]["insert"])
        self.assertEqual(call["args"][2]["targetSequence"], "Other")
        self.assertEqual(cloned["cloned"], True)
        self.assertEqual(cloned["copy"]["id"], "seq-1/video/2/0")
        self.assertEqual(cloned["start"]["seconds"], 20.00525)
        self.assertEqual(cloned["requestedStart"]["seconds"], 20)
        self.assertTrue(cloned["editCommitted"])
        self.assertTrue(cloned["readbackConfirmed"])
        sequence.cloneClip("seq-1/video/0/0", timeOffset=5)
        self.assertEqual(client.calls[-1]["args"][1], "seq-1/video/0/0")
        self.assertNotIn("targetSequence", client.calls[-1]["args"][2])
        removed = sequence.remove_clip(clip, ripple=True, command_name="Delete")
        call = client.calls[-1]
        self.assertEqual((call["namespace"], call["method"]), ("clip", "remove"))
        self.assertEqual(call["args"][1]["id"], "clip-v")
        self.assertEqual(call["args"][2], {"ripple": True})
        self.assertEqual(call["options"]["commandName"], "Delete")
        self.assertEqual(removed["ripple"], True)
        self.assertEqual(sequence.removeClip(["clip-v"])["removed"][0]["id"], "clip-v")
        self.assertEqual(client.calls[-1]["args"][1], "clip-v")
        with self.assertRaises(ValueError):
            sequence.remove_clip(["clip-v", "clip-a"])
        bare = ClipProxy({"id": "clip-v"})
        sequence.set_clip_range(bare, start=1)
        self.assertEqual(client.calls[-1]["args"][1], {"id": "clip-v"})
        unconfirmed = ClipProxy({"editCommitted": True, "readbackConfirmed": False, "readbackWarnings": ["clip readback unconfirmed"]})
        self.assertIsNone(unconfirmed.id)
        self.assertTrue(unconfirmed.edit_committed)
        self.assertTrue(unconfirmed.editCommitted)
        self.assertFalse(unconfirmed.readback_confirmed)
        self.assertFalse(unconfirmed.readbackConfirmed)
        self.assertEqual(unconfirmed.readback_warnings, ["clip readback unconfirmed"])
        self.assertEqual(unconfirmed.readbackWarnings, ["clip readback unconfirmed"])
        self.assertNotIn("project_item_id", ref)
        aliases = ClipProxy(
            {
                "id": "clip-v",
                "idSource": "native",
                "id_source": "derived",
                "projectItemId": "item-live",
                "project_item_id": "item-old",
                "sequenceId": "seq-1",
                "parentSequenceId": "seq-parent",
                "parent_sequence_id": "seq-other",
                "mediaType": "video",
                "media_type": "audio",
                "track": 0,
                "trackIndex": 1,
                "track_index": 2,
                "index": 0,
                "clipIndex": 1,
                "clip_index": 2,
                "name": "shot.mov",
                "mediaPath": "C:/media/shot.mov",
                "media_path": "C:/media/other.mov",
                "start": 0,
                "end": 30,
                "inPoint": 0,
                "in_point": 1,
                "outPoint": 30,
                "out_point": 29,
                "duration": 30,
            }
        )
        for invoke in (
            lambda: sequence.set_clip_range(aliases, start=1),
            lambda: sequence.move_clip(aliases, offset=1),
            lambda: sequence.clone_clip(aliases, time_offset=1),
            lambda: sequence.remove_clip(aliases),
        ):
            invoke()
            ref = client.calls[-1]["args"][1]
            self.assertEqual(ref["idSource"], "native")
            self.assertEqual(ref["id_source"], "derived")
            self.assertEqual(ref["projectItemId"], "item-live")
            self.assertEqual(ref["project_item_id"], "item-old")
            self.assertEqual(ref["sequenceId"], "seq-1")
            self.assertEqual(ref["parentSequenceId"], "seq-parent")
            self.assertEqual(ref["parent_sequence_id"], "seq-other")
            self.assertEqual(ref["mediaType"], "video")
            self.assertEqual(ref["media_type"], "audio")
            self.assertEqual((ref["track"], ref["trackIndex"], ref["track_index"]), (0, 1, 2))
            self.assertEqual((ref["index"], ref["clipIndex"], ref["clip_index"]), (0, 1, 2))
            self.assertEqual((ref["mediaPath"], ref["media_path"]), ("C:/media/shot.mov", "C:/media/other.mov"))
            self.assertEqual((ref["inPoint"], ref["in_point"]), (0, 1))
            self.assertEqual((ref["outPoint"], ref["out_point"]), (30, 29))
        equal_aliases = ClipProxy(
            {
                "id": "clip-v",
                "idSource": "native",
                "projectItemId": "item-1",
                "project_item_id": "item-1",
                "sequenceId": "seq-1",
                "parent_sequence_id": "seq-1",
                "start": 0,
                "end": 30,
                "inPoint": 0,
                "outPoint": 30,
                "duration": 30,
            }
        )
        sequence.set_clip_range(equal_aliases, start=1)
        ref = client.calls[-1]["args"][1]
        self.assertEqual(ref["projectItemId"], ref["project_item_id"])
        self.assertEqual(ref["sequenceId"], ref["parent_sequence_id"])
        only_parent_camel = ClipProxy(
            {
                "id": "clip-v",
                "projectItemId": "item-1",
                "parentSequenceId": "seq-1",
                "start": 0,
                "end": 30,
                "inPoint": 0,
                "outPoint": 30,
                "duration": 30,
            }
        )
        sequence.set_clip_range(only_parent_camel, start=1)
        ref = client.calls[-1]["args"][1]
        self.assertEqual(ref["parentSequenceId"], "seq-1")
        self.assertNotIn("sequenceId", ref)
        only_parent_snake = ClipProxy(
            {
                "id": "clip-v",
                "projectItemId": "item-1",
                "parent_sequence_id": "seq-1",
                "start": 0,
                "end": 30,
                "inPoint": 0,
                "outPoint": 30,
                "duration": 30,
            }
        )
        sequence.move_clip(only_parent_snake, offset=1)
        ref = client.calls[-1]["args"][1]
        self.assertEqual(ref["parent_sequence_id"], "seq-1")
        self.assertNotIn("sequenceId", ref)

    def test_premiere_sequence_operations(self):
        from adobe.premiere.session import ProjectProxy, SequenceProxy

        class Client(CapturingClient):
            methods = {"sequence": ["open"], "project": ["deleteSequence"]}

            def capabilities(self):
                return [{"capabilities": {"host": "premiere", "namespaces": list(self.methods), "methods": self.methods}}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append((host, namespace, method, list(args), options))
                return {"id": args[0], "name": "Active"} if method == "open" else {"deleted": True}

        client = Client()
        session = Premiere(client=client)
        scope = {"guid": "project", "path": "C:/edits/demo.prproj"}
        project = ProjectProxy(session, scope)
        sequence = SequenceProxy(session, {"guid": "seq", "name": "Cut"})
        self.assertEqual(sequence.open(timeout_ms=5000).name, "Active")
        self.assertEqual(client.calls[-1][:4], ("premiere", "sequence", "open", ["seq"]))
        self.assertTrue(client.calls[-1][-1]["modal"])
        self.assertEqual(client.calls[-1][-1]["timeoutMs"], 5000)
        self.assertTrue(project.delete_sequence(sequence)["deleted"])
        project.deleteSequence("seq", timeoutMs=7000)
        for call in client.calls[1:]:
            self.assertEqual(call[:4], ("premiere", "project", "deleteSequence", ["seq", scope]))
        self.assertEqual(client.calls[-1][-1]["timeoutMs"], 7000)
        no_id = SequenceProxy(session, {"name": "Cut"})
        with self.assertRaises(ValueError):
            no_id.open()
        for bad in [no_id, "", None, True, SequenceProxy(Premiere(client=client), {"id": "seq"})]:
            with self.assertRaises(ValueError):
                project.delete_sequence(bad)
        with self.assertRaises(ValueError):
            ProjectProxy(session, {}).delete_sequence(sequence)
        client.methods = {"sequence": [], "project": []}
        with self.assertRaises(CapabilityError):
            sequence.open()
        with self.assertRaises(CapabilityError):
            project.delete_sequence(sequence)
        self.assertEqual(len(client.calls), 3)

    def test_premiere_audio_switches(self):
        from adobe.premiere.session import ClipProxy, ProjectProxy, SequenceProxy, TrackProxy

        class Client(CapturingClient):
            methods = {"track": ["setMute"], "clip": ["setEnabled"]}

            def capabilities(self):
                return [{"capabilities": {
                    "host": "premiere", "namespaces": ["track", "clip"], "methods": self.methods
                }}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append((host, namespace, method, list(args), options))
                return {"readbackConfirmed": True}

        client = Client()
        session = Premiere(client=client)
        scope = {"guid": "project", "path": "C:/audio.prproj"}
        project = ProjectProxy(session, scope)
        seq = SequenceProxy(session, {"id": "seq"})
        track_ref = {"id": 2, "index": 0, "mediaType": "audio"}
        track = TrackProxy(session, "seq", "audio", track_ref)
        clip_ref = {"id": "seq/audio/0/0", "sequenceId": "seq", "idSource": "derived", "projectItemId": "take",
                    "inPoint": 0, "outPoint": 1, "start": 2, "end": 3}
        clip = ClipProxy(dict(clip_ref, isEnabled=True))
        self.assertTrue(project.set_audio_track_mute(seq, track, True)["readbackConfirmed"])
        project.setAudioTrackMute("seq", track, False, timeoutMs=6000)
        self.assertTrue(project.set_audio_clip_enabled(seq, clip, False)["readbackConfirmed"])
        project.setAudioClipEnabled("seq", clip, True, timeoutMs=7000)
        for i, call in enumerate(client.calls):
            name, method, ref = ("track", "setMute", track_ref) if i < 2 else ("clip", "setEnabled", clip_ref)
            self.assertEqual(call[:4], ("premiere", name, method, ["seq", ref, i in (0, 3), scope]))
            self.assertTrue(call[-1]["modal"])
        self.assertEqual(client.calls[1][-1]["timeoutMs"], 6000)
        self.assertEqual(client.calls[3][-1]["timeoutMs"], 7000)
        for method, target in [(project.set_audio_track_mute, track), (project.set_audio_clip_enabled, clip)]:
            for invalid in ["false", None, 0, 1]:
                with self.assertRaises(TypeError):
                    method(seq, target, invalid)
            with self.assertRaises(ValueError):
                method(SequenceProxy(Premiere(client=client), {"id": "seq"}), target, True)
        for invalid in [None, TrackProxy(session, "seq", "video", track_ref),
                        TrackProxy(session, "other", "audio", track_ref),
                        TrackProxy(session, "seq", "audio", {"id": 2, "index": False})]:
            with self.assertRaises(ValueError):
                project.set_audio_track_mute(seq, invalid, True)
        for invalid in [None, clip_ref, ClipProxy(dict(clip_ref, mediaType="video"))]:
            with self.assertRaises(ValueError):
                project.set_audio_clip_enabled(seq, invalid, False)
        client.methods = {}
        with self.assertRaises(CapabilityError):
            project.set_audio_track_mute(seq, track, True)
        with self.assertRaises(CapabilityError):
            project.set_audio_clip_enabled(seq, clip, False)
        self.assertEqual(len(client.calls), 4)

    def test_premiere_media_items(self):
        from adobe.premiere.session import ProjectItemProxy, ProjectProxy

        class Client(CapturingClient):
            methods = ["move", "remove"]

            def capabilities(self):
                return [{"capabilities": {
                    "host": "premiere", "namespaces": ["projectItem"], "methods": {"projectItem": self.methods}
                }}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append((host, namespace, method, list(args), options))
                return {"readbackConfirmed": True}

        client = Client()
        session = Premiere(client=client)
        scope = {"guid": "project", "path": "C:/demo.prproj"}
        project = ProjectProxy(session, scope)
        item = ProjectItemProxy(session, {"id": "clip", "name": "Take"})
        target = ProjectItemProxy(session, {"id": "dst"})
        self.assertTrue(project.move_item(item, target)["readbackConfirmed"])
        project.moveItem("clip", targetBin="dst", timeoutMs=6000)
        self.assertTrue(project.remove_item(item)["readbackConfirmed"])
        project.removeItem("clip", timeoutMs=7000)
        for call in client.calls[:2]:
            self.assertEqual(call[:4], ("premiere", "projectItem", "move", ["clip", "dst", scope]))
            self.assertTrue(call[-1]["modal"])
        for call in client.calls[2:]:
            self.assertEqual(call[:4], ("premiere", "projectItem", "remove", ["clip", scope]))
        self.assertEqual(client.calls[1][-1]["timeoutMs"], 6000)
        self.assertEqual(client.calls[3][-1]["timeoutMs"], 7000)
        other = ProjectItemProxy(Premiere(client=client), {"id": "clip"})
        for bad in [None, True, "", ["clip"], other, ProjectItemProxy(session, {"name": "Take"})]:
            with self.assertRaises(ValueError):
                project.remove_item(bad)
            with self.assertRaises(ValueError):
                project.move_item(item, bad)
        client.methods = []
        with self.assertRaises(CapabilityError):
            project.move_item(item, target)
        with self.assertRaises(CapabilityError):
            project.remove_item(item)
        self.assertEqual(len(client.calls), 4)

    def test_premiere_batch_clip_edits_facade(self) -> None:
        from adobe.premiere import Premiere
        from adobe.premiere.session import ClipProxy, SequenceProxy

        class BatchClient(CapturingClient):
            def call(self, host, namespace, method, args=None, options=None, target=None):
                if (host, namespace, method) == ("premiere", "clip", "edit"):
                    self.calls.append(
                        {
                            "host": host,
                            "namespace": namespace,
                            "method": method,
                            "args": list(args or []),
                            "options": options or {},
                        }
                    )
                    return {
                        "committed": True,
                        "editCommitted": True,
                        "operations": len(args[1]),
                        "actionCount": 4,
                        "project": {"guid": "proj-1"},
                        "sequence": {"id": "seq-1"},
                    }
                return super().call(host, namespace, method, args=args, options=options, target=target)

        client = BatchClient()
        premiere = Premiere(client=client)
        sequence = SequenceProxy(premiere, {"id": "seq-1", "name": "Main"})
        target_seq = SequenceProxy(premiere, {"id": "seq-2", "name": "Alt"})
        clip_a = ClipProxy(
            {
                "id": "clip-v",
                "idSource": "native",
                "projectItemId": "media-v",
                "sequenceId": "seq-1",
                "mediaType": "video",
                "track": 0,
                "index": 0,
                "start": 0,
                "end": 10,
                "inPoint": 0,
                "outPoint": 10,
                "duration": 10,
            }
        )
        clip_b = ClipProxy(
            {
                "id": "clip-a",
                "idSource": "native",
                "projectItemId": "media-a",
                "sequenceId": "seq-1",
                "mediaType": "audio",
                "track": 0,
                "index": 0,
                "start": 0,
                "end": 10,
                "inPoint": 0,
                "outPoint": 10,
                "duration": 10,
            }
        )
        original_ops = [
            {"op": "move", "clip": clip_a, "offset": 2},
            {"op": "clone", "clip": clip_a, "targetSequence": target_seq, "timeOffset": 1},
            {"op": "remove", "clips": [clip_a, clip_b], "ripple": True},
        ]
        result = sequence.edit_clips(
            original_ops,
            expected_project_guid="proj-1",
            expected_project_path="C:/work/demo.prproj",
            command_name="Batch edit",
            timeout_ms=5000,
        )
        self.assertTrue(result["committed"])
        self.assertTrue(result["editCommitted"])
        self.assertEqual(result["operations"], 3)
        call = client.calls[-1]
        self.assertEqual((call["namespace"], call["method"]), ("clip", "edit"))
        self.assertEqual(call["args"][0], "seq-1")
        sent_ops = call["args"][1]
        self.assertEqual(sent_ops[0]["clip"]["id"], "clip-v")
        self.assertEqual(sent_ops[0]["clip"]["projectItemId"], "media-v")
        self.assertEqual(sent_ops[1]["targetSequence"], "seq-2")
        self.assertEqual([item["id"] for item in sent_ops[2]["clips"]], ["clip-v", "clip-a"])
        # Caller input must not be mutated.
        self.assertIs(original_ops[0]["clip"], clip_a)
        self.assertIs(original_ops[1]["targetSequence"], target_seq)
        self.assertIs(original_ops[2]["clips"][0], clip_a)
        self.assertEqual(
            call["args"][2],
            {"expectedProjectGuid": "proj-1", "expectedProjectPath": "C:/work/demo.prproj"},
        )
        self.assertEqual(call["options"]["commandName"], "Batch edit")
        self.assertEqual(call["options"]["timeoutMs"], 5000)

        sequence.editClips(
            [{"op": "trim", "clip": clip_a, "inPoint": 1}],
            expectedProjectGuid="proj-1",
            commandName="Camel batch",
        )
        camel_call = client.calls[-1]
        self.assertEqual((camel_call["namespace"], camel_call["method"]), ("clip", "edit"))
        self.assertEqual(camel_call["args"][2], {"expectedProjectGuid": "proj-1"})
        self.assertEqual(camel_call["options"]["commandName"], "Camel batch")

        sequence.edit_clips([{"op": "moveToTrack", "clip": clip_a, "toTrack": 1}])
        cross_track_call = client.calls[-1]
        self.assertEqual(cross_track_call["args"][1][0]["clip"]["id"], "clip-v")
        self.assertEqual(cross_track_call["args"][1][0]["toTrack"], 1)

        with self.assertRaises(ValueError):
            sequence.edit_clips([])
        with self.assertRaises(ValueError):
            sequence.edit_clips([{"op": "move", "clip": "clip-v", "offset": 1}] * 501)
        with self.assertRaises(ValueError):
            sequence.edit_clips(["not-a-dict"])  # type: ignore[list-item]

        from pathlib import Path
        from adobe.premiere._facade_contract import FACADE_CONTRACT
        from generators.ir_to_python import load_ir

        ir_path = Path(__file__).resolve().parents[2] / "generators" / "ir" / "premiere-mvp.json"
        host_ir = load_ir(ir_path)
        edit_method = host_ir.method("clip", "edit")
        self.assertIsNotNone(edit_method)
        assert edit_method is not None
        self.assertTrue(edit_method.mutates_state)
        self.assertTrue(edit_method.requires_modal_when_mutating)
        seq_methods = FACADE_CONTRACT["classes"]["SequenceProxy"]["methods"]
        for alias in ("editClips", "edit_clips"):
            entry = seq_methods[alias]
            self.assertEqual(entry["source"], "clip.edit")
            self.assertIs(entry["mutatesState"], True)
            self.assertIs(entry["requiresModalWhenMutating"], True)

    def test_ae_project_edits_dirty_save_and_aliases(self):
        class ProjectClient(CapturingClient):
            methods = ["getActive", "save", "editItems"]
            save_payload = {"path": "C:/saved.aep", "dirty": False, "saveVerified": True}
            project_path = "C:/demo.aep"

            def capabilities(self):
                return [{"target": "default", "capabilities": {
                    "host": "after-effects", "namespaces": ["project"],
                    "methods": {"project": self.methods},
                }}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append({"host": host, "namespace": namespace, "method": method,
                                   "args": list(args or []), "options": options or {}})
                if method == "getActive":
                    return {"path": self.project_path, "dirty": True}
                if method == "save":
                    return self.save_payload
                if method == "editItems":
                    return {"results": [{"id": 42}], "undoGroupClosed": True}
                raise AssertionError(method)

        client = ProjectClient()
        ae = AfterEffects(client=client)
        project = ae.project
        self.assertIs(project.dirty, True)
        self.assertIsNone(project.save_verified)
        saved = project.save("C:/saved.aep")
        self.assertIs(saved.dirty, False)
        self.assertIs(saved.save_verified, True)
        self.assertIs(saved.saveVerified, True)
        client.save_payload = {}
        # A silent/old bridge cannot reuse a previous save's confirmation.
        unconfirmed = saved.save()
        self.assertIsNone(unconfirmed.save_verified)
        self.assertIsNone(unconfirmed.dirty)
        client.save_payload = {"path": "C:/demo.aep", "saveVerified": False}
        self.assertIs(project.save().save_verified, False)
        edits = [{"operation": "rename", "itemId": 42, "name": "Plate"}]
        result = project.edit_items(edits, undo_name="Batch", timeout_ms=1200)
        self.assertTrue(result["undoGroupClosed"])
        first = client.calls[-1]
        self.assertEqual(first["method"], "editItems")
        self.assertEqual(first["args"], [{"expectedProjectPath": "C:/demo.aep", "undoName": "Batch",
                                         "edits": edits}])
        self.assertEqual(first["options"], {"modal": True, "commandName": "Batch", "timeoutMs": 1200})
        project.editItems(edits, undoName="Batch", timeoutMs=1200)
        self.assertEqual(client.calls[-1], first)

        for snake, camel, expected in (
            (lambda: project.rename_item(42, "Plate"), lambda: project.renameItem(42, "Plate"),
             {"operation": "rename", "itemId": 42, "name": "Plate"}),
            (lambda: project.move_item(42, None), lambda: project.moveItem(42, None),
             {"operation": "move", "itemId": 42, "parentFolderId": None}),
            (lambda: project.remove_item(42), lambda: project.removeItem(42),
             {"operation": "remove", "itemId": 42}),
            (lambda: project.replace_footage(42, "C:/seq.exr", sequence=True, force_alphabetical=True),
             lambda: project.replaceFootage(42, "C:/seq.exr", sequence=True, forceAlphabetical=True),
             {"operation": "replaceFootage", "itemId": 42, "path": "C:/seq.exr",
              "sequence": True, "forceAlphabetical": True}),
            (lambda: project.replace_layer_source(1, 17, 42, fix_expressions=False),
             lambda: project.replaceLayerSource(1, 17, 42, fixExpressions=False),
             {"operation": "replaceSource", "compositionId": 1, "layerId": 17, "sourceItemId": 42,
              "fixExpressions": False}),
        ):
            snake()
            previous = client.calls[-1]
            self.assertEqual(previous["args"][0]["edits"], [expected])
            camel()
            self.assertEqual(client.calls[-1], previous)

        client.methods = ["getActive", "save"]
        before = len(client.calls)
        with self.assertRaises(CapabilityError):
            project.remove_item(42)
        self.assertEqual(len(client.calls), before)
        client.project_path = None
        untitled = ae.project
        before = len(client.calls)
        with self.assertRaises(ValueError):
            untitled.rename_item(42, "Not saved")
        self.assertEqual(len(client.calls), before)

    def test_after_effects_a3_composition_operations(self):
        class A3Client(CapturingClient):
            methods = ["duplicate", "updateSettings", "precompose"]
            response = None
            override = False
            renderer_rejection = False
            path = "C:/test.aep"

            def capabilities(self):
                return [{"target": "default", "capabilities": {"host": "after-effects",
                    "namespaces": ["project", "comp"],
                    "methods": {"project": ["getActive", "getCompositions", "createFolder"], "comp": self.methods}}}]

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append({"namespace": namespace, "method": method, "args": list(args or []),
                                   "options": options or {}})
                if method == "getActive":
                    return {"path": self.path}
                if method == "getCompositions":
                    return [{"id": 23, "name": "Parent", "itemType": "composition", "numLayers": 2}]
                if self.renderer_rejection and method == "updateSettings":
                    raise HostScriptError("Invalid After Effects setting combination: changing renderer requires a separate updateSettings call from other setting changes")
                if self.override:
                    return self.response
                if method == "createFolder":
                    return {"id": 40, "itemType": "folder", "name": args[0]["name"],
                            "parentFolderId": args[0].get("parentFolderId", 100), "undoGroupClosed": True}
                if method == "duplicate":
                    return {"id": 42, "itemType": "composition", "name": args[1]["newName"], "undoGroupClosed": True}
                if method == "updateSettings":
                    return {"id": 23, "itemType": "composition", "undoGroupClosed": True, **args[1]}
                if method == "precompose":
                    return {"composition": {"id": 50, "itemType": "composition", "name": args[2], "numLayers": len(args[1])},
                        "parentCompositionId": 23, "parentLayer": {"id": 51, "compId": 23, "sourceId": 50},
                        "undoGroupClosed": True}
                raise AssertionError(method)

        client = A3Client()
        project = AfterEffects(client=client).project
        comp = project.compositions[0]
        self.assertEqual(project.create_folder("Assets", parent_folder_id=21).id, 40)
        call = client.calls[-1]
        self.assertEqual(call["args"], [{"expectedProjectPath": client.path, "undoName": "Create folder",
                                         "name": "Assets", "parentFolderId": 21}])
        project.createFolder("Assets", parentFolderId=21)
        self.assertEqual(client.calls[-1], call)
        self.assertEqual(comp.duplicate(expected_project_path=client.path, new_name="Duplicate").id, 42)
        self.assertEqual(client.calls[-1]["namespace"], "comp")
        self.assertEqual(comp.update_settings({"frame_rate": 24, "pixel_aspect": 1, "motion_blur": True},
                        expected_project_path=client.path).frame_rate, 24)
        call = client.calls[-1]
        self.assertEqual(call["args"][1], {"frameRate": 24, "pixelAspect": 1, "motionBlur": True})
        updated = comp.updateSettings({"frameRate": 24, "pixelAspect": 1, "motionBlur": True},
                                      expectedProjectPath=client.path)
        self.assertEqual(client.calls[-1], call)
        self.assertEqual(updated.pixelAspect, 1)
        self.assertIs(updated.motionBlur, True)
        # Host-side current-state preflight is authoritative. Preserve the typed
        # rejection and never auto-retry/split a public RPC; the caller chooses.
        client.renderer_rejection = True
        before = len(client.calls)
        with self.assertRaisesRegex(HostScriptError, "renderer.*separate"):
            comp.update_settings({"renderer": "advanced3d", "width": 1280}, expected_project_path=client.path)
        self.assertEqual(len(client.calls), before + 1)
        self.assertEqual(client.calls[-1]["args"][1], {"renderer": "advanced3d", "width": 1280})
        client.renderer_rejection = False
        client.override = True
        for available, native, requested, succeeds in (
            (["ADBE Advanced 3d", "ADBE Calder", "ADBE Ernst"], "ADBE Advanced 3d", "classic3d", True),
            (["ADBE Classic 3d", "ADBE Advanced 3d", "ADBE Cinema 4d"], "ADBE Advanced 3d", "advanced3d", True),
            (["ADBE Advanced 3d", "ADBE Calder", "ADBE Ernst"], "ADBE Advanced 3d", "advanced3d", False),
            (["ADBE Advanced 3d"], "ADBE Advanced 3d", "classic3d", False),
            (None, "ADBE Advanced 3d", "classic3d", False),
        ):
            client.response = {"id": 23, "itemType": "composition", "undoGroupClosed": True,
                               "renderer": native, "renderers": available}
            if succeeds:
                receipt = comp.update_settings({"renderer": requested}, expected_project_path=client.path)
                self.assertEqual(receipt.renderer, native)
                self.assertEqual(receipt.renderers, available)
            else:
                with self.assertRaisesRegex(RuntimeError, "unconfirmed"):
                    comp.update_settings({"renderer": requested}, expected_project_path=client.path)
        client.override = False
        result = comp.precompose([301, 302], "Nested", expected_project_path=client.path)
        self.assertEqual(result["parentLayer"]["sourceId"], result["composition"]["id"])
        self.assertEqual(client.calls[-1]["args"], [23, [301, 302], "Nested",
                         {"expectedProjectPath": client.path, "undoName": "Precompose layers", "moveAllAttributes": True}])
        before = len(client.calls)
        for bad in ({"frame_rate": 24, "frameRate": 30}, {"duration": float("nan")},
                    {"width": True}, {"frameRate": 100}, {"bgColor": [0,1]}, {"unknown": True}, {}):
            with self.assertRaises(ValueError):
                comp.update_settings(bad, expected_project_path=client.path)
        for bad_ids in ([301, "301"], [True], ["layer"], [0], []):
            with self.assertRaises(ValueError):
                comp.precompose(bad_ids, "Nested", expected_project_path=client.path)
        with self.assertRaises(ValueError):
            comp.duplicate(expected_project_path="", new_name="Test")
        self.assertEqual(len(client.calls), before)
        client.methods = []
        with self.assertRaises(CapabilityError):
            comp.duplicate(expected_project_path=client.path, new_name="Test")
        self.assertEqual(len(client.calls), before)
        client.methods = ["duplicate", "updateSettings", "precompose"]
        client.override = True
        for bad in (None, {}, {"id": 23, "itemType": "composition", "undoGroupClosed": True},
                    {"id": 42, "itemType": "composition", "undoGroupClosed": False}):
            client.response = bad
            with self.assertRaisesRegex(RuntimeError, "unconfirmed"):
                comp.duplicate(expected_project_path=client.path, new_name="Test")
        client.response = {"composition": {"id": 50, "itemType": "composition", "name": "Nested", "numLayers": 1},
                           "parentCompositionId": 23, "parentLayer": {"id": 51, "compId": 23, "sourceId": 99},
                           "undoGroupClosed": True}
        with self.assertRaisesRegex(RuntimeError, "unconfirmed"):
            comp.precompose([301], "Nested", expected_project_path=client.path)

    def test_legacy_cep_facades(self):
        ae_client = CapturingClient()
        ae = AfterEffects(client=ae_client)
        self.assertEqual(ae.version, "24.4")
        self.assertEqual(ae.activeProject.itemCount, 3)
        self.assertEqual(ae.project.path, "C:/cut")
        self.assertEqual(ae.active_project.name, "cut")
        self.assertEqual(ae.project.name, "cut")
        self.assertEqual(ae.project.save("C:/out/cut.aep").path, "C:/out/cut.aep")
        self.assertEqual(ae.open_project("C:/templates/intro.aep").path, "C:/templates/intro.aep")
        imported = ae.project.import_file("C:/assets/plate.mov")
        self.assertEqual(imported.file_path, "C:/assets/plate.mov")
        created_comp = ae.project.create_composition("DCC Intro", duration=5)
        self.assertEqual(created_comp.name, "DCC Intro")
        created_layer = created_comp.add_text_layer("DCC MCP")
        self.assertEqual(created_layer.name, "Title")
        created_comp.add_solid_layer([0.0, 0.1, 0.2])
        footage_layer = created_comp.add_footage_layer(imported)
        created_layer.set_transform(position=[960, 540], opacity=100)
        created_layer.set_keyframes("scale", [{"time": 0, "value": [0, 0]}, {"time": 1, "value": [100, 100]}])
        self.assertEqual(created_layer.get_keyframes("scale")[0]["outInterpolation"], "HOLD")
        self.assertEqual(created_layer.getKeyframes("scale")[0]["inInterpolation"], "LINEAR")
        self.assertEqual(ae_client.calls[-3]["method"], "setKeyframes")

        class OldBridgeClient(CapturingClient):
            ae_methods = ["getKeyframes", "setKeyframes", "setKeyframesWithOptions"]

            def capabilities(self):
                return [{"target": "default", "capabilities": {"host": "after-effects", "namespaces": ["layer"], "methods": {"layer": self.ae_methods}}}]

        old_client = OldBridgeClient()
        old_client.ae_methods = ["setKeyframes"]
        old_layer = LayerProxy(AfterEffects(client=old_client), {"id": 11, "compId": 1})
        old_layer.set_keyframes("opacity", [{"time": 0, "value": 0}, {"time": 1, "value": 100}])
        self.assertEqual(old_client.calls[-1]["method"], "setKeyframes")
        with self.assertRaises(CapabilityError):
            old_layer.set_keyframes("opacity", [{"time": 0, "value": 0, "outInterpolation": "HOLD"}, {"time": 1, "value": 100}])
        old_client.ae_methods.append("getKeyframes")
        with self.assertRaises(CapabilityError):
            old_layer.set_keyframes("opacity", [{"time": 0, "outInterpolation": "HOLD"}])
        self.assertEqual(len(old_client.calls), 1)
        old_layer.set_keyframes("opacity", [{"time": 0, "value": 50, "index": 1, "inEase": None}])
        self.assertEqual(old_client.calls[-1]["method"], "setKeyframes")
        for field in ("interpolation", "in_interpolation", "out_interpolation", "in_ease", "out_ease"):
            option = {"speed": 0, "influence": 60} if field.endswith("ease") else "HOLD"
            with self.subTest(field=field), self.assertRaises(CapabilityError):
                old_layer.set_keyframes("opacity", [{"time": 0, "value": 0}, {"time": 1, "value": 50, field: option}])
        old_layer.set_keyframes("opacity", [{"time": 0, "value": 50, "index": 1}])
        self.assertEqual(old_client.calls[-1]["method"], "setKeyframes")
        self.assertEqual(len(old_client.calls), 3)
        new_client = OldBridgeClient()
        new_layer = LayerProxy(AfterEffects(client=new_client), {"id": 11, "compId": 1})
        new_layer.set_keyframes("opacity", [{"time": 0, "value": 0, "outInterpolation": "HOLD"}, {"time": 1, "value": 100}])
        self.assertEqual(new_client.calls[-1]["method"], "setKeyframesWithOptions")
        self.assertEqual(new_client.calls[-1]["args"][2]["keyframes"][0]["outInterpolation"], "HOLD")
        footage_layer.move_to_end()
        footage_layer.moveToBeginning()
        footage_layer.move_before(created_layer)
        footage_layer.moveAfter(created_layer)
        with self.assertRaises(ValueError):
            footage_layer.move_after(LayerProxy(ae, {"id": 99, "compId": 2}))
        # B1 layer primitives, property updates and structure operations.
        controller = created_comp.add_null_layer(name="Controller", duration=5)
        self.assertEqual(ae_client.calls[-1]["method"], "createNull")
        self.assertEqual(ae_client.calls[-1]["args"], [1, {"name": "Controller", "duration": 5}])
        self.assertEqual(controller.name, "Controller")
        self.assertTrue(controller.null_layer)
        self.assertTrue(controller.nullLayer)
        self.assertFalse(controller.three_d_layer)
        self.assertFalse(controller.threeDLayer)
        self.assertIsNone(controller.parent_id)
        self.assertIsNone(controller.parentId)
        self.assertIsNone(controller.parent_name)
        self.assertIsNone(controller.parentName)
        controller_default = created_comp.addNullLayer()
        self.assertEqual(ae_client.calls[-1]["method"], "createNull")
        self.assertEqual(ae_client.calls[-1]["args"], [1, {"name": None, "duration": None}])
        self.assertEqual(controller_default.name, "Null 1")
        camera = created_comp.add_camera_layer(name="Rig", center_point=[960, 540])
        self.assertEqual(ae_client.calls[-1]["method"], "createCamera")
        self.assertEqual(ae_client.calls[-1]["args"], [1, {"name": "Rig", "centerPoint": [960, 540]}])
        self.assertEqual(camera.type_name, "CameraLayer")
        self.assertEqual(camera.layer_type, "camera")
        self.assertTrue(camera.threeDLayer)
        camera_default = created_comp.addCameraLayer()
        self.assertEqual(ae_client.calls[-1]["method"], "createCamera")
        self.assertEqual(ae_client.calls[-1]["args"], [1, {"name": None, "centerPoint": None}])
        self.assertEqual(camera_default.name, "Camera")
        light = created_comp.add_light_layer(name="Key", center_point=[10, 20])
        self.assertEqual(ae_client.calls[-1]["method"], "createLight")
        self.assertEqual(ae_client.calls[-1]["args"], [1, {"name": "Key", "centerPoint": [10, 20]}])
        self.assertEqual(light.type_name, "LightLayer")
        self.assertEqual(light.layer_type, "light")
        self.assertTrue(light.three_d_layer)
        light_default = created_comp.addLightLayer()
        self.assertEqual(ae_client.calls[-1]["method"], "createLight")
        self.assertEqual(ae_client.calls[-1]["args"], [1, {"name": None, "centerPoint": None}])
        self.assertEqual(light_default.name, "Light")
        shape = created_comp.add_shape_layer(name="FX Shape")
        self.assertEqual(ae_client.calls[-1]["method"], "createShape")
        self.assertEqual(ae_client.calls[-1]["args"], [1, {"name": "FX Shape"}])
        self.assertEqual(shape.type_name, "ShapeLayer")
        self.assertEqual(shape.layer_type, "shapelayer")
        self.assertFalse(shape.three_d_layer)
        shape_default = created_comp.addShapeLayer()
        self.assertEqual(ae_client.calls[-1]["method"], "createShape")
        self.assertEqual(ae_client.calls[-1]["args"], [1, {"name": None}])
        self.assertEqual(shape_default.name, "Shape Layer 1")
        self.assertEqual(shape_default.typeName, "ShapeLayer")

        updated = controller.update_layer(
            three_d_layer=True,
            parent=created_layer,
            in_point=0.5,
            out_point=4.0,
            start_time=0.25,
            enabled=False,
            locked=True,
        )
        self.assertEqual(ae_client.calls[-1]["method"], "updateLayer")
        self.assertEqual(ae_client.calls[-1]["args"][:2], [1, 21])
        self.assertEqual(
            ae_client.calls[-1]["args"][2],
            {
                "threeDLayer": True,
                "parent": 11,
                "inPoint": 0.5,
                "outPoint": 4.0,
                "startTime": 0.25,
                "enabled": False,
                "locked": True,
            },
        )
        self.assertTrue(updated.three_d_layer)
        self.assertTrue(updated.threeDLayer)
        self.assertEqual(updated.parent_id, 11)
        self.assertEqual(updated.parentId, 11)
        self.assertEqual(updated.parent_name, "Title")
        self.assertEqual(updated.parentName, "Title")
        self.assertEqual(updated.in_point, 0.5)
        self.assertEqual(updated.out_point, 4.0)
        self.assertEqual(updated.start_time, 0.25)
        self.assertFalse(updated.enabled)
        self.assertTrue(updated.locked)
        unbound = controller.update_layer(parent=None)
        self.assertEqual(ae_client.calls[-1]["args"][2], {"parent": None})
        self.assertIsNone(unbound.parent_id)
        self.assertIsNone(unbound.parent_name)
        camel_updated = controller.updateLayer(
            threeDLayer=False,
            inPoint=1,
            outPoint=2.5,
            startTime=0.5,
            enabled=True,
            locked=False,
        )
        self.assertEqual(
            ae_client.calls[-1]["args"][2],
            {
                "threeDLayer": False,
                "inPoint": 1,
                "outPoint": 2.5,
                "startTime": 0.5,
                "enabled": True,
                "locked": False,
            },
        )
        self.assertFalse(camel_updated.threeDLayer)
        self.assertEqual(camel_updated.inPoint, 1)
        self.assertEqual(camel_updated.outPoint, 2.5)
        self.assertEqual(camel_updated.startTime, 0.5)
        self.assertTrue(camel_updated.enabled)
        self.assertFalse(camel_updated.locked)
        calls_before_invalid_updates = len(ae_client.calls)
        invalid_updates = (
            ({"three_d_layer": "yes"}, TypeError),
            ({"enabled": 1}, TypeError),
            ({"locked": 0}, TypeError),
            ({"in_point": float("nan")}, ValueError),
            ({"out_point": float("inf")}, ValueError),
            ({"start_time": 20000}, ValueError),
            ({"in_point": True}, ValueError),
            ({"parent": "Title"}, TypeError),
            ({"parent": LayerProxy(ae, {"id": 99, "compId": 2})}, ValueError),
        )
        for kwargs, error in invalid_updates:
            with self.subTest(kwargs=kwargs), self.assertRaises(error):
                controller.update_layer(**kwargs)
        with self.assertRaises(TypeError):
            controller.update_layer(id=21)
        self.assertEqual(len(ae_client.calls), calls_before_invalid_updates)
        other_client = CapturingClient()
        other_ae = AfterEffects(client=other_client)
        cross_session_parent = LayerProxy(other_ae, {"id": 21, "compId": 1})
        with self.assertRaises(ValueError) as cross_session_error:
            controller.update_layer(parent=cross_session_parent)
        self.assertIn("same session", str(cross_session_error.exception))
        self.assertEqual(len(ae_client.calls), calls_before_invalid_updates)
        self.assertEqual(other_client.calls, [])
        copied = controller.duplicate()
        self.assertEqual(ae_client.calls[-1]["method"], "duplicate")
        self.assertEqual(ae_client.calls[-1]["args"], [1, 21])
        self.assertEqual(copied.id, 41)
        self.assertEqual(copied.name, "Title 2")
        self.assertTrue(controller.remove())
        self.assertEqual(ae_client.calls[-1]["method"], "remove")
        self.assertEqual(ae_client.calls[-1]["args"], [1, 21])
        calls_before_stable_id_checks = len(ae_client.calls)
        collision_proxy = LayerProxy(ae, {"id": None, "index": 21, "name": "21", "compId": 1})
        for operation in ("remove", "duplicate"):
            with self.subTest(operation=operation), self.assertRaises(ValueError):
                getattr(collision_proxy, operation)()
        with self.subTest(operation="update_layer"), self.assertRaises(ValueError):
            collision_proxy.update_layer(enabled=False)
        with self.subTest(operation="updateLayer"), self.assertRaises(ValueError):
            collision_proxy.updateLayer(enabled=False)
        invalid_layer_ids = (None, True, False, 0, -1, 1.5, "", "   ", [], {})
        for bad_id in invalid_layer_ids:
            bad_proxy = LayerProxy(ae, {"id": bad_id, "index": 21, "name": "21", "compId": 1})
            for operation in ("remove", "duplicate"):
                with self.subTest(operation=operation, bad_id=bad_id), self.assertRaises(ValueError):
                    getattr(bad_proxy, operation)()
            with self.subTest(operation="update_layer", bad_id=bad_id), self.assertRaises(ValueError):
                bad_proxy.update_layer(enabled=False)
            with self.subTest(operation="updateLayer", bad_id=bad_id), self.assertRaises(ValueError):
                bad_proxy.updateLayer(enabled=False)
        stable_target = LayerProxy(ae, {"id": 21, "index": 15, "name": "21", "compId": 1})
        stable_parent = LayerProxy(ae, {"id": 11, "index": 99, "name": "Other", "compId": 1})
        bad_parent_ids = (None, True, False, 0, -1, 1.5, "", "   ", [], {})
        for bad_parent_id in bad_parent_ids:
            bad_parent = LayerProxy(ae, {"id": bad_parent_id, "index": 21, "name": "21", "compId": 1})
            with self.subTest(bad_parent_id=bad_parent_id), self.assertRaises(ValueError):
                stable_target.update_layer(parent=bad_parent)
        self.assertEqual(len(ae_client.calls), calls_before_stable_id_checks)
        self.assertEqual(stable_target.duplicate().id, 41)
        self.assertEqual(ae_client.calls[-1]["method"], "duplicate")
        self.assertEqual(ae_client.calls[-1]["args"], [1, 21])
        self.assertTrue(stable_target.remove())
        self.assertEqual(ae_client.calls[-1]["method"], "remove")
        self.assertEqual(ae_client.calls[-1]["args"], [1, 21])
        valid_updated = stable_target.update_layer(parent=stable_parent, enabled=False)
        self.assertEqual(ae_client.calls[-1]["method"], "updateLayer")
        self.assertEqual(ae_client.calls[-1]["args"][:2], [1, 21])
        self.assertEqual(ae_client.calls[-1]["args"][2], {"parent": 11, "enabled": False})
        self.assertEqual(valid_updated.parent_id, 11)
        valid_camel = stable_target.updateLayer(parent=stable_parent)
        self.assertEqual(ae_client.calls[-1]["args"][2], {"parent": 11})
        self.assertEqual(valid_camel.parent_id, 11)
        unbound_valid = stable_target.update_layer(parent=None)
        self.assertEqual(ae_client.calls[-1]["args"][2], {"parent": None})
        self.assertIsNone(unbound_valid.parent_id)
        string_id_proxy = LayerProxy(ae, {"id": "layer-21", "index": 21, "name": "21", "compId": 1})
        self.assertTrue(string_id_proxy.remove())
        self.assertEqual(ae_client.calls[-1]["args"], [1, "layer-21"])
        legacy_proxy = LayerProxy(ae, {"index": 12, "name": "Plate", "compId": 1})
        legacy_proxy.move_to_end()
        self.assertEqual(ae_client.calls[-1]["method"], "moveToEnd")
        self.assertEqual(ae_client.calls[-1]["args"], [1, 12])
        legacy_proxy.set_transform(position=[1, 2])
        self.assertEqual(ae_client.calls[-1]["args"][:2], [1, 12])
        self.assertEqual(ae.app.activeProject.item_count, 3)
        self.assertEqual(ae.app.activeItem.name, "Main Comp")
        self.assertEqual(ae.app.selectedItems[0].name, "Main Comp")
        self.assertEqual(ae.active_item.name, "Main Comp")
        self.assertEqual(ae.activeItem.typeName, "Composition")
        self.assertEqual(ae.selected_items[0].id, 1)
        self.assertEqual(ae.selectedItems[0].name, "Main Comp")
        self.assertEqual(ae.project.activeItem.name, "Main Comp")
        self.assertEqual(ae.project.selectedItems[0].name, "Main Comp")
        self.assertEqual(ae.project.items[1].parentFolderName, "Plates")
        item = ae.project.items[1]
        self.assertEqual(item.id, 2)
        self.assertEqual(item.index, 2)
        self.assertEqual(item.name, "plate.mov")
        self.assertEqual(item.type_name, "Footage")
        self.assertEqual(item.typeName, "Footage")
        self.assertEqual(item.item_type, "footage")
        self.assertEqual(item.itemType, "footage")
        self.assertEqual(item.parent_folder_id, 3)
        self.assertEqual(item.parentFolderId, 3)
        self.assertEqual(item.parent_folder_name, "Plates")
        self.assertFalse(item.selected)
        self.assertIsNone(item.is_active)
        self.assertIsNone(item.isActive)
        self.assertEqual(item.width, 1920)
        self.assertEqual(item.height, 1080)
        self.assertEqual(item.duration, 12.5)
        self.assertEqual(item.frame_rate, 24)
        self.assertEqual(item.frameRate, 24)
        self.assertTrue(item.has_video)
        self.assertTrue(item.hasVideo)
        self.assertFalse(item.has_audio)
        self.assertFalse(item.hasAudio)
        self.assertEqual(item.file_path, "C:/plates/plate.mov")
        self.assertEqual(item.filePath, "C:/plates/plate.mov")
        self.assertFalse(item.missing_footage)
        self.assertFalse(item.missingFootage)
        self.assertEqual(item.typename, "FootageItem")
        comp = ae.project.compositions[0]
        self.assertEqual(ae.project.compositions[0].width, 1920)
        self.assertEqual(ae.project.compositions[0].numLayers, 3)
        self.assertEqual(comp.id, 1)
        self.assertEqual(comp.index, 1)
        self.assertEqual(comp.name, "Main Comp")
        self.assertEqual(comp.type_name, "Composition")
        self.assertEqual(comp.typeName, "Composition")
        self.assertEqual(comp.item_type, "composition")
        self.assertEqual(comp.itemType, "composition")
        self.assertIsNone(comp.parent_folder_id)
        self.assertIsNone(comp.parentFolderId)
        self.assertIsNone(comp.parent_folder_name)
        self.assertIsNone(comp.parentFolderName)
        self.assertTrue(comp.selected)
        self.assertTrue(comp.is_active)
        self.assertTrue(comp.isActive)
        self.assertEqual(comp.height, 1080)
        self.assertEqual(comp.duration, 12.5)
        self.assertEqual(comp.frame_rate, 24)
        self.assertEqual(comp.frameRate, 24)
        self.assertEqual(comp.num_layers, 3)
        self.assertEqual(comp.numLayers, 3)
        self.assertEqual(comp.work_area_start, 0)
        self.assertEqual(comp.workAreaStart, 0)
        self.assertEqual(comp.work_area_duration, 10)
        self.assertEqual(comp.workAreaDuration, 10)
        self.assertEqual(comp.typename, "CompItem")
        footage = ae.project.footage_items[0]
        self.assertEqual(footage.filePath, "C:/plates/plate.mov")
        self.assertEqual(ae.project.footageItems[0].filePath, "C:/plates/plate.mov")
        self.assertFalse(ae.project.footageItems[0].hasAudio)
        self.assertEqual(footage.id, 2)
        self.assertEqual(footage.index, 2)
        self.assertEqual(footage.name, "plate.mov")
        self.assertEqual(footage.type_name, "Footage")
        self.assertEqual(footage.typeName, "Footage")
        self.assertEqual(footage.item_type, "footage")
        self.assertEqual(footage.itemType, "footage")
        self.assertEqual(footage.parent_folder_id, 3)
        self.assertEqual(footage.parentFolderId, 3)
        self.assertEqual(footage.parent_folder_name, "Plates")
        self.assertEqual(footage.parentFolderName, "Plates")
        self.assertIsNone(footage.isActive)
        self.assertEqual(footage.width, 1920)
        self.assertEqual(footage.height, 1080)
        self.assertEqual(footage.duration, 12.5)
        self.assertEqual(footage.frame_rate, 24)
        self.assertEqual(footage.frameRate, 24)
        self.assertTrue(footage.has_video)
        self.assertTrue(footage.hasVideo)
        self.assertFalse(footage.has_audio)
        self.assertEqual(footage.file_path, "C:/plates/plate.mov")
        self.assertFalse(footage.missing_footage)
        self.assertFalse(footage.missingFootage)
        self.assertEqual(footage.typename, "FootageItem")
        folder = ae.project.folders[0]
        self.assertEqual(folder.itemCount, 1)
        self.assertEqual(folder.id, 3)
        self.assertEqual(folder.index, 3)
        self.assertEqual(folder.name, "Plates")
        self.assertEqual(folder.type_name, "Folder")
        self.assertEqual(folder.typeName, "Folder")
        self.assertEqual(folder.item_type, "folder")
        self.assertEqual(folder.itemType, "folder")
        self.assertIsNone(folder.parent_folder_id)
        self.assertIsNone(folder.parentFolderId)
        self.assertIsNone(folder.parent_folder_name)
        self.assertIsNone(folder.parentFolderName)
        self.assertIsNone(folder.selected)
        self.assertIsNone(folder.is_active)
        self.assertIsNone(folder.isActive)
        self.assertEqual(folder.item_count, 1)
        self.assertEqual(folder.typename, "FolderItem")
        self.assertEqual(ae.project.get_item_by_id(1).typename, "CompItem")
        self.assertEqual(ae.project.getItemById(1).name, "Main Comp")
        self.assertEqual(ae.project.get_items_by_name("Main Comp")[0].id, 1)
        self.assertEqual(ae.project.getItemsByName("Main Comp")[0].typeName, "Composition")
        self.assertEqual(comp.layers[0].name, "Title")
        self.assertEqual(comp.selected_layers[0].name, "Title")
        self.assertEqual(comp.selectedLayers[0].id, 11)
        self.assertEqual(comp.get_layer_by_id(11).typename, "TextLayer")
        self.assertEqual(comp.getLayerById("Title").layerType, "text")
        layer = comp.layers[0]
        self.assertEqual(layer.id, 11)
        self.assertEqual(layer.index, 1)
        self.assertEqual(layer.type_name, "TextLayer")
        self.assertEqual(layer.typeName, "TextLayer")
        self.assertEqual(layer.layer_type, "text")
        self.assertEqual(layer.comp_id, 1)
        self.assertEqual(layer.compId, 1)
        self.assertIsNone(layer.source_id)
        self.assertIsNone(layer.sourceId)
        self.assertIsNone(layer.source_name)
        self.assertIsNone(layer.sourceName)
        self.assertTrue(layer.selected)
        self.assertTrue(layer.enabled)
        self.assertFalse(layer.solo)
        self.assertFalse(layer.locked)
        self.assertFalse(layer.shy)
        self.assertTrue(layer.is_text)
        self.assertTrue(layer.isText)
        self.assertEqual(layer.start_time, 0)
        self.assertEqual(layer.startTime, 0)
        self.assertEqual(layer.in_point, 0)
        self.assertEqual(layer.inPoint, 0)
        self.assertEqual(layer.out_point, 12.5)
        self.assertEqual(layer.outPoint, 12.5)
        self.assertEqual(layer.stretch, 100)
        self.assertEqual(layer.width, 1920)
        self.assertEqual(layer.height, 1080)
        self.assertTrue(layer.has_video)
        self.assertTrue(layer.hasVideo)
        self.assertFalse(layer.has_audio)
        self.assertFalse(layer.hasAudio)
        self.assertEqual(layer.effects[0].name, "Gaussian Blur")
        self.assertEqual(layer.masks[0].name, "Mask 1")
        self.assertEqual(layer.source_text.text, "Hello")
        self.assertEqual(layer.sourceText.fontSize, 48)
        effect = layer.get_effect("Gaussian Blur")
        self.assertEqual(effect.match_name, "ADBE Gaussian Blur 2")
        self.assertEqual(effect.matchName, "ADBE Gaussian Blur 2")
        self.assertTrue(effect.enabled)
        self.assertTrue(effect.active)
        self.assertFalse(effect.selected)
        self.assertEqual(effect.property_count, 2)
        self.assertEqual(effect.propertyCount, 2)
        self.assertEqual(effect.typename, "EffectPropertyGroup")
        self.assertEqual(layer.getEffect("ADBE Gaussian Blur 2").id, "fx-1")
        mask = layer.masks[0]
        self.assertEqual(mask.id, "mask-1")
        self.assertEqual(mask.index, 1)
        self.assertEqual(mask.mask_mode, "add")
        self.assertEqual(mask.maskMode, "add")
        self.assertFalse(mask.inverted)
        self.assertFalse(mask.locked)
        self.assertTrue(mask.roto_bezier)
        self.assertTrue(mask.rotoBezier)
        self.assertEqual(mask.opacity, 100)
        self.assertEqual(mask.feather, [2, 2])
        self.assertEqual(mask.expansion, 0)
        self.assertEqual(mask.typename, "MaskPropertyGroup")
        source_text = layer.source_text
        self.assertEqual(source_text.text, "Hello")
        self.assertEqual(source_text.font, "ArialMT")
        self.assertEqual(source_text.font_size, 48)
        self.assertEqual(source_text.fontSize, 48)
        self.assertEqual(source_text.fill_color, [1, 1, 1])
        self.assertEqual(source_text.fillColor, [1, 1, 1])
        self.assertEqual(source_text.stroke_color, [0, 0, 0])
        self.assertEqual(source_text.strokeColor, [0, 0, 0])
        self.assertEqual(source_text.tracking, 10)
        self.assertEqual(source_text.justification, "center")
        self.assertEqual(source_text.typename, "TextDocument")
        self.assertEqual(layer.set_source_text("World", fontSize=36, command_name="Set Text").text, "World")
        self.assertEqual(ae_client.calls[-1]["options"]["commandName"], "Set Text")
        self.assertEqual(layer.setSourceText("Again", commandName="Set Text 2").fontSize, 48)
        render_queue = ae.project.render_queue
        self.assertEqual(render_queue.num_items, 1)
        self.assertEqual(render_queue.numItems, 1)
        self.assertTrue(render_queue.can_queue_in_ame)
        self.assertTrue(render_queue.can_queue_in_a_m_e)
        self.assertTrue(render_queue.canQueueInAME)
        self.assertTrue(render_queue.canQueueInAme)
        self.assertFalse(render_queue.queue_notify)
        self.assertFalse(render_queue.queueNotify)
        self.assertFalse(render_queue.rendering)
        self.assertEqual(render_queue.typename, "RenderQueue")
        render_item = render_queue.items[0]
        self.assertEqual(render_item.id, "rq-1")
        self.assertEqual(render_item.index, 1)
        self.assertEqual(render_item.comp_id, 1)
        self.assertEqual(render_item.compId, 1)
        self.assertEqual(render_item.comp_name, "Main Comp")
        self.assertEqual(render_item.compName, "Main Comp")
        self.assertEqual(render_item.status, "QUEUED")
        self.assertTrue(render_item.render)
        self.assertEqual(render_item.skip_frames, 0)
        self.assertEqual(render_item.skipFrames, 0)
        self.assertFalse(render_item.queue_item_notify)
        self.assertFalse(render_item.queueItemNotify)
        self.assertEqual(render_item.time_span_start, 0)
        self.assertEqual(render_item.timeSpanStart, 0)
        self.assertEqual(render_item.time_span_duration, 10)
        self.assertEqual(render_item.timeSpanDuration, 10)
        self.assertEqual(render_item.num_output_modules, 1)
        self.assertEqual(render_item.numOutputModules, 1)
        self.assertEqual(render_item.templates, ["Best Settings"])
        self.assertEqual(render_item.settings["Quality"], "Best")
        self.assertEqual(render_queue.get_item_by_index(1).compName, "Main Comp")
        self.assertEqual(render_queue.getItemByIndex(1).status, "QUEUED")
        self.assertEqual(render_queue.item(1).typename, "RenderQueueItem")
        output_module = render_item.output_modules[0]
        self.assertEqual(output_module.item_index, 1)
        self.assertEqual(output_module.itemIndex, 1)
        self.assertEqual(output_module.index, 1)
        self.assertEqual(output_module.name, "Lossless")
        self.assertEqual(output_module.file_path, "C:/renders/Main Comp.mov")
        self.assertEqual(output_module.filePath, "C:/renders/Main Comp.mov")
        self.assertEqual(output_module.output_path, "C:/renders/Main Comp.mov")
        self.assertEqual(output_module.outputPath, "C:/renders/Main Comp.mov")
        self.assertTrue(output_module.include_source_xmp)
        self.assertTrue(output_module.include_source_x_m_p)
        self.assertTrue(output_module.includeSourceXMP)
        self.assertTrue(output_module.includeSourceXmp)
        self.assertEqual(output_module.post_render_action, "NONE")
        self.assertEqual(output_module.postRenderAction, "NONE")
        self.assertEqual(output_module.templates[0], "Lossless")
        self.assertEqual(output_module.settings["Format"], "QuickTime")
        self.assertEqual(output_module.typename, "OutputModule")
        self.assertEqual(render_item.output_module(1).outputPath, "C:/renders/Main Comp.mov")
        self.assertEqual(render_item.outputModule(1).name, "Lossless")
        self.assertEqual(render_queue.queue_selected_compositions(command_name="Queue selected")[0].compName, "Main Comp")
        self.assertEqual(ae_client.calls[-1]["options"]["commandName"], "Queue selected")
        self.assertEqual(render_queue.queueSelectedCompositions(commandName="Queue selected 2")[0].status, "QUEUED")
        self.assertEqual(render_queue.add_composition(comp, output_path="C:/renders/new.mov", Crop=True).compId, 1)
        self.assertEqual(ae_client.calls[-1]["args"][0]["settings"]["Crop"], True)
        self.assertEqual(comp.add_to_render_queue(output_path="C:/renders/comp.mov", command_name="Add comp").compName, "Main Comp")
        self.assertEqual(ae_client.calls[-1]["options"]["commandName"], "Add comp")
        self.assertEqual(comp.addToRenderQueue(outputPath="C:/renders/comp2.mov").compId, 1)
        self.assertEqual(render_item.apply_template("Draft").settings["template"], "Draft")
        self.assertFalse(render_item.set_render(False).render)
        self.assertTrue(render_item.setQueueItemNotify(True).queueItemNotify)
        self.assertTrue(render_queue.set_queue_notify(True).queueNotify)
        self.assertEqual(output_module.apply_template("H.264").name, "H.264")
        self.assertEqual(output_module.set_settings({"Crop": True}, command_name="Output settings").settings["Crop"], True)
        self.assertEqual(ae_client.calls[-1]["options"]["commandName"], "Output settings")
        self.assertEqual(output_module.setOutputPath("C:/renders/updated.mov").outputPath, "C:/renders/updated.mov")
        self.assertEqual(output_module.save_as_template("Review").templates[-1], "Review")
        self.assertFalse(render_queue.queue_in_ame(False).rendering)
        self.assertFalse(render_queue.render(command_name="Render now").rendering)

        illustrator = Illustrator(client=CapturingClient())
        self.assertEqual(illustrator.version, "28.2")
        self.assertEqual(illustrator.activeDocument.name, "demo")
        self.assertEqual(illustrator.active_document.path, "C:/demo")
        doc = illustrator.active_document
        self.assertEqual(doc.artboard_count, 2)
        self.assertEqual(doc.artboardCount, 2)
        self.assertEqual(doc.layer_count, 1)
        self.assertEqual(doc.page_item_count, 4)
        self.assertEqual(doc.path_item_count, 1)
        self.assertEqual(doc.pathItemCount, 1)
        self.assertEqual(doc.compound_path_item_count, 1)
        self.assertEqual(doc.compoundPathItemCount, 1)
        self.assertEqual(doc.placed_item_count, 1)
        self.assertEqual(doc.placedItemCount, 1)
        self.assertEqual(doc.raster_item_count, 1)
        self.assertEqual(doc.rasterItemCount, 1)
        self.assertEqual(doc.text_frame_count, 1)
        self.assertEqual(doc.textFrameCount, 1)
        self.assertEqual(doc.story_count, 1)
        self.assertEqual(doc.storyCount, 1)
        self.assertEqual(doc.swatch_count, 1)
        self.assertEqual(doc.swatchCount, 1)
        self.assertEqual(doc.selection_count, 3)
        self.assertEqual(doc.typename, "Document")
        self.assertEqual(doc.artboards[0].name, "Artboard 1")
        self.assertEqual(doc.artboards[0].artboard_rect, [0, 500, 500, 0])
        self.assertEqual(doc.artboards[0].artboardRect, [0, 500, 500, 0])
        self.assertEqual(doc.artboards[0].ruler_origin, [0, 0])
        self.assertEqual(doc.artboards[0].rulerOrigin, [0, 0])
        self.assertEqual(doc.artboards[0].ruler_par, 1)
        self.assertEqual(doc.artboards[0].rulerPar, 1)
        self.assertTrue(doc.artboards[0].show_center)
        self.assertTrue(doc.artboards[0].showCenter)
        self.assertFalse(doc.artboards[0].show_cross_hairs)
        self.assertFalse(doc.artboards[0].showCrossHairs)
        self.assertFalse(doc.artboards[0].show_safe_areas)
        self.assertFalse(doc.artboards[0].showSafeAreas)
        self.assertEqual(doc.active_artboard.name, "Artboard 2")
        self.assertEqual(doc.activeArtboard.index, 1)
        self.assertEqual(doc.active_artboard_index, 1)
        self.assertEqual(doc.activeArtboardIndex, 1)
        layer = doc.layers[0]
        self.assertEqual(layer.id, "layer-1")
        self.assertEqual(layer.index, 0)
        self.assertEqual(layer.name, "Artwork")
        self.assertTrue(layer.visible)
        self.assertFalse(layer.locked)
        self.assertTrue(layer.printable)
        self.assertTrue(layer.preview)
        self.assertEqual(layer.opacity, 85)
        self.assertTrue(layer.has_selected_artwork)
        self.assertTrue(layer.hasSelectedArtwork)
        self.assertEqual(layer.parent_name, "demo")
        self.assertEqual(layer.parentName, "demo")
        self.assertEqual(layer.parent_typename, "Document")
        self.assertEqual(layer.parentTypename, "Document")
        self.assertEqual(layer.layer_count, 1)
        self.assertEqual(layer.layerCount, 1)
        self.assertEqual(layer.page_item_count, 2)
        self.assertEqual(layer.pageItemCount, 2)
        self.assertEqual(layer.layers[0].name, "Icons")
        self.assertEqual(layer.page_items[0].name, "Logo")
        self.assertEqual(layer.pageItems[0].typename, "PathItem")
        self.assertEqual(doc.get_layer_by_name("Artwork").pageItemCount, 2)
        self.assertEqual(doc.getLayerByName("Artwork").typename, "Layer")
        page_item = doc.page_items[0]
        self.assertEqual(page_item.id, "item-1")
        self.assertEqual(page_item.index, 0)
        self.assertEqual(page_item.name, "Logo")
        self.assertEqual(page_item.item_type, "PathItem")
        self.assertEqual(page_item.itemType, "PathItem")
        self.assertFalse(page_item.hidden)
        self.assertFalse(page_item.locked)
        self.assertTrue(page_item.selected)
        self.assertTrue(page_item.editable)
        self.assertFalse(page_item.sliced)
        self.assertEqual(page_item.position, [10, 490])
        self.assertEqual(page_item.geometric_bounds, [10, 490, 110, 390])
        self.assertEqual(page_item.geometricBounds, [10, 490, 110, 390])
        self.assertEqual(page_item.visible_bounds, [8, 492, 112, 388])
        self.assertEqual(page_item.visibleBounds, [8, 492, 112, 388])
        self.assertEqual(page_item.control_bounds, [5, 495, 115, 385])
        self.assertEqual(page_item.controlBounds, [5, 495, 115, 385])
        self.assertEqual(page_item.width, 100)
        self.assertEqual(page_item.height, 100)
        self.assertEqual(page_item.opacity, 100)
        self.assertEqual(page_item.parent_name, "Artwork")
        self.assertEqual(page_item.parentName, "Artwork")
        self.assertEqual(page_item.parent_typename, "Layer")
        self.assertEqual(page_item.parentTypename, "Layer")
        self.assertEqual(page_item.layer_name, "Artwork")
        self.assertEqual(page_item.layerName, "Artwork")
        self.assertEqual(page_item.note, "brand")
        self.assertEqual(page_item.url, "https://example.com")
        self.assertEqual(page_item.typename, "PathItem")
        self.assertEqual(doc.selection[0].name, "Logo")
        self.assertEqual(doc.get_page_item_by_name("Logo").typename, "PathItem")
        self.assertEqual(doc.getPageItemByName("Logo").layerName, "Artwork")
        path = doc.path_items[0]
        self.assertEqual(path.name, "Logo Path")
        self.assertEqual(path.item_type, "PathItem")
        self.assertEqual(path.itemType, "PathItem")
        self.assertEqual(path.area, 1024.5)
        self.assertTrue(path.closed)
        self.assertFalse(path.clipping)
        self.assertTrue(path.evenodd)
        self.assertTrue(path.filled)
        self.assertEqual(path.fill_color["typename"], "RGBColor")
        self.assertEqual(path.fillColor["red"], 255)
        self.assertFalse(path.fill_overprint)
        self.assertFalse(path.fillOverprint)
        self.assertTrue(path.stroked)
        self.assertEqual(path.stroke_color["typename"], "CMYKColor")
        self.assertEqual(path.strokeColor["black"], 100)
        self.assertEqual(path.stroke_width, 2)
        self.assertEqual(path.strokeWidth, 2)
        self.assertEqual(path.stroke_cap, "RoundEndCap")
        self.assertEqual(path.strokeCap, "RoundEndCap")
        self.assertEqual(path.stroke_join, "RoundEndJoin")
        self.assertEqual(path.strokeJoin, "RoundEndJoin")
        self.assertEqual(path.stroke_dashes, [4, 2])
        self.assertEqual(path.strokeDashes, [4, 2])
        self.assertEqual(path.stroke_dash_offset, 1)
        self.assertEqual(path.strokeDashOffset, 1)
        self.assertEqual(path.stroke_miter_limit, 10)
        self.assertEqual(path.strokeMiterLimit, 10)
        self.assertFalse(path.stroke_overprint)
        self.assertFalse(path.strokeOverprint)
        self.assertFalse(path.guides)
        self.assertEqual(path.length, 128.5)
        self.assertEqual(path.path_point_count, 4)
        self.assertEqual(path.pathPointCount, 4)
        self.assertEqual(path.selected_path_point_count, 2)
        self.assertEqual(path.selectedPathPointCount, 2)
        self.assertTrue(path.pixel_aligned)
        self.assertTrue(path.pixelAligned)
        self.assertEqual(path.polarity, "Positive")
        self.assertEqual(doc.selected_path_items[0].name, "Logo Path")
        self.assertEqual(doc.selectedPathItems[0].typename, "PathItem")
        self.assertEqual(layer.path_items[0].name, "Logo Path")
        self.assertEqual(layer.pathItems[0].pathPointCount, 4)
        self.assertEqual(doc.get_path_item_by_name("Logo Path").strokeWidth, 2)
        self.assertEqual(doc.getPathItemByName("Logo Path").fillColor["red"], 255)
        self.assertIs(path.set_entire_path([[0, 0], [10, 10]], command_name="Set path"), path)
        self.assertEqual(path.path_point_count, 2)
        self.assertEqual(illustrator.client.calls[-1]["args"], ["path-1", [[0, 0], [10, 10]]])
        self.assertEqual(illustrator.client.calls[-1]["options"]["commandName"], "Set path")
        self.assertIs(path.setEntirePath([[0, 0], [5, 5], [10, 0]], commandName="Set path alias"), path)
        self.assertEqual(path.pathPointCount, 3)
        self.assertIs(path.translate(10, 20, transform_fill_patterns=False), path)
        self.assertEqual(
            illustrator.client.calls[-1]["args"],
            ["path-1", {"deltaX": 10, "deltaY": 20, "transformFillPatterns": False}],
        )
        self.assertIs(path.resize(125, 80, change_line_widths=100, scale_about="CENTER"), path)
        self.assertEqual(
            illustrator.client.calls[-1]["args"],
            ["path-1", {"scaleX": 125, "scaleY": 80, "changeLineWidths": 100, "scaleAbout": "CENTER"}],
        )
        self.assertIs(path.rotate(45, change_positions=True, rotate_about="CENTER"), path)
        self.assertEqual(
            illustrator.client.calls[-1]["args"],
            ["path-1", {"angle": 45, "changePositions": True, "rotateAbout": "CENTER"}],
        )
        compound = doc.compound_path_items[0]
        self.assertEqual(compound.name, "Compound Logo")
        self.assertEqual(compound.path_item_count, 1)
        self.assertEqual(compound.pathItemCount, 1)
        self.assertEqual(compound.path_items[0].name, "Compound Child")
        self.assertEqual(compound.pathItems[0].fillColor["typename"], "GrayColor")
        self.assertEqual(doc.selected_compound_path_items[0].name, "Compound Logo")
        self.assertEqual(doc.selectedCompoundPathItems[0].typename, "CompoundPathItem")
        self.assertEqual(layer.compound_path_items[0].name, "Compound Logo")
        self.assertEqual(layer.compoundPathItems[0].pathItemCount, 1)
        self.assertEqual(doc.get_compound_path_item_by_name("Compound Logo").pathItemCount, 1)
        self.assertEqual(doc.getCompoundPathItemByName("Compound Logo").pathItems[0].name, "Compound Child")
        placed = doc.placed_items[0]
        self.assertEqual(placed.name, "Placed")
        self.assertEqual(placed.file_path, "C:/assets/logo.pdf")
        self.assertEqual(placed.filePath, "C:/assets/logo.pdf")
        self.assertEqual(placed.file_name, "logo.pdf")
        self.assertEqual(placed.fileName, "logo.pdf")
        self.assertEqual(placed.bounding_box, [100, 400, 260, 240])
        self.assertEqual(placed.boundingBox, [100, 400, 260, 240])
        self.assertEqual(placed.matrix["mValueA"], 1)
        self.assertEqual(doc.selected_placed_items, [])
        self.assertEqual(doc.selectedPlacedItems, [])
        self.assertEqual(layer.placed_items[0].name, "Placed")
        self.assertEqual(layer.placedItems[0].fileName, "logo.pdf")
        self.assertEqual(doc.get_placed_item_by_name("Placed").filePath, "C:/assets/logo.pdf")
        self.assertEqual(doc.getPlacedItemByName("Placed").typename, "PlacedItem")
        raster = doc.raster_items[0]
        self.assertEqual(raster.name, "Raster")
        self.assertEqual(raster.file_path, "C:/assets/photo.png")
        self.assertEqual(raster.fileName, "photo.png")
        self.assertFalse(raster.embedded)
        self.assertEqual(raster.bits_per_channel, 8)
        self.assertEqual(raster.bitsPerChannel, 8)
        self.assertEqual(raster.channels, 4)
        self.assertEqual(raster.colorants, ["Cyan", "Magenta", "Yellow", "Black"])
        self.assertFalse(raster.colorized_grayscale)
        self.assertFalse(raster.colorizedGrayscale)
        self.assertEqual(raster.image_color_space, "CMYK")
        self.assertEqual(raster.imageColorSpace, "CMYK")
        self.assertTrue(raster.overprint)
        self.assertEqual(doc.selected_raster_items[0].name, "Raster")
        self.assertEqual(doc.selectedRasterItems[0].typename, "RasterItem")
        self.assertEqual(layer.raster_items[0].name, "Raster")
        self.assertEqual(layer.rasterItems[0].bitsPerChannel, 8)
        self.assertEqual(doc.get_raster_item_by_name("Raster").filePath, "C:/assets/photo.png")
        self.assertEqual(doc.getRasterItemByName("Raster").imageColorSpace, "CMYK")
        text_frame = doc.text_frames[0]
        self.assertEqual(text_frame.name, "Headline")
        self.assertEqual(text_frame.contents, "Hello Illustrator")
        self.assertEqual(text_frame.kind, "PointText")
        self.assertEqual(text_frame.orientation, "Horizontal")
        self.assertEqual(text_frame.position, [120, 480])
        self.assertEqual(text_frame.geometric_bounds, [120, 480, 320, 430])
        self.assertEqual(text_frame.geometricBounds, [120, 480, 320, 430])
        self.assertEqual(text_frame.visible_bounds, [118, 482, 322, 428])
        self.assertEqual(text_frame.visibleBounds, [118, 482, 322, 428])
        self.assertEqual(text_frame.width, 200)
        self.assertEqual(text_frame.height, 50)
        self.assertTrue(text_frame.selected)
        self.assertEqual(text_frame.layer_name, "Artwork")
        self.assertEqual(text_frame.layerName, "Artwork")
        self.assertEqual(text_frame.character_count, 17)
        self.assertEqual(text_frame.characterCount, 17)
        self.assertEqual(text_frame.word_count, 2)
        self.assertEqual(text_frame.wordCount, 2)
        self.assertEqual(text_frame.paragraph_count, 1)
        self.assertEqual(text_frame.paragraphCount, 1)
        self.assertEqual(text_frame.typename, "TextFrame")
        self.assertEqual(doc.textFrames[0].name, "Headline")
        self.assertEqual(doc.selected_text_frames[0].name, "Headline")
        self.assertEqual(doc.selectedTextFrames[0].kind, "PointText")
        self.assertEqual(doc.get_text_frame_by_name("Headline").contents, "Hello Illustrator")
        self.assertEqual(doc.getTextFrameByName("Headline").typename, "TextFrame")
        self.assertEqual(doc.get_text_frame("Headline").layerName, "Artwork")
        self.assertEqual(doc.getTextFrame("Headline").wordCount, 2)
        self.assertEqual(text_frame.set_contents("Updated", command_name="Set AI text").contents, "Updated")
        self.assertEqual(text_frame.character_count, 7)
        self.assertEqual(illustrator.client.calls[-1]["options"]["commandName"], "Set AI text")
        self.assertEqual(text_frame.setContents("Again", commandName="Set AI text 2").contents, "Again")
        story = doc.stories[0]
        self.assertEqual(story.name, "Story 1")
        self.assertEqual(story.contents, "Hello Illustrator")
        self.assertEqual(story.length, 17)
        self.assertEqual(story.text_frame_count, 1)
        self.assertEqual(story.textFrameCount, 1)
        self.assertEqual(story.word_count, 2)
        self.assertEqual(story.wordCount, 2)
        self.assertEqual(story.paragraph_count, 1)
        self.assertEqual(story.paragraphCount, 1)
        self.assertEqual(doc.get_story_by_name("Story 1").typename, "Story")
        self.assertEqual(doc.getStoryByName("Story 1").textFrameCount, 1)
        self.assertEqual(doc.get_story("Story 1").contents, "Hello Illustrator")
        self.assertEqual(doc.getStory("Story 1").wordCount, 2)
        swatch = doc.swatches[0]
        self.assertEqual(swatch.name, "Brand Red")
        self.assertEqual(swatch.color["red"], 255)
        self.assertEqual(swatch.color_typename, "RGBColor")
        self.assertEqual(swatch.colorTypename, "RGBColor")
        self.assertEqual(doc.get_swatch_by_name("Brand Red").color["blue"], 24)
        self.assertEqual(doc.getSwatchByName("Brand Red").typename, "Swatch")
        self.assertEqual(doc.get_swatch("Brand Red").colorTypename, "RGBColor")
        self.assertEqual(doc.getSwatch("Brand Red").index, 0)
        self.assertTrue(doc.save(command_name="Save AI").ok)
        self.assertEqual(illustrator.client.calls[-1]["options"]["commandName"], "Save AI")
        self.assertEqual(doc.save_as("C:/out/poster.ai", options={"pdfCompatible": True}).path, "C:/out/poster.ai")
        self.assertEqual(doc.saveAs("C:/out/poster.pdf", format="pdf", options={"preserveEditability": False}).format, "pdf")
        export_result = doc.export_file("png24", "C:/out/poster", options={"artBoardClipping": True}, command_name="Export AI")
        self.assertEqual(export_result.path, "C:/out/poster")
        self.assertEqual(export_result.options["artBoardClipping"], True)
        self.assertEqual(export_result.document_name, "demo")
        self.assertEqual(export_result.documentName, "demo")
        self.assertEqual(export_result.typename, "ExportResult")
        self.assertEqual(illustrator.client.calls[-1]["options"]["commandName"], "Export AI")
        self.assertEqual(doc.exportFile("svg", "C:/out/poster-svg").format, "svg")
        self.assertEqual(doc.exports.png24("C:/out/poster-png").preset, "png24")
        self.assertEqual(doc.exports.jpeg("C:/out/poster-jpg").format, "jpeg")
        self.assertEqual(doc.exports.jpg("C:/out/poster-jpg-alias").format, "jpeg")
        self.assertEqual(doc.exports.svg("C:/out/poster.svg").format, "svg")
        self.assertEqual(doc.exports.pdf("C:/out/poster.pdf").preset, "saveAs")
        self.assertEqual(doc.exports.save_as("C:/out/poster-copy.ai").format, "ai")
        self.assertEqual(doc.exports.saveAs("C:/out/poster-copy2.ai").path, "C:/out/poster-copy2.ai")

    def test_premiere_options_use_dedicated_rpc_methods(self):
        client = CapturingClient()
        premiere = Premiere(client=client)
        sequence = premiere.active_sequence
        self.assertIsNotNone(sequence)
        client.calls.clear()
        self.assertTrue(sequence.insert_project_item("media-1", time=1.5)["edited"])
        self.assertEqual(client.calls[-1]["method"], "insertProjectItem")
        self.assertEqual(sequence.overwrite_project_item("media-1", time=2.0)["mode"], "overwrite")
        self.assertEqual(client.calls[-1]["method"], "overwriteProjectItem")
        self.assertTrue(sequence.insert_project_item("media-1", time=1.0, source_in=0.5)["edited"])
        self.assertEqual(client.calls[-1]["method"], "insertProjectItemWithOptions")
        self.assertEqual(sequence.overwrite_project_item("media-1", time=2.0, source_out=3.0)["mode"], "overwrite")
        self.assertEqual(client.calls[-1]["method"], "overwriteProjectItemWithOptions")
        self.assertEqual(sequence.overwrite_project_item("media-1", time=2.5, scale_to_frame_size=True)["mode"], "overwrite")
        self.assertEqual(client.calls[-1]["method"], "overwriteProjectItemWithOptions")

        class RejectingClient(CapturingClient):
            def __init__(self, exc):
                super().__init__()
                self.exc = exc

            def call(self, host, namespace, method, args=None, options=None, target=None):
                self.calls.append({"host": host, "namespace": namespace, "method": method})
                if method in {"insertProjectItemWithOptions", "overwriteProjectItemWithOptions"}:
                    raise self.exc
                return super().call(host, namespace, method, args=args, options=options, target=target)

        for exc in (CapabilityError("missing method"), MethodNotFoundError("not found")):
            rejecting = RejectingClient(exc)
            seq = Premiere(client=rejecting).active_sequence
            self.assertIsNotNone(seq)
            rejecting.calls.clear()
            with self.assertRaises(type(exc)):
                seq.insert_project_item("media-1", time=1.0, source_in=0.5)
            self.assertEqual([call["method"] for call in rejecting.calls], ["insertProjectItemWithOptions"])
            with self.assertRaises(type(exc)):
                seq.overwrite_project_item("media-1", time=2.0, scale_to_frame_size=True)
            self.assertEqual(
                [call["method"] for call in rejecting.calls],
                ["insertProjectItemWithOptions", "overwriteProjectItemWithOptions"],
            )

    def test_raw_session(self):
        client = CapturingClient()
        raw = RawSession("illustrator", client)
        raw.eval_js("1", timeout_ms=1)
        raw.evalJs("1", timeoutMs=2)
        raw.eval_extendscript("1")
        raw.eval_extend_script("1")
        raw.evalExtendScript("1", timeoutMs=3)
        raw.send_sdk_message({"x": 1})
        raw.sendSdkMessage({"x": 2}, timeoutMs=4)
        raw.batch_play([{"_obj": "hide"}])
        raw.batchPlay([{"_obj": "show"}], timeoutMs=5)
        self.assertEqual(client.calls[-1]["method"], "batchPlay")


class AsyncFacadeTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_raw(self):
        client = CapturingClient()
        raw = RawSession("premiere", client)
        self.assertEqual(await raw.eval_js_async("1"), {"method": "evalJs"})
        self.assertEqual(await raw.eval_extendscript_async("1"), {"method": "evalExtendScript"})
        self.assertEqual(await raw.eval_extend_script_async("1"), {"method": "evalExtendScript"})
        self.assertEqual(await raw.send_sdk_message_async({"x": 1}), {"method": "sendSdkMessage"})
        self.assertEqual(await raw.batch_play_async([{"_obj": "hide"}]), {"method": "batchPlay"})


if __name__ == "__main__":
    unittest.main()
