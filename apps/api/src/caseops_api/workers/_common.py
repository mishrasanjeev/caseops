"""Shared lightweight bootstrap helpers for CaseOps background workers and cron jobs.

Keep imports strictly within stdlib and ``caseops_api.core`` so cold-start
worker admission guards never pull in SQLAlchemy, models, services, or cloud
provider SDKs prior to admission checks.
"""

from __future__ import annotations

import logging
import signal
import threading
from typing import Any

from caseops_api.core.observability import configure_logging


def bootstrap_worker_logging() -> None:
    """Install DATA-GOV-15 redacted structured logging and INFO telemetry."""

    configure_logging()


def install_shutdown_signal_handlers(
    stop_event: threading.Event,
    *,
    logger: logging.Logger | None = None,
) -> dict[int, Any]:
    """Register Windows-safe SIGTERM/SIGINT handlers that set ``stop_event``.

    Returns a mapping of installed signal numbers to their previous handlers.
    Safely becomes a no-op when invoked outside the main thread or when a
    signal is unavailable on the host OS.
    """

    previous: dict[int, Any] = {}
    if threading.current_thread() is not threading.main_thread():
        return previous

    def _handle_shutdown(signum: int, _frame: Any) -> None:
        if logger is not None:
            try:
                sig_name = signal.Signals(signum).name
            except ValueError:
                sig_name = str(signum)
            logger.info("worker_shutdown_signal_received signal=%s", sig_name)
        stop_event.set()

    candidate_names = ("SIGTERM", "SIGINT")
    for name in candidate_names:
        sig = getattr(signal, name, None)
        if sig is None:
            continue
        try:
            previous[int(sig)] = signal.getsignal(sig)
            signal.signal(sig, _handle_shutdown)
        except (ValueError, OSError, AttributeError):
            continue
    return previous


__all__ = [
    "bootstrap_worker_logging",
    "install_shutdown_signal_handlers",
]
