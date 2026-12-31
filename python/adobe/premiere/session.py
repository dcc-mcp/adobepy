from __future__ import annotations

import math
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

    def list_available_effects(
        self,
        media_type: str = "all",
        *,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        return self.app.list_available_effects(media_type, timeout_ms=timeout_ms)

    def listAvailableEffects(
        self,
        mediaType: str = "all",
        *,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.list_available_effects(mediaType, timeout_ms=timeoutMs)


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

    def list_available_effects(
        self,
        media_type: str = "all",
        *,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """List available video and/or audio effects installed in Premiere."""
        if media_type not in ("video", "audio", "all"):
            raise ValueError("media_type must be 'video', 'audio', or 'all'")
        self._session.require_method("effect", "listAvailable")
        return self._session.invoke(
            "effect",
            "listAvailable",
            {"mediaType": media_type},
            options={"timeoutMs": timeout_ms} if timeout_ms is not None else None,
        )

    def listAvailableEffects(
        self,
        mediaType: str = "all",
        *,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.list_available_effects(mediaType, timeout_ms=timeoutMs)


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
        """Request a sequence export using Adobe's native five-argument API.

        remove_on_completion and start_queue_immediately are retained for
        caller compatibility; Adobe only supports those controls for encoding
        files/project items, not sequence exports. A Boolean ACK does not
        prove render completion.
        """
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

    def _edit_scope(self) -> dict[str, str]:
        scope = {}
        if self.guid:
            scope["guid"] = self.guid
        if self.path:
            scope["path"] = self.path
        if not scope:
            raise ValueError("A project GUID or path is required")
        return scope

    def delete_sequence(
        self, sequence: "SequenceProxy | str | int", *, timeout_ms: int | None = None
    ) -> dict[str, Any]:
        """Delete an unused sequence by stable ID. Check readbackConfirmed before retrying."""
        if isinstance(sequence, SequenceProxy) and sequence._session is not self._session:
            raise ValueError("Sequence belongs to a different session")
        key = _sequence_edit_id(sequence)
        scope = self._edit_scope()
        self._session.require_method("project", "deleteSequence")
        return self._session.invoke(
            "project", "deleteSequence", key, scope,
            options=self._session.modal_options(command_name="Delete sequence", timeout_ms=timeout_ms),
        )

    def deleteSequence(
        self, sequence: "SequenceProxy | str | int", *, timeoutMs: int | None = None
    ) -> dict[str, Any]:
        return self.delete_sequence(sequence, timeout_ms=timeoutMs)

    def set_audio_track_mute(
        self, sequence: "SequenceProxy | str | int", track: "TrackProxy", muted: bool, *, timeout_ms: int | None = None
    ) -> dict[str, Any]:
        """Set an audio track's mute state directly. The host offers no Undo guarantee."""
        if not isinstance(muted, bool):
            raise TypeError("muted must be a boolean")
        if isinstance(sequence, SequenceProxy) and sequence._session is not self._session:
            raise ValueError("Sequence belongs to a different session")
        key = _sequence_edit_id(sequence)
        if (
            not isinstance(track, TrackProxy) or track._session is not self._session
            or track._media_type != "audio" or track.media_type != "audio"
        ):
            raise ValueError("An audio track from this session is required")
        if not _sequence_value_matches(key, track._sequence_id):
            raise ValueError("Audio track belongs to a different sequence")
        index = track._payload.get("index")
        valid_id = type(track.id) is int or (isinstance(track.id, str) and track.id.strip())
        if type(index) is not int or index < 0 or not valid_id:
            raise ValueError("Audio track ID and index are required")
        ref = {"id": track.id, "index": index, "mediaType": "audio"}
        scope = self._edit_scope()
        self._session.require_method("track", "setMute")
        return self._session.invoke(
            "track", "setMute", key, ref, muted, scope,
            options=self._session.modal_options(command_name="Set audio track mute", timeout_ms=timeout_ms),
        )

    def setAudioTrackMute(
        self, sequence: "SequenceProxy | str | int", track: "TrackProxy", muted: bool, *, timeoutMs: int | None = None
    ) -> dict[str, Any]:
        return self.set_audio_track_mute(sequence, track, muted, timeout_ms=timeoutMs)

    def set_audio_clip_enabled(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy", enabled: bool, *, timeout_ms: int | None = None
    ) -> dict[str, Any]:
        """Enable or disable an audio clip in one transaction. Inspect readbackConfirmed before further edits."""
        if not isinstance(enabled, bool):
            raise TypeError("enabled must be a boolean")
        if isinstance(sequence, SequenceProxy) and sequence._session is not self._session:
            raise ValueError("Sequence belongs to a different session")
        key = _sequence_edit_id(sequence)
        if not isinstance(clip, ClipProxy):
            raise ValueError("An audio clip snapshot is required")
        ref = _clip_reference(clip)
        if ref.get("mediaType", ref.get("media_type", "audio")) != "audio":
            raise ValueError("An audio clip is required")
        scope = self._edit_scope()
        self._session.require_method("clip", "setEnabled")
        return self._session.invoke(
            "clip", "setEnabled", key, ref, enabled, scope,
            options=self._session.modal_options(command_name="Set audio clip enabled", timeout_ms=timeout_ms),
        )

    def setAudioClipEnabled(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy", enabled: bool, *, timeoutMs: int | None = None
    ) -> dict[str, Any]:
        return self.set_audio_clip_enabled(sequence, clip, enabled, timeout_ms=timeoutMs)

    def get_video_transition_match_names(self) -> list[str]:
        """List exact video transition match names reported by Premiere."""
        self._session.require_method("transition", "listVideoMatchNames")
        return self._session.invoke("transition", "listVideoMatchNames")

    def getVideoTransitionMatchNames(self) -> list[str]:
        return self.get_video_transition_match_names()

    def _video_transition(
        self, method: str, sequence: "SequenceProxy | str | int", clip: "ClipProxy | dict | str | int",
        position: str, settings: dict[str, Any], timeout_ms: int | None,
    ) -> dict[str, Any]:
        if isinstance(sequence, SequenceProxy) and sequence._session is not self._session:
            raise ValueError("Sequence belongs to a different session")
        if position not in ("start", "end"):
            raise ValueError("position must be 'start' or 'end'")
        key = _sequence_edit_id(sequence)
        scope = self._edit_scope()
        self._session.require_method("transition", method)
        command = "Add video transition" if method == "addVideo" else "Remove video transition"
        return self._session.invoke(
            "transition", method, key, _clip_reference(clip), {"position": position, **settings}, scope,
            options=self._session.modal_options(command_name=command, timeout_ms=timeout_ms),
        )

    def add_video_transition(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy | dict | str | int",
        position: str, match_name: str, duration_frames: int | None = None, *,
        force_single_sided: bool | None = None,
        alignment: float | None = None, timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Add or replace a video transition using one native Add action.

        Use a fresh clip snapshot and an exact name from get_video_transition_match_names().
        For a new transition you can request a positive whole number of sequence
        frames and an alignment in [0, 1]. For replacement, omit both and let
        Premiere handle the existing duration and alignment. Omitted options
        are left unset. Use force_single_sided=True for an isolated edge.
        Otherwise the clips must touch on the same track.

        Check the edge in Premiere before and after the edit. Track counts
        cannot identify an occupied edge or confirm a replacement.
        """
        if not isinstance(match_name, str) or not match_name.strip():
            raise ValueError("match_name must be a non-empty string")
        settings: dict[str, Any] = {"matchName": match_name}
        if duration_frames is not None:
            if type(duration_frames) is not int or duration_frames <= 0:
                raise ValueError("duration_frames must be a positive integer")
            settings["durationFrames"] = duration_frames
        if force_single_sided is not None:
            if type(force_single_sided) is not bool:
                raise ValueError("force_single_sided must be a bool")
            settings["forceSingleSided"] = force_single_sided
        if alignment is not None:
            if type(alignment) not in (int, float) or not 0 <= alignment <= 1:
                raise ValueError("alignment must be a number in [0, 1]")
            settings["alignment"] = alignment
        return self._video_transition("addVideo", sequence, clip, position, settings, timeout_ms)

    def addVideoTransition(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy | dict | str | int",
        position: str, matchName: str, durationFrames: int | None = None, *,
        forceSingleSided: bool | None = None,
        alignment: float | None = None, timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.add_video_transition(
            sequence, clip, position, matchName, durationFrames, force_single_sided=forceSingleSided,
            alignment=alignment, timeout_ms=timeoutMs,
        )

    def remove_video_transition(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy | dict | str | int",
        position: str, *, timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Request one native removal at the specified clip's start or end.

        At a shared cut the two edges can behave differently. A transaction
        receipt cannot confirm removal. Inspect the cut before any further edit.
        """
        return self._video_transition("removeVideo", sequence, clip, position, {}, timeout_ms)

    def removeVideoTransition(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy | dict | str | int",
        position: str, *, timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.remove_video_transition(sequence, clip, position, timeout_ms=timeoutMs)

    def _clip_keyframes(
        self, method: str, sequence: "SequenceProxy | str | int", clip: "ClipProxy",
        component_index: int, param_index: int, payload: dict[str, Any], timeout_ms: int | None,
    ) -> dict[str, Any]:
        if isinstance(sequence, SequenceProxy) and sequence._session is not self._session:
            raise ValueError("Sequence belongs to a different session")
        key = _sequence_edit_id(sequence)
        if not isinstance(clip, ClipProxy):
            raise ValueError("A clip snapshot is required")
        ref = _clip_reference(clip)
        parent = next((ref[k] for k in ("sequenceId", "sequence_id", "parentSequenceId", "parent_sequence_id")
                       if k in ref), None)
        if not _sequence_value_matches(key, parent):
            raise ValueError("Clip and sequence IDs must match")
        if any(type(i) is not int or i < 0 for i in (component_index, param_index)):
            raise ValueError("Component and parameter indices must be non-negative integers")
        if method != "list":
            if not isinstance(payload["expectedMatchName"], str) or not payload["expectedMatchName"].strip():
                raise ValueError("An expected component match name is required")
            if not isinstance(payload["expectedParamDisplayName"], str):
                raise ValueError("An expected parameter display name is required")
        payload.update(componentIndex=component_index, paramIndex=param_index)
        scope = self._edit_scope()
        self._session.require_method("keyframe", method)
        command = {"set": "Set clip keyframes", "remove": "Remove clip keyframes"}.get(method)
        return self._session.invoke(
            "keyframe", method, key, ref, payload, scope,
            options=self._session.modal_options(command_name=command, timeout_ms=timeout_ms),
        )

    def list_clip_keyframes(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy", *,
        component_index: int, param_index: int, timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Read exact source ticks, values and observable interpolation for a clip parameter."""
        return self._clip_keyframes("list", sequence, clip, component_index, param_index, {}, timeout_ms)

    def listClipKeyframes(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy", *,
        componentIndex: int, paramIndex: int, timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.list_clip_keyframes(sequence, clip, component_index=componentIndex,
                                        param_index=paramIndex, timeout_ms=timeoutMs)

    def set_clip_keyframes(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy", *,
        component_index: int, param_index: int, expected_match_name: str, expected_param_display_name: str,
        keyframes: list[dict[str, Any]], enable_time_varying: bool = False,
        clear_range: list[str] | None = None, timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Upsert sourceTicks/value/interpolation points in one transaction. clear_range is [start, end)."""
        if not isinstance(enable_time_varying, bool) or not isinstance(keyframes, list) or not keyframes:
            raise ValueError("A boolean enable_time_varying and non-empty keyframes list are required")
        seen = set()
        for point in keyframes:
            if not isinstance(point, dict) or set(point) - {"sourceTicks", "value", "interpolation"}:
                raise ValueError("Expected sourceTicks, value and/or interpolation")
            ticks = _source_tick(point.get("sourceTicks"))
            if ticks in seen:
                raise ValueError("Duplicate source tick")
            seen.add(ticks)
            if "interpolation" in point and point["interpolation"] not in ("linear", "hold", "bezier"):
                raise ValueError("Expected linear, hold or bezier")
            if "value" in point:
                value = point["value"]
                if not (_finite_scalar(value) or (isinstance(value, list) and len(value) == 2
                                                  and all(_finite_scalar(x) for x in value))):
                    raise ValueError("Expected a finite number or a two-number point")
            elif "interpolation" not in point:
                raise ValueError("A value or interpolation is required")
        spec: dict[str, Any] = dict(expectedMatchName=expected_match_name,
                                    expectedParamDisplayName=expected_param_display_name,
                                    keyframes=keyframes, enableTimeVarying=enable_time_varying)
        if clear_range is not None:
            spec["clearRange"] = _keyframe_range(clear_range)
        return self._clip_keyframes("set", sequence, clip, component_index, param_index, spec, timeout_ms)

    def setClipKeyframes(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy", *,
        componentIndex: int, paramIndex: int, expectedMatchName: str, expectedParamDisplayName: str,
        keyframes: list[dict[str, Any]], enableTimeVarying: bool = False,
        clearRange: list[str] | None = None, timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.set_clip_keyframes(
            sequence, clip, component_index=componentIndex, param_index=paramIndex,
            expected_match_name=expectedMatchName, expected_param_display_name=expectedParamDisplayName,
            keyframes=keyframes, enable_time_varying=enableTimeVarying, clear_range=clearRange, timeout_ms=timeoutMs,
        )

    def remove_clip_keyframes(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy", *,
        component_index: int, param_index: int, expected_match_name: str, expected_param_display_name: str,
        source_ticks: list[str] | None = None, source_range: list[str] | None = None,
        disable_time_varying: bool = False, timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Remove exact existing keys or keys in [start, end). Only disable animation if no keys remain."""
        if not isinstance(disable_time_varying, bool) or (source_ticks is None) == (source_range is None):
            raise ValueError("Use a boolean disable_time_varying and exactly one of source_ticks or source_range")
        spec: dict[str, Any] = dict(expectedMatchName=expected_match_name,
                                    expectedParamDisplayName=expected_param_display_name,
                                    disableTimeVarying=disable_time_varying)
        if source_ticks is not None:
            if not isinstance(source_ticks, list) or not source_ticks or len({_source_tick(t) for t in source_ticks}) != len(source_ticks):
                raise ValueError("Expected a non-empty list of distinct source ticks")
            spec["sourceTicks"] = source_ticks
        else:
            spec["sourceRange"] = _keyframe_range(source_range)
        return self._clip_keyframes("remove", sequence, clip, component_index, param_index, spec, timeout_ms)

    def removeClipKeyframes(
        self, sequence: "SequenceProxy | str | int", clip: "ClipProxy", *,
        componentIndex: int, paramIndex: int, expectedMatchName: str, expectedParamDisplayName: str,
        sourceTicks: list[str] | None = None, sourceRange: list[str] | None = None,
        disableTimeVarying: bool = False, timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.remove_clip_keyframes(
            sequence, clip, component_index=componentIndex, param_index=paramIndex,
            expected_match_name=expectedMatchName, expected_param_display_name=expectedParamDisplayName,
            source_ticks=sourceTicks, source_range=sourceRange, disable_time_varying=disableTimeVarying,
            timeout_ms=timeoutMs,
        )

    def _media_item_id(self, item: "ProjectItemProxy | str | int") -> str | int:
        if isinstance(item, ProjectItemProxy):
            if item._session is not self._session:
                raise ValueError("Project item belongs to a different session")
            item = item.id
        if (isinstance(item, str) and item.strip()) or type(item) is int:
            return item
        raise ValueError("A stable project item ID is required")

    def move_item(
        self, item: "ProjectItemProxy | str | int", target_bin: "ProjectItemProxy | str | int",
        *, timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Move one media clip into an explicit project bin. Source files are untouched."""
        source, destination = self._media_item_id(item), self._media_item_id(target_bin)
        scope = self._edit_scope()
        self._session.require_method("projectItem", "move")
        return self._session.invoke(
            "projectItem", "move", source, destination, scope,
            options=self._session.modal_options(command_name="Move project item", timeout_ms=timeout_ms),
        )

    def moveItem(
        self, item: "ProjectItemProxy | str | int", targetBin: "ProjectItemProxy | str | int",
        *, timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.move_item(item, targetBin, timeout_ms=timeoutMs)

    def remove_item(
        self, item: "ProjectItemProxy | str | int", *, timeout_ms: int | None = None
    ) -> dict[str, Any]:
        """Remove one unused media clip from the project only. Inspect readbackConfirmed."""
        source = self._media_item_id(item)
        scope = self._edit_scope()
        self._session.require_method("projectItem", "remove")
        return self._session.invoke(
            "projectItem", "remove", source, scope,
            options=self._session.modal_options(command_name="Remove project item", timeout_ms=timeout_ms),
        )

    def removeItem(
        self, item: "ProjectItemProxy | str | int", *, timeoutMs: int | None = None
    ) -> dict[str, Any]:
        return self.remove_item(item, timeout_ms=timeoutMs)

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

    def open(self, *, timeout_ms: int | None = None) -> "SequenceProxy":
        """Open this sequence in the active project and return the verified active sequence."""
        key = _sequence_edit_id(self)
        self._session.require_method("sequence", "open")
        payload = self._session.invoke(
            "sequence", "open", key,
            options=self._session.modal_options(command_name="Open sequence", timeout_ms=timeout_ms),
        )
        return SequenceProxy(self._session, payload)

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

    def set_clip_range(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        in_point: Any = None,
        out_point: Any = None,
        start: Any = None,
        end: Any = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ClipProxy":
        """Trim one timeline clip: media in/out and/or sequence start/end in one undo step.

        These are trims, not slips: a new in point moves the start with it and a new end moves
        the out point. Pass a ``ClipProxy`` (or its serialized payload) when possible: every
        identity field it carries is checked against the live clip, so stale derived ids and
        wrong media ids fail before anything is written. A derived id or locator without a
        verifiable snapshot is rejected: the snapshot must carry projectItemId plus comparable
        media in_point/out_point and sequence start/end. The host exposes no stable clip id for
        derived clips, so a rebuilt clip with the exact same identity and ranges is inherently
        indistinguishable; re-read after external edits. Media-time fields (in_point/out_point)
        cannot be mixed with sequence-time fields (start/end) in one call. Times are seconds or
        ``{"ticks": "..."}``. The returned ``ClipProxy`` reports ``edit_committed``,
        ``readback_confirmed`` and ``readback_warnings``; when readback is not confirmed it has
        no snapshot fields (``id`` is None) and must not be reused as a clip reference.
        """
        payload: dict[str, Any] = {}
        for key, value in (
            ("inPoint", in_point),
            ("outPoint", out_point),
            ("start", start),
            ("end", end),
        ):
            if value is not None:
                payload[key] = value
        if not payload:
            raise ValueError("set_clip_range needs at least one of in_point, out_point, start, end")
        media_time = in_point is not None or out_point is not None
        sequence_time = start is not None or end is not None
        if media_time and sequence_time:
            raise ValueError("set_clip_range: do not mix media time in_point/out_point with sequence time start/end")
        result = self._session.invoke(
            "clip",
            "setRange",
            self._sequence_key,
            _clip_reference(clip),
            payload,
            options=self._session.modal_options(
                command_name=command_name or "Set clip range",
                timeout_ms=timeout_ms,
            ),
        )
        return ClipProxy(result or {})

    def setClipRange(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        inPoint: Any = None,
        outPoint: Any = None,
        start: Any = None,
        end: Any = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "ClipProxy":
        return self.set_clip_range(
            clip,
            in_point=inPoint,
            out_point=outPoint,
            start=start,
            end=end,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def move_clip(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        offset: Any = None,
        start: Any = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> "ClipProxy":
        """Move one clip in time on its own track, by ``offset`` or to ``start``.

        Pass a ``ClipProxy`` (or its serialized payload) to verify the clip identity against
        the live timeline; a bare derived id or locator is rejected for writes. Only this item
        moves: a linked video/audio partner is a separate item and must be moved too. Times
        are seconds or ``{"ticks": "..."}``. The returned ``ClipProxy`` reports
        ``edit_committed``, ``readback_confirmed`` and ``readback_warnings``; when readback is
        not confirmed it has no snapshot fields (``id`` is None) and must not be reused.
        """
        if (offset is None) == (start is None):
            raise ValueError("move_clip needs exactly one of offset or start")
        payload = {"offset": offset} if offset is not None else {"start": start}
        result = self._session.invoke(
            "clip",
            "move",
            self._sequence_key,
            _clip_reference(clip),
            payload,
            options=self._session.modal_options(command_name=command_name or "Move clip", timeout_ms=timeout_ms),
        )
        return ClipProxy(result or {})

    def moveClip(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        offset: Any = None,
        start: Any = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> "ClipProxy":
        return self.move_clip(clip, offset=offset, start=start, command_name=commandName, timeout_ms=timeoutMs)

    def clone_clip(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        time_offset: Any = 0,
        video_track_offset: int = 0,
        audio_track_offset: int = 0,
        align_to_video: bool = False,
        insert: bool = False,
        target_sequence: "SequenceProxy | str | None" = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Copy one clip by a time offset and a track offset, into this or another sequence.

        The copy keeps the clip speed, in/out and effects. A track offset past the last track
        adds a track. Pass a ``ClipProxy`` (or its serialized payload) to verify the source
        clip identity against the live timeline; a bare derived id or locator is rejected for
        writes. The result contains ``copy`` (the host-read serialized snapshot of the new
        clip, usable for the next edit), ``start`` (its actual frame-snapped timeline start)
        and ``requestedStart`` (only the requested estimate). ``editCommitted`` reports the
        committed clone transaction; ``readbackConfirmed`` is true only when the new copy was
        found by difference on the final target track, matched the source material and landed
        within one sequence frame of requestedStart; otherwise ``copy``/``start`` are None,
        ``readbackConfirmed`` is false and ``readbackWarnings`` explains why the committed
        clone could not be confirmed.
        """
        payload: dict[str, Any] = {
            "timeOffset": time_offset,
            "videoTrackOffset": video_track_offset,
            "audioTrackOffset": audio_track_offset,
            "alignToVideo": align_to_video,
            "insert": insert,
        }
        if target_sequence is not None:
            payload["targetSequence"] = _sequence_key(target_sequence)
        return self._session.invoke(
            "clip",
            "clone",
            self._sequence_key,
            _clip_reference(clip),
            payload,
            options=self._session.modal_options(command_name=command_name or "Clone clip", timeout_ms=timeout_ms),
        )

    def cloneClip(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        timeOffset: Any = 0,
        videoTrackOffset: int = 0,
        audioTrackOffset: int = 0,
        alignToVideo: bool = False,
        insert: bool = False,
        targetSequence: "SequenceProxy | str | None" = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.clone_clip(
            clip,
            time_offset=timeOffset,
            video_track_offset=videoTrackOffset,
            audio_track_offset=audioTrackOffset,
            align_to_video=alignToVideo,
            insert=insert,
            target_sequence=targetSequence,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def remove_clip(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        ripple: bool = False,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Remove one clip from the timeline (``ripple`` closes the gap).

        This facade edits a single clip per call. Pass a ``ClipProxy`` (or its serialized
        payload) to verify the clip identity against the live timeline; a bare derived id or
        locator is rejected for writes.
        """
        if isinstance(clip, (list, tuple)):
            if len(clip) != 1:
                raise ValueError("remove_clip edits one clip per call")
            clip = clip[0]
        return self._session.invoke(
            "clip",
            "remove",
            self._sequence_key,
            _clip_reference(clip),
            {"ripple": ripple},
            options=self._session.modal_options(command_name=command_name or "Remove clip", timeout_ms=timeout_ms),
        )

    def removeClip(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        ripple: bool = False,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.remove_clip(clip, ripple=ripple, command_name=commandName, timeout_ms=timeoutMs)

    def edit_clips(
        self,
        operations: list[dict[str, Any]] | tuple[dict[str, Any], ...],
        *,
        expected_project_guid: str | None = None,
        expected_project_path: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Apply multiple clip edits in one ``executeTransaction`` (one undo step).

        Every clip reference is resolved and validated against the live timeline before the
        transaction starts, so a bad reference, stale snapshot, or mismatched project guard
        changes nothing. Supported operations are ``move``, ``trim``, ``clone``, and
        ``remove`` (at most 500 operations per batch). Pass ``ClipProxy`` objects (or their
        serialized payloads) so the bridge can verify live clip identity.

        Each physical clip may be mutated at most once per batch (``move``, ``trim``, and
        ``remove`` cannot repeat or mix on the same clip, even via different locators).
        Multiple ``clone`` operations may reuse the same unmodified source clip, but cloning
        and mutating the same clip in one batch is rejected. Avoid concurrent manual timeline
        edits while a batch runs.

        A dedicated batch of ``{"op": "moveToTrack", "clip": clip, "toTrack": 1}``
        (zero-based) moves ordinary-speed clips vertically within their own media type,
        at the same time, to an existing unoccupied track. It cannot be mixed with
        other edits. Include each intended video/audio clip explicitly. Native clone
        and non-ripple remove actions are submitted together; check
        ``readbackConfirmed`` and never retry an unconfirmed committed result blindly.

        Unlike single-clip edits, generic batch editing does not perform per-clip readback
        confirmation; it returns ``committed``, ``editCommitted``, ``operations``,
        ``actionCount``, ``project``, and ``sequence`` (post-commit readback failures are
        reported in ``readbackWarnings`` instead of turning a committed transaction into an
        error). Note that a host error after starting the transaction callback does not by
        itself guarantee zero writes; inspect the timeline before retrying.
        """
        if not isinstance(operations, (list, tuple)) or not operations:
            raise ValueError("edit_clips requires a non-empty list of operations")
        if len(operations) > 500:
            raise ValueError("edit_clips accepts at most 500 operations per batch")
        serialized_ops: list[dict[str, Any]] = []
        for index, operation in enumerate(operations):
            if not isinstance(operation, dict):
                raise ValueError(f"edit_clips operation {index} must be a dict")
            entry = dict(operation)
            if "clip" in entry and isinstance(entry["clip"], ClipProxy):
                entry["clip"] = _clip_reference(entry["clip"])
            if "clips" in entry and isinstance(entry["clips"], (list, tuple)):
                entry["clips"] = [
                    _clip_reference(item) if isinstance(item, ClipProxy) else item
                    for item in entry["clips"]
                ]
            for seq_key in ("targetSequence", "target_sequence"):
                if seq_key in entry and isinstance(entry[seq_key], SequenceProxy):
                    entry[seq_key] = _sequence_key(entry[seq_key])
            serialized_ops.append(entry)
        options_payload: dict[str, Any] = {}
        if expected_project_guid is not None:
            options_payload["expectedProjectGuid"] = expected_project_guid
        if expected_project_path is not None:
            options_payload["expectedProjectPath"] = expected_project_path
        return self._session.invoke(
            "clip",
            "edit",
            self._sequence_key,
            serialized_ops,
            options_payload,
            options=self._session.modal_options(
                command_name=command_name or "Edit clips",
                timeout_ms=timeout_ms,
            ),
        )

    def editClips(
        self,
        operations: list[dict[str, Any]] | tuple[dict[str, Any], ...],
        *,
        expectedProjectGuid: str | None = None,
        expectedProjectPath: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.edit_clips(
            operations,
            expected_project_guid=expectedProjectGuid,
            expected_project_path=expectedProjectPath,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def get_clip_effects(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        include_params: bool = True,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Inspect a clip's native video or audio component chain and parameters."""
        if not isinstance(include_params, bool):
            raise ValueError("include_params must be a bool")
        self._session.require_method("effect", "getEffects")
        return self._session.invoke(
            "effect",
            "getEffects",
            self._sequence_key,
            _clip_reference(clip),
            {"includeParams": include_params},
            options={"timeoutMs": timeout_ms} if timeout_ms is not None else None,
        )

    def getClipEffects(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        includeParams: bool = True,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.get_clip_effects(clip, include_params=includeParams, timeout_ms=timeoutMs)

    def add_clip_effect(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        match_name: str | None = None,
        display_name: str | None = None,
        index: int | None = None,
        expected_project_guid: str | None = None,
        expected_project_path: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Add one native video (match_name) or audio (display_name) effect to a clip in one transaction."""
        if (match_name is None) == (display_name is None):
            raise ValueError("add_clip_effect requires exactly one of match_name (video) or display_name (audio)")
        spec: dict[str, Any] = {}
        if match_name is not None:
            if not isinstance(match_name, str) or not match_name:
                raise ValueError("match_name must be a non-empty string")
            spec["matchName"] = match_name
        if display_name is not None:
            if not isinstance(display_name, str) or not display_name:
                raise ValueError("display_name must be a non-empty string")
            spec["displayName"] = display_name
        if index is not None:
            if isinstance(index, bool) or not isinstance(index, int) or index < 0:
                raise ValueError("index must be a non-negative integer")
            spec["index"] = index
        options_payload: dict[str, Any] = {}
        if expected_project_guid is not None:
            options_payload["expectedProjectGuid"] = expected_project_guid
        if expected_project_path is not None:
            options_payload["expectedProjectPath"] = expected_project_path
        self._session.require_method("effect", "addEffect")
        return self._session.invoke(
            "effect",
            "addEffect",
            self._sequence_key,
            _clip_reference(clip),
            spec,
            options_payload,
            options=self._session.modal_options(
                command_name=command_name or "Add clip effect",
                timeout_ms=timeout_ms,
            ),
        )

    def addClipEffect(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        matchName: str | None = None,
        displayName: str | None = None,
        index: int | None = None,
        expectedProjectGuid: str | None = None,
        expectedProjectPath: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.add_clip_effect(
            clip,
            match_name=matchName,
            display_name=displayName,
            index=index,
            expected_project_guid=expectedProjectGuid,
            expected_project_path=expectedProjectPath,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def remove_clip_effect(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        component_index: int,
        expected_match_name: str | None = None,
        expected_display_name: str | None = None,
        expected_project_guid: str | None = None,
        expected_project_path: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Remove a non-intrinsic effect from a clip by component index in one transaction."""
        if isinstance(component_index, bool) or not isinstance(component_index, int) or component_index < 0:
            raise ValueError("component_index must be a non-negative integer")
        spec: dict[str, Any] = {"componentIndex": component_index}
        if expected_match_name is not None:
            if not isinstance(expected_match_name, str) or not expected_match_name:
                raise ValueError("expected_match_name must be a non-empty string")
            spec["expectedMatchName"] = expected_match_name
        if expected_display_name is not None:
            if not isinstance(expected_display_name, str):
                raise ValueError("expected_display_name must be a string")
            spec["expectedDisplayName"] = expected_display_name
        options_payload: dict[str, Any] = {}
        if expected_project_guid is not None:
            options_payload["expectedProjectGuid"] = expected_project_guid
        if expected_project_path is not None:
            options_payload["expectedProjectPath"] = expected_project_path
        self._session.require_method("effect", "removeEffect")
        return self._session.invoke(
            "effect",
            "removeEffect",
            self._sequence_key,
            _clip_reference(clip),
            spec,
            options_payload,
            options=self._session.modal_options(
                command_name=command_name or "Remove clip effect",
                timeout_ms=timeout_ms,
            ),
        )

    def removeClipEffect(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        componentIndex: int,
        expectedMatchName: str | None = None,
        expectedDisplayName: str | None = None,
        expectedProjectGuid: str | None = None,
        expectedProjectPath: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.remove_clip_effect(
            clip,
            component_index=componentIndex,
            expected_match_name=expectedMatchName,
            expected_display_name=expectedDisplayName,
            expected_project_guid=expectedProjectGuid,
            expected_project_path=expectedProjectPath,
            command_name=commandName,
            timeout_ms=timeoutMs,
        )

    def set_clip_effect_parameter(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        component_index: int,
        param_index: int,
        value: Any,
        expected_match_name: str | None = None,
        expected_component_display_name: str | None = None,
        expected_param_display_name: str | None = None,
        expected_project_guid: str | None = None,
        expected_project_path: str | None = None,
        command_name: str | None = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Set a static (non-time-varying) effect parameter value on a clip in one transaction."""
        if isinstance(component_index, bool) or not isinstance(component_index, int) or component_index < 0:
            raise ValueError("component_index must be a non-negative integer")
        if isinstance(param_index, bool) or not isinstance(param_index, int) or param_index < 0:
            raise ValueError("param_index must be a non-negative integer")
        spec: dict[str, Any] = {
            "componentIndex": component_index,
            "paramIndex": param_index,
            "value": value,
        }
        if expected_match_name is not None:
            if not isinstance(expected_match_name, str) or not expected_match_name:
                raise ValueError("expected_match_name must be a non-empty string")
            spec["expectedMatchName"] = expected_match_name
        if expected_component_display_name is not None:
            if not isinstance(expected_component_display_name, str):
                raise ValueError("expected_component_display_name must be a string")
            spec["expectedComponentDisplayName"] = expected_component_display_name
        if expected_param_display_name is not None:
            if not isinstance(expected_param_display_name, str):
                raise ValueError("expected_param_display_name must be a string")
            spec["expectedParamDisplayName"] = expected_param_display_name
        options_payload: dict[str, Any] = {}
        if expected_project_guid is not None:
            options_payload["expectedProjectGuid"] = expected_project_guid
        if expected_project_path is not None:
            options_payload["expectedProjectPath"] = expected_project_path
        self._session.require_method("effect", "setParameter")
        return self._session.invoke(
            "effect",
            "setParameter",
            self._sequence_key,
            _clip_reference(clip),
            spec,
            options_payload,
            options=self._session.modal_options(
                command_name=command_name or "Set effect parameter",
                timeout_ms=timeout_ms,
            ),
        )

    def setClipEffectParameter(
        self,
        clip: "ClipProxy | str | dict[str, Any]",
        *,
        componentIndex: int,
        paramIndex: int,
        value: Any,
        expectedMatchName: str | None = None,
        expectedComponentDisplayName: str | None = None,
        expectedParamDisplayName: str | None = None,
        expectedProjectGuid: str | None = None,
        expectedProjectPath: str | None = None,
        commandName: str | None = None,
        timeoutMs: int | None = None,
    ) -> dict[str, Any]:
        return self.set_clip_effect_parameter(
            clip,
            component_index=componentIndex,
            param_index=paramIndex,
            value=value,
            expected_match_name=expectedMatchName,
            expected_component_display_name=expectedComponentDisplayName,
            expected_param_display_name=expectedParamDisplayName,
            expected_project_guid=expectedProjectGuid,
            expected_project_path=expectedProjectPath,
            command_name=commandName,
            timeout_ms=timeoutMs,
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

    @property
    def edit_committed(self) -> bool | None:
        """True when the edit transaction was committed, even if post-edit readback is unconfirmed."""
        payload = self._payload
        if "editCommitted" not in payload and "edit_committed" not in payload:
            return None
        return bool(payload.get("editCommitted", payload.get("edit_committed")))

    @property
    def editCommitted(self) -> bool | None:
        return self.edit_committed

    @property
    def readback_confirmed(self) -> bool | None:
        """False when the edit committed but the host could not uniquely confirm the resulting clip snapshot."""
        payload = self._payload
        if "readbackConfirmed" not in payload and "readback_confirmed" not in payload:
            return None
        return bool(payload.get("readbackConfirmed", payload.get("readback_confirmed")))

    @property
    def readbackConfirmed(self) -> bool | None:
        return self.readback_confirmed

    @property
    def readback_warnings(self) -> list[str] | None:
        payload = self._payload
        value = payload.get("readbackWarnings") if "readbackWarnings" in payload else payload.get("readback_warnings")
        return [str(item) for item in value] if value is not None else None

    @property
    def readbackWarnings(self) -> list[str] | None:
        return self.readback_warnings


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


def _sequence_edit_id(sequence: "SequenceProxy | str | int") -> str | int:
    if isinstance(sequence, SequenceProxy):
        sequence = next((v for v in (sequence.id, sequence.guid, sequence.sequence_id) if v is not None), None)
    if (isinstance(sequence, str) and sequence.strip()) or type(sequence) is int:
        return sequence
    raise ValueError("A stable sequence ID is required")


def _is_sequence_lookup_value(value: Any) -> bool:
    return value is not None and isinstance(value, (str, int, float, bool))


def _sequence_value_matches(query: Any, value: Any) -> bool:
    return value is not None and (query == value or str(query) == str(value))


_CLIP_REFERENCE_FIELDS = (
    ("id", ("id",)),
    ("idSource", ("idSource", "id_source")),
    ("projectItemId", ("projectItemId", "project_item_id")),
    ("sequenceId", ("sequenceId", "sequence_id", "parentSequenceId", "parent_sequence_id")),
    ("mediaType", ("mediaType", "media_type")),
    ("track", ("track", "trackIndex", "track_index")),
    ("index", ("index", "clipIndex", "clip_index")),
    ("name", ("name",)),
    ("mediaPath", ("mediaPath", "media_path")),
    ("start", ("start",)),
    ("end", ("end",)),
    ("inPoint", ("inPoint", "in_point")),
    ("outPoint", ("outPoint", "out_point")),
    ("duration", ("duration",)),
)


def _finite_scalar(value: Any) -> bool:
    return (type(value) is int and abs(value) < 2**53) or (type(value) is float and math.isfinite(value))


def _source_tick(value: Any) -> int:
    if not (isinstance(value, str) and 0 < len(value) <= 19 and value.isascii() and value.isdecimal()
            and str(int(value)) == value and int(value) < 2**63):
        raise ValueError("sourceTicks must be a non-negative decimal tick string")
    return int(value)


def _keyframe_range(pair: Any) -> list[str]:
    if not isinstance(pair, list) or len(pair) != 2 or _source_tick(pair[0]) >= _source_tick(pair[1]):
        raise ValueError("Expected a non-empty [start, end) source tick range")
    return pair


def _clip_reference(clip: Any) -> Any:
    """Send the identity fields of a clip snapshot so the bridge can verify the target."""
    if not isinstance(clip, ClipProxy):
        return clip
    payload = clip._payload
    reference: dict[str, Any] = {}
    for _canonical, keys in _CLIP_REFERENCE_FIELDS:
        for key in keys:
            if key in payload and payload[key] is not None:
                reference[key] = payload[key]
    return reference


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
