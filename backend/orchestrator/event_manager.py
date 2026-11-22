"""Event management: validation, duplicate prevention, ordering and error-safe processing.

Ordering: higher operational priority first (P1 emergency before P2 traffic before P3 parking), then
older simulation time, then arrival order. Duplicates: two events with the same ``dedupe_key`` inside
``duplicate_window_s`` simulated seconds are the same situation; the later one is marked DUPLICATE and
never processed. Handler errors mark only that event FAILED; the rest are still processed.
"""

from __future__ import annotations

import heapq
import itertools
import logging
import threading
from collections import deque
from typing import Callable, Deque, Dict, Iterable, List, Optional, Tuple

from .config import EventConfig
from .exceptions import InvalidEventError
from .schemas import EVENT_TYPE_PRIORITY, EventPriority, EventStatus, EventType, OrchestratorEvent

logger = logging.getLogger(__name__)

Handler = Callable[[OrchestratorEvent], None]


class EventManager:
    def __init__(self, config: Optional[EventConfig] = None) -> None:
        self.config = config or EventConfig()
        self._lock = threading.RLock()
        self._counter = itertools.count()
        self._queue: List[Tuple[int, float, int, OrchestratorEvent]] = []
        self._seen_keys: Dict[str, float] = {}           # dedupe_key -> sim time first accepted
        self._history: Deque[OrchestratorEvent] = deque(maxlen=self.config.history_size)
        self._seen_ids: set = set()
        self._handlers: Dict[EventType, List[Handler]] = {}
        self._clock_s = 0.0

    # ----------------------------- intake ----------------------------- #
    def validate(self, event: OrchestratorEvent) -> None:
        """Raise InvalidEventError if the event cannot be trusted."""
        if not isinstance(event, OrchestratorEvent):
            raise InvalidEventError(f"expected OrchestratorEvent, got {type(event).__name__}")
        expected = EVENT_TYPE_PRIORITY.get(event.event_type)
        if expected is not None and event.priority != expected:
            raise InvalidEventError(
                f"{event.event_type.value} must have priority {expected.value}, got {event.priority.value}")
        if event.sim_time_s > self._clock_s + self.config.max_future_skew_s:
            raise InvalidEventError(
                f"event time {event.sim_time_s:.1f}s is ahead of the orchestrator clock {self._clock_s:.1f}s")
        if event.event_id in self._seen_ids:
            raise InvalidEventError(f"event id {event.event_id} was already submitted")

    def submit(self, event: OrchestratorEvent) -> OrchestratorEvent:
        """Validate and queue an event. Returns the event (status PENDING or DUPLICATE).

        Raises InvalidEventError for malformed events (nothing is queued)."""
        with self._lock:
            self.validate(event)
            self._seen_ids.add(event.event_id)
            key = event.dedupe_key
            if key is not None:
                first = self._seen_keys.get(key)
                if first is not None and event.sim_time_s - first <= self.config.duplicate_window_s:
                    event.status = EventStatus.DUPLICATE
                    self._history.append(event)
                    return event
                self._seen_keys[key] = event.sim_time_s
            event.status = EventStatus.PENDING
            heapq.heappush(self._queue, (event.priority.rank, event.sim_time_s, next(self._counter), event))
            return event

    def submit_many(self, events: Iterable[OrchestratorEvent]) -> List[OrchestratorEvent]:
        """Submit several events; invalid ones are logged and skipped, never raised."""
        accepted: List[OrchestratorEvent] = []
        for ev in events:
            try:
                accepted.append(self.submit(ev))
            except InvalidEventError as exc:
                logger.warning("Event rejected: %s", exc)
        return accepted

    def advance_clock(self, sim_time_s: float) -> None:
        with self._lock:
            self._clock_s = max(self._clock_s, float(sim_time_s))
            horizon = self._clock_s - 10 * max(1.0, self.config.duplicate_window_s)
            for key in [k for k, t in self._seen_keys.items() if t < horizon]:
                del self._seen_keys[key]

    # ----------------------------- processing ----------------------------- #
    def register_handler(self, event_type: EventType, handler: Handler) -> None:
        self._handlers.setdefault(event_type, []).append(handler)

    def pending(self) -> List[OrchestratorEvent]:
        with self._lock:
            return [item[3] for item in sorted(self._queue)]

    def process(self, sim_time_s: Optional[float] = None) -> List[OrchestratorEvent]:
        """Process every pending event in priority order. Returns the processed events."""
        done: List[OrchestratorEvent] = []
        while True:
            with self._lock:
                if not self._queue:
                    break
                event = heapq.heappop(self._queue)[3]
                event.status = EventStatus.PROCESSING
            try:
                for handler in self._handlers.get(event.event_type, []):
                    handler(event)
                event.status = EventStatus.PROCESSED
            except Exception as exc:  # one bad event must not stop the rest
                event.status = EventStatus.FAILED
                event.error = f"{type(exc).__name__}: {exc}"
                logger.error("Event %s (%s) failed: %s", event.event_id, event.event_type.value, exc)
            event.processed_sim_time_s = self._clock_s if sim_time_s is None else sim_time_s
            with self._lock:
                self._history.append(event)
            done.append(event)
        return done

    # ----------------------------- queries ----------------------------- #
    def history(self, event_type: Optional[EventType] = None, limit: int = 100) -> List[OrchestratorEvent]:
        with self._lock:
            items = [e for e in self._history if event_type is None or e.event_type == event_type]
            return [e.model_copy(deep=True) for e in items[-max(0, limit):]]

    def counts(self) -> Dict[str, int]:
        with self._lock:
            out: Dict[str, int] = {}
            for e in self._history:
                out[e.status.value] = out.get(e.status.value, 0) + 1
            out["PENDING"] = len(self._queue)
            return out

    def reset(self) -> None:
        with self._lock:
            self._queue.clear()
            self._seen_keys.clear()
            self._seen_ids.clear()
            self._history.clear()
            self._clock_s = 0.0
