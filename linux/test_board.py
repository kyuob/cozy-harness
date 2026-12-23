import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

import board


class Dashboard(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name).resolve()
        self.root = self.base / "내 작업"
        self.root.mkdir()
        self.home = self.base / "state"

    def put(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data), encoding="utf-8")
        return path

    def scan(self, day=None):
        return board.scan(self.root, self.home, day)

    def test_large_goals(self):
        for i in range(4100):
            self.put(f".ai-state/goals/g{i}/goal.json", {"status": "done" if i < 4098 else "closed"})
        data = self.scan()
        self.assertEqual((data["done"], data["closed"], data["total"]), (4098, 2, 4100))
        self.assertEqual(data["verified"]["done"], 4098)

    def test_partial_preserves_verified_day_but_not_comparison(self):
        self.put(".ai-state/goals/g1/goal.json", {"status": "completed"})
        today = date.today()
        for n in (30, 14, 7):
            self.scan(today - timedelta(days=n))
        self.put(".ai-state/goals/g2/goal.json", {"status": "complete"})
        self.assertEqual(self.scan()["changes"], {7: 1, 14: 1, 30: 1})
        self.put(".ai-state/goals/g3/goal.json", {"unknown": True})
        data = self.scan()
        self.assertEqual((data["checked"], data["total"], data["done"]), (2, 3, 2))
        self.assertNotIn("done", data["verified"])
        self.assertEqual(data["changes"], {7: None, 14: None, 30: None})
        self.assertEqual(board.obj(next(self.home.glob("history-*")))[str(today)]["done"], 2)

    def test_incomplete_traversal_keeps_other_sections(self):
        for i in range(5):
            self.put(f".ai-state/goals/{i}/goal.json", {"status": "done"})
        with patch.object(board, "MAX_GOALS", 3):
            data = self.scan()
        self.assertIsNone(data["total"])
        self.assertEqual(data["checked"], 3)
        self.assertIn("active", data["verified"])
        self.assertNotIn("done", data["verified"])

    def test_merge_distinguishes_missing_and_unread(self):
        now = date.today()
        history = {str(now): {"widget": 1, "done": 5}, str(now - timedelta(days=31)): {"done": 1}}
        self.assertEqual(board.merge(history, now, {"widget": None}), {str(now): {"done": 5}})

    def test_services_widgets(self):
        self.put(".cozy/dashboard.json", {"version": 1, "widgets": [
            {"title": "경고", "type": "number", "source": "data/week.json",
             "field": "checks.warn", "target": 2, "direction": "below"}]})
        self.put(".cozy/data/week.json", {"checks": {"warn": 1}})
        self.put(".cozy/data/services.json", {"last_run": time.time(), "services": {"svc": {"status": "ok"}}})
        result = self.scan()
        self.assertIn("✓", result["widgets"][0][1])
        self.assertEqual(result["services"], [("svc", "ok")])
        self.put(".cozy/data/services.json", {"last_run": 1, "services": {"svc": {"status": "ok"}}})
        self.assertEqual(self.scan()["services"], [("svc", "unknown")])

    def test_no_unsafe_widget_or_special_files(self):
        self.put(".cozy/dashboard.json", {"version": 1, "widgets": [
            {"title": "Oops", "type": "status", "source": "data/../../outside.json", "field": "value"}]})
        self.assertIsNone(self.scan()["widgets"])
        outside = self.base / "outside"
        outside.write_text('{"status":"done"}')
        goal = self.root / ".ai-state/goals/fake"
        goal.mkdir(parents=True)
        (goal / "goal.json").symlink_to(outside)
        self.assertNotIn("done", self.scan()["verified"])
        pipe = self.root / "fifo"
        os.mkfifo(pipe)
        self.assertIsNone(board.obj(pipe))
        for invalid in ("/", Path.home(), self.root / "missing"):
            with self.assertRaises((ValueError, OSError)):
                board.folder(invalid)

    def test_disk(self):
        self.assertEqual(board.disk(53e9, 480e9), ("11% · 53.0 GB", "warn"))
        self.assertEqual(board.disk(8e9, 20e9)[1], "bad")
        self.assertEqual(board.disk(200e9, 300e9)[1], "")

    def test_partial_links_and_retry(self):
        goals = self.root / ".ai-state/goals"
        goals.mkdir(parents=True)
        (goals / "link").symlink_to(self.base)
        self.put(".ai-state/goals/valid/goal.json", {"status": "done"})
        result = self.scan()
        self.assertEqual(result["done"], 1)
        self.assertNotIn("done", result["verified"])
        today = date.today()
        for now, expected in [(120, []), (1000, ["retry"])]:
            self.assertEqual(board.due(["good", "retry"], {"good": today}, {"retry": 900}, today, now), expected)

    def test_preserve_unreadable_history(self):
        self.scan()
        history = next(self.home.glob("history-*"))
        history.write_text("broken")
        with self.assertRaises(ValueError):
            self.scan()
        self.assertEqual(history.read_text(), "broken")

    @unittest.skipUnless(sys.platform == "linux", "Ubuntu libgit2 integration")
    def test_git(self):
        root = self.root / "real"
        subprocess.run(["git", "init", "-q", str(root)], check=True)
        self.assertFalse(board.git_status(root))
        (root / "test.txt").write_text("example")
        self.assertTrue(board.git_status(root))
        (self.root / "fake/.git").mkdir(parents=True)
        result = self.scan()
        self.assertEqual(result["changed"], 1)
        self.assertNotIn("changed", result["verified"])
        self.assertEqual(len(result["repos"]), 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
