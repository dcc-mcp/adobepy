from __future__ import annotations

import bisect
import math
from dataclasses import dataclass
from typing import Any

from adobe.core import BrokerClient
from adobe.core.errors import CapabilityError
from adobe.core.session import HostSession

_UNSET = object()


class AfterEffectsSession(HostSession):
    def __init__(self, client: BrokerClient | None = None) -> None:
        super().__init__("after-effects", client)
        self.app = AfterEffectsApp(self)



class AfterEffects(AfterEffectsSession):
    def __init__(
        self,
        *,
        broker_url: str | None = None,
        token: str | None = None,
        target: str | None = None,
        timeout: float = 30.0,
        client: BrokerClient | None = None,
    ) -> None:
        super().__init__(client or BrokerClient(broker_url=broker_url, token=token, target=target, timeout=timeout))

    @property
    def version(self) -> str:
        return self.app.version

    @property
    def fonts(self) -> dict[str, Any]:
        return self.app.fonts

    def get_effects(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        """RPC adapter for app.getEffects; prefer list_available_effects()."""
        return self.app.get_effects(*args, **kwargs)

    def getEffects(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        return self.get_effects(*args, **kwargs)

    def list_available_effects(
        self,
        *,
        query: str | None = None,
        category: str | None = None,
        limit: int | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """List installed After Effects effects from app.effects without mutating the project."""
        return self.app.list_available_effects(
            query=query, category=category, limit=limit, timeout_ms=timeout_ms
        )

    def listAvailableEffects(
        self,
        *,
        query: str | None = None,
        category: str | None = None,
        limit: int | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.list_available_effects(
            query=query, category=category, limit=limit, timeout_ms=timeoutMs
        )

    @property
    def activeProject(self) -> "ProjectProxy | None":
        return self.app.activeProject

    @property
    def active_project(self) -> "ProjectProxy | None":
        return self.app.active_project

    @property
    def project(self) -> "ProjectProxy | None":
        return self.app.active_project

    @property
    def active_item(self) -> "ProjectItemProxy | None":
        return self.app.active_item

    @property
    def activeItem(self) -> "ProjectItemProxy | None":
        return self.active_item

    @property
    def selected_items(self) -> list["ProjectItemProxy"]:
        return self.app.selected_items

    @property
    def selectedItems(self) -> list["ProjectItemProxy"]:
        return self.selected_items

    @property
    def render_queue(self) -> "RenderQueueProxy":
        return self.app.render_queue

    @property
    def renderQueue(self) -> "RenderQueueProxy":
        return self.render_queue

    def open_project(self, path: str, *, timeout_ms: int | None = None) -> "ProjectProxy":
        return self.app.open_project(path, timeout_ms=timeout_ms)

    def openProject(self, path: str, *, timeoutMs: int | None = None) -> "ProjectProxy":
        return self.open_project(path, timeout_ms=timeoutMs)


class AfterEffectsApp:
    def __init__(self, session: AfterEffectsSession) -> None:
        self._session = session

    @property
    def version(self) -> str:
        return str(self._session.invoke("app", "getVersion"))

    def get_fonts(self) -> dict[str, Any]:
        """Return available fonts and the project's missing/substituted fonts (AE 24.0+)."""
        self._session.require_method("app", "getFonts")
        return self._session.invoke("app", "getFonts")

    def getFonts(self) -> dict[str, Any]:
        return self.get_fonts()

    def get_effects(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        """RPC adapter for app.getEffects; prefer list_available_effects()."""
        return self.list_available_effects(*args, **kwargs)

    def getEffects(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        return self.get_effects(*args, **kwargs)

    @property
    def fonts(self) -> dict[str, Any]:
        return self.get_fonts()

    def list_available_effects(
        self,
        *,
        query: str | None = None,
        category: str | None = None,
        limit: int | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """List installed After Effects effects from app.effects without mutating the project."""
        if query is not None and not isinstance(query, str):
            raise TypeError("query must be a str or None")
        if category is not None and not isinstance(category, str):
            raise TypeError("category must be a str or None")
        if limit is not None and (isinstance(limit, bool) or not isinstance(limit, int) or limit < 0):
            raise ValueError("limit must be a non-negative integer or None")
        filter_payload: dict[str, Any] = {}
        if query is not None:
            filter_payload["query"] = query
        if category is not None:
            filter_payload["category"] = category
        if limit is not None:
            filter_payload["limit"] = limit
        self._session.require_method("app", "getEffects")
        options = {"timeoutMs": timeout_ms} if timeout_ms is not None else None
        return self._session.invoke("app", "getEffects", filter_payload or None, options=options)

    def listAvailableEffects(
        self,
        *,
        query: str | None = None,
        category: str | None = None,
        limit: int | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.list_available_effects(
            query=query, category=category, limit=limit, timeout_ms=timeoutMs
        )

    @property
    def active_project(self) -> "ProjectProxy | None":
        payload = self._session.invoke("project", "getActive")
        return ProjectProxy(self._session, payload) if payload else None

    @property
    def activeProject(self) -> "ProjectProxy | None":
        return self.active_project

    @property
    def active_item(self) -> "ProjectItemProxy | None":
        payload = self._session.invoke("project", "getActiveItem")
        return ProjectItemProxy(payload) if payload else None

    @property
    def activeItem(self) -> "ProjectItemProxy | None":
        return self.active_item

    @property
    def selected_items(self) -> list["ProjectItemProxy"]:
        payload = self._session.invoke("project", "getSelectedItems")
        return [ProjectItemProxy(item) for item in payload or []]

    @property
    def selectedItems(self) -> list["ProjectItemProxy"]:
        return self.selected_items

    @property
    def render_queue(self) -> "RenderQueueProxy":
        payload = self._session.invoke("renderQueue", "get")
        return RenderQueueProxy(self._session, payload or {})

    @property
    def renderQueue(self) -> "RenderQueueProxy":
        return self.render_queue

    def open_project(self, path: str, *, timeout_ms: int | None = None) -> "ProjectProxy":
        payload = self._session.invoke(
            "app", "openProject", path, options=_modal_options(timeout_ms=timeout_ms)
        )
        return ProjectProxy(self._session, payload or {})

    def openProject(self, path: str, *, timeoutMs: int | None = None) -> "ProjectProxy":
        return self.open_project(path, timeout_ms=timeoutMs)


@dataclass
class ProjectProxy:
    _session: AfterEffectsSession
    _payload: dict[str, Any]

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def path(self) -> str | None:
        return self._payload.get("path")

    @property
    def dirty(self) -> bool | None:
        """Snapshot of AE's dirty flag, or None when the host cannot report it."""
        value = self._payload.get("dirty")
        return value if isinstance(value, bool) else None

    @property
    def save_verified(self) -> bool | None:
        """Whether a save read back a clean project at the intended nonempty file."""
        value = _payload_value(self._payload, "saveVerified", "save_verified")
        return value if isinstance(value, bool) else None

    @property
    def saveVerified(self) -> bool | None:
        return self.save_verified

    @property
    def item_count(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "itemCount", "item_count"))

    @property
    def itemCount(self) -> int | None:
        return self.item_count

    @property
    def items(self) -> list["ProjectItemProxy"]:
        payload = self._session.invoke("project", "getItems")
        return [ProjectItemProxy(item) for item in payload or []]

    @property
    def compositions(self) -> list["CompositionProxy"]:
        payload = self._session.invoke("project", "getCompositions")
        return [CompositionProxy(self._session, item) for item in payload or []]

    @property
    def footage_items(self) -> list["FootageItemProxy"]:
        payload = self._session.invoke("project", "getFootageItems")
        return [FootageItemProxy(item) for item in payload or []]

    @property
    def footageItems(self) -> list["FootageItemProxy"]:
        return self.footage_items

    @property
    def folders(self) -> list["FolderItemProxy"]:
        payload = self._session.invoke("project", "getFolders")
        return [FolderItemProxy(item) for item in payload or []]

    @property
    def active_item(self) -> "ProjectItemProxy | None":
        payload = self._session.invoke("project", "getActiveItem")
        return ProjectItemProxy(payload) if payload else None

    @property
    def activeItem(self) -> "ProjectItemProxy | None":
        return self.active_item

    @property
    def selected_items(self) -> list["ProjectItemProxy"]:
        payload = self._session.invoke("project", "getSelectedItems")
        return [ProjectItemProxy(item) for item in payload or []]

    @property
    def selectedItems(self) -> list["ProjectItemProxy"]:
        return self.selected_items

    @property
    def render_queue(self) -> "RenderQueueProxy":
        payload = self._session.invoke("renderQueue", "get")
        return RenderQueueProxy(self._session, payload or {})

    @property
    def renderQueue(self) -> "RenderQueueProxy":
        return self.render_queue

    def get_item_by_id(self, item_id: Any) -> "ProjectItemProxy | None":
        payload = self._session.invoke("item", "getById", item_id)
        return ProjectItemProxy(payload) if payload else None

    def getItemById(self, itemId: Any) -> "ProjectItemProxy | None":
        return self.get_item_by_id(itemId)

    def get_items_by_name(self, name: str) -> list["ProjectItemProxy"]:
        payload = self._session.invoke("item", "getByName", name)
        return [ProjectItemProxy(item) for item in payload or []]

    def getItemsByName(self, name: str) -> list["ProjectItemProxy"]:
        return self.get_items_by_name(name)

    def save(self, path: str | None = None, *, timeout_ms: int | None = None) -> "ProjectProxy":
        payload = self._session.invoke(
            "project", "save", path, options=_modal_options(timeout_ms=timeout_ms)
        )
        # An older bridge may return no verification metadata. Never reuse
        # a previous save confirmation or dirty flag as evidence of this call.
        return ProjectProxy(self._session, payload or {**self._payload, "saveVerified": None, "dirty": None})

    def edit_items(
        self,
        edits: list[dict[str, Any]],
        *,
        undo_name: str = "Edit project items",
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Run typed item/layer edits in one native undo group, not a rollback transaction.

        Use a fresh saved project proxy and stable native IDs. See the AE guide
        for supported edit dictionaries. A failed host write can leave edits
        in the group; inspect and undo intentionally rather than retrying.
        """
        if not self.path:
            raise ValueError("A saved After Effects project path is required for item edits")
        self._session.require_method("project", "editItems")
        return self._session.invoke(
            "project", "editItems",
            {"expectedProjectPath": self.path, "undoName": undo_name, "edits": edits},
            options=_modal_options(command_name=undo_name, timeout_ms=timeout_ms),
        )

    def editItems(self, edits: list[dict[str, Any]], *, undoName: str = "Edit project items",
                  timeoutMs: int | None = None) -> dict[str, Any]:
        return self.edit_items(edits, undo_name=undoName, timeout_ms=timeoutMs)

    def rename_item(self, item_id: Any, name: str, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.edit_items([{"operation": "rename", "itemId": item_id, "name": name}],
                               undo_name="Rename project item", timeout_ms=timeout_ms)

    def renameItem(self, itemId: Any, name: str, *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.rename_item(itemId, name, timeout_ms=timeoutMs)

    def move_item(self, item_id: Any, parent_folder_id: Any, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.edit_items([{"operation": "move", "itemId": item_id, "parentFolderId": parent_folder_id}],
                               undo_name="Move project item", timeout_ms=timeout_ms)

    def moveItem(self, itemId: Any, parentFolderId: Any, *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.move_item(itemId, parentFolderId, timeout_ms=timeoutMs)

    def remove_item(self, item_id: Any, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.edit_items([{"operation": "remove", "itemId": item_id}],
                               undo_name="Remove unused project item", timeout_ms=timeout_ms)

    def removeItem(self, itemId: Any, *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.remove_item(itemId, timeout_ms=timeoutMs)

    def replace_footage(self, item_id: Any, path: str, *, sequence: bool = False,
                        force_alphabetical: bool = False, timeout_ms: int | None = None) -> dict[str, Any]:
        return self.edit_items([{"operation": "replaceFootage", "itemId": item_id, "path": path,
                                 "sequence": sequence, "forceAlphabetical": force_alphabetical}],
                               undo_name="Replace footage", timeout_ms=timeout_ms)

    def replaceFootage(self, itemId: Any, path: str, *, sequence: bool = False,
                       forceAlphabetical: bool = False, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.replace_footage(itemId, path, sequence=sequence, force_alphabetical=forceAlphabetical,
                                    timeout_ms=timeoutMs)

    def replace_layer_source(self, composition_id: Any, layer_id: Any, source_item_id: Any, *,
                             fix_expressions: bool = False, timeout_ms: int | None = None) -> dict[str, Any]:
        """Replace an existing AV layer's source with a previously imported item."""
        return self.edit_items([{"operation": "replaceSource", "compositionId": composition_id,
                                 "layerId": layer_id, "sourceItemId": source_item_id,
                                 "fixExpressions": fix_expressions}],
                               undo_name="Replace layer source", timeout_ms=timeout_ms)

    def replaceLayerSource(self, compositionId: Any, layerId: Any, sourceItemId: Any, *,
                           fixExpressions: bool = False, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.replace_layer_source(compositionId, layerId, sourceItemId,
                                         fix_expressions=fixExpressions, timeout_ms=timeoutMs)

    def import_file(
        self,
        path: str,
        *,
        sequence: bool = False,
        force_alphabetical: bool = False,
        timeout_ms: int | None = None,
    ) -> "FootageItemProxy":
        payload = self._session.invoke(
            "project",
            "importFile",
            {"path": path, "sequence": sequence, "forceAlphabetical": force_alphabetical},
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return FootageItemProxy(payload or {})

    def importFile(
        self,
        path: str,
        *,
        sequence: bool = False,
        forceAlphabetical: bool = False,
        timeoutMs: int | None = None,
    ) -> "FootageItemProxy":
        return self.import_file(
            path,
            sequence=sequence,
            force_alphabetical=forceAlphabetical,
            timeout_ms=timeoutMs,
        )


    def create_folder(self, name: str, *, parent_folder_id: Any = None, undo_name: str = "Create folder",
                      timeout_ms: int | None = None) -> "FolderItemProxy":
        """Create a folder in this saved project using a stable parent ID or the root."""
        options = _a3_options(self.path, undo_name)
        options["name"] = _a3_name(name)
        if parent_folder_id is not None:
            options["parentFolderId"] = _a3_id(parent_folder_id)
        self._session.require_method("project", "createFolder")
        payload = self._session.invoke("project", "createFolder", options,
                                       options=_modal_options(command_name=undo_name, timeout_ms=timeout_ms))
        _a3_receipt(payload, "folder")
        if payload.get("name") != name or (parent_folder_id is not None and
                str(payload.get("parentFolderId")) != str(parent_folder_id)):
            raise RuntimeError("After Effects folder readback unconfirmed; inspect before retrying")
        return FolderItemProxy(payload)

    def createFolder(self, name: str, *, parentFolderId: Any = None, undoName: str = "Create folder",
                     timeoutMs: int | None = None) -> "FolderItemProxy":
        return self.create_folder(name, parent_folder_id=parentFolderId,
                                  undo_name=undoName, timeout_ms=timeoutMs)

    def create_composition(
        self,
        name: str,
        *,
        width: int = 1920,
        height: int = 1080,
        pixel_aspect: float = 1.0,
        duration: float = 10.0,
        frame_rate: float = 30.0,
        timeout_ms: int | None = None,
    ) -> "CompositionProxy":
        payload = self._session.invoke(
            "project",
            "createComposition",
            {
                "name": name,
                "width": width,
                "height": height,
                "pixelAspect": pixel_aspect,
                "duration": duration,
                "frameRate": frame_rate,
            },
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return CompositionProxy(self._session, payload or {})

    def createComposition(
        self,
        name: str,
        *,
        width: int = 1920,
        height: int = 1080,
        pixelAspect: float = 1.0,
        duration: float = 10.0,
        frameRate: float = 30.0,
        timeoutMs: int | None = None,
    ) -> "CompositionProxy":
        return self.create_composition(
            name,
            width=width,
            height=height,
            pixel_aspect=pixelAspect,
            duration=duration,
            frame_rate=frameRate,
            timeout_ms=timeoutMs,
        )


@dataclass
class ProjectItemProxy:
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def type_name(self) -> str | None:
        return self._payload.get("typeName") or self._payload.get("type_name")

    @property
    def typeName(self) -> str | None:
        return self.type_name

    @property
    def item_type(self) -> str | None:
        return self._payload.get("itemType") or self._payload.get("item_type")

    @property
    def itemType(self) -> str | None:
        return self.item_type

    @property
    def parent_folder_id(self) -> Any:
        return self._payload.get("parentFolderId") or self._payload.get("parent_folder_id")

    @property
    def parentFolderId(self) -> Any:
        return self.parent_folder_id

    @property
    def parent_folder_name(self) -> str | None:
        return self._payload.get("parentFolderName") or self._payload.get("parent_folder_name")

    @property
    def parentFolderName(self) -> str | None:
        return self.parent_folder_name

    @property
    def selected(self) -> bool | None:
        return _optional_bool(self._payload.get("selected"))

    @property
    def is_active(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "isActive", "is_active"))

    @property
    def isActive(self) -> bool | None:
        return self.is_active

    @property
    def width(self) -> int | None:
        return _optional_int(self._payload.get("width"))

    @property
    def height(self) -> int | None:
        return _optional_int(self._payload.get("height"))

    @property
    def duration(self) -> float | None:
        return _optional_float(self._payload.get("duration"))

    @property
    def frame_rate(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "frameRate", "frame_rate"))

    @property
    def frameRate(self) -> float | None:
        return self.frame_rate

    @property
    def has_video(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "hasVideo", "has_video"))

    @property
    def hasVideo(self) -> bool | None:
        return self.has_video

    @property
    def has_audio(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "hasAudio", "has_audio"))

    @property
    def hasAudio(self) -> bool | None:
        return self.has_audio

    @property
    def file_path(self) -> str | None:
        return self._payload.get("filePath") or self._payload.get("file_path")

    @property
    def filePath(self) -> str | None:
        return self.file_path

    @property
    def missing_footage(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "missingFootage", "missing_footage"))

    @property
    def missingFootage(self) -> bool | None:
        return self.missing_footage

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class CompositionProxy:
    _session: AfterEffectsSession
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def type_name(self) -> str | None:
        return self._payload.get("typeName") or self._payload.get("type_name")

    @property
    def typeName(self) -> str | None:
        return self.type_name

    @property
    def item_type(self) -> str | None:
        return self._payload.get("itemType") or self._payload.get("item_type")

    @property
    def itemType(self) -> str | None:
        return self.item_type

    @property
    def parent_folder_id(self) -> Any:
        return self._payload.get("parentFolderId") or self._payload.get("parent_folder_id")

    @property
    def parentFolderId(self) -> Any:
        return self.parent_folder_id

    @property
    def parent_folder_name(self) -> str | None:
        return self._payload.get("parentFolderName") or self._payload.get("parent_folder_name")

    @property
    def parentFolderName(self) -> str | None:
        return self.parent_folder_name

    @property
    def selected(self) -> bool | None:
        return _optional_bool(self._payload.get("selected"))

    @property
    def is_active(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "isActive", "is_active"))

    @property
    def isActive(self) -> bool | None:
        return self.is_active

    @property
    def width(self) -> int | None:
        return _optional_int(self._payload.get("width"))

    @property
    def height(self) -> int | None:
        return _optional_int(self._payload.get("height"))

    @property
    def duration(self) -> float | None:
        return _optional_float(self._payload.get("duration"))

    @property
    def frame_rate(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "frameRate", "frame_rate"))

    @property
    def frameRate(self) -> float | None:
        return self.frame_rate

    @property
    def num_layers(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "numLayers", "num_layers"))

    @property
    def numLayers(self) -> int | None:
        return self.num_layers

    @property
    def work_area_start(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "workAreaStart", "work_area_start"))

    @property
    def workAreaStart(self) -> float | None:
        return self.work_area_start

    @property
    def work_area_duration(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "workAreaDuration", "work_area_duration"))

    @property
    def workAreaDuration(self) -> float | None:
        return self.work_area_duration


    @property
    def pixel_aspect(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "pixelAspect", "pixel_aspect"))

    @property
    def pixelAspect(self) -> float | None:
        return self.pixel_aspect

    @property
    def bg_color(self) -> list[float] | None:
        value = _payload_value(self._payload, "bgColor", "bg_color")
        return value if isinstance(value, list) and len(value) == 3 else None

    @property
    def bgColor(self) -> list[float] | None:
        return self.bg_color

    @property
    def display_start_time(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "displayStartTime", "display_start_time"))

    @property
    def displayStartTime(self) -> float | None:
        return self.display_start_time

    @property
    def motion_blur(self) -> bool | None:
        value = _payload_value(self._payload, "motionBlur", "motion_blur")
        return value if isinstance(value, bool) else None

    @property
    def motionBlur(self) -> bool | None:
        return self.motion_blur

    @property
    def shutter_angle(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "shutterAngle", "shutter_angle"))

    @property
    def shutterAngle(self) -> int | None:
        return self.shutter_angle

    @property
    def renderer(self) -> str | None:
        value = self._payload.get("renderer")
        return value if isinstance(value, str) else None

    @property
    def renderers(self) -> list[str] | None:
        value = self._payload.get("renderers")
        return value if isinstance(value, list) and all(isinstance(v, str) for v in value) else None

    def duplicate(
        self, *, expected_project_path: str, new_name: str | None = None,
        undo_name: str = "Duplicate composition", timeout_ms: int | None = None,
    ) -> "CompositionProxy":
        """Native composition duplicate; nested source compositions remain shared."""
        target = _a3_id(self.id)
        options = _a3_options(expected_project_path, undo_name)
        if new_name is not None:
            options["newName"] = _a3_name(new_name)
        self._session.require_method("comp", "duplicate")
        payload = self._session.invoke("comp", "duplicate", target, options,
                                       options=_modal_options(command_name=undo_name, timeout_ms=timeout_ms))
        _a3_receipt(payload, "composition")
        if str(payload["id"]) == str(target) or (new_name is not None and payload.get("name") != new_name):
            raise RuntimeError("After Effects duplicate readback unconfirmed; inspect before retrying")
        return CompositionProxy(self._session, payload)

    def update_settings(
        self, settings: dict[str, Any], *, expected_project_path: str,
        undo_name: str = "Update composition settings", timeout_ms: int | None = None,
    ) -> "CompositionProxy":
        """Update allowlisted settings; change the renderer in a separate call from other edits."""
        target = _a3_id(self.id)
        options = _a3_options(expected_project_path, undo_name)
        settings = _a3_settings(settings)
        self._session.require_method("comp", "updateSettings")
        payload = self._session.invoke("comp", "updateSettings", target, settings, options,
                                       options=_modal_options(command_name=undo_name, timeout_ms=timeout_ms))
        _a3_receipt(payload, "composition")
        if str(payload["id"]) != str(target):
            raise RuntimeError("After Effects settings readback unconfirmed; inspect before retrying")
        for key, value in settings.items():
            if key == "renderer":
                matches = _a3_renderer_matches(payload.get(key), payload.get("renderers"), value)
            else:
                matches = _a3_equal(payload.get(key), value)
            if not matches:
                raise RuntimeError("After Effects setting readback unconfirmed: " + key + "; inspect before retrying")
        return CompositionProxy(self._session, payload)

    def updateSettings(
        self, settings: dict[str, Any], *, expectedProjectPath: str,
        undoName: str = "Update composition settings", timeoutMs: int | None = None,
    ) -> "CompositionProxy":
        return self.update_settings(settings, expected_project_path=expectedProjectPath,
                                    undo_name=undoName, timeout_ms=timeoutMs)

    def precompose(
        self, layer_ids: list[Any], name: str, *, expected_project_path: str,
        undo_name: str = "Precompose layers", timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Move the given stable layer IDs into a new composition (all attributes)."""
        target = _a3_id(self.id)
        options = _a3_options(expected_project_path, undo_name)
        options["moveAllAttributes"] = True
        if not isinstance(layer_ids, list) or not layer_ids:
            raise ValueError("Nonempty stable layer ID list required")
        ids = [_a3_id(layer_id) for layer_id in layer_ids]
        if len(set(map(str, ids))) != len(ids):
            raise ValueError("Duplicate stable layer IDs")
        _a3_name(name)
        self._session.require_method("comp", "precompose")
        payload = self._session.invoke("comp", "precompose", target, ids, name, options,
                                       options=_modal_options(command_name=undo_name, timeout_ms=timeout_ms))
        if not isinstance(payload, dict) or payload.get("undoGroupClosed") is not True:
            raise RuntimeError("After Effects precompose outcome unconfirmed; inspect before retrying")
        child = payload.get("composition")
        layer = payload.get("parentLayer")
        _a3_receipt(child, "composition", undo=False)
        try:
            valid = (isinstance(layer, dict) and _a3_id(layer.get("id")) is not None and
                     str(_a3_id(payload.get("parentCompositionId"))) == str(target) and
                     str(_a3_id(layer.get("compId"))) == str(target) and
                     str(_a3_id(layer.get("sourceId"))) == str(child["id"]) and
                     str(child["id"]) != str(target) and child.get("name") == name and
                     type(child.get("numLayers")) is int and child["numLayers"] == len(ids))
        except ValueError:
            valid = False
        if not valid:
            raise RuntimeError("After Effects precompose readback unconfirmed; inspect before retrying")
        return payload

    @property
    def layers(self) -> list["LayerProxy"]:
        payload = self._session.invoke("layer", "getLayers", self._comp_key)
        return [LayerProxy(self._session, layer) for layer in payload or []]

    @property
    def selected_layers(self) -> list["LayerProxy"]:
        payload = self._session.invoke("layer", "getSelected", self._comp_key)
        return [LayerProxy(self._session, layer) for layer in payload or []]

    @property
    def selectedLayers(self) -> list["LayerProxy"]:
        return self.selected_layers

    def get_layer_by_id(self, layer_id: Any) -> "LayerProxy | None":
        payload = self._session.invoke("layer", "getById", self._comp_key, layer_id)
        return LayerProxy(self._session, payload) if payload else None

    def getLayerById(self, layerId: Any) -> "LayerProxy | None":
        return self.get_layer_by_id(layerId)

    def add_text_layer(
        self, text: str, *, name: str | None = None, timeout_ms: int | None = None
    ) -> "LayerProxy":
        payload = self._session.invoke(
            "layer",
            "createText",
            self._comp_key,
            {"text": text, "name": name},
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or {})

    def addTextLayer(
        self, text: str, *, name: str | None = None, timeoutMs: int | None = None
    ) -> "LayerProxy":
        return self.add_text_layer(text, name=name, timeout_ms=timeoutMs)

    def add_solid_layer(
        self,
        color: list[float],
        *,
        name: str = "Solid",
        width: int | None = None,
        height: int | None = None,
        pixel_aspect: float = 1.0,
        duration: float | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        payload = self._session.invoke(
            "layer",
            "createSolid",
            self._comp_key,
            {
                "color": color,
                "name": name,
                "width": width,
                "height": height,
                "pixelAspect": pixel_aspect,
                "duration": duration,
            },
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or {})

    def addSolidLayer(
        self,
        color: list[float],
        *,
        name: str = "Solid",
        width: int | None = None,
        height: int | None = None,
        pixelAspect: float = 1.0,
        duration: float | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.add_solid_layer(
            color,
            name=name,
            width=width,
            height=height,
            pixel_aspect=pixelAspect,
            duration=duration,
            timeout_ms=timeoutMs,
        )

    def add_footage_layer(
        self,
        item: "FootageItemProxy | ProjectItemProxy | Any",
        *,
        duration: float | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        payload = self._session.invoke(
            "layer",
            "createFootage",
            self._comp_key,
            {"item": _facade_key(item), "duration": duration},
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or {})

    def addFootageLayer(
        self,
        item: "FootageItemProxy | ProjectItemProxy | Any",
        *,
        duration: float | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.add_footage_layer(item, duration=duration, timeout_ms=timeoutMs)

    def add_null_layer(
        self,
        *,
        name: str | None = None,
        duration: float | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        """Create a null layer.

        The layer is added to the composition before its name is set and verified.
        If naming or a later verification fails, this call can raise without
        returning a proxy while the new layer may remain in the composition. Do not
        blindly retry creation; query the current layers by stable id, name, or
        expected properties to inspect the state first.
        """
        payload = self._session.invoke(
            "layer",
            "createNull",
            self._comp_key,
            {"name": name, "duration": duration},
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or {})

    def addNullLayer(
        self,
        *,
        name: str | None = None,
        duration: float | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.add_null_layer(name=name, duration=duration, timeout_ms=timeoutMs)

    def add_camera_layer(
        self,
        *,
        name: str | None = None,
        center_point: list[float] | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        payload = self._session.invoke(
            "layer",
            "createCamera",
            self._comp_key,
            {"name": name, "centerPoint": center_point},
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or {})

    def addCameraLayer(
        self,
        *,
        name: str | None = None,
        centerPoint: list[float] | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.add_camera_layer(name=name, center_point=centerPoint, timeout_ms=timeoutMs)

    def add_light_layer(
        self,
        *,
        name: str | None = None,
        center_point: list[float] | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        payload = self._session.invoke(
            "layer",
            "createLight",
            self._comp_key,
            {"name": name, "centerPoint": center_point},
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or {})

    def addLightLayer(
        self,
        *,
        name: str | None = None,
        centerPoint: list[float] | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.add_light_layer(name=name, center_point=centerPoint, timeout_ms=timeoutMs)

    def add_shape_layer(
        self,
        *,
        name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        """Create an empty shape layer.

        The layer is added to the composition before its name is set and verified.
        If naming or a later verification fails, this call can raise without
        returning a proxy while the new layer may remain in the composition. Do not
        blindly retry creation; query the current layers by stable id, name, or
        expected properties to inspect the state first.
        """
        payload = self._session.invoke(
            "layer",
            "createShape",
            self._comp_key,
            {"name": name},
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or {})

    def addShapeLayer(
        self,
        *,
        name: str | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.add_shape_layer(name=name, timeout_ms=timeoutMs)

    def add_to_render_queue(
        self,
        *,
        render_settings_template: str | None = None,
        output_module_template: str | None = None,
        output_path: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
        **settings: Any,
    ) -> "RenderQueueItemProxy":
        payload = self._session.invoke(
            "renderQueue",
            "addComposition",
            {
                "comp": self._comp_key,
                "renderSettingsTemplate": render_settings_template,
                "outputModuleTemplate": output_module_template,
                "outputPath": output_path,
                "settings": settings or None,
            },
            options=_modal_options(command_name=command_name, default_command_name="Add composition to render queue", timeout_ms=timeout_ms),
        )
        return RenderQueueItemProxy(self._session, payload or {})

    def addToRenderQueue(
        self,
        *,
        renderSettingsTemplate: str | None = None,
        outputModuleTemplate: str | None = None,
        outputPath: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
        **settings: Any,
    ) -> "RenderQueueItemProxy":
        return self.add_to_render_queue(
            render_settings_template=renderSettingsTemplate,
            output_module_template=outputModuleTemplate,
            output_path=outputPath,
            command_name=commandName,
            timeout_ms=timeoutMs,
            **settings,
        )

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")

    @property
    def _comp_key(self) -> Any:
        return self.id or self.index or self.name


@dataclass
class FootageItemProxy:
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def type_name(self) -> str | None:
        return self._payload.get("typeName") or self._payload.get("type_name")

    @property
    def typeName(self) -> str | None:
        return self.type_name

    @property
    def item_type(self) -> str | None:
        return self._payload.get("itemType") or self._payload.get("item_type")

    @property
    def itemType(self) -> str | None:
        return self.item_type

    @property
    def parent_folder_id(self) -> Any:
        return self._payload.get("parentFolderId") or self._payload.get("parent_folder_id")

    @property
    def parentFolderId(self) -> Any:
        return self.parent_folder_id

    @property
    def parent_folder_name(self) -> str | None:
        return self._payload.get("parentFolderName") or self._payload.get("parent_folder_name")

    @property
    def parentFolderName(self) -> str | None:
        return self.parent_folder_name

    @property
    def selected(self) -> bool | None:
        return _optional_bool(self._payload.get("selected"))

    @property
    def is_active(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "isActive", "is_active"))

    @property
    def isActive(self) -> bool | None:
        return self.is_active

    @property
    def width(self) -> int | None:
        return _optional_int(self._payload.get("width"))

    @property
    def height(self) -> int | None:
        return _optional_int(self._payload.get("height"))

    @property
    def duration(self) -> float | None:
        return _optional_float(self._payload.get("duration"))

    @property
    def frame_rate(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "frameRate", "frame_rate"))

    @property
    def frameRate(self) -> float | None:
        return self.frame_rate

    @property
    def has_video(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "hasVideo", "has_video"))

    @property
    def hasVideo(self) -> bool | None:
        return self.has_video

    @property
    def has_audio(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "hasAudio", "has_audio"))

    @property
    def hasAudio(self) -> bool | None:
        return self.has_audio

    @property
    def file_path(self) -> str | None:
        return self._payload.get("filePath") or self._payload.get("file_path")

    @property
    def filePath(self) -> str | None:
        return self.file_path

    @property
    def missing_footage(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "missingFootage", "missing_footage"))

    @property
    def missingFootage(self) -> bool | None:
        return self.missing_footage

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class FolderItemProxy:
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def type_name(self) -> str | None:
        return self._payload.get("typeName") or self._payload.get("type_name")

    @property
    def typeName(self) -> str | None:
        return self.type_name

    @property
    def item_type(self) -> str | None:
        return self._payload.get("itemType") or self._payload.get("item_type")

    @property
    def itemType(self) -> str | None:
        return self.item_type

    @property
    def parent_folder_id(self) -> Any:
        return self._payload.get("parentFolderId") or self._payload.get("parent_folder_id")

    @property
    def parentFolderId(self) -> Any:
        return self.parent_folder_id

    @property
    def parent_folder_name(self) -> str | None:
        return self._payload.get("parentFolderName") or self._payload.get("parent_folder_name")

    @property
    def parentFolderName(self) -> str | None:
        return self.parent_folder_name

    @property
    def selected(self) -> bool | None:
        return _optional_bool(self._payload.get("selected"))

    @property
    def is_active(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "isActive", "is_active"))

    @property
    def isActive(self) -> bool | None:
        return self.is_active

    @property
    def item_count(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "itemCount", "item_count"))

    @property
    def itemCount(self) -> int | None:
        return self.item_count

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class LayerProxy:
    _session: AfterEffectsSession
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def type_name(self) -> str | None:
        return self._payload.get("typeName") or self._payload.get("type_name")

    @property
    def typeName(self) -> str | None:
        return self.type_name

    @property
    def layer_type(self) -> str | None:
        return self._payload.get("layerType") or self._payload.get("layer_type")

    @property
    def layerType(self) -> str | None:
        return self.layer_type

    @property
    def comp_id(self) -> Any:
        return self._payload.get("compId") or self._payload.get("comp_id")

    @property
    def compId(self) -> Any:
        return self.comp_id

    @property
    def source_id(self) -> Any:
        return self._payload.get("sourceId") or self._payload.get("source_id")

    @property
    def sourceId(self) -> Any:
        return self.source_id

    @property
    def source_name(self) -> str | None:
        return self._payload.get("sourceName") or self._payload.get("source_name")

    @property
    def sourceName(self) -> str | None:
        return self.source_name

    @property
    def selected(self) -> bool | None:
        return _optional_bool(self._payload.get("selected"))

    @property
    def enabled(self) -> bool | None:
        return _optional_bool(self._payload.get("enabled"))

    @property
    def solo(self) -> bool | None:
        return _optional_bool(self._payload.get("solo"))

    @property
    def locked(self) -> bool | None:
        return _optional_bool(self._payload.get("locked"))

    @property
    def shy(self) -> bool | None:
        return _optional_bool(self._payload.get("shy"))

    @property
    def is_text(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "isText", "is_text"))

    @property
    def isText(self) -> bool | None:
        return self.is_text

    @property
    def three_d_layer(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "threeDLayer", "three_d_layer"))

    @property
    def threeDLayer(self) -> bool | None:
        return self.three_d_layer

    @property
    def null_layer(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "nullLayer", "null_layer"))

    @property
    def nullLayer(self) -> bool | None:
        return self.null_layer

    @property
    def parent_id(self) -> Any:
        return _payload_value(self._payload, "parentId", "parent_id")

    @property
    def parentId(self) -> Any:
        return self.parent_id

    @property
    def parent_name(self) -> str | None:
        return _payload_value(self._payload, "parentName", "parent_name")

    @property
    def parentName(self) -> str | None:
        return self.parent_name

    @property
    def start_time(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "startTime", "start_time"))

    @property
    def startTime(self) -> float | None:
        return self.start_time

    @property
    def in_point(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "inPoint", "in_point"))

    @property
    def inPoint(self) -> float | None:
        return self.in_point

    @property
    def out_point(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "outPoint", "out_point"))

    @property
    def outPoint(self) -> float | None:
        return self.out_point

    @property
    def stretch(self) -> float | None:
        return _optional_float(self._payload.get("stretch"))

    @property
    def width(self) -> int | None:
        return _optional_int(self._payload.get("width"))

    @property
    def height(self) -> int | None:
        return _optional_int(self._payload.get("height"))

    @property
    def has_video(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "hasVideo", "has_video"))

    @property
    def hasVideo(self) -> bool | None:
        return self.has_video

    @property
    def has_audio(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "hasAudio", "has_audio"))

    @property
    def hasAudio(self) -> bool | None:
        return self.has_audio

    @property
    def effects(self) -> list["EffectProxy"]:
        payload = self._session.invoke("effect", "getEffects", self.comp_id, self._layer_key)
        return [EffectProxy(effect) for effect in payload or []]

    @property
    def masks(self) -> list["MaskProxy"]:
        payload = self._session.invoke("mask", "getMasks", self.comp_id, self._layer_key)
        return [MaskProxy(mask) for mask in payload or []]

    @property
    def source_text(self) -> "SourceTextProxy | None":
        payload = self._session.invoke("text", "getSourceText", self.comp_id, self._layer_key)
        return SourceTextProxy(payload) if payload else None

    @property
    def sourceText(self) -> "SourceTextProxy | None":
        return self.source_text

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")

    def get_effect(self, name: str) -> "EffectProxy | None":
        payload = self._session.invoke("effect", "getByName", self.comp_id, self._layer_key, name)
        return EffectProxy(payload) if payload else None

    def getEffect(self, name: str) -> "EffectProxy | None":
        return self.get_effect(name)

    def list_properties(
        self,
        path: list[str | int] | None = None,
        *,
        max_depth: int = 3,
        max_nodes: int = 200,
        only_animated: bool = False,
        include_expressions: bool = True,
        include_hidden: bool = False,
        include_values: bool = False,
        time: float | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Inspect layer properties and metadata read-only with bounded traversal."""
        validated_path = _validate_property_discovery_path(path)
        options_payload = _validate_list_properties_options(
            max_depth=max_depth,
            max_nodes=max_nodes,
            only_animated=only_animated,
            include_expressions=include_expressions,
            include_hidden=include_hidden,
            include_values=include_values,
            time=time,
        )
        return self._property_call(
            "layer",
            "listProperties",
            validated_path,
            options_payload,
            timeout_ms=timeout_ms,
        )

    def listProperties(
        self,
        path: list[str | int] | None = None,
        *,
        maxDepth: int = 3,
        maxNodes: int = 200,
        onlyAnimated: bool = False,
        includeExpressions: bool = True,
        includeHidden: bool = False,
        includeValues: bool = False,
        time: float | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.list_properties(
            path,
            max_depth=maxDepth,
            max_nodes=maxNodes,
            only_animated=onlyAnimated,
            include_expressions=includeExpressions,
            include_hidden=includeHidden,
            include_values=includeValues,
            time=time,
            timeout_ms=timeoutMs,
        )

    def get_property(self, path: list[str | int], *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self._property_call("layer", "getProperty", path, timeout_ms=timeout_ms)

    def getProperty(self, path: list[str | int], *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.get_property(path, timeout_ms=timeoutMs)

    def set_property(self, path: list[str | int], value: Any, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self._property_call("layer", "setProperty", path, value, write=True, timeout_ms=timeout_ms)

    def setProperty(self, path: list[str | int], value: Any, *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.set_property(path, value, timeout_ms=timeoutMs)

    def get_expression(self, path: list[str | int], *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self._property_call("layer", "getExpression", path, timeout_ms=timeout_ms)

    def getExpression(self, path: list[str | int], *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.get_expression(path, timeout_ms=timeoutMs)

    def set_expression(self, path: list[str | int], expression: str, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self._property_call("layer", "setExpression", path, expression, write=True, timeout_ms=timeout_ms)

    def setExpression(self, path: list[str | int], expression: str, *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.set_expression(path, expression, timeout_ms=timeoutMs)

    def add_effect(self, match_name: str, *, timeout_ms: int | None = None) -> "EffectProxy":
        payload = self._property_call("effect", "addEffect", match_name, write=True, timeout_ms=timeout_ms)
        return EffectProxy(payload)

    def addEffect(self, matchName: str, *, timeoutMs: int | None = None) -> "EffectProxy":
        return self.add_effect(matchName, timeout_ms=timeoutMs)

    def remove_effect(self, effect: str | int, *, timeout_ms: int | None = None) -> bool:
        return self._property_call("effect", "removeEffect", effect, write=True, timeout_ms=timeout_ms)

    def removeEffect(self, effect: str | int, *, timeoutMs: int | None = None) -> bool:
        return self.remove_effect(effect, timeout_ms=timeoutMs)

    def get_effect_parameter(self, effect: str | int, path: list[str | int], *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self._property_call("effect", "getParameter", effect, path, timeout_ms=timeout_ms)

    def getEffectParameter(self, effect: str | int, path: list[str | int], *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.get_effect_parameter(effect, path, timeout_ms=timeoutMs)

    def set_effect_parameter(self, effect: str | int, path: list[str | int], value: Any, *, timeout_ms: int | None = None) -> dict[str, Any]:
        return self._property_call("effect", "setParameter", effect, path, value, write=True, timeout_ms=timeout_ms)

    def setEffectParameter(self, effect: str | int, path: list[str | int], value: Any, *, timeoutMs: int | None = None) -> dict[str, Any]:
        return self.set_effect_parameter(effect, path, value, timeout_ms=timeoutMs)

    def _property_call(self, namespace: str, method: str, *args: Any, write: bool = False, timeout_ms: int | None = None) -> Any:
        layer_id = self._stable_layer_id()
        if isinstance(self.comp_id, bool) or not isinstance(self.comp_id, (int, str)) or not self.comp_id:
            raise ValueError("LayerProxy requires a stable composition id")
        self._session.require_method(namespace, method)
        options = _modal_options(timeout_ms=timeout_ms) if write else ({"timeoutMs": timeout_ms} if timeout_ms is not None else None)
        return self._session.invoke(namespace, method, self.comp_id, layer_id, *args, options=options)

    def set_source_text(
        self,
        text: str | None = None,
        *,
        command_name: str | None = None,
        timeout_ms: int | None = None,
        **properties: Any,
    ) -> "SourceTextProxy":
        """Replace text explicitly, or omit it to change style while preserving every key's words.

        Style-only updates require the B3 bridge, stable layer identity, and uniform requested
        style fields. Active expressions, locked layers, and unsupported mixed ranges are refused.
        A host write failure can leave earlier keys changed; inspect before retrying.
        """
        if text is None:
            method, layer_key = "setSourceTextStyle", self._stable_layer_id()
            self._session.require_method("text", method)
            aliases = {"font_size": "fontSize", "fill_color": "fillColor", "stroke_color": "strokeColor"}
            values = {}
            for key, value in properties.items():
                wire_key = aliases.get(key, key)
                if wire_key in values:
                    raise ValueError(f"duplicate text style field: {wire_key}")
                values[wire_key] = value
        else:
            method, layer_key = "setSourceText", self._layer_key
            values = {"text": text, **properties}
        payload = self._session.invoke(
            "text",
            method,
            self.comp_id,
            layer_key,
            values,
            options=_modal_options(command_name=command_name, default_command_name="Set source text", timeout_ms=timeout_ms),
        )
        return SourceTextProxy(payload or {})

    def setSourceText(
        self,
        text: str | None = None,
        *,
        commandName: str | None = None,
        timeoutMs: int | None = None,
        **properties: Any,
    ) -> "SourceTextProxy":
        return self.set_source_text(text, command_name=commandName, timeout_ms=timeoutMs, **properties)

    def set_transform(
        self,
        *,
        position: list[float] | None = None,
        scale: list[float] | None = None,
        rotation: float | None = None,
        opacity: float | None = None,
        anchor_point: list[float] | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        values = {
            key: value
            for key, value in {
                "position": position,
                "scale": scale,
                "rotation": rotation,
                "opacity": opacity,
                "anchor_point": anchor_point,
            }.items()
            if value is not None
        }
        payload = self._session.invoke(
            "layer",
            "setTransform",
            self.comp_id,
            self._layer_key,
            values,
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or self._payload)

    def setTransform(
        self,
        *,
        position: list[float] | None = None,
        scale: list[float] | None = None,
        rotation: float | None = None,
        opacity: float | None = None,
        anchorPoint: list[float] | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.set_transform(
            position=position,
            scale=scale,
            rotation=rotation,
            opacity=opacity,
            anchor_point=anchorPoint,
            timeout_ms=timeoutMs,
        )

    def update_layer(
        self,
        *,
        three_d_layer: bool | None = None,
        parent: Any = _UNSET,
        in_point: float | None = None,
        out_point: float | None = None,
        start_time: float | None = None,
        enabled: bool | None = None,
        locked: bool | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        layer_id = self._stable_layer_id()
        values: dict[str, Any] = {}
        for python_name, payload_name, value in (
            ("three_d_layer", "threeDLayer", three_d_layer),
            ("enabled", "enabled", enabled),
            ("locked", "locked", locked),
        ):
            if value is None:
                continue
            if not isinstance(value, bool):
                raise TypeError(f"{python_name} must be a bool")
            values[payload_name] = value
        for python_name, payload_name, value in (
            ("in_point", "inPoint", in_point),
            ("out_point", "outPoint", out_point),
            ("start_time", "startTime", start_time),
        ):
            if value is not None:
                values[payload_name] = _validate_layer_time(value, python_name)
        if parent is not _UNSET:
            if parent is None:
                values["parent"] = None
            elif isinstance(parent, LayerProxy):
                if self._session is not parent._session:
                    raise ValueError("Layers must belong to the same session")
                if self.comp_id != parent.comp_id:
                    raise ValueError("Layers must belong to the same composition")
                values["parent"] = parent._stable_layer_id()
            else:
                raise TypeError("parent must be a LayerProxy or None")
        payload = self._session.invoke(
            "layer",
            "updateLayer",
            self.comp_id,
            layer_id,
            values,
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or self._payload)

    def updateLayer(
        self,
        *,
        threeDLayer: bool | None = None,
        parent: Any = _UNSET,
        inPoint: float | None = None,
        outPoint: float | None = None,
        startTime: float | None = None,
        enabled: bool | None = None,
        locked: bool | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.update_layer(
            three_d_layer=threeDLayer,
            parent=parent,
            in_point=inPoint,
            out_point=outPoint,
            start_time=startTime,
            enabled=enabled,
            locked=locked,
            timeout_ms=timeoutMs,
        )

    def get_keyframes(
        self,
        property_name: str | list[str | int],
        *,
        timeout_ms: int | None = None,
    ) -> list[dict[str, Any]]:
        if isinstance(property_name, list):
            validated_path = _validate_property_keyframe_path(property_name)
            layer_id = _require_stable_id(self.id, "layer")
            comp_id = _require_stable_id(self.comp_id, "composition")
            # Path-mode keyframe reads require an A2a bridge; check on one capability snapshot
            # so older bridges fail closed instead of coercing the path array to a string.
            _require_methods(self._session, "layer", "removeKeyframes", "getKeyframes")
            payload = self._session.invoke(
                "layer",
                "getKeyframes",
                comp_id,
                layer_id,
                validated_path,
                options={"timeoutMs": timeout_ms} if timeout_ms is not None else None,
            )
            return _validate_keyframe_list_receipt(payload)
        if not isinstance(property_name, str) or not property_name:
            raise ValueError("property_name must be a non-empty string or non-empty property path list")
        if property_name in _EXTENDED_TRANSFORM_MAP:
            layer_id = _require_stable_id(self.id, "layer")
            comp_id = _require_stable_id(self.comp_id, "composition")
            _require_methods(self._session, "layer", "removeKeyframes", "getKeyframes")
            payload = self._session.invoke(
                "layer",
                "getKeyframes",
                comp_id,
                layer_id,
                ["ADBE Transform Group", _EXTENDED_TRANSFORM_MAP[property_name]],
                options={"timeoutMs": timeout_ms} if timeout_ms is not None else None,
            )
            return _validate_keyframe_list_receipt(payload)
        payload = self._session.invoke(
            "layer",
            "getKeyframes",
            self.comp_id,
            self._layer_key,
            property_name,
            options={"timeoutMs": timeout_ms} if timeout_ms is not None else None,
        )
        return list(payload) if isinstance(payload, list) else []

    def getKeyframes(
        self,
        propertyName: str | list[str | int],
        *,
        timeoutMs: int | None = None,
    ) -> list[dict[str, Any]]:
        return self.get_keyframes(propertyName, timeout_ms=timeoutMs)

    def set_keyframes(
        self,
        property_name: str | list[str | int],
        keyframes: list[dict[str, Any]],
        *,
        expected_project_path: str | None = None,
        undo_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "LayerProxy":
        is_list_path = isinstance(property_name, list)
        if not is_list_path and (not isinstance(property_name, str) or not property_name):
            raise ValueError("property_name must be a non-empty string or non-empty property path list")
        if expected_project_path is not None and (not isinstance(expected_project_path, str) or not expected_project_path.strip()):
            raise ValueError("expected_project_path must be a non-empty string or None")
        if undo_name is not None and (not isinstance(undo_name, str) or not undo_name.strip()):
            raise ValueError("undo_name must be a non-empty string or None")
        is_new_alias = (not is_list_path) and (property_name in _EXTENDED_TRANSFORM_MAP)
        is_protected = is_list_path or expected_project_path is not None or undo_name is not None or is_new_alias
        if is_protected:
            if is_list_path:
                validated_path = _validate_property_keyframe_path(property_name)
            else:
                match_name = _LEGACY_TRANSFORM_MAP.get(property_name) or _EXTENDED_TRANSFORM_MAP.get(property_name) or property_name
                validated_path = ["ADBE Transform Group", match_name]
            if not isinstance(keyframes, list) or not keyframes:
                raise ValueError("keyframes must be a non-empty list for protected keyframe writes")
            if len(keyframes) > 10000:
                raise ValueError("keyframes batch exceeds maximum size of 10000")
            if not isinstance(expected_project_path, str) or not expected_project_path.strip():
                raise ValueError("expected_project_path is required for protected keyframe writes")
            layer_id = _require_stable_id(self.id, "layer")
            comp_id = _require_stable_id(self.comp_id, "composition")
            _require_methods(self._session, "layer", "removeKeyframes", "setKeyframesWithOptions")
            # Always emit `path` without legacy `property` so older dispatchers cannot ignore guards.
            request_payload: dict[str, Any] = {
                "path": validated_path,
                "keyframes": keyframes,
                "expectedProjectPath": expected_project_path,
            }
            if undo_name is not None:
                request_payload["undoName"] = undo_name
            payload = self._session.invoke(
                "layer",
                "setKeyframesWithOptions",
                comp_id,
                layer_id,
                request_payload,
                options=_modal_options(
                    command_name=undo_name,
                    default_command_name="Set property keyframes",
                    timeout_ms=timeout_ms,
                ),
            )
            return LayerProxy(self._session, _validate_layer_receipt(payload, comp_id, layer_id, "set_keyframes"))
        # Legacy unguarded Transform path: preserve original compatibility (no 10,000 cap, modal=False).
        curve_fields = (
            "interpolation",
            "inInterpolation",
            "in_interpolation",
            "outInterpolation",
            "out_interpolation",
            "inEase",
            "in_ease",
            "outEase",
            "out_ease",
        )
        if any(
            key.get(field) is not None
            for key in keyframes
            for field in curve_fields
        ):
            # An older dispatcher must reject the entire edit, even if the panel advertised curves.
            method = "setKeyframesWithOptions"
            self._session.require_method("layer", method)
        else:
            method = "setKeyframes"
        payload = self._session.invoke(
            "layer",
            method,
            self.comp_id,
            self._layer_key,
            {"property": property_name, "keyframes": keyframes},
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or self._payload)

    def setKeyframes(
        self,
        propertyName: str | list[str | int],
        keyframes: list[dict[str, Any]],
        *,
        expectedProjectPath: str | None = None,
        undoName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "LayerProxy":
        return self.set_keyframes(
            propertyName,
            keyframes,
            expected_project_path=expectedProjectPath,
            undo_name=undoName,
            timeout_ms=timeoutMs,
        )

    def remove_keyframes(
        self,
        target: str | list[str | int],
        *,
        indices: list[int] | None = None,
        times: list[float] | None = None,
        start_time: float | None = None,
        end_time: float | None = None,
        remove_all: bool = False,
        time_tolerance: float | None = None,
        expected_project_path: str | None = None,
        undo_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Remove keyframes in descending index order inside a single undo group."""
        if not isinstance(expected_project_path, str) or not expected_project_path.strip():
            raise ValueError("expected_project_path is required for remove_keyframes")
        if undo_name is not None and (not isinstance(undo_name, str) or not undo_name.strip()):
            raise ValueError("undo_name must be a non-empty string or None")
        if not isinstance(remove_all, bool):
            raise TypeError("remove_all must be a bool")
        if (start_time is None) != (end_time is None):
            raise ValueError("start_time and end_time must be provided together")
        has_range = start_time is not None and end_time is not None
        selector_count = sum(
            (
                indices is not None,
                times is not None,
                has_range,
                remove_all,
            )
        )
        if selector_count != 1:
            raise ValueError("Specify exactly one selector: indices, times, start_time/end_time, or remove_all=True")
        if time_tolerance is not None and times is None:
            raise ValueError("time_tolerance is only supported with the times selector")
        request_payload: dict[str, Any] = {"expectedProjectPath": expected_project_path}
        if isinstance(target, list):
            request_payload["path"] = _validate_property_keyframe_path(target)
        elif isinstance(target, str) and target:
            request_payload["property"] = target
        else:
            raise ValueError("target must be a non-empty string or non-empty property path list")
        if undo_name is not None:
            request_payload["undoName"] = undo_name
        if time_tolerance is not None:
            if isinstance(time_tolerance, bool) or not isinstance(time_tolerance, (int, float)) or not math.isfinite(float(time_tolerance)):
                raise ValueError("time_tolerance must be a finite number within [0, 0.5]")
            tol = float(time_tolerance)
            if tol < 0.0 or tol > 0.5:
                raise ValueError("time_tolerance must be a finite number within [0, 0.5]")
            request_payload["timeTolerance"] = tol
        validated_indices: list[int] | None = None
        validated_times: list[float] | None = None
        start_f: float | None = None
        end_f: float | None = None
        selector_kind: str
        if indices is not None:
            selector_kind = "indices"
            if not isinstance(indices, list) or not indices:
                raise ValueError("indices must be a non-empty list of 1-based positive integers")
            seen_indices: set[int] = set()
            validated_indices = []
            for idx in indices:
                if isinstance(idx, bool) or not isinstance(idx, int) or idx < 1:
                    raise ValueError("indices must contain 1-based positive integers")
                if idx in seen_indices:
                    raise ValueError(f"duplicate keyframe index: {idx}")
                seen_indices.add(idx)
                validated_indices.append(idx)
            request_payload["indices"] = validated_indices
        elif times is not None:
            selector_kind = "times"
            if not isinstance(times, list) or not times:
                raise ValueError("times must be a non-empty list of finite numbers")
            validated_times = []
            for value in times:
                if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
                    raise ValueError("times must contain finite numbers")
                validated_times.append(float(value))
            request_payload["times"] = validated_times
        elif has_range:
            selector_kind = "range"
            if isinstance(start_time, bool) or not isinstance(start_time, (int, float)) or not math.isfinite(float(start_time)):
                raise ValueError("start_time must be a finite number")
            if isinstance(end_time, bool) or not isinstance(end_time, (int, float)) or not math.isfinite(float(end_time)):
                raise ValueError("end_time must be a finite number")
            start_f = float(start_time)
            end_f = float(end_time)
            if start_f > end_f:
                raise ValueError("start_time must be less than or equal to end_time")
            request_payload["startTime"] = start_f
            request_payload["endTime"] = end_f
        elif remove_all:
            selector_kind = "all"
            request_payload["all"] = True
        else:
            raise ValueError("Specify exactly one selector: indices, times, start_time/end_time, or remove_all=True")
        layer_id = _require_stable_id(self.id, "layer")
        comp_id = _require_stable_id(self.comp_id, "composition")
        _require_methods(self._session, "layer", "removeKeyframes")
        payload = self._session.invoke(
            "layer",
            "removeKeyframes",
            comp_id,
            layer_id,
            request_payload,
            options=_modal_options(
                command_name=undo_name,
                default_command_name="Remove property keyframes",
                timeout_ms=timeout_ms,
            ),
        )
        return _validate_remove_keyframes_receipt(
            payload,
            comp_id,
            layer_id,
            target=request_payload["path"] if "path" in request_payload else target,
            selector_kind=selector_kind,
            indices=validated_indices,
            times=validated_times,
            start_time=start_f,
            end_time=end_f,
            time_tolerance=float(time_tolerance) if time_tolerance is not None else 1e-4,
        )

    def removeKeyframes(
        self,
        target: str | list[str | int],
        *,
        indices: list[int] | None = None,
        times: list[float] | None = None,
        startTime: float | None = None,
        endTime: float | None = None,
        removeAll: bool = False,
        timeTolerance: float | None = None,
        expectedProjectPath: str | None = None,
        undoName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.remove_keyframes(
            target,
            indices=indices,
            times=times,
            start_time=startTime,
            end_time=endTime,
            remove_all=removeAll,
            time_tolerance=timeTolerance,
            expected_project_path=expectedProjectPath,
            undo_name=undoName,
            timeout_ms=timeoutMs,
        )

    def move_to_beginning(self, *, timeout_ms: int | None = None) -> "LayerProxy":
        return self._move("moveToBeginning", timeout_ms=timeout_ms)

    def moveToBeginning(self, *, timeoutMs: int | None = None) -> "LayerProxy":
        return self.move_to_beginning(timeout_ms=timeoutMs)

    def move_to_end(self, *, timeout_ms: int | None = None) -> "LayerProxy":
        return self._move("moveToEnd", timeout_ms=timeout_ms)

    def moveToEnd(self, *, timeoutMs: int | None = None) -> "LayerProxy":
        return self.move_to_end(timeout_ms=timeoutMs)

    def move_before(self, target: "LayerProxy", *, timeout_ms: int | None = None) -> "LayerProxy":
        return self._move_relative("moveBefore", target, timeout_ms=timeout_ms)

    def moveBefore(self, target: "LayerProxy", *, timeoutMs: int | None = None) -> "LayerProxy":
        return self.move_before(target, timeout_ms=timeoutMs)

    def move_after(self, target: "LayerProxy", *, timeout_ms: int | None = None) -> "LayerProxy":
        return self._move_relative("moveAfter", target, timeout_ms=timeout_ms)

    def moveAfter(self, target: "LayerProxy", *, timeoutMs: int | None = None) -> "LayerProxy":
        return self.move_after(target, timeout_ms=timeoutMs)

    def duplicate(self, *, timeout_ms: int | None = None) -> "LayerProxy":
        layer_id = self._stable_layer_id()
        payload = self._session.invoke(
            "layer",
            "duplicate",
            self.comp_id,
            layer_id,
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or {})

    def remove(self, *, timeout_ms: int | None = None) -> bool:
        layer_id = self._stable_layer_id()
        payload = self._session.invoke(
            "layer",
            "remove",
            self.comp_id,
            layer_id,
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return bool(payload)

    def _move(self, method: str, *, timeout_ms: int | None) -> "LayerProxy":
        payload = self._session.invoke(
            "layer",
            method,
            self.comp_id,
            self._layer_key,
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or self._payload)

    def _move_relative(
        self,
        method: str,
        target: "LayerProxy",
        *,
        timeout_ms: int | None,
    ) -> "LayerProxy":
        if not isinstance(target, LayerProxy):
            raise TypeError("target must be a LayerProxy")
        if self.comp_id != target.comp_id:
            raise ValueError("Layers must belong to the same composition")
        payload = self._session.invoke(
            "layer",
            method,
            self.comp_id,
            self._layer_key,
            target._layer_key,
            options=_modal_options(timeout_ms=timeout_ms),
        )
        return LayerProxy(self._session, payload or self._payload)

    @property
    def _layer_key(self) -> Any:
        return self.id or self.index or self.name

    def _stable_layer_id(self) -> Any:
        value = self.id
        if isinstance(value, bool) or not isinstance(value, (int, str)):
            raise ValueError("LayerProxy requires a valid stable layer id")
        if isinstance(value, str):
            if not value.strip():
                raise ValueError("LayerProxy requires a non-empty stable layer id")
            return value
        if value <= 0:
            raise ValueError("LayerProxy requires a positive stable layer id")
        return value


@dataclass
class MaskProxy:
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def mask_mode(self) -> str | None:
        return self._payload.get("maskMode") or self._payload.get("mask_mode")

    @property
    def maskMode(self) -> str | None:
        return self.mask_mode

    @property
    def inverted(self) -> bool | None:
        return _optional_bool(self._payload.get("inverted"))

    @property
    def locked(self) -> bool | None:
        return _optional_bool(self._payload.get("locked"))

    @property
    def roto_bezier(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "rotoBezier", "roto_bezier"))

    @property
    def rotoBezier(self) -> bool | None:
        return self.roto_bezier

    @property
    def opacity(self) -> Any:
        return self._payload.get("opacity")

    @property
    def feather(self) -> Any:
        return self._payload.get("feather")

    @property
    def expansion(self) -> Any:
        return self._payload.get("expansion")

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class EffectProxy:
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def match_name(self) -> str | None:
        return self._payload.get("matchName") or self._payload.get("match_name")

    @property
    def matchName(self) -> str | None:
        return self.match_name

    @property
    def enabled(self) -> bool | None:
        return _optional_bool(self._payload.get("enabled"))

    @property
    def active(self) -> bool | None:
        return _optional_bool(self._payload.get("active"))

    @property
    def selected(self) -> bool | None:
        return _optional_bool(self._payload.get("selected"))

    @property
    def property_count(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "propertyCount", "property_count"))

    @property
    def propertyCount(self) -> int | None:
        return self.property_count

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class SourceTextProxy:
    _payload: dict[str, Any]

    @property
    def text(self) -> str | None:
        return self._payload.get("text")

    @property
    def font(self) -> str | None:
        return self._payload.get("font")

    @property
    def font_size(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "fontSize", "font_size"))

    @property
    def fontSize(self) -> float | None:
        return self.font_size

    @property
    def fill_color(self) -> Any:
        return self._payload.get("fillColor") or self._payload.get("fill_color")

    @property
    def fillColor(self) -> Any:
        return self.fill_color

    @property
    def stroke_color(self) -> Any:
        return self._payload.get("strokeColor") or self._payload.get("stroke_color")

    @property
    def strokeColor(self) -> Any:
        return self.stroke_color

    @property
    def tracking(self) -> Any:
        return self._payload.get("tracking")

    @property
    def justification(self) -> str | None:
        return self._payload.get("justification")

    @property
    def keyframes(self) -> list[dict[str, Any]]:
        """Verified per-key Source Text values returned by style-only edits."""
        return self._payload.get("keyframes") or []

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class RenderQueueProxy:
    _session: AfterEffectsSession
    _payload: dict[str, Any]

    @property
    def num_items(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "numItems", "num_items", "itemCount", "item_count"))

    @property
    def numItems(self) -> int | None:
        return self.num_items

    @property
    def item_count(self) -> int | None:
        return self.num_items

    @property
    def itemCount(self) -> int | None:
        return self.num_items

    @property
    def can_queue_in_ame(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "canQueueInAME", "can_queue_in_ame"))

    @property
    def can_queue_in_a_m_e(self) -> bool | None:
        return self.can_queue_in_ame

    @property
    def canQueueInAME(self) -> bool | None:
        return self.can_queue_in_ame

    @property
    def canQueueInAme(self) -> bool | None:
        return self.can_queue_in_ame

    @property
    def queue_notify(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "queueNotify", "queue_notify"))

    @property
    def queueNotify(self) -> bool | None:
        return self.queue_notify

    @property
    def rendering(self) -> bool | None:
        return _optional_bool(self._payload.get("rendering"))

    @property
    def items(self) -> list["RenderQueueItemProxy"]:
        payload = self._session.invoke("renderQueue", "getItems")
        return [RenderQueueItemProxy(self._session, item) for item in payload or []]

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")

    def refresh(self) -> "RenderQueueProxy":
        payload = self._session.invoke("renderQueue", "get")
        return RenderQueueProxy(self._session, payload or {})

    def get_item_by_index(self, index: int) -> "RenderQueueItemProxy | None":
        payload = self._session.invoke("renderQueue", "getItemByIndex", index)
        return RenderQueueItemProxy(self._session, payload) if payload else None

    def getItemByIndex(self, index: int) -> "RenderQueueItemProxy | None":
        return self.get_item_by_index(index)

    def item(self, index: int) -> "RenderQueueItemProxy | None":
        return self.get_item_by_index(index)

    def add_composition(
        self,
        comp: Any,
        *,
        render_settings_template: str | None = None,
        output_module_template: str | None = None,
        output_path: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
        **settings: Any,
    ) -> "RenderQueueItemProxy":
        payload = self._session.invoke(
            "renderQueue",
            "addComposition",
            {
                "comp": _facade_key(comp),
                "renderSettingsTemplate": render_settings_template,
                "outputModuleTemplate": output_module_template,
                "outputPath": output_path,
                "settings": settings or None,
            },
            options=_modal_options(command_name=command_name, default_command_name="Add composition to render queue", timeout_ms=timeout_ms),
        )
        return RenderQueueItemProxy(self._session, payload or {})

    def addComposition(
        self,
        comp: Any,
        *,
        renderSettingsTemplate: str | None = None,
        outputModuleTemplate: str | None = None,
        outputPath: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
        **settings: Any,
    ) -> "RenderQueueItemProxy":
        return self.add_composition(
            comp,
            render_settings_template=renderSettingsTemplate,
            output_module_template=outputModuleTemplate,
            output_path=outputPath,
            command_name=commandName,
            timeout_ms=timeoutMs,
            **settings,
        )

    def queue_selected_compositions(
        self,
        *,
        render_settings_template: str | None = None,
        output_module_template: str | None = None,
        output_directory: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
        **settings: Any,
    ) -> list["RenderQueueItemProxy"]:
        payload = self._session.invoke(
            "renderQueue",
            "queueSelectedCompositions",
            {
                "renderSettingsTemplate": render_settings_template,
                "outputModuleTemplate": output_module_template,
                "outputDirectory": output_directory,
                "settings": settings or None,
            },
            options=_modal_options(command_name=command_name, default_command_name="Queue selected compositions", timeout_ms=timeout_ms),
        )
        return [RenderQueueItemProxy(self._session, item) for item in payload or []]

    def queueSelectedCompositions(
        self,
        *,
        renderSettingsTemplate: str | None = None,
        outputModuleTemplate: str | None = None,
        outputDirectory: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
        **settings: Any,
    ) -> list["RenderQueueItemProxy"]:
        return self.queue_selected_compositions(
            render_settings_template=renderSettingsTemplate,
            output_module_template=outputModuleTemplate,
            output_directory=outputDirectory,
            command_name=commandName,
            timeout_ms=timeoutMs,
            **settings,
        )

    def render_queue(self, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueProxy":
        payload = self._session.invoke(
            "renderQueue",
            "render",
            options=_modal_options(command_name=command_name, default_command_name="Render queue", timeout_ms=timeout_ms),
        )
        return RenderQueueProxy(self._session, payload or {})

    def render(self, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueProxy":
        return self.render_queue(command_name=command_name, timeout_ms=timeout_ms)

    def renderQueue(self, *, commandName: str | None = None, timeoutMs: int | None = None) -> "RenderQueueProxy":
        return self.render_queue(command_name=commandName, timeout_ms=timeoutMs)

    def pause_rendering(self, pause: bool = True, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueProxy":
        payload = self._session.invoke(
            "renderQueue",
            "pauseRendering",
            pause,
            options=_modal_options(command_name=command_name, default_command_name="Pause render queue", timeout_ms=timeout_ms),
        )
        return RenderQueueProxy(self._session, payload or {})

    def pauseRendering(self, pause: bool = True, *, commandName: str | None = None, timeoutMs: int | None = None) -> "RenderQueueProxy":
        return self.pause_rendering(pause, command_name=commandName, timeout_ms=timeoutMs)

    def stop_rendering(self, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueProxy":
        payload = self._session.invoke(
            "renderQueue",
            "stopRendering",
            options=_modal_options(command_name=command_name, default_command_name="Stop render queue", timeout_ms=timeout_ms),
        )
        return RenderQueueProxy(self._session, payload or {})

    def stopRendering(self, *, commandName: str | None = None, timeoutMs: int | None = None) -> "RenderQueueProxy":
        return self.stop_rendering(command_name=commandName, timeout_ms=timeoutMs)

    def show_window(self, show: bool = True, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueProxy":
        payload = self._session.invoke(
            "renderQueue",
            "showWindow",
            show,
            options=_modal_options(command_name=command_name, default_command_name="Show render queue", timeout_ms=timeout_ms),
        )
        return RenderQueueProxy(self._session, payload or {})

    def showWindow(self, show: bool = True, *, commandName: str | None = None, timeoutMs: int | None = None) -> "RenderQueueProxy":
        return self.show_window(show, command_name=commandName, timeout_ms=timeoutMs)

    def queue_in_ame(
        self,
        render_immediately: bool = False,
        *,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "RenderQueueProxy":
        payload = self._session.invoke(
            "renderQueue",
            "queueInAME",
            render_immediately,
            options=_modal_options(command_name=command_name, default_command_name="Queue in AME", timeout_ms=timeout_ms),
        )
        return RenderQueueProxy(self._session, payload or {})

    def queueInAME(
        self,
        renderImmediately: bool = False,
        *,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "RenderQueueProxy":
        return self.queue_in_ame(renderImmediately, command_name=commandName, timeout_ms=timeoutMs)

    def queue_in_a_m_e(
        self,
        render_immediately: bool = False,
        *,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "RenderQueueProxy":
        return self.queue_in_ame(render_immediately, command_name=command_name, timeout_ms=timeout_ms)

    def set_queue_notify(self, enabled: bool, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueProxy":
        payload = self._session.invoke(
            "renderQueue",
            "setQueueNotify",
            enabled,
            options=_modal_options(command_name=command_name, default_command_name="Set render queue notify", timeout_ms=timeout_ms),
        )
        return RenderQueueProxy(self._session, payload or {})

    def setQueueNotify(self, enabled: bool, *, commandName: str | None = None, timeoutMs: int | None = None) -> "RenderQueueProxy":
        return self.set_queue_notify(enabled, command_name=commandName, timeout_ms=timeoutMs)


@dataclass
class RenderQueueItemProxy:
    _session: AfterEffectsSession
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def comp_id(self) -> Any:
        return self._payload.get("compId") or self._payload.get("comp_id")

    @property
    def compId(self) -> Any:
        return self.comp_id

    @property
    def comp_name(self) -> str | None:
        return self._payload.get("compName") or self._payload.get("comp_name")

    @property
    def compName(self) -> str | None:
        return self.comp_name

    @property
    def status(self) -> str | None:
        return self._payload.get("status")

    @property
    def elapsed_seconds(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "elapsedSeconds", "elapsed_seconds"))

    @property
    def elapsedSeconds(self) -> float | None:
        return self.elapsed_seconds

    @property
    def render(self) -> bool | None:
        return _optional_bool(self._payload.get("render"))

    @property
    def skip_frames(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "skipFrames", "skip_frames"))

    @property
    def skipFrames(self) -> int | None:
        return self.skip_frames

    @property
    def queue_item_notify(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "queueItemNotify", "queue_item_notify"))

    @property
    def queueItemNotify(self) -> bool | None:
        return self.queue_item_notify

    @property
    def time_span_start(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "timeSpanStart", "time_span_start"))

    @property
    def timeSpanStart(self) -> float | None:
        return self.time_span_start

    @property
    def time_span_duration(self) -> float | None:
        return _optional_float(_payload_value(self._payload, "timeSpanDuration", "time_span_duration"))

    @property
    def timeSpanDuration(self) -> float | None:
        return self.time_span_duration

    @property
    def num_output_modules(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "numOutputModules", "num_output_modules"))

    @property
    def numOutputModules(self) -> int | None:
        return self.num_output_modules

    @property
    def templates(self) -> list[str]:
        return [str(item) for item in self._payload.get("templates") or []]

    @property
    def settings(self) -> dict[str, Any] | None:
        value = self._payload.get("settings")
        return value if isinstance(value, dict) else None

    @property
    def output_modules(self) -> list["OutputModuleProxy"]:
        payload = self._session.invoke("outputModule", "getModules", self._item_key)
        return [OutputModuleProxy(self._session, item) for item in payload or []]

    @property
    def outputModules(self) -> list["OutputModuleProxy"]:
        return self.output_modules

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")

    def output_module(self, index: int = 1) -> "OutputModuleProxy | None":
        payload = self._session.invoke("outputModule", "getByIndex", self._item_key, index)
        return OutputModuleProxy(self._session, payload) if payload else None

    def outputModule(self, index: int = 1) -> "OutputModuleProxy | None":
        return self.output_module(index)

    def apply_template(self, name: str, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueItemProxy":
        payload = self._session.invoke(
            "renderQueueItem",
            "applyTemplate",
            self._item_key,
            name,
            options=_modal_options(command_name=command_name, default_command_name="Apply render settings template", timeout_ms=timeout_ms),
        )
        return RenderQueueItemProxy(self._session, payload or {})

    def applyTemplate(self, name: str, *, commandName: str | None = None, timeoutMs: int | None = None) -> "RenderQueueItemProxy":
        return self.apply_template(name, command_name=commandName, timeout_ms=timeoutMs)

    def set_settings(
        self,
        settings: dict[str, Any] | None = None,
        *,
        command_name: str | None = None,
        timeout_ms: int | None = None,
        **kwargs: Any,
    ) -> "RenderQueueItemProxy":
        payload_settings = {**(settings or {}), **kwargs}
        payload = self._session.invoke(
            "renderQueueItem",
            "setSettings",
            self._item_key,
            payload_settings,
            options=_modal_options(command_name=command_name, default_command_name="Set render queue item settings", timeout_ms=timeout_ms),
        )
        return RenderQueueItemProxy(self._session, payload or {})

    def setSettings(
        self,
        settings: dict[str, Any] | None = None,
        *,
        commandName: str | None = None,
        timeoutMs: int | None = None,
        **kwargs: Any,
    ) -> "RenderQueueItemProxy":
        return self.set_settings(settings, command_name=commandName, timeout_ms=timeoutMs, **kwargs)

    def set_render(self, enabled: bool, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueItemProxy":
        payload = self._session.invoke(
            "renderQueueItem",
            "setRender",
            self._item_key,
            enabled,
            options=_modal_options(command_name=command_name, default_command_name="Set render queue item enabled", timeout_ms=timeout_ms),
        )
        return RenderQueueItemProxy(self._session, payload or {})

    def setRender(self, enabled: bool, *, commandName: str | None = None, timeoutMs: int | None = None) -> "RenderQueueItemProxy":
        return self.set_render(enabled, command_name=commandName, timeout_ms=timeoutMs)

    def set_queue_item_notify(self, enabled: bool, *, command_name: str | None = None, timeout_ms: int | None = None) -> "RenderQueueItemProxy":
        payload = self._session.invoke(
            "renderQueueItem",
            "setQueueItemNotify",
            self._item_key,
            enabled,
            options=_modal_options(command_name=command_name, default_command_name="Set render queue item notify", timeout_ms=timeout_ms),
        )
        return RenderQueueItemProxy(self._session, payload or {})

    def setQueueItemNotify(self, enabled: bool, *, commandName: str | None = None, timeoutMs: int | None = None) -> "RenderQueueItemProxy":
        return self.set_queue_item_notify(enabled, command_name=commandName, timeout_ms=timeoutMs)

    @property
    def _item_key(self) -> Any:
        return self.index or self.id or self.comp_id or self.comp_name


@dataclass
class OutputModuleProxy:
    _session: AfterEffectsSession
    _payload: dict[str, Any]

    @property
    def item_index(self) -> int | None:
        return _optional_int(_payload_value(self._payload, "itemIndex", "item_index"))

    @property
    def itemIndex(self) -> int | None:
        return self.item_index

    @property
    def index(self) -> int | None:
        return _optional_int(self._payload.get("index"))

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def file_path(self) -> str | None:
        return self._payload.get("filePath") or self._payload.get("file_path") or self.output_path

    @property
    def filePath(self) -> str | None:
        return self.file_path

    @property
    def output_path(self) -> str | None:
        return self._payload.get("outputPath") or self._payload.get("output_path")

    @property
    def outputPath(self) -> str | None:
        return self.output_path

    @property
    def include_source_xmp(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "includeSourceXMP", "include_source_xmp"))

    @property
    def include_source_x_m_p(self) -> bool | None:
        return self.include_source_xmp

    @property
    def includeSourceXMP(self) -> bool | None:
        return self.include_source_xmp

    @property
    def includeSourceXmp(self) -> bool | None:
        return self.include_source_xmp

    @property
    def post_render_action(self) -> str | None:
        return self._payload.get("postRenderAction") or self._payload.get("post_render_action")

    @property
    def postRenderAction(self) -> str | None:
        return self.post_render_action

    @property
    def templates(self) -> list[str]:
        return [str(item) for item in self._payload.get("templates") or []]

    @property
    def settings(self) -> dict[str, Any] | None:
        value = self._payload.get("settings")
        return value if isinstance(value, dict) else None

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")

    def apply_template(self, name: str, *, command_name: str | None = None, timeout_ms: int | None = None) -> "OutputModuleProxy":
        payload = self._session.invoke(
            "outputModule",
            "applyTemplate",
            self.item_index,
            self.index,
            name,
            options=_modal_options(command_name=command_name, default_command_name="Apply output module template", timeout_ms=timeout_ms),
        )
        return OutputModuleProxy(self._session, payload or {})

    def applyTemplate(self, name: str, *, commandName: str | None = None, timeoutMs: int | None = None) -> "OutputModuleProxy":
        return self.apply_template(name, command_name=commandName, timeout_ms=timeoutMs)

    def set_settings(
        self,
        settings: dict[str, Any] | None = None,
        *,
        command_name: str | None = None,
        timeout_ms: int | None = None,
        **kwargs: Any,
    ) -> "OutputModuleProxy":
        payload_settings = {**(settings or {}), **kwargs}
        payload = self._session.invoke(
            "outputModule",
            "setSettings",
            self.item_index,
            self.index,
            payload_settings,
            options=_modal_options(command_name=command_name, default_command_name="Set output module settings", timeout_ms=timeout_ms),
        )
        return OutputModuleProxy(self._session, payload or {})

    def setSettings(
        self,
        settings: dict[str, Any] | None = None,
        *,
        commandName: str | None = None,
        timeoutMs: int | None = None,
        **kwargs: Any,
    ) -> "OutputModuleProxy":
        return self.set_settings(settings, command_name=commandName, timeout_ms=timeoutMs, **kwargs)

    def set_output_path(self, path: str, *, command_name: str | None = None, timeout_ms: int | None = None) -> "OutputModuleProxy":
        payload = self._session.invoke(
            "outputModule",
            "setOutputPath",
            self.item_index,
            self.index,
            path,
            options=_modal_options(command_name=command_name, default_command_name="Set output path", timeout_ms=timeout_ms),
        )
        return OutputModuleProxy(self._session, payload or {})

    def setOutputPath(self, path: str, *, commandName: str | None = None, timeoutMs: int | None = None) -> "OutputModuleProxy":
        return self.set_output_path(path, command_name=commandName, timeout_ms=timeoutMs)

    def save_as_template(self, name: str, *, command_name: str | None = None, timeout_ms: int | None = None) -> "OutputModuleProxy":
        payload = self._session.invoke(
            "outputModule",
            "saveAsTemplate",
            self.item_index,
            self.index,
            name,
            options=_modal_options(command_name=command_name, default_command_name="Save output module template", timeout_ms=timeout_ms),
        )
        return OutputModuleProxy(self._session, payload or {})

    def saveAsTemplate(self, name: str, *, commandName: str | None = None, timeoutMs: int | None = None) -> "OutputModuleProxy":
        return self.save_as_template(name, command_name=commandName, timeout_ms=timeoutMs)


def connect(
    *,
    broker_url: str | None = None,
    token: str | None = None,
    target: str | None = None,
    timeout: float = 30.0,
) -> AfterEffectsSession:
    return AfterEffects(broker_url=broker_url, token=token, target=target, timeout=timeout)


async def connect_async(
    *,
    broker_url: str | None = None,
    token: str | None = None,
    target: str | None = None,
    timeout: float = 30.0,
) -> AfterEffectsSession:
    return connect(broker_url=broker_url, token=token, target=target, timeout=timeout)


def _optional_int(value: Any) -> int | None:
    if value is None:
        return None
    return int(value)


def _optional_float(value: Any) -> float | None:
    if value is None:
        return None
    return float(value)


def _optional_bool(value: Any) -> bool | None:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, str):
        if value.lower() == "true":
            return True
        if value.lower() == "false":
            return False
    return None



def _a3_id(value: Any) -> Any:
    if (isinstance(value, bool) or not isinstance(value, (int, str)) or
            not str(value).isascii() or not str(value).isdigit() or str(value).startswith("0") or
            len(str(value)) > 16 or int(value) > 9007199254740991):
        raise ValueError("Positive stable After Effects ID required")
    return value


def _a3_name(value: Any) -> str:
    if not isinstance(value, str) or not value.strip() or len(value.encode("utf-16-le")) > 1024:
        raise ValueError("Non-empty After Effects name (at most 512 characters) required")
    return value


def _a3_options(path: Any, undo_name: Any) -> dict[str, Any]:
    if not isinstance(path, str) or not path.strip():
        raise ValueError("Saved expected_project_path required")
    if not isinstance(undo_name, str) or not undo_name.strip() or len(undo_name.encode("utf-16-le")) > 256:
        raise ValueError("Non-empty undo_name (at most 128 characters) required")
    return {"expectedProjectPath": path, "undoName": undo_name}


def _a3_receipt(payload: Any, kind: str, *, undo: bool = True) -> None:
    try:
        valid = (isinstance(payload, dict) and (not undo or payload.get("undoGroupClosed") is True) and
                 payload.get("itemType") == kind and _a3_id(payload.get("id")) is not None)
    except ValueError:
        valid = False
    if not valid:
        raise RuntimeError("After Effects edit outcome unconfirmed; inspect before retrying")


def _a3_equal(actual: Any, wanted: Any) -> bool:
    if isinstance(wanted, bool):
        return actual is wanted
    if isinstance(wanted, (float, int)):
        try:
            return (not isinstance(actual, bool) and isinstance(actual, (int, float)) and
                    math.isfinite(actual) and abs(actual - wanted) <= 1e-6)
        except OverflowError:
            return False
    if isinstance(wanted, list):
        return (isinstance(actual, list) and len(actual) == len(wanted) and
                all(_a3_equal(a, b) for a, b in zip(actual, wanted)))
    return actual == wanted


def _a3_renderer_matches(actual: Any, available: Any, requested: str) -> bool:
    if not isinstance(available, list) or not all(isinstance(v, str) for v in available):
        return False
    known = set(available)
    modern = bool(known & {"ADBE Classic 3d", "ADBE Cinema 4d"})
    legacy = bool(known & {"ADBE Calder", "ADBE Ernst"})
    if modern == legacy:
        return False
    expected = {
        "classic3d": "ADBE Classic 3d" if modern else "ADBE Advanced 3d",
        "advanced3d": "ADBE Advanced 3d" if modern else "ADBE Calder",
        "cinema4d": "ADBE Cinema 4d" if modern else "ADBE Ernst",
    }[requested]
    return expected in known and actual == expected


def _a3_settings(settings: Any) -> dict[str, Any]:
    if not isinstance(settings, dict) or not settings:
        raise ValueError("Nonempty composition settings required")
    aliases = {"frame_rate": "frameRate", "pixel_aspect": "pixelAspect", "bg_color": "bgColor",
               "work_area_start": "workAreaStart", "work_area_duration": "workAreaDuration",
               "display_start_time": "displayStartTime", "motion_blur": "motionBlur",
               "shutter_angle": "shutterAngle"}
    numeric = {"width": (1, 30000, True), "height": (1, 30000, True), "duration": (0, 10800, False),
               "frameRate": (1, 99, False), "pixelAspect": (0.01, 100, False),
               "workAreaStart": (0, 10800, False), "workAreaDuration": (0, 10800, False),
               "displayStartTime": (-10800, 86339, False), "shutterAngle": (0, 720, True)}

    def number(value: Any, bounds: tuple[Any, ...]) -> bool:
        return (not isinstance(value, bool) and isinstance(value, (int, float)) and
                bounds[0] <= value <= bounds[1] and math.isfinite(value) and
                (not bounds[2] or int(value) == value))

    result: dict[str, Any] = {}
    for key, value in settings.items():
        canonical = aliases.get(key, key)
        if canonical in result:
            raise ValueError("Duplicate composition setting: " + str(canonical))
        if canonical in numeric:
            valid = number(value, numeric[canonical])
        elif canonical == "name":
            _a3_name(value)
            valid = True
        elif canonical == "bgColor":
            valid = isinstance(value, list) and len(value) == 3 and all(number(v, (0, 1, False)) for v in value)
        elif canonical == "motionBlur":
            valid = isinstance(value, bool)
        elif canonical == "renderer":
            valid = value in ("classic3d", "advanced3d", "cinema4d")
        else:
            valid = False
        if not valid:
            raise ValueError("Unsupported or invalid composition setting: " + str(key))
        result[canonical] = value
    return result

def _modal_options(
    *,
    command_name: str | None = None,
    default_command_name: str | None = None,
    timeout_ms: int | None = None,
) -> dict[str, Any]:
    active_command = command_name or default_command_name
    options: dict[str, Any] = {"modal": active_command is not None}
    if active_command:
        options["commandName"] = active_command
    if timeout_ms is not None:
        options["timeoutMs"] = timeout_ms
    return options


def _payload_value(payload: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in payload:
            return payload[key]
    return None


def _facade_key(value: Any) -> Any:
    for key in ("id", "index", "name"):
        if hasattr(value, key):
            candidate = getattr(value, key)
            if candidate is not None:
                return candidate
    return value


def _validate_layer_time(value: Any, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
        raise ValueError(f"{name} must be a finite number")
    number = float(value)
    if number < -10800.0 or number > 10800.0:
        raise ValueError(f"{name} must be within [-10800, 10800]")
    return number


_LIST_PROPERTIES_MAX_DEPTH_LIMIT = 16
_LIST_PROPERTIES_MAX_NODES_LIMIT = 2000


_LEGACY_TRANSFORM_MAP: dict[str, str] = {
    "anchor_point": "ADBE Anchor Point",
    "position": "ADBE Position",
    "scale": "ADBE Scale",
    "rotation": "ADBE Rotate Z",
    "opacity": "ADBE Opacity",
    "ADBE Anchor Point": "ADBE Anchor Point",
    "ADBE Position": "ADBE Position",
    "ADBE Scale": "ADBE Scale",
    "ADBE Rotate Z": "ADBE Rotate Z",
    "ADBE Opacity": "ADBE Opacity",
}

_EXTENDED_TRANSFORM_MAP: dict[str, str] = {
    "x_rotation": "ADBE Rotate X",
    "y_rotation": "ADBE Rotate Y",
    "z_rotation": "ADBE Rotate Z",
    "orientation": "ADBE Orientation",
    "x_position": "ADBE Position_0",
    "y_position": "ADBE Position_1",
    "z_position": "ADBE Position_2",
}

_NON_SPATIAL_TRANSFORM_MATCH_NAMES = {
    "ADBE Scale",
    "ADBE Orientation",
    "ADBE Rotate X",
    "ADBE Rotate Y",
    "ADBE Rotate Z",
    "ADBE Opacity",
    "ADBE Position_0",
    "ADBE Position_1",
    "ADBE Position_2",
}


def _is_known_non_spatial_keyframe_target(
    target: str | list[str | int],
    path: list[str | int],
    receipt_match_name: str | None,
    resolved_segments: list[dict[str, Any]] | None,
    receipt_prop_name: str | None = None,
) -> bool:
    root_mn: str | None = None
    seg_leaf_mn: str | None = None
    seg_leaf_nm: str | None = None
    if resolved_segments:
        raw_root_mn = resolved_segments[0].get("matchName")
        if isinstance(raw_root_mn, str) and raw_root_mn:
            root_mn = raw_root_mn
        raw_leaf_mn = resolved_segments[-1].get("matchName")
        if isinstance(raw_leaf_mn, str) and raw_leaf_mn:
            seg_leaf_mn = raw_leaf_mn
        raw_leaf_nm = resolved_segments[-1].get("name")
        if isinstance(raw_leaf_nm, str) and raw_leaf_nm:
            seg_leaf_nm = raw_leaf_nm
    if root_mn is None and isinstance(path[0], str) and path[0]:
        root_mn = path[0]
    leaf_mns: set[str] = set()
    if receipt_match_name:
        leaf_mns.add(receipt_match_name)
    if seg_leaf_mn:
        leaf_mns.add(seg_leaf_mn)
    if isinstance(path[-1], str) and path[-1]:
        leaf_mns.add(path[-1])
    if isinstance(target, str):
        alias_mn = _LEGACY_TRANSFORM_MAP.get(target) or _EXTENDED_TRANSFORM_MAP.get(target)
        if alias_mn:
            leaf_mns.add(alias_mn)
    if leaf_mns & _NON_SPATIAL_TRANSFORM_MATCH_NAMES:
        return True
    if (
        len(path) == 2
        and root_mn == "ADBE Transform Group"
        and not receipt_match_name
        and not seg_leaf_mn
    ):
        leaf_display_names: set[str] = set()
        if isinstance(path[1], str) and path[1]:
            leaf_display_names.add(path[1])
        if seg_leaf_nm:
            leaf_display_names.add(seg_leaf_nm)
        if isinstance(receipt_prop_name, str) and receipt_prop_name:
            leaf_display_names.add(receipt_prop_name)
        if leaf_display_names & {"Scale", "Orientation"}:
            return True
    return False


def _require_stable_id(value: Any, label: str) -> int | str:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise ValueError(f"LayerProxy requires a valid stable {label} id")
    text = str(value)
    if not text.isdigit() or text.startswith("0") or int(text) > 9007199254740991:
        raise ValueError(f"LayerProxy requires a positive stable {label} id")
    return value


def _require_methods(session: AfterEffectsSession, namespace: str, *methods: str) -> None:
    capabilities = session.capabilities()
    if capabilities is None:
        raise CapabilityError(
            f"no bridge capabilities are available for host '{session.host}' "
            f"target '{getattr(session.client, 'target', 'default')}'"
        )
    if not capabilities.supports_namespace(namespace):
        raise CapabilityError(
            f"host '{session.host}' bridge does not support namespace '{namespace}'",
            data={"host": session.host, "namespace": namespace, "target": capabilities.target},
        )
    for method in methods:
        if not capabilities.supports_method(namespace, method):
            raise CapabilityError(
                f"host '{session.host}' bridge does not support method '{namespace}.{method}'",
                data={"host": session.host, "namespace": namespace, "method": method, "target": capabilities.target},
            )


def _same_id(actual: Any, expected: Any) -> bool:
    if isinstance(actual, bool) or not isinstance(actual, (int, str)):
        return False
    return str(actual) == str(expected)


def _is_valid_keyframe_value(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, (int, float)):
        return math.isfinite(float(value))
    if isinstance(value, list) and len(value) > 0:
        return all(
            not isinstance(v, bool) and isinstance(v, (int, float)) and math.isfinite(float(v))
            for v in value
        )
    return False


_VALID_KEYFRAME_INTERPS = {"LINEAR", "BEZIER", "HOLD"}


def _validate_keyframe_list_receipt(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, list):
        raise RuntimeError("After Effects get_keyframes returned an invalid receipt (expected list)")
    prev_time: float | None = None
    for idx, item in enumerate(payload):
        if not isinstance(item, dict):
            raise RuntimeError(f"After Effects get_keyframes receipt item[{idx}] must be a dict")
        key_index = item.get("index")
        key_time = item.get("time")
        if isinstance(key_index, bool) or not isinstance(key_index, int) or key_index != idx + 1:
            raise RuntimeError(f"After Effects get_keyframes receipt item[{idx}] has invalid or non-contiguous index")
        if isinstance(key_time, bool) or not isinstance(key_time, (int, float)) or not math.isfinite(float(key_time)):
            raise RuntimeError(f"After Effects get_keyframes receipt item[{idx}] has invalid time")
        key_time_f = float(key_time)
        if prev_time is not None and key_time_f <= prev_time:
            raise RuntimeError(f"After Effects get_keyframes receipt item[{idx}] has non-increasing time")
        prev_time = key_time_f
        if "value" not in item or not _is_valid_keyframe_value(item["value"]):
            raise RuntimeError(f"After Effects get_keyframes receipt item[{idx}] has missing or invalid value")
        for interp_key in ("inInterpolation", "outInterpolation"):
            interp_val = item.get(interp_key)
            if interp_val is not None and (not isinstance(interp_val, str) or interp_val not in _VALID_KEYFRAME_INTERPS):
                raise RuntimeError(f"After Effects get_keyframes receipt item[{idx}] has invalid {interp_key}")
    return list(payload)


def _validate_layer_receipt(payload: Any, expected_comp_id: Any, expected_layer_id: Any, op_name: str) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise RuntimeError(f"After Effects {op_name} returned an invalid or empty receipt; inspect the layer before retrying")
    actual_comp = _payload_value(payload, "compId", "comp_id")
    actual_layer = payload.get("id")
    if not _same_id(actual_comp, expected_comp_id) or not _same_id(actual_layer, expected_layer_id):
        raise RuntimeError(
            f"After Effects {op_name} receipt target mismatch "
            f"(expected comp={expected_comp_id} layer={expected_layer_id}, "
            f"got comp={actual_comp} layer={actual_layer}); inspect the layer before retrying"
        )
    return payload


_KNOWN_AE_ROOT_GROUPS = {
    "ADBE Effect Parade",
    "ADBE Transform Group",
    "ADBE Root Vectors Group",
    "ADBE Mask Parade",
    "ADBE Text Properties",
    "ADBE Camera Options Group",
    "ADBE Light Options Group",
    "ADBE Material Options Group",
    "ADBE Audio Group",
    "ADBE Layer Styles",
    "ADBE Extrsn Options Group",
}


def _validate_remove_keyframes_receipt(
    payload: Any,
    expected_comp_id: Any,
    expected_layer_id: Any,
    *,
    target: str | list[str | int],
    selector_kind: str,
    indices: list[int] | None = None,
    times: list[float] | None = None,
    start_time: float | None = None,
    end_time: float | None = None,
    time_tolerance: float = 1e-4,
) -> dict[str, Any]:
    hint = "removal may have occurred; inspect the layer before retrying"
    if not isinstance(payload, dict):
        raise RuntimeError(f"After Effects remove_keyframes returned an invalid or empty receipt; {hint}")
    if not _same_id(payload.get("compId"), expected_comp_id) or not _same_id(payload.get("layerId"), expected_layer_id):
        raise RuntimeError(f"After Effects remove_keyframes receipt target mismatch; {hint}")
    path = payload.get("path")
    if not isinstance(path, list) or not path:
        raise RuntimeError(f"After Effects remove_keyframes receipt missing path; {hint}")
    for seg in path:
        if isinstance(seg, str):
            if not seg:
                raise RuntimeError(f"After Effects remove_keyframes receipt contains empty path segment; {hint}")
        elif isinstance(seg, int) and not isinstance(seg, bool):
            if seg < 1:
                raise RuntimeError(f"After Effects remove_keyframes receipt contains invalid path index; {hint}")
        else:
            raise RuntimeError(f"After Effects remove_keyframes receipt contains invalid path segment; {hint}")
    receipt_match_name = payload.get("matchName")
    if receipt_match_name is not None and not isinstance(receipt_match_name, str):
        raise RuntimeError(f"After Effects remove_keyframes receipt has invalid matchName; {hint}")
    receipt_prop_name = payload.get("propertyName")
    if receipt_prop_name is not None and not isinstance(receipt_prop_name, str):
        raise RuntimeError(f"After Effects remove_keyframes receipt has invalid propertyName; {hint}")
    resolved_segments = payload.get("resolvedSegments")
    if resolved_segments is not None:
        if not isinstance(resolved_segments, list) or len(resolved_segments) != len(path):
            raise RuntimeError(f"After Effects remove_keyframes receipt has invalid resolvedSegments; {hint}")
        for idx, seg_info in enumerate(resolved_segments):
            if not isinstance(seg_info, dict):
                raise RuntimeError(f"After Effects remove_keyframes receipt has invalid resolvedSegments entry; {hint}")
            matched_by = seg_info.get("matchedBy")
            if not isinstance(matched_by, str) or matched_by not in {"index", "matchName", "name"}:
                raise RuntimeError(f"After Effects remove_keyframes receipt has invalid resolvedSegments matchedBy; {hint}")
            seg_mn = seg_info.get("matchName")
            seg_nm = seg_info.get("name")
            if seg_mn is not None and not isinstance(seg_mn, str):
                raise RuntimeError(f"After Effects remove_keyframes receipt has invalid resolvedSegments matchName; {hint}")
            if seg_nm is not None and not isinstance(seg_nm, str):
                raise RuntimeError(f"After Effects remove_keyframes receipt has invalid resolvedSegments name; {hint}")
            rec_seg = path[idx]
            if isinstance(rec_seg, str):
                if seg_mn:
                    if rec_seg != seg_mn:
                        raise RuntimeError(f"After Effects remove_keyframes receipt path segment conflicts with resolvedSegments matchName; {hint}")
                elif seg_nm:
                    if rec_seg != seg_nm:
                        raise RuntimeError(f"After Effects remove_keyframes receipt path segment conflicts with resolvedSegments name; {hint}")
                else:
                    raise RuntimeError(f"After Effects remove_keyframes receipt path segment uncorroborated by resolvedSegments; {hint}")
    # Cross-check canonical leaf path against top-level matchName even when resolvedSegments is absent.
    if isinstance(path[-1], str) and receipt_match_name and path[-1] != receipt_match_name:
        raise RuntimeError(f"After Effects remove_keyframes receipt path leaf conflicts with matchName; {hint}")
    if resolved_segments is not None:
        leaf_seg = resolved_segments[-1]
        leaf_mn = leaf_seg.get("matchName")
        leaf_nm = leaf_seg.get("name")
        if receipt_match_name and leaf_mn and receipt_match_name != leaf_mn:
            raise RuntimeError(f"After Effects remove_keyframes receipt matchName conflicts with resolvedSegments leaf; {hint}")
        if receipt_prop_name and leaf_nm and receipt_prop_name != leaf_nm:
            raise RuntimeError(f"After Effects remove_keyframes receipt propertyName conflicts with resolvedSegments leaf; {hint}")
    if isinstance(target, str):
        if len(path) != 2 or path[0] != "ADBE Transform Group":
            raise RuntimeError(f"After Effects remove_keyframes receipt path mismatch for Transform target; {hint}")
        is_alias_or_known = target in _LEGACY_TRANSFORM_MAP or target in _EXTENDED_TRANSFORM_MAP
        if is_alias_or_known:
            expected_mn = _LEGACY_TRANSFORM_MAP.get(target) or _EXTENDED_TRANSFORM_MAP.get(target)
            if path[1] != expected_mn:
                raise RuntimeError(f"After Effects remove_keyframes receipt Transform matchName mismatch; {hint}")
            if receipt_match_name and receipt_match_name != expected_mn:
                raise RuntimeError(f"After Effects remove_keyframes receipt matchName mismatch; {hint}")
            if resolved_segments is not None:
                if resolved_segments[0].get("matchedBy") != "matchName" or resolved_segments[0].get("matchName") != "ADBE Transform Group":
                    raise RuntimeError(f"After Effects remove_keyframes receipt Transform root segment mismatch; {hint}")
                if resolved_segments[1].get("matchedBy") != "matchName" or resolved_segments[1].get("matchName") != expected_mn:
                    raise RuntimeError(f"After Effects remove_keyframes receipt Transform leaf segment mismatch; {hint}")
        else:
            if resolved_segments is not None:
                if resolved_segments[0].get("matchedBy") != "matchName" or resolved_segments[0].get("matchName") != "ADBE Transform Group":
                    raise RuntimeError(f"After Effects remove_keyframes receipt Transform root segment mismatch; {hint}")
                leaf_seg = resolved_segments[1]
                leaf_by = leaf_seg.get("matchedBy")
                if leaf_by == "matchName":
                    if leaf_seg.get("matchName") != target:
                        raise RuntimeError(f"After Effects remove_keyframes receipt Transform leaf matchName mismatch; {hint}")
                elif leaf_by == "name":
                    if leaf_seg.get("name") != target:
                        raise RuntimeError(f"After Effects remove_keyframes receipt Transform leaf name mismatch; {hint}")
                else:
                    raise RuntimeError(f"After Effects remove_keyframes receipt unexpected matchedBy for Transform target; {hint}")
            leaf_candidates = {
                v for v in (
                    path[-1] if isinstance(path[-1], str) else None,
                    receipt_match_name or None,
                    receipt_prop_name or None,
                )
                if v
            }
            if target not in leaf_candidates:
                raise RuntimeError(f"After Effects remove_keyframes receipt Transform leaf mismatch; {hint}")
    elif isinstance(target, list):
        if len(path) != len(target):
            raise RuntimeError(f"After Effects remove_keyframes receipt path length mismatch; {hint}")
        for idx, req_seg in enumerate(target):
            rec_seg = path[idx]
            if isinstance(req_seg, int) and not isinstance(req_seg, bool):
                if isinstance(rec_seg, bool) or not isinstance(rec_seg, int) or rec_seg != req_seg:
                    raise RuntimeError(f"After Effects remove_keyframes receipt path index mismatch; {hint}")
                if resolved_segments is not None and resolved_segments[idx].get("matchedBy") != "index":
                    raise RuntimeError(f"After Effects remove_keyframes receipt resolvedSegments index mismatch; {hint}")
            elif isinstance(req_seg, str):
                if resolved_segments is not None:
                    seg_info = resolved_segments[idx]
                    matched_by = seg_info.get("matchedBy")
                    if matched_by == "matchName":
                        if seg_info.get("matchName") != req_seg:
                            raise RuntimeError(f"After Effects remove_keyframes receipt segment matchName mismatch; {hint}")
                        if isinstance(rec_seg, str) and rec_seg != req_seg:
                            raise RuntimeError(f"After Effects remove_keyframes receipt path matchName mismatch; {hint}")
                    elif matched_by == "name":
                        if seg_info.get("name") != req_seg:
                            raise RuntimeError(f"After Effects remove_keyframes receipt segment name mismatch; {hint}")
                    else:
                        raise RuntimeError(f"After Effects remove_keyframes receipt unexpected matchedBy for string segment; {hint}")
                elif idx == 0 and req_seg in _KNOWN_AE_ROOT_GROUPS and isinstance(rec_seg, str) and rec_seg != req_seg:
                    raise RuntimeError(f"After Effects remove_keyframes receipt root group mismatch; {hint}")
        if isinstance(target[-1], str):
            if resolved_segments is not None:
                leaf_by = resolved_segments[-1].get("matchedBy")
                if leaf_by == "matchName" and receipt_match_name and receipt_match_name != target[-1]:
                    raise RuntimeError(f"After Effects remove_keyframes receipt leaf matchName mismatch; {hint}")
                if leaf_by == "name" and receipt_prop_name and receipt_prop_name != target[-1]:
                    raise RuntimeError(f"After Effects remove_keyframes receipt leaf propertyName mismatch; {hint}")
            leaf_candidates = {
                v for v in (
                    path[-1] if isinstance(path[-1], str) else None,
                    receipt_match_name or None,
                    receipt_prop_name or None,
                )
                if v
            }
            if target[-1] not in leaf_candidates:
                raise RuntimeError(f"After Effects remove_keyframes receipt leaf identity mismatch; {hint}")
    removed_count = payload.get("removedCount")
    remaining_count = payload.get("remainingCount")
    if isinstance(removed_count, bool) or not isinstance(removed_count, int) or removed_count < 0:
        raise RuntimeError(f"After Effects remove_keyframes receipt has invalid removedCount; {hint}")
    if isinstance(remaining_count, bool) or not isinstance(remaining_count, int) or remaining_count < 0:
        raise RuntimeError(f"After Effects remove_keyframes receipt has invalid remainingCount; {hint}")
    total_before = removed_count + remaining_count
    removed_indices = payload.get("removedIndices")
    removed_times = payload.get("removedTimes")
    remaining_keyframes = payload.get("remainingKeyframes")
    if not isinstance(removed_indices, list) or len(removed_indices) != removed_count:
        raise RuntimeError(f"After Effects remove_keyframes receipt has invalid removedIndices; {hint}")
    prev_idx = 0
    for idx in removed_indices:
        if isinstance(idx, bool) or not isinstance(idx, int) or idx < 1 or idx > total_before or idx <= prev_idx:
            raise RuntimeError(f"After Effects remove_keyframes receipt contains invalid, duplicate, out-of-range, or unsorted removedIndex; {hint}")
        prev_idx = idx
    if not isinstance(removed_times, list) or len(removed_times) != removed_count:
        raise RuntimeError(f"After Effects remove_keyframes receipt has invalid removedTimes; {hint}")
    removed_times_f: list[float] = []
    prev_rt: float | None = None
    for value in removed_times:
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(float(value)):
            raise RuntimeError(f"After Effects remove_keyframes receipt contains invalid removedTime; {hint}")
        rt = float(value)
        if prev_rt is not None and rt <= prev_rt:
            raise RuntimeError(f"After Effects remove_keyframes receipt contains non-increasing removedTimes; {hint}")
        prev_rt = rt
        removed_times_f.append(rt)
    try:
        validated_remaining = _validate_keyframe_list_receipt(remaining_keyframes)
    except RuntimeError as exc:
        raise RuntimeError(f"After Effects remove_keyframes receipt remainingKeyframes invalid ({exc}); {hint}") from exc
    if len(validated_remaining) != remaining_count:
        raise RuntimeError(f"After Effects remove_keyframes receipt remainingKeyframes length mismatch; {hint}")
    retimed_prev_by_remaining_idx: dict[int, float] = {}
    if "retimedRemainingKeys" in payload and payload.get("retimedRemainingKeys") is not None:
        retimed_raw = payload.get("retimedRemainingKeys")
        if not isinstance(retimed_raw, list):
            raise RuntimeError(f"After Effects remove_keyframes receipt has invalid retimedRemainingKeys; {hint}")
        if retimed_raw and removed_count == 0:
            raise RuntimeError(f"After Effects remove_keyframes receipt reports retimed keys with zero removals; {hint}")
        if retimed_raw and _is_known_non_spatial_keyframe_target(
            target, path, receipt_match_name, resolved_segments, receipt_prop_name
        ):
            raise RuntimeError(f"After Effects remove_keyframes receipt reports retimed keys on non-spatial property; {hint}")
        prev_retimed_idx = 0
        for entry in retimed_raw:
            if not isinstance(entry, dict) or set(entry.keys()) != {"index", "previousTime", "time"}:
                raise RuntimeError(f"After Effects remove_keyframes receipt has invalid retimedRemainingKeys entry; {hint}")
            rem_idx = entry["index"]
            prev_t = entry["previousTime"]
            new_t = entry["time"]
            if isinstance(rem_idx, bool) or not isinstance(rem_idx, int) or rem_idx < 1 or rem_idx > remaining_count or rem_idx <= prev_retimed_idx:
                raise RuntimeError(f"After Effects remove_keyframes receipt has invalid, duplicate, or unsorted retimed index; {hint}")
            if isinstance(prev_t, bool) or not isinstance(prev_t, (int, float)) or not math.isfinite(float(prev_t)):
                raise RuntimeError(f"After Effects remove_keyframes receipt has invalid retimed previousTime; {hint}")
            if isinstance(new_t, bool) or not isinstance(new_t, (int, float)) or not math.isfinite(float(new_t)):
                raise RuntimeError(f"After Effects remove_keyframes receipt has invalid retimed time; {hint}")
            prev_t_f = float(prev_t)
            new_t_f = float(new_t)
            rem_item = validated_remaining[rem_idx - 1]
            if new_t_f != float(rem_item["time"]) or prev_t_f == new_t_f:
                raise RuntimeError(f"After Effects remove_keyframes receipt retimedRemainingKeys conflicts with remainingKeyframes; {hint}")
            rem_val = rem_item["value"]
            if not isinstance(rem_val, list) or len(rem_val) not in (2, 3):
                raise RuntimeError(f"After Effects remove_keyframes receipt reports retimed non-spatial keyframe; {hint}")
            prev_retimed_idx = rem_idx
            retimed_prev_by_remaining_idx[rem_idx] = prev_t_f
    # Verify reconstructed pre-removal timeline is strictly increasing.
    rm_pos = 0
    rem_pos = 0
    prev_slot_time: float | None = None
    slot_times: list[float] = []
    pre_removal_remaining_times: list[float] = []
    for slot in range(1, total_before + 1):
        if rm_pos < removed_count and removed_indices[rm_pos] == slot:
            slot_time = removed_times_f[rm_pos]
            rm_pos += 1
        elif rem_pos < remaining_count:
            rem_index_1based = rem_pos + 1
            if rem_index_1based in retimed_prev_by_remaining_idx:
                if slot <= 1 or slot >= total_before:
                    raise RuntimeError(f"After Effects remove_keyframes receipt reports retimed boundary keyframe; {hint}")
                slot_time = retimed_prev_by_remaining_idx[rem_index_1based]
            else:
                slot_time = float(validated_remaining[rem_pos]["time"])
            pre_removal_remaining_times.append(slot_time)
            rem_pos += 1
        else:
            raise RuntimeError(f"After Effects remove_keyframes receipt timeline reconstruction mismatch; {hint}")
        if prev_slot_time is not None and slot_time <= prev_slot_time:
            raise RuntimeError(f"After Effects remove_keyframes receipt timeline is inconsistent with removed/remaining keys; {hint}")
        prev_slot_time = slot_time
        slot_times.append(slot_time)
    if rm_pos != removed_count or rem_pos != remaining_count:
        raise RuntimeError(f"After Effects remove_keyframes receipt timeline count mismatch; {hint}")
    if selector_kind == "indices":
        if indices is None or removed_indices != sorted(indices):
            raise RuntimeError(f"After Effects remove_keyframes receipt removedIndices do not match requested indices; {hint}")
    elif selector_kind == "times":
        if times is None or removed_count != len(times):
            raise RuntimeError(f"After Effects remove_keyframes receipt removedCount does not match requested times; {hint}")
        matched_indices: set[int] = set()
        n_slots = len(slot_times)
        for req_t in times:
            pivot = bisect.bisect_left(slot_times, req_t)
            left = pivot
            while left > 0 and abs(slot_times[left - 1] - req_t) <= time_tolerance:
                left -= 1
            right = pivot
            while right < n_slots and abs(slot_times[right] - req_t) <= time_tolerance:
                right += 1
            if right - left != 1:
                raise RuntimeError(f"After Effects remove_keyframes receipt times selector is missing or ambiguous against timeline; {hint}")
            hit_idx = left + 1
            if hit_idx in matched_indices:
                raise RuntimeError(f"After Effects remove_keyframes receipt times selector matched duplicate index; {hint}")
            matched_indices.add(hit_idx)
        if sorted(matched_indices) != removed_indices:
            raise RuntimeError(f"After Effects remove_keyframes receipt removedIndices do not match unique times matches; {hint}")
    elif selector_kind == "range":
        if start_time is None or end_time is None:
            raise RuntimeError("After Effects remove_keyframes missing range bounds for receipt verification")
        for rt in removed_times_f:
            if rt < start_time or rt > end_time:
                raise RuntimeError(f"After Effects remove_keyframes receipt removedTime lies outside requested range; {hint}")
        for rkt in pre_removal_remaining_times:
            if start_time <= rkt <= end_time:
                raise RuntimeError(f"After Effects remove_keyframes receipt remaining key lies inside requested range; {hint}")
    elif selector_kind == "all":
        if remaining_count != 0 or len(validated_remaining) != 0:
            raise RuntimeError(f"After Effects remove_keyframes receipt still has remaining keys after remove_all; {hint}")
    return payload


def _validate_property_keyframe_path(path: list[str | int]) -> list[str | int]:
    validated = _validate_property_discovery_path(path)
    if not validated:
        raise ValueError("property path must be a non-empty list")
    return validated


def _validate_property_discovery_path(path: list[str | int] | None) -> list[str | int]:
    if path is None:
        return []
    if not isinstance(path, list):
        raise TypeError("path must be a list of property names, matchNames, or 1-based indices")
    validated: list[str | int] = []
    for segment in path:
        if isinstance(segment, str):
            if not segment:
                raise ValueError("path segments must be non-empty strings or positive integers")
            validated.append(segment)
        elif isinstance(segment, int) and not isinstance(segment, bool):
            if segment < 1:
                raise ValueError("integer path segments must be 1-based positive integers")
            validated.append(segment)
        else:
            raise ValueError("path segments must be non-empty strings or positive integers")
    return validated


def _validate_list_properties_options(
    *,
    max_depth: int,
    max_nodes: int,
    only_animated: bool,
    include_expressions: bool,
    include_hidden: bool,
    include_values: bool = False,
    time: float | None = None,
) -> dict[str, Any]:
    if isinstance(max_depth, bool) or not isinstance(max_depth, int) or max_depth < 0 or max_depth > _LIST_PROPERTIES_MAX_DEPTH_LIMIT:
        raise ValueError(f"max_depth must be an integer within [0, {_LIST_PROPERTIES_MAX_DEPTH_LIMIT}]")
    if isinstance(max_nodes, bool) or not isinstance(max_nodes, int) or max_nodes < 1 or max_nodes > _LIST_PROPERTIES_MAX_NODES_LIMIT:
        raise ValueError(f"max_nodes must be an integer within [1, {_LIST_PROPERTIES_MAX_NODES_LIMIT}]")
    for name, value in (
        ("only_animated", only_animated),
        ("include_expressions", include_expressions),
        ("include_hidden", include_hidden),
        ("include_values", include_values),
    ):
        if not isinstance(value, bool):
            raise TypeError(f"{name} must be a bool")
    if time is not None and (isinstance(time, bool) or not isinstance(time, (int, float)) or not math.isfinite(time) or time < 0):
        raise ValueError("time must be a non-negative finite number or None")
    options = {
        "maxDepth": max_depth,
        "maxNodes": max_nodes,
        "onlyAnimated": only_animated,
        "includeExpressions": include_expressions,
        "includeHidden": include_hidden,
        "includeValues": include_values,
    }
    if time is not None:
        options["time"] = float(time)
    return options
