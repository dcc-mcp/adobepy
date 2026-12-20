from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from adobe.core import BrokerClient
from adobe.core.session import HostSession


class PremiereSession(HostSession):
    def __init__(self, client: BrokerClient | None = None) -> None:
        super().__init__("premiere", client)
        self.app = PremiereApp(self)

    def modal_options(
        self,
        *,
        modal: bool | None = None,
        command_name: str | None = None,
        default_command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        active_command = command_name or default_command_name
        should_modal = modal if modal is not None else active_command is not None
        options: dict[str, Any] = {"modal": should_modal}
        if active_command:
            options["commandName"] = active_command
        if timeout_ms is not None:
            options["timeoutMs"] = timeout_ms
        return options


class Premiere(PremiereSession):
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
    def activeProject(self) -> "ProjectProxy | None":
        return self.app.activeProject

    @property
    def active_project(self) -> "ProjectProxy | None":
        return self.app.active_project

    @property
    def project(self) -> "ProjectProxy | None":
        return self.app.active_project

    @property
    def sequences(self) -> list["SequenceProxy"]:
        return self.app.sequences

    @property
    def active_sequence(self) -> "SequenceProxy | None":
        return self.app.active_sequence

    @property
    def activeSequence(self) -> "SequenceProxy | None":
        return self.active_sequence

    @property
    def encoder(self) -> "PremiereEncoder":
        return self.app.encoder

    @property
    def export(self) -> "PremiereExport":
        return self.app.export


class PremiereApp:
    def __init__(self, session: PremiereSession) -> None:
        self._session = session

    @property
    def version(self) -> str:
        return str(self._session.invoke("app", "getVersion"))

    @property
    def active_project(self) -> "ProjectProxy | None":
        payload = self._session.invoke("project", "getActive")
        return ProjectProxy(self._session, payload) if payload else None

    @property
    def activeProject(self) -> "ProjectProxy | None":
        return self.active_project

    @property
    def project(self) -> "ProjectProxy | None":
        return self.active_project

    @property
    def sequences(self) -> list["SequenceProxy"]:
        project = self.active_project
        return project.sequences if project else []

    @property
    def active_sequence(self) -> "SequenceProxy | None":
        payload = self._session.invoke("project", "getActiveSequence")
        return SequenceProxy(self._session, payload) if payload else None

    @property
    def activeSequence(self) -> "SequenceProxy | None":
        return self.active_sequence

    @property
    def encoder(self) -> "PremiereEncoder":
        return PremiereEncoder(self._session)

    def open_project(
        self,
        path: str,
        *,
        show_locate_file_dialog: bool = False,
        show_warning_dialog: bool = False,
        show_convert_project_dialog: bool = False,
        add_to_mru_list: bool = True,
        timeout_ms: int | None = None,
    ) -> "ProjectProxy":
        """Open a project. Dialogs default to hidden: missing media stays offline instead of prompting."""
        payload = self._session.invoke(
            "project",
            "open",
            {
                "path": path,
                "showLocateFileDialog": show_locate_file_dialog,
                "showWarningDialog": show_warning_dialog,
                "showConvertProjectDialog": show_convert_project_dialog,
                "addToMRUList": add_to_mru_list,
            },
            options=self._session.modal_options(
                default_command_name="Open Premiere project", timeout_ms=timeout_ms
            ),
        )
        return ProjectProxy(self._session, payload)

    def openProject(
        self,
        path: str,
        *,
        showLocateFileDialog: bool = False,
        showWarningDialog: bool = False,
        showConvertProjectDialog: bool = False,
        addToMRUList: bool = True,
        timeoutMs: int | None = None,
    ) -> "ProjectProxy":
        return self.open_project(
            path,
            show_locate_file_dialog=showLocateFileDialog,
            show_warning_dialog=showWarningDialog,
            show_convert_project_dialog=showConvertProjectDialog,
            add_to_mru_list=addToMRUList,
            timeout_ms=timeoutMs,
        )

    @property
    def export(self) -> "PremiereExport":
        return PremiereExport(self._session)


@dataclass
class PremiereEncoder:
    _session: PremiereSession
    _payload: dict[str, Any] | None = None

    @property
    def presets(self) -> list["EncoderPreset"]:
        return self.get_presets()

    @property
    def is_ame_installed(self) -> bool | None:
        return _optional_bool(_payload_value(self._manager_payload, "isAMEInstalled", "is_ame_installed"))

    @property
    def isAmeInstalled(self) -> bool | None:
        return self.is_ame_installed

    @property
    def typename(self) -> str | None:
        return self._manager_payload.get("typename")

    def get_presets(self) -> list["EncoderPreset"]:
        payload = self._session.invoke("encoder", "getPresets")
        return [EncoderPreset(item) for item in payload or []]

    def getPresets(self) -> list["EncoderPreset"]:
        return self.get_presets()

    def get_export_file_extension(
        self,
        sequence: "SequenceProxy | str | None",
        preset_path: str,
    ) -> str:
        return str(
            self._session.invoke(
                "encoder",
                "getExportFileExtension",
                {"sequence": _sequence_key(sequence), "presetPath": preset_path},
            )
        )

    def getExportFileExtension(self, sequence: "SequenceProxy | str | None", presetPath: str) -> str:
        return self.get_export_file_extension(sequence, presetPath)

    def encode_file(
        self,
        source_path: str,
        output_path: str,
        *,
        preset_path: str | None = None,
        in_point: Any = None,
        out_point: Any = None,
        work_area: int | None = None,
        remove_on_completion: bool = True,
        start_queue_immediately: bool = True,
        options: dict[str, Any] | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ExportJob":
        payload = _export_payload(
            options,
            sourcePath=source_path,
            outputPath=output_path,
            presetPath=preset_path,
            inPoint=in_point,
            outPoint=out_point,
            workArea=work_area,
            removeUponCompletion=remove_on_completion,
            startQueueImmediately=start_queue_immediately,
        )
        job = self._session.invoke(
            "encoder",
            "encodeFile",
            payload,
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Encode file",
                timeout_ms=timeout_ms,
            ),
        )
        return ExportJob(job or {})

    def encodeFile(
        self,
        sourcePath: str,
        outputPath: str,
        *,
        presetPath: str | None = None,
        inPoint: Any = None,
        outPoint: Any = None,
        workArea: int | None = None,
        removeUponCompletion: bool = True,
        startQueueImmediately: bool = True,
        options: dict[str, Any] | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "ExportJob":
        return self.encode_file(
            sourcePath,
            outputPath,
            preset_path=presetPath,
            in_point=inPoint,
            out_point=outPoint,
            work_area=workArea,
            remove_on_completion=removeUponCompletion,
            start_queue_immediately=startQueueImmediately,
            options=options,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def encode_project_item(
        self,
        project_item: "ProjectItemProxy | str",
        output_path: str,
        *,
        preset_path: str | None = None,
        work_area: int | None = None,
        remove_on_completion: bool = True,
        start_queue_immediately: bool = True,
        options: dict[str, Any] | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ExportJob":
        payload = _export_payload(
            options,
            projectItem=_item_key(project_item),
            outputPath=output_path,
            presetPath=preset_path,
            workArea=work_area,
            removeUponCompletion=remove_on_completion,
            startQueueImmediately=start_queue_immediately,
        )
        job = self._session.invoke(
            "encoder",
            "encodeProjectItem",
            payload,
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Encode project item",
                timeout_ms=timeout_ms,
            ),
        )
        return ExportJob(job or {})

    def encodeProjectItem(
        self,
        projectItem: "ProjectItemProxy | str",
        outputPath: str,
        *,
        presetPath: str | None = None,
        workArea: int | None = None,
        removeUponCompletion: bool = True,
        startQueueImmediately: bool = True,
        options: dict[str, Any] | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "ExportJob":
        return self.encode_project_item(
            projectItem,
            outputPath,
            preset_path=presetPath,
            work_area=workArea,
            remove_on_completion=removeUponCompletion,
            start_queue_immediately=startQueueImmediately,
            options=options,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def export_sequence(
        self,
        sequence: "SequenceProxy | str | None",
        output_path: str | None = None,
        *,
        preset_path: str | None = None,
        export_type: str | None = None,
        export_full: bool = True,
        remove_on_completion: bool = True,
        start_queue_immediately: bool = True,
        options: dict[str, Any] | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ExportJob":
        payload = _export_payload(
            options,
            sequence=_sequence_key(sequence),
            outputPath=output_path,
            presetPath=preset_path,
            exportType=export_type,
            exportFull=export_full,
            removeUponCompletion=remove_on_completion,
            startQueueImmediately=start_queue_immediately,
        )
        job = self._session.invoke(
            "encoder",
            "exportSequence",
            payload,
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Export sequence",
                timeout_ms=timeout_ms,
            ),
        )
        return ExportJob(job or {})

    def exportSequence(
        self,
        sequence: "SequenceProxy | str | None",
        outputPath: str | None = None,
        *,
        presetPath: str | None = None,
        exportType: str | None = None,
        exportFull: bool = True,
        removeUponCompletion: bool = True,
        startQueueImmediately: bool = True,
        options: dict[str, Any] | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "ExportJob":
        return self.export_sequence(
            sequence,
            outputPath,
            preset_path=presetPath,
            export_type=exportType,
            export_full=exportFull,
            remove_on_completion=removeUponCompletion,
            start_queue_immediately=startQueueImmediately,
            options=options,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    @property
    def _manager_payload(self) -> dict[str, Any]:
        if self._payload is None:
            self._payload = self._session.invoke("encoder", "getManager") or {}
        return self._payload


@dataclass
class PremiereExport:
    _session: PremiereSession

    def export_frame(
        self,
        sequence: "SequenceProxy | str | None",
        output_path: str,
        *,
        time: Any = None,
        width: int | None = None,
        height: int | None = None,
        options: dict[str, Any] | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ExportJob":
        payload = _export_payload(
            options,
            sequence=_sequence_key(sequence),
            outputPath=output_path,
            time=time,
            width=width,
            height=height,
        )
        job = self._session.invoke(
            "export",
            "exportFrame",
            payload,
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Export frame",
                timeout_ms=timeout_ms,
            ),
        )
        return ExportJob(job or {})

    def exportFrame(
        self,
        sequence: "SequenceProxy | str | None",
        outputPath: str,
        *,
        time: Any = None,
        width: int | None = None,
        height: int | None = None,
        options: dict[str, Any] | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "ExportJob":
        return self.export_frame(
            sequence,
            outputPath,
            time=time,
            width=width,
            height=height,
            options=options,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )


@dataclass
class EncoderPreset:
    _payload: dict[str, Any]

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def path(self) -> str | None:
        return self._payload.get("path")

    @property
    def format(self) -> str | None:
        return self._payload.get("format")

    @property
    def extension(self) -> str | None:
        return self._payload.get("extension")

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class ExportJob:
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id") or self.job_id

    @property
    def job_id(self) -> Any:
        return self._payload.get("jobId") or self._payload.get("job_id")

    @property
    def jobId(self) -> Any:
        return self.job_id

    @property
    def status(self) -> str | None:
        return self._payload.get("status")

    @property
    def output_path(self) -> str | None:
        return self._payload.get("outputPath") or self._payload.get("output_path")

    @property
    def outputPath(self) -> str | None:
        return self.output_path

    @property
    def preset_path(self) -> str | None:
        return self._payload.get("presetPath") or self._payload.get("preset_path")

    @property
    def presetPath(self) -> str | None:
        return self.preset_path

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
    def export_type(self) -> str | None:
        return self._payload.get("exportType") or self._payload.get("export_type")

    @property
    def exportType(self) -> str | None:
        return self.export_type

    @property
    def remove_on_completion(self) -> bool | None:
        return _optional_bool(_payload_value(self._payload, "removeUponCompletion", "removeOnCompletion", "remove_on_completion"))

    @property
    def removeOnCompletion(self) -> bool | None:
        return self.remove_on_completion

    @property
    def started(self) -> bool | None:
        return _optional_bool(self._payload.get("started"))

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class ProjectProxy:
    _session: PremiereSession
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def guid(self) -> str | None:
        return self._payload.get("guid")

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def path(self) -> str | None:
        return self._payload.get("path")

    @property
    def item_count(self) -> int:
        return int(self._payload.get("itemCount") or 0)

    @property
    def itemCount(self) -> int:
        return self.item_count

    @property
    def active_sequence(self) -> "SequenceProxy | None":
        payload = self._session.invoke("project", "getActiveSequence")
        return SequenceProxy(self._session, payload) if payload else None

    @property
    def activeSequence(self) -> "SequenceProxy | None":
        return self.active_sequence

    @property
    def sequences(self) -> list["SequenceProxy"]:
        payload = self._session.invoke("project", "getSequences")
        return [SequenceProxy(self._session, sequence) for sequence in payload or []]

    @property
    def root_item(self) -> "ProjectItemProxy | None":
        payload = self._session.invoke("project", "getRootItem")
        return ProjectItemProxy(self._session, payload) if payload else None

    @property
    def rootItem(self) -> "ProjectItemProxy | None":
        return self.root_item

    @property
    def selected_items(self) -> list["ProjectItemProxy"]:
        payload = self._session.invoke("projectItem", "getSelected")
        return [ProjectItemProxy(self._session, item) for item in payload or []]

    @property
    def selectedItems(self) -> list["ProjectItemProxy"]:
        return self.selected_items

    def get_sequence(self, id_or_name: Any) -> "SequenceProxy | None":
        if not _is_sequence_lookup_value(id_or_name):
            return None
        sequences = self.sequences
        for sequence in sequences:
            if any(
                _sequence_value_matches(id_or_name, value)
                for value in (sequence.id, sequence.sequence_id, sequence.guid)
            ):
                return sequence
        for sequence in sequences:
            if _sequence_value_matches(id_or_name, sequence.name):
                return sequence
        return None

    def getSequence(self, idOrName: Any) -> "SequenceProxy | None":
        return self.get_sequence(idOrName)

    def save(self, *, command_name: str | None = None, timeout_ms: int | None = None) -> "ProjectProxy":
        payload = self._session.invoke(
            "project",
            "save",
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Save Premiere project",
                timeout_ms=timeout_ms,
            ),
        )
        return ProjectProxy(self._session, payload or self._payload)

    def save_as(
        self, path: str, *, command_name: str | None = None, timeout_ms: int | None = None
    ) -> "ProjectProxy":
        payload = self._session.invoke(
            "project",
            "saveAs",
            path,
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Save Premiere project as",
                timeout_ms=timeout_ms,
            ),
        )
        return ProjectProxy(self._session, payload or self._payload)

    def saveAs(
        self, path: str, *, commandName: str | None = None, timeoutMs: int | None = None
    ) -> "ProjectProxy":
        return self.save_as(path, command_name=commandName, timeout_ms=timeoutMs)

    def create_sequence(
        self,
        name: str,
        *,
        preset_path: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "SequenceProxy":
        payload = self._session.invoke(
            "project",
            "createSequence",
            {"name": name, "presetPath": preset_path},
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Create Premiere sequence",
                timeout_ms=timeout_ms,
            ),
        )
        return SequenceProxy(self._session, payload or {})

    def createSequence(
        self,
        name: str,
        *,
        presetPath: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "SequenceProxy":
        return self.create_sequence(
            name,
            preset_path=presetPath,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def import_files(
        self,
        paths: str | list[str],
        *,
        target_bin: "ProjectItemProxy | str | None" = None,
        suppress_ui: bool = True,
        as_numbered_stills: bool = False,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> list["ProjectItemProxy"]:
        payload = self._session.invoke(
            "project",
            "importFiles",
            {
                "filePaths": [paths] if isinstance(paths, str) else list(paths),
                "targetBin": _item_key(target_bin),
                "suppressUI": suppress_ui,
                "asNumberedStills": as_numbered_stills,
            },
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Import media",
                timeout_ms=timeout_ms,
            ),
        )
        return [ProjectItemProxy(self._session, item) for item in payload or []]

    def importFiles(
        self,
        paths: str | list[str],
        *,
        targetBin: "ProjectItemProxy | str | None" = None,
        suppressUI: bool = True,
        asNumberedStills: bool = False,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> list["ProjectItemProxy"]:
        return self.import_files(
            paths,
            target_bin=targetBin,
            suppress_ui=suppressUI,
            as_numbered_stills=asNumberedStills,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def import_media(self, paths: str | list[str], **kwargs: Any) -> list["ProjectItemProxy"]:
        return self.import_files(paths, **kwargs)

    def change_media_path(
        self,
        item: "ProjectItemProxy | str",
        path: str,
        *,
        override_compatibility_check: bool = False,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Relink a clip project item to ``path``; returns offlineBefore / offlineAfter / mediaPath / item."""
        return self._session.invoke(
            "projectItem",
            "changeMediaPath",
            _item_key(item),
            {"path": path, "overrideCompatibilityCheck": override_compatibility_check},
            options=self._session.modal_options(command_name="Change media path", timeout_ms=timeout_ms),
        )

    def changeMediaPath(
        self,
        item: "ProjectItemProxy | str",
        path: str,
        *,
        overrideCompatibilityCheck: bool = False,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.change_media_path(
            item,
            path,
            override_compatibility_check=overrideCompatibilityCheck,
            timeout_ms=timeoutMs,
        )


@dataclass
class ProjectItemProxy:
    _session: PremiereSession
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def type(self) -> Any:
        return self._payload.get("type")

    @property
    def item_type(self) -> str | None:
        return self._payload.get("itemType") or self._payload.get("item_type")

    @property
    def itemType(self) -> str | None:
        return self.item_type

    @property
    def path(self) -> str | None:
        return self._payload.get("path")

    @property
    def media_path(self) -> str | None:
        return self._payload.get("mediaPath") or self._payload.get("media_path")

    @property
    def mediaPath(self) -> str | None:
        return self.media_path

    @property
    def tree_path(self) -> str | None:
        return self._payload.get("treePath") or self._payload.get("tree_path")

    @property
    def treePath(self) -> str | None:
        return self.tree_path

    @property
    def parent_id(self) -> Any:
        return self._payload.get("parentId") or self._payload.get("parent_id")

    @property
    def parentId(self) -> Any:
        return self.parent_id

    @property
    def child_count(self) -> int:
        return int(self._payload.get("childCount") or 0)

    @property
    def childCount(self) -> int:
        return self.child_count

    @property
    def children(self) -> list["ProjectItemProxy"]:
        payload = self._session.invoke("projectItem", "getChildren", self._item_key)
        return [ProjectItemProxy(self._session, item) for item in payload or []]

    @property
    def is_bin(self) -> bool:
        return bool(self._payload.get("isBin"))

    @property
    def isBin(self) -> bool:
        return self.is_bin

    @property
    def is_clip(self) -> bool:
        return bool(self._payload.get("isClip"))

    @property
    def isClip(self) -> bool:
        return self.is_clip

    @property
    def is_sequence(self) -> bool:
        return bool(self._payload.get("isSequence"))

    @property
    def isSequence(self) -> bool:
        return self.is_sequence

    @property
    def can_proxy(self) -> bool | None:
        return self._payload.get("canProxy")

    @property
    def canProxy(self) -> bool | None:
        return self.can_proxy

    @property
    def has_proxy(self) -> bool | None:
        return self._payload.get("hasProxy")

    @property
    def hasProxy(self) -> bool | None:
        return self.has_proxy

    @property
    def is_offline(self) -> bool | None:
        return self._payload.get("isOffline")

    @property
    def isOffline(self) -> bool | None:
        return self.is_offline

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")

    def create_bin(
        self,
        name: str,
        *,
        make_unique: bool = True,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ProjectItemProxy":
        payload = self._session.invoke(
            "bin",
            "create",
            {"parentId": self._item_key, "name": name, "makeUnique": make_unique},
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Create bin",
                timeout_ms=timeout_ms,
            ),
        )
        return ProjectItemProxy(self._session, payload or {})

    def createBin(
        self,
        name: str,
        *,
        makeUnique: bool = True,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "ProjectItemProxy":
        return self.create_bin(name, make_unique=makeUnique, command_name=commandName, timeout_ms=timeoutMs)

    def find_items_matching_media_path(self, match: str, *, ignore_subclips: bool = False) -> list["ProjectItemProxy"]:
        payload = self._session.invoke("projectItem", "findByMediaPath", self._item_key, match, ignore_subclips)
        return [ProjectItemProxy(self._session, item) for item in payload or []]

    def findItemsMatchingMediaPath(self, match: str, *, ignoreSubclips: bool = False) -> list["ProjectItemProxy"]:
        return self.find_items_matching_media_path(match, ignore_subclips=ignoreSubclips)

    def encode(
        self,
        output_path: str,
        *,
        preset_path: str | None = None,
        work_area: int | None = None,
        remove_on_completion: bool = True,
        start_queue_immediately: bool = True,
        options: dict[str, Any] | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ExportJob":
        return PremiereEncoder(self._session).encode_project_item(
            self,
            output_path,
            preset_path=preset_path,
            work_area=work_area,
            remove_on_completion=remove_on_completion,
            start_queue_immediately=start_queue_immediately,
            options=options,
            command_name=command_name,
            timeout_ms=timeout_ms,
        )

    @property
    def _item_key(self) -> Any:
        return self.id or self.tree_path or self.media_path or self.name


@dataclass
class SequenceProxy:
    _session: PremiereSession
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def guid(self) -> Any:
        return self._payload.get("guid")

    @property
    def sequence_id(self) -> Any:
        return self._payload.get("sequenceId") or self._payload.get("sequenceID") or self.id

    @property
    def sequenceId(self) -> Any:
        return self.sequence_id

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def duration(self) -> Any:
        return self._payload.get("duration")

    @property
    def timebase(self) -> Any:
        return self._payload.get("timebase")

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")

    @property
    def video_tracks(self) -> list["TrackProxy"]:
        payload = self._session.invoke("sequence", "getVideoTracks", self._sequence_key)
        return [TrackProxy(self._session, self._sequence_key, "video", track) for track in payload or []]

    @property
    def videoTracks(self) -> list["TrackProxy"]:
        return self.video_tracks

    @property
    def audio_tracks(self) -> list["TrackProxy"]:
        payload = self._session.invoke("sequence", "getAudioTracks", self._sequence_key)
        return [TrackProxy(self._session, self._sequence_key, "audio", track) for track in payload or []]

    @property
    def audioTracks(self) -> list["TrackProxy"]:
        return self.audio_tracks

    def insert_project_item(
        self,
        project_item: "ProjectItemProxy | str",
        *,
        time: Any = 0,
        video_track: int = 0,
        audio_track: int = 0,
        limit_shift: bool = False,
        source_in: Any = None,
        source_out: Any = None,
        scale_to_frame_size: bool = False,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Insert a project item into the sequence.

        When ``source_in``, ``source_out``, or ``scale_to_frame_size=True`` is
        given, Premiere runs two transactions (2 undo steps): one undo reverts
        the timeline edit and exposes the temporary source marks from step 1,
        and a second undo restores the original state. ``scale_to_frame_size``
        is committed in the first transaction.
        """
        if source_in is not None or source_out is not None or scale_to_frame_size:
            return self._edit_project_item(
                "insertProjectItemWithOptions",
                project_item,
                time=time,
                video_track=video_track,
                audio_track=audio_track,
                limit_shift=limit_shift,
                source_in=source_in,
                source_out=source_out,
                scale_to_frame_size=scale_to_frame_size,
                command_name=command_name or "Insert project item",
                timeout_ms=timeout_ms,
            )
        return self._edit_project_item(
            "insertProjectItem",
            project_item,
            time=time,
            video_track=video_track,
            audio_track=audio_track,
            limit_shift=limit_shift,
            source_in=source_in,
            source_out=source_out,
            scale_to_frame_size=scale_to_frame_size,
            command_name=command_name or "Insert project item",
            timeout_ms=timeout_ms,
        )

    def insertProjectItem(
        self,
        projectItem: "ProjectItemProxy | str",
        *,
        time: Any = 0,
        videoTrack: int = 0,
        audioTrack: int = 0,
        limitShift: bool = False,
        sourceIn: Any = None,
        sourceOut: Any = None,
        scaleToFrameSize: bool = False,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.insert_project_item(
            projectItem,
            time=time,
            video_track=videoTrack,
            audio_track=audioTrack,
            limit_shift=limitShift,
            source_in=sourceIn,
            source_out=sourceOut,
            scale_to_frame_size=scaleToFrameSize,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def overwrite_project_item(
        self,
        project_item: "ProjectItemProxy | str",
        *,
        time: Any = 0,
        video_track: int = 0,
        audio_track: int = 0,
        source_in: Any = None,
        source_out: Any = None,
        scale_to_frame_size: bool = False,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Overwrite the sequence with a project item.

        When ``source_in``, ``source_out``, or ``scale_to_frame_size=True`` is
        given, Premiere runs two transactions (2 undo steps): one undo reverts
        the timeline edit and exposes the temporary source marks from step 1,
        and a second undo restores the original state. ``scale_to_frame_size``
        is committed in the first transaction.
        """
        if source_in is not None or source_out is not None or scale_to_frame_size:
            return self._edit_project_item(
                "overwriteProjectItemWithOptions",
                project_item,
                time=time,
                video_track=video_track,
                audio_track=audio_track,
                source_in=source_in,
                source_out=source_out,
                scale_to_frame_size=scale_to_frame_size,
                command_name=command_name or "Overwrite project item",
                timeout_ms=timeout_ms,
            )
        return self._edit_project_item(
            "overwriteProjectItem",
            project_item,
            time=time,
            video_track=video_track,
            audio_track=audio_track,
            source_in=source_in,
            source_out=source_out,
            scale_to_frame_size=scale_to_frame_size,
            command_name=command_name or "Overwrite project item",
            timeout_ms=timeout_ms,
        )

    def overwriteProjectItem(
        self,
        projectItem: "ProjectItemProxy | str",
        *,
        time: Any = 0,
        videoTrack: int = 0,
        audioTrack: int = 0,
        sourceIn: Any = None,
        sourceOut: Any = None,
        scaleToFrameSize: bool = False,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.overwrite_project_item(
            projectItem,
            time=time,
            video_track=videoTrack,
            audio_track=audioTrack,
            source_in=sourceIn,
            source_out=sourceOut,
            scale_to_frame_size=scaleToFrameSize,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def _edit_project_item(
        self,
        method: str,
        project_item: "ProjectItemProxy | str",
        *,
        time: Any,
        video_track: int,
        audio_track: int,
        limit_shift: bool = False,
        source_in: Any = None,
        source_out: Any = None,
        scale_to_frame_size: bool = False,
        command_name: str,
        timeout_ms: int | None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "projectItem": _item_key(project_item),
            "time": time,
            "videoTrack": video_track,
            "audioTrack": audio_track,
            "limitShift": limit_shift,
        }
        # Optional media range (seconds or {"ticks": "..."}); the item's own in/out marks are restored afterwards.
        if source_in is not None:
            payload["sourceIn"] = source_in
        if source_out is not None:
            payload["sourceOut"] = source_out
        if scale_to_frame_size:
            payload["scaleToFrameSize"] = True
        return self._session.invoke(
            "sequence",
            method,
            self._sequence_key,
            payload,
            options=self._session.modal_options(
                command_name=command_name,
                timeout_ms=timeout_ms,
            ),
        )

    @property
    def markers(self) -> list["MarkerProxy"]:
        payload = self._session.invoke("marker", "getMarkers", self._sequence_key)
        return [MarkerProxy(marker) for marker in payload or []]

    @property
    def selected_clips(self) -> list["ClipProxy"]:
        payload = self._session.invoke("clip", "getSelected", self._sequence_key)
        return [ClipProxy(clip) for clip in payload or []]

    @property
    def selectedClips(self) -> list["ClipProxy"]:
        return self.selected_clips

    def create_marker(
        self,
        name: str | None = None,
        *,
        start: Any = None,
        comments: str | None = None,
        end: Any = None,
        duration: Any = None,
        marker_type: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
        **properties: Any,
    ) -> "MarkerProxy":
        payload = {**properties}
        for key, value in {
            "name": name,
            "start": start,
            "comments": comments,
            "end": end,
            "duration": duration,
            "markerType": marker_type,
        }.items():
            if value is not None:
                payload[key] = value
        marker = self._session.invoke(
            "marker",
            "create",
            self._sequence_key,
            payload,
            options=self._session.modal_options(
                command_name=command_name,
                default_command_name="Create marker",
                timeout_ms=timeout_ms,
            ),
        )
        return MarkerProxy(marker or {})

    def createMarker(
        self,
        name: str | None = None,
        *,
        start: Any = None,
        comments: str | None = None,
        end: Any = None,
        duration: Any = None,
        markerType: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
        **properties: Any,
    ) -> "MarkerProxy":
        return self.create_marker(
            name,
            start=start,
            comments=comments,
            end=end,
            duration=duration,
            marker_type=markerType,
            command_name=commandName,
            timeout_ms=timeoutMs,
            **properties,
        )

    def export(
        self,
        output_path: str | None = None,
        *,
        preset_path: str | None = None,
        export_type: str | None = None,
        export_full: bool = True,
        remove_on_completion: bool = True,
        start_queue_immediately: bool = True,
        options: dict[str, Any] | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ExportJob":
        return PremiereEncoder(self._session).export_sequence(
            self,
            output_path,
            preset_path=preset_path,
            export_type=export_type,
            export_full=export_full,
            remove_on_completion=remove_on_completion,
            start_queue_immediately=start_queue_immediately,
            options=options,
            command_name=command_name,
            timeout_ms=timeout_ms,
        )

    def export_frame(
        self,
        output_path: str,
        *,
        time: Any = None,
        width: int | None = None,
        height: int | None = None,
        options: dict[str, Any] | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ExportJob":
        return PremiereExport(self._session).export_frame(
            self,
            output_path,
            time=time,
            width=width,
            height=height,
            options=options,
            command_name=command_name,
            timeout_ms=timeout_ms,
        )

    def exportFrame(
        self,
        outputPath: str,
        *,
        time: Any = None,
        width: int | None = None,
        height: int | None = None,
        options: dict[str, Any] | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "ExportJob":
        return self.export_frame(
            outputPath,
            time=time,
            width=width,
            height=height,
            options=options,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    @property
    def _sequence_key(self) -> Any:
        return self.id or self.sequence_id or self.name


@dataclass
class TrackProxy:
    _session: PremiereSession
    _sequence_id: Any
    _media_type: str
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def index(self) -> int | None:
        value = self._payload.get("index")
        return int(value) if value is not None else None

    @property
    def media_type(self) -> str | None:
        return self._payload.get("mediaType") or self._payload.get("media_type") or self._media_type

    @property
    def mediaType(self) -> str | None:
        return self.media_type

    @property
    def is_locked(self) -> bool | None:
        return self._payload.get("isLocked")

    @property
    def isLocked(self) -> bool | None:
        return self.is_locked

    @property
    def is_muted(self) -> bool | None:
        return self._payload.get("isMuted")

    @property
    def isMuted(self) -> bool | None:
        return self.is_muted

    @property
    def is_targeted(self) -> bool | None:
        return self._payload.get("isTargeted")

    @property
    def isTargeted(self) -> bool | None:
        return self.is_targeted

    @property
    def clips(self) -> list["ClipProxy"]:
        payload = self._session.invoke("track", "getClips", self._sequence_id, self.media_type, self._track_key)
        return [ClipProxy(clip) for clip in payload or []]

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")

    @property
    def _track_key(self) -> Any:
        return self.id if self.id is not None else self.index


@dataclass
class ClipProxy:
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def id_source(self) -> str | None:
        """ID provenance; derived locators may change after timeline edits."""
        # The canonical wire form is snake_case, but the UXP host and older
        # brokers emit camelCase. Accept both so provenance is never lost.
        payload = self._payload
        if "idSource" in payload:
            return payload.get("idSource")
        return payload.get("id_source")

    @property
    def idSource(self) -> str | None:
        return self.id_source

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def project_item_id(self) -> Any:
        return self._payload.get("projectItemId") or self._payload.get("project_item_id")

    @property
    def projectItemId(self) -> Any:
        return self.project_item_id

    @property
    def media_path(self) -> str | None:
        return self._payload.get("mediaPath") or self._payload.get("media_path")

    @property
    def mediaPath(self) -> str | None:
        return self.media_path

    @property
    def start(self) -> Any:
        return self._payload.get("start")

    @property
    def end(self) -> Any:
        return self._payload.get("end")

    @property
    def in_point(self) -> Any:
        return self._payload.get("inPoint") or self._payload.get("in_point")

    @property
    def inPoint(self) -> Any:
        return self.in_point

    @property
    def out_point(self) -> Any:
        return self._payload.get("outPoint") or self._payload.get("out_point")

    @property
    def outPoint(self) -> Any:
        return self.out_point

    @property
    def duration(self) -> Any:
        return self._payload.get("duration")

    @property
    def speed(self) -> float | None:
        """Playback speed as a multiplier (1.0 = normal); read-only, Premiere's UXP API has no speed setter."""
        return self._payload.get("speed")

    @property
    def speed_reversed(self) -> bool | None:
        payload = self._payload
        return payload.get("speedReversed") if "speedReversed" in payload else payload.get("speed_reversed")

    @property
    def speedReversed(self) -> bool | None:
        return self.speed_reversed

    @property
    def is_enabled(self) -> bool | None:
        return self._payload.get("isEnabled")

    @property
    def isEnabled(self) -> bool | None:
        return self.is_enabled

    @property
    def is_selected(self) -> bool | None:
        return self._payload.get("isSelected")

    @property
    def isSelected(self) -> bool | None:
        return self.is_selected

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


@dataclass
class MarkerProxy:
    _payload: dict[str, Any]

    @property
    def id(self) -> Any:
        return self._payload.get("id")

    @property
    def name(self) -> str | None:
        return self._payload.get("name")

    @property
    def comments(self) -> str | None:
        return self._payload.get("comments")

    @property
    def start(self) -> Any:
        return self._payload.get("start")

    @property
    def end(self) -> Any:
        return self._payload.get("end")

    @property
    def duration(self) -> Any:
        return self._payload.get("duration")

    @property
    def marker_type(self) -> str | None:
        return self._payload.get("markerType") or self._payload.get("marker_type")

    @property
    def markerType(self) -> str | None:
        return self.marker_type

    @property
    def typename(self) -> str | None:
        return self._payload.get("typename")


def connect(
    *,
    broker_url: str | None = None,
    token: str | None = None,
    target: str | None = None,
    timeout: float = 30.0,
) -> PremiereSession:
    return Premiere(broker_url=broker_url, token=token, target=target, timeout=timeout)


async def connect_async(
    *,
    broker_url: str | None = None,
    token: str | None = None,
    target: str | None = None,
    timeout: float = 30.0,
) -> PremiereSession:
    return connect(broker_url=broker_url, token=token, target=target, timeout=timeout)


def _item_key(item: "ProjectItemProxy | str | None") -> Any:
    if isinstance(item, ProjectItemProxy):
        return item.id or item.tree_path or item.media_path or item.name
    return item


def _sequence_key(sequence: "SequenceProxy | str | None") -> Any:
    if isinstance(sequence, SequenceProxy):
        return sequence.id or sequence.sequence_id or sequence.guid or sequence.name
    return sequence


def _is_sequence_lookup_value(value: Any) -> bool:
    return value is not None and isinstance(value, (str, int, float, bool))


def _sequence_value_matches(query: Any, value: Any) -> bool:
    return value is not None and (query == value or str(query) == str(value))


def _export_payload(options: dict[str, Any] | None = None, **values: Any) -> dict[str, Any]:
    payload = dict(options or {})
    for key, value in values.items():
        if value is not None:
            payload[key] = value
    return payload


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


def _payload_value(payload: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in payload:
            return payload[key]
    return None
