import unittest

from adobe.core.errors import CapabilityError
from adobe.premiere import Premiere
from adobe.premiere.session import ClipProxy


class _RecordingClient:
    target = "default"

    def __init__(self, *, methods=None):
        self.calls = []
        self._methods = methods

    def capabilities(self):
        methods = self._methods if self._methods is not None else {
            "app": ["getVersion"],
            "keyframe": ["list", "set", "remove"],
            "project": ["getActive", "getActiveSequence"],
            "effect": ["listAvailable", "getEffects", "addEffect", "removeEffect", "setParameter"],
        }
        return [
            {
                "host": "premiere",
                "target": "default",
                "capabilities": {
                    "host": "premiere",
                    "bridgeKind": "uxp",
                    "bridgeVersion": "0.1.0",
                    "namespaces": list(methods.keys()),
                    "methods": methods,
                },
            }
        ]

    def call(self, host, namespace, method, args=None, options=None, target=None):
        self.calls.append(
            {
                "host": host,
                "namespace": namespace,
                "method": method,
                "args": list(args or []),
                "options": options or {},
            }
        )
        if namespace == "project" and method == "getActive":
            return {"guid": "p1"}
        if namespace == "project" and method == "getActiveSequence":
            return {"id": "seq-1", "name": "AuditSeq"}
        if namespace == "effect" and method == "listAvailable":
            return {"mediaType": args[0]["mediaType"], "video": [], "audio": []}
        if namespace == "effect" and method == "getEffects":
            return {"componentCount": 2, "effects": []}
        if namespace == "effect" and method == "addEffect":
            return {"committed": True, "editCommitted": True, "readbackConfirmed": True}
        if namespace == "effect" and method == "removeEffect":
            return {"committed": True, "editCommitted": True, "readbackConfirmed": True}
        if namespace == "effect" and method == "setParameter":
            return {"committed": True, "editCommitted": True, "readbackConfirmed": True}
        return {}


