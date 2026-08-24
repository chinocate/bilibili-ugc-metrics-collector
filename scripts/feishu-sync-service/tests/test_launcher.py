from pathlib import Path
import unittest


class LauncherCompatibilityTests(unittest.TestCase):
    def test_bilibili_ugc_launcher_has_distinct_name(self):
        service_dir = Path(__file__).resolve().parents[1]
        self.assertTrue((service_dir / "start-bilibili-ugc-sync.cmd").is_file())
        self.assertFalse((service_dir / "start.cmd").exists())

    def test_bilibili_ugc_launcher_identifies_its_window(self):
        launcher = (
            Path(__file__).resolve().parents[1] / "start-bilibili-ugc-sync.cmd"
        ).read_text(encoding="ascii")
        self.assertIn("title [BILIBILI UGC SYNC]", launcher)
        self.assertIn("BILIBILI UGC OBJECTIVE METRICS SYNC", launcher)
        self.assertIn("Port:    8765", launcher)
        self.assertIn("Close this window or press Ctrl+C", launcher)

    def test_start_script_is_ascii_for_windows_powershell_51(self):
        start_script = Path(__file__).resolve().parents[1] / "start.ps1"
        contents = start_script.read_bytes()
        self.assertTrue(
            contents.isascii(),
            "start.ps1 must remain ASCII-only for Windows PowerShell 5.1 compatibility",
        )


if __name__ == "__main__":
    unittest.main()
