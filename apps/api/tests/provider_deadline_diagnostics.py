"""Failure-only diagnostics for the real loopback deadline fixture.

Observers return the original coroutine unchanged. Nothing in this module waits
for a worker, logs call arguments, or changes the provider's deadline.
"""
from __future__ import annotations

import asyncio
import json
import sys
import threading
import time


class ProviderDeadlineDiagnostics:
    STAGES = frozenset({
        "fixture_ready", "provider_enter", "provider_exit", "client_enter", "client_exit",
        "transport_dispatch", "backend_dispatch", "server_provider_entry",
    })
    EXCEPTIONS = frozenset({
        "CaseTrackingProviderError", "TimeoutError", "ReadTimeout", "ConnectTimeout",
        "ConnectError", "ReadError", "RuntimeError", "CancelledError", "AssertionError",
    })
    RESPONSE_CLASSES = frozenset({"timeout", "network", "http", "invalid_response"})
    CAP = 64

    def __init__(self):
        self.started = time.monotonic()
        self.owner_thread = threading.get_ident()
        self.events = []
        self.dropped = 0
        self.lock = threading.Lock()

    def stage(self, name):
        # Diagnostic failures must never replace the operation's own exception.
        try:
            if name not in self.STAGES:
                return
            try:
                asyncio.get_running_loop()
                running_loop = True
            except RuntimeError:
                running_loop = False
            event = {
                "stage": name,
                "elapsed_us": max(0, int((time.monotonic() - self.started) * 1_000_000)),
                "thread": "test" if threading.get_ident() == self.owner_thread else "worker",
                "running_loop": running_loop,
                "anyio_asyncio_loaded": "anyio._backends._asyncio" in sys.modules,
                "httpcore_anyio_loaded": "httpcore._backends.anyio" in sys.modules,
            }
            with self.lock:
                if len(self.events) < self.CAP:
                    self.events.append(event)
                else:
                    self.dropped += 1
        except Exception:
            # This observer is deliberately passive, including during teardown.
            pass

    def observe(self, stage, callback):
        def observed(*args, **kwargs):
            self.stage(stage)
            return callback(*args, **kwargs)
        return observed

    @classmethod
    def _exception_chain(cls, error):
        chain, seen = [], set()
        while error is not None and len(chain) < 6 and id(error) not in seen:
            seen.add(id(error))
            name = type(error).__name__
            response_class = getattr(error, "response_class", None)
            chain.append({
                "type": name if name in cls.EXCEPTIONS else "other",
                "response_class": (
                    response_class if response_class in cls.RESPONSE_CLASSES else None
                ),
            })
            error = error.__cause__ or (None if error.__suppress_context__ else error.__context__)
        return chain

    def retain(self, node, pending, entered, transport_closed):
        """Attach bounded safe data to the existing JUnit artifact and failure report."""
        try:
            state = {"done": pending.done(), "cancelled": pending.cancelled()}
            # Future.exception(timeout=0) is only observed after acknowledged
            # completion. A pending worker is never awaited for diagnostics.
            if state["done"] and not state["cancelled"]:
                state["exception_chain"] = self._exception_chain(pending.exception(timeout=0))
            with self.lock:
                events, dropped = list(self.events), self.dropped
            payload = json.dumps({
                "kind": "provider-loopback-entry-failure-v1",
                "provider_budget_seconds": 0.25,
                "entry_wait_seconds": 2,
                "entered": entered.is_set(),
                "transport_closed": transport_closed.is_set(),
                "pending": state,
                "events": events,
                "events_cap": self.CAP,
                "dropped_events": dropped,
            }, sort_keys=True, separators=(",", ":"))
            node.user_properties.append(("provider_deadline_diagnostic", payload))
            node.add_report_section("call", "provider deadline diagnostic", payload)
        except Exception:
            # Keep the original assertion and exception chain even if pytest's
            # optional diagnostic sink is unavailable.
            return
