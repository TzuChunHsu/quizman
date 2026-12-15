import hashlib
import io
import tempfile
import unittest
import zipfile
from pathlib import Path

from PIL import Image

from phase2 import audit_archives, read, write_new_manifest


def image_bytes(width=4, height=6):
    result = io.BytesIO()
    Image.new("RGBA", (width, height)).save(result, format="WEBP")
    return result.getvalue()


class ReferenceRegenerationTest(unittest.TestCase):
    def test_regenerates_frames_and_nameplates_without_touching_avatar(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            payload = image_bytes()
            sha = hashlib.sha256(payload).hexdigest()
            expected = {}
            for package, kind in (("avatars", "avatar"), ("frames", "frame"), ("nameplates", "nameplate")):
                name = f"{kind}.webp"
                expected[kind, name] = {"bytes": len(payload) if kind == "avatar" else 0,
                                        "sha256": sha if kind == "avatar" else "",
                                        "width": 4, "height": 6, "path": name}
                with zipfile.ZipFile(folder / f"{package}_01.zip", "w") as archive:
                    archive.writestr(name, payload)
            initial = expected["avatar", "avatar.webp"].copy()
            results = audit_archives(folder, expected, regenerate=True)
            self.assertEqual(initial, expected["avatar", "avatar.webp"])
            self.assertTrue(all(results[k]["verified"] == 1 for k in ("avatar", "frame", "nameplate")))
            self.assertEqual(expected["frame", "frame.webp"]["sha256"], sha)
            self.assertEqual(expected["nameplate", "nameplate.webp"]["sha256"], sha)

    def test_rejects_wrong_dimensions_and_unlisted_member(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            with zipfile.ZipFile(folder / "frames_01.zip", "w") as archive:
                archive.writestr("test.webp", image_bytes())
            with self.assertRaisesRegex(ValueError, "unlisted"):
                audit_archives(folder, {}, regenerate=True)
            with self.assertRaisesRegex(ValueError, "dimensions"):
                audit_archives(folder, {("frame", "test.webp"): {"width": 6, "height": 4, "path": "test.webp"}},
                               regenerate=True)

    def test_atomic_output_never_replaces_existing_reference(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "reference.json"
            write_new_manifest(path, {"items": ["comment"]})
            with self.assertRaises(FileExistsError):
                write_new_manifest(path, {"items": []})
            self.assertEqual(read(path), {"items": ["comment"]})
            self.assertEqual(list(path.parent.iterdir()), [path])


if __name__ == "__main__":
    unittest.main()
