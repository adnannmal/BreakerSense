"""Best-effort shutdown without hiding the recorder's original failure.

No port opening, reconnecting or reset is performed here. A broken USB link
cannot guarantee delivery of OFF; the firmware cutoff remains the fallback.
"""


def finish_serial(port, send, collect, request_off):
    errors = []
    if not port.is_open:
        return errors
    operations = []
    if request_off:
        operations.append(('OFF', lambda: send('OFF')))
    operations.extend([('STATUS', lambda: send('STATUS')),
                       ('final observation', lambda: collect(2))])
    try:
        for name, operation in operations:
            try:
                operation()
            except Exception as exc:
                errors.append(f'{name}: {type(exc).__name__}: {exc}')
    finally:
        try:
            port.close()
        except Exception as exc:
            errors.append(f'close: {type(exc).__name__}: {exc}')
    return errors
