import contextlib
import io
import subprocess
import sys
import unittest
from unittest.mock import patch

import controller
import test_guard


class Diagnostics(unittest.TestCase):
    setUp = test_guard.Guard.setUp

    def test_worker_error_survives_next_scan(self):
        def build(*args):
            controller.dispatch(
                *args,
                command=lambda *_: [
                    sys.executable,
                    "-c",
                    "import sys; sys.stderr.write('x'*300000+'missing tunnel'); sys.exit(1)",
                ],
            )

        with contextlib.redirect_stderr(io.StringIO()) as stderr:
            self.assertFalse(controller.scan(str(self.repo), self.state, build))
        self.assertIn("missing tunnel", stderr.getvalue())
        self.assertFalse(controller.scan(str(self.repo), self.state, self.fail))
        log = self.release / "ios.worker-error.log"
        self.assertTrue(log.is_file())
        self.assertTrue(log.read_bytes().endswith(b"missing tunnel"))
        self.assertLessEqual(log.stat().st_size, 262144)
        self.assertEqual(log.stat().st_mode & 0o077, 0)

    def test_verifier_timeout_defers_delivery_without_rebuild(self):
        def build(*args):
            (args[-1] / "vampn-unsigned.ipa").write_bytes(b"sample")

        def verify(*args):
            raise subprocess.TimeoutExpired("verifier", 60)

        self.assertTrue(controller.scan(str(self.repo), self.state, build))
        with patch("time.time", return_value=100):
            try:
                ok = controller.scan(
                    str(self.repo),
                    self.state,
                    self.fail,
                    request=self.fail,
                    validate=verify,
                    backoff=True,
                )
            except subprocess.TimeoutExpired:
                self.fail("verifier timeout escaped the delivery queue")
        self.assertFalse(ok)
        self.assertEqual((self.release / "ios.delay").read_text().split(), ["1", "400"])
        self.assertFalse((self.release / "ios.delivered").exists())
