"""Regression coverage for partial start frames and silent/stale serial feedback.

Fake serial and clock only; these tests never open a hardware port or dataset.
"""
import contextlib
import io
import json
from pathlib import Path
import runpy
import sys
import tempfile
import time
import types
import unittest
from unittest.mock import patch
from serial_feedback import complete_start, complete_end, require_fresh_status, status_is_fresh


class FeedbackTests(unittest.TestCase):
    def test_partial_start_and_end_are_not_confirmations(self):
        self.assertFalse(complete_start([(1, '[FIXTURE] TEST_STARTED n=1 max_ms=30000 pin=1 phy')]))
        self.assertTrue(complete_start([(1, '[FIXTURE] TEST_STARTED n=1 max_ms=30000 pin=1 physical=UNKNOWN')]))
        self.assertFalse(complete_end([(1, '[FIXTURE] TEST_ENDED reason=timer-cutoff elapsed_ms=30000')]))
        self.assertTrue(complete_end([(1, '[FIXTURE] TEST_ENDED reason=timer-cutoff elapsed_ms=30000 pin=0 latched=0 fault=')]))

    def test_stale_status_is_not_current_feedback(self):
        self.assertTrue(status_is_fresh(20, 19))
        self.assertFalse(status_is_fresh(20, None))
        self.assertFalse(status_is_fresh(20, 10))
        with self.assertRaisesRegex(RuntimeError, 'Fresh fixture status lost'):
            require_fresh_status(20, 10)

    def test_recorder_aborts_silent_link_and_sends_off(self):
        for partial_start in [True, False]:
            with self.subTest(partial_start=partial_start):
                clock = [0.0]
                commands = []

                class Port:
                    is_open = False
                    active = False
                    pending = b''

                    def open(self): self.is_open = True
                    def close(self): self.is_open = False
                    def reset_input_buffer(self): pass

                    def write(self, payload):
                        command = payload.decode().strip()
                        commands.append(command)
                        if command == 'STATUS' and not self.active:
                            self.pending += b'[FIXTURE] ready=1 active=0 armed=0 tests=0 max_ms=30000 pin=0 health=OK wifi=1 sensor_hold=0 backend_hold=0\n'
                            self.pending += (b'[API] V1 telemetry STORED seq=1\n[TIMING] HTTPS /commands/poll=200 ms HTTP=200\n') * 2
                        elif command == 'ARMLOAD':
                            self.pending += b'[FIXTURE] ARMED: one LOADTEST; expires in 3000 ms.\n'
                        elif command == 'LOADTEST':
                            self.active = True
                            self.pending += (b'[FIXTURE] TEST_STARTED n=1 max_ms=30000 pin=1 phy' if partial_start else
                                b'[FIXTURE] TEST_STARTED n=1 max_ms=30000 pin=1 physical=UNKNOWN\n')

                    def read(self, size):
                        clock[0] += 0.08
                        result, self.pending = self.pending, b''
                        return result

                port = Port()
                fake_time = types.ModuleType('time')
                fake_time.__dict__.update(vars(time))
                fake_time.monotonic = lambda: clock[0]
                fake_serial = types.SimpleNamespace(Serial=lambda: port)
                with tempfile.TemporaryDirectory() as temp:
                    raw = Path(temp) / 'silent.log'
                    argv = ['record_fixture.py', '--mode', 'load', '--timeout', '240', '--output', str(raw)]
                    with patch.dict(sys.modules, {'serial': fake_serial, 'time': fake_time}), patch.object(sys, 'argv', argv), contextlib.redirect_stdout(io.StringIO()):
                        with self.assertRaises(SystemExit) as result:
                            runpy.run_path(str(Path(__file__).with_name('record_fixture.py')), run_name='__main__')
                    self.assertEqual(result.exception.code, 1)
                    self.assertLess(clock[0], 20, 'Do not wait for the four-minute capture timeout')
                    self.assertEqual(commands.count('LOADTEST'), 1)
                    self.assertEqual(commands.count('OFF'), 1)
                    self.assertFalse(port.is_open)
                    summary = json.loads(raw.with_name('silent-summary.json').read_text())
                    expected = 'complete start record' if partial_start else 'Fresh fixture status lost'
                    self.assertIn(expected, summary['error'])
                    self.assertFalse(summary['checks']['final GPIO readback LOW'], 'Cached pre-test LOW is not a final OFF confirmation')


if __name__ == '__main__':
    unittest.main()
