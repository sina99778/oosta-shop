import unittest
from unittest.mock import patch
import monitor as m


class Tests(unittest.TestCase):
    def test_outage_and_recovery(self):
        state = {}
        with patch.object(m, "send") as send:
            for issues in [["db"], [], ["db"]]:
                m.update(state, issues, 1)
            send.assert_not_called()
            m.update(state, ["db"], 60)
            m.update(state, ["db"], 120)
            self.assertEqual(send.call_count, 1)
            m.update(state, ["db"], 4000)
            self.assertEqual(send.call_count, 2)
            m.update(state, [], 4060)
            m.update(state, [], 4120)
            self.assertEqual(send.call_count, 3)

    def test_retry(self):
        state = {}
        with patch.object(m, "send", side_effect=[OSError(), None]) as send:
            m.update(state, ["web"], 10)
            with self.assertRaises(OSError):
                m.update(state, ["web"], 70)
            m.update(state, ["web"], 130)
            self.assertEqual(send.call_count, 2)

    def test_http_failure(self):
        with patch.object(m, "fetch", side_effect=TimeoutError()):
            self.assertIn("db", m.checks())
        with patch.object(m, "fetch", return_value=b'{"status":"degraded"}'):
            self.assertIn("ready", m.checks())


if __name__ == "__main__":
    unittest.main()
