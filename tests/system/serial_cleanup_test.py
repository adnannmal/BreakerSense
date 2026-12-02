"""Communication-failure regression tests; no serial hardware is accessed."""
import contextlib
import io
import json
from pathlib import Path
import runpy
import sys
import tempfile
import types
import unittest
from unittest.mock import patch
from serial_cleanup import finish_serial


class ShutdownTests(unittest.TestCase):
    def test_off_failure_still_observes_and_closes(self):
        calls = []

        class Port:
            is_open = True

            def close(self):
                calls.append('close')

        def send(command):
            calls.append(command)
            if command == 'OFF':
                raise OSError('USB disconnected')

        errors = finish_serial(Port(), send, lambda seconds: calls.append('observe'), True)
        self.assertEqual(calls, ['OFF', 'STATUS', 'observe', 'close'])
        self.assertEqual(errors, ['OFF: OSError: USB disconnected'])

    def test_all_link_failures_are_retained_and_port_is_closed(self):
        calls = []

        class Port:
            is_open = True

            def close(self):
                calls.append('close')
                raise OSError('close failed')

        def broken(*args):
            raise OSError('link unavailable')

        errors = finish_serial(Port(), broken, broken, True)
        self.assertEqual(calls, ['close'])
        self.assertEqual(len(errors), 4)
        self.assertTrue(errors[0].startswith('OFF:'))
        self.assertTrue(errors[-1].startswith('close:'))

    def test_inspection_never_sends_off(self):
        calls = []

        class Port:
            is_open = True

            def close(self):
                calls.append('close')

        errors = finish_serial(Port(), calls.append, lambda seconds: calls.append('observe'), False)
        self.assertEqual(calls, ['STATUS', 'observe', 'close'])
        self.assertEqual(errors, [])

    def test_unopened_port_is_not_used(self):
        class Port:
            is_open = False

        def unexpected(*args):
            self.fail('An unopened port must not be used')

        self.assertEqual(finish_serial(Port(), unexpected, unexpected, True), [])

    def test_recorder_retains_report_after_read_and_cleanup_fail(self):
        class BrokenPort:
            is_open = False
            closed = False

            def open(self):
                self.is_open = True

            def reset_input_buffer(self):
                pass

            def write(self, payload):
                raise OSError('simulated USB disconnect')

            def read(self, size):
                raise OSError('simulated USB disconnect')

            def close(self):
                self.is_open = False
                self.closed = True

        port = BrokenPort()
        with tempfile.TemporaryDirectory() as temp:
            raw = Path(temp) / 'interrupted.log'
            argv = ['record_fixture.py', '--mode', 'inspect', '--output', str(raw)]
            fake_serial = types.SimpleNamespace(Serial=lambda: port)
            with patch.dict(sys.modules, {'serial': fake_serial}), patch.object(sys, 'argv', argv), contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaises(SystemExit) as result:
                    runpy.run_path(str(Path(__file__).with_name('record_fixture.py')), run_name='__main__')
            self.assertEqual(result.exception.code, 1)
            self.assertTrue(port.closed)
            self.assertTrue(raw.exists())
            summary = json.loads(raw.with_name('interrupted-summary.json').read_text())
            self.assertIn('simulated USB disconnect', summary['error'])
            self.assertEqual(len(summary['cleanup_errors']), 2)
            self.assertFalse(summary['checks']['no script error or observed reset'])
            state = json.loads(raw.with_name('interrupted-state.json').read_text())
            self.assertEqual(state['phase'], 'failed')


if __name__ == '__main__':
    unittest.main()