class PremiereEffectsFacadeTests(unittest.TestCase):
    def _clip(self):
        return ClipProxy(
            {
                "id": "seq-1/video/0/0",
                "idSource": "derived",
                "sequenceId": "seq-1",
                "mediaType": "video",
                "track": 0,
                "index": 0,
                "projectItemId": "item-a",
                "name": "clip_a.mp4",
                "start": 2.0,
                "end": 6.0,
                "inPoint": 1.0,
                "outPoint": 5.0,
            }
        )


    def test_clip_keyframes_roundtrip(self):
        client = _RecordingClient()
        app = Premiere(client=client)
        project = app.active_project
        clip = self._clip()
        target = dict(component_index=0, param_index=0, expected_match_name="AE.ADBE Opacity",
                      expected_param_display_name="Opacity")
        frames = [{"sourceTicks": "520732799999", "value": 20.0, "interpolation": "hold"}]
        project.list_clip_keyframes("seq-1", clip, component_index=0, param_index=0)
        self.assertEqual(client.calls[-1]["method"], "list")
        project.set_clip_keyframes("seq-1", clip, **target, keyframes=frames, enable_time_varying=True)
        call = client.calls[-1]
        self.assertEqual((call["namespace"], call["method"]), ("keyframe", "set"))
        self.assertEqual(call["args"][1]["projectItemId"], "item-a")
        self.assertEqual(call["args"][2]["keyframes"], frames)
        self.assertTrue(call["args"][2]["enableTimeVarying"])
        self.assertEqual(call["args"][3], {"guid": "p1"})
        self.assertTrue(call["options"]["modal"])
        project.remove_clip_keyframes("seq-1", clip, **target, source_ticks=["520732799999"])
        self.assertEqual(client.calls[-1]["args"][2]["sourceTicks"], ["520732799999"])
        js = dict(componentIndex=0, paramIndex=0, expectedMatchName="AE.ADBE Opacity",
                  expectedParamDisplayName="Opacity")
        project.listClipKeyframes("seq-1", clip, componentIndex=0, paramIndex=0, timeoutMs=1234)
        self.assertEqual(client.calls[-1]["options"]["timeoutMs"], 1234)
        project.setClipKeyframes("seq-1", clip, **js, keyframes=frames, clearRange=["0", "900000000000"])
        self.assertEqual(client.calls[-1]["args"][2]["clearRange"], ["0", "900000000000"])
        project.removeClipKeyframes("seq-1", clip, **js, sourceRange=["0", "900000000000"], disableTimeVarying=True)
        self.assertTrue(client.calls[-1]["args"][2]["disableTimeVarying"])
        self.assertEqual(client.calls[-1]["method"], "remove")

    def test_keyframe_rejections_before_rpc(self):
        client = _RecordingClient()
        project = Premiere(client=client).active_project
        clip = self._clip()
        count = len(client.calls)
        target = dict(component_index=0, param_index=0, expected_match_name="AE.ADBE Opacity",
                      expected_param_display_name="Opacity")
        for kwargs in ({}, {"source_ticks": []}, {"source_ticks": ["0"], "source_range": ["0", "1"]},
                       {"source_ticks": [1.5]}, {"source_range": ["2", "2"]}, {"source_ticks": ["0", "0"]},
                       {"source_ticks": ["1"], "disable_time_varying": 1}):
            with self.subTest(kwargs=kwargs), self.assertRaises((ValueError, TypeError)):
                project.remove_clip_keyframes("seq-1", clip, **target, **kwargs)
        for frames in ([], [{"sourceTicks": "0"}], [{"sourceTicks": "0", "value": float("nan")}],
                       [{"sourceTicks": 0.5, "value": 1}], [{"sourceTicks": "1", "value": True}],
                       [{"sourceTicks": "1", "value": [1]}], [{"sourceTicks": "-1", "value": 3}],
                       [{"sourceTicks": "1", "interpolation": "unknown"}]):
            with self.subTest(frames=frames), self.assertRaises((ValueError, TypeError)):
                project.set_clip_keyframes("seq-1", clip, **target, keyframes=frames)
        with self.assertRaises(ValueError):
            project.list_clip_keyframes("wrong", clip, component_index=0, param_index=0)
        with self.assertRaises(ValueError):
            project.list_clip_keyframes("seq-1", clip, component_index=False, param_index=0)
        self.assertEqual(len(client.calls), count)
        old = _RecordingClient(methods={"project": ["getActive"]})
        with self.assertRaises(CapabilityError):
            Premiere(client=old).active_project.list_clip_keyframes("seq-1", clip, component_index=0, param_index=0)

    def test_list_available_effects_and_validation(self):
        client = _RecordingClient()
        app = Premiere(client=client)
        self.assertEqual(app.list_available_effects("video")["mediaType"], "video")
        self.assertEqual(client.calls[-1]["namespace"], "effect")
        self.assertEqual(client.calls[-1]["method"], "listAvailable")
        self.assertEqual(app.listAvailableEffects("audio", timeoutMs=5000)["mediaType"], "audio")
        self.assertEqual(client.calls[-1]["options"]["timeoutMs"], 5000)
        with self.assertRaises(ValueError):
            app.list_available_effects("invalid")

    def test_sequence_effect_methods_and_aliases(self):
        client = _RecordingClient()
        app = Premiere(client=client)
        seq = app.active_sequence
        self.assertIsNotNone(seq)
        clip = self._clip()

        seq.get_clip_effects(clip, include_params=False, timeout_ms=4000)
        self.assertEqual(client.calls[-1]["namespace"], "effect")
        self.assertEqual(client.calls[-1]["method"], "getEffects")
        self.assertEqual(client.calls[-1]["args"][2], {"includeParams": False})
        seq.getClipEffects(clip, includeParams=True)
        self.assertEqual(client.calls[-1]["args"][2], {"includeParams": True})

        seq.add_clip_effect(
            clip,
            match_name="AE.ADBE Gaussian Blur 2",
            index=2,
            expected_project_guid="guid-1",
            expected_project_path="D:/a.prproj",
            command_name="Add blur",
        )
        call = client.calls[-1]
        self.assertEqual(call["method"], "addEffect")
        self.assertEqual(call["args"][2], {"matchName": "AE.ADBE Gaussian Blur 2", "index": 2})
        self.assertEqual(
            call["args"][3],
            {"expectedProjectGuid": "guid-1", "expectedProjectPath": "D:/a.prproj"},
        )
        self.assertEqual(call["options"]["commandName"], "Add blur")
        seq.addClipEffect(clip, displayName="参数均衡器")
        self.assertEqual(client.calls[-1]["args"][2], {"displayName": "参数均衡器"})

        seq.remove_clip_effect(
            clip,
            component_index=2,
            expected_match_name="AE.ADBE Gaussian Blur 2",
            expected_display_name="高斯模糊",
            expected_project_guid="guid-1",
            expected_project_path="D:/a.prproj",
        )
        self.assertEqual(
            client.calls[-1]["args"][2],
            {
                "componentIndex": 2,
                "expectedMatchName": "AE.ADBE Gaussian Blur 2",
                "expectedDisplayName": "高斯模糊",
            },
        )
        seq.removeClipEffect(clip, componentIndex=2)
        self.assertEqual(client.calls[-1]["method"], "removeEffect")

        seq.set_clip_effect_parameter(
            clip,
            component_index=2,
            param_index=0,
            value=42.5,
            expected_match_name="AE.ADBE Gaussian Blur 2",
            expected_component_display_name="高斯模糊",
            expected_param_display_name="模糊度",
            expected_project_guid="guid-1",
            expected_project_path="D:/a.prproj",
        )
        self.assertEqual(
            client.calls[-1]["args"][2],
            {
                "componentIndex": 2,
                "paramIndex": 0,
                "value": 42.5,
                "expectedMatchName": "AE.ADBE Gaussian Blur 2",
                "expectedComponentDisplayName": "高斯模糊",
                "expectedParamDisplayName": "模糊度",
            },
        )
        seq.setClipEffectParameter(clip, componentIndex=1, paramIndex=0, value=[0.25, 0.75])
        self.assertEqual(client.calls[-1]["method"], "setParameter")

    def test_validation_and_capability_guards(self):
        client = _RecordingClient()
        seq = Premiere(client=client).active_sequence
        clip = self._clip()

        with self.assertRaises(ValueError):
            seq.get_clip_effects(clip, include_params="yes")  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            seq.add_clip_effect(clip)
        with self.assertRaises(ValueError):
            seq.add_clip_effect(clip, match_name="A", display_name="B")
        with self.assertRaises(ValueError):
            seq.add_clip_effect(clip, match_name="")
        with self.assertRaises(ValueError):
            seq.add_clip_effect(clip, display_name="")
        with self.assertRaises(ValueError):
            seq.add_clip_effect(clip, match_name="A", index=-1)
        with self.assertRaises(ValueError):
            seq.add_clip_effect(clip, match_name="A", index=True)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            seq.remove_clip_effect(clip, component_index=-1)
        with self.assertRaises(ValueError):
            seq.remove_clip_effect(clip, component_index=True)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            seq.remove_clip_effect(clip, component_index=2, expected_match_name="")
        with self.assertRaises(ValueError):
            seq.remove_clip_effect(clip, component_index=2, expected_display_name=123)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            seq.set_clip_effect_parameter(clip, component_index=-1, param_index=0, value=1)
        with self.assertRaises(ValueError):
            seq.set_clip_effect_parameter(clip, component_index=0, param_index=True, value=1)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            seq.set_clip_effect_parameter(clip, component_index=0, param_index=0, value=1, expected_match_name="")
        with self.assertRaises(ValueError):
            seq.set_clip_effect_parameter(clip, component_index=0, param_index=0, value=1, expected_component_display_name=1)  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            seq.set_clip_effect_parameter(clip, component_index=0, param_index=0, value=1, expected_param_display_name=1)  # type: ignore[arg-type]

        old_client = _RecordingClient(methods={"app": ["getVersion"], "project": ["getActiveSequence"]})
        old_app = Premiere(client=old_client)
        with self.assertRaises(CapabilityError):
            old_app.list_available_effects()
        old_seq = old_app.active_sequence
        with self.assertRaises(CapabilityError):
            old_seq.get_clip_effects(clip)


if __name__ == "__main__":
    unittest.main()
