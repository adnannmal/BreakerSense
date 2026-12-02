"""Require complete controller feedback; cached pre-test status is not an OFF proof."""
import re

STATUS_MAX_AGE_SECONDS = 8.0
START = re.compile(r'\[FIXTURE\] TEST_STARTED n=\d+ max_ms=30000 pin=1 physical=UNKNOWN')
END = re.compile(r'\[FIXTURE\] TEST_ENDED reason=\S+ elapsed_ms=\d+ pin=\d latched=\d fault=.*')


def complete_start(lines):
    return any(START.fullmatch(line) for _, line in lines)


def complete_end(lines):
    return any(END.fullmatch(line) for _, line in lines)


def status_is_fresh(now, observed_at):
    return observed_at is not None and 0 <= now - observed_at <= STATUS_MAX_AGE_SECONDS


def require_fresh_status(now, observed_at):
    if not status_is_fresh(now, observed_at):
        raise RuntimeError('Fresh fixture status lost for more than 8 seconds; requesting OFF and aborting capture.')
