import pytest

from backend.orchestrator.event_manager import EventManager
from backend.orchestrator.exceptions import InvalidEventError
from backend.orchestrator.schemas import AgentName, EventPriority, EventStatus, EventType, OrchestratorEvent


def ev(t=EventType.TRAFFIC_CONGESTION, pr=EventPriority.P2_TRAFFIC, sim=0.0, key=None, src=AgentName.TRAFFIC_MIND, **payload):
    return OrchestratorEvent(event_type=t, source_agent=src, priority=pr, sim_time_s=sim, dedupe_key=key, payload=payload)


def test_event_has_required_fields_and_is_json_serialisable():
    e = ev(junction="A1")
    d = e.model_dump(mode="json")
    for k in ("event_id", "event_type", "source_agent", "timestamp", "priority", "payload", "status"):
        assert k in d
    assert d["status"] == "PENDING"


def test_wrong_priority_for_type_is_rejected():
    m = EventManager()
    with pytest.raises(InvalidEventError):
        m.submit(ev(EventType.EMERGENCY_DETECTED, EventPriority.P3_PARKING))


def test_event_from_the_future_is_rejected():
    m = EventManager()
    m.advance_clock(10)
    with pytest.raises(InvalidEventError):
        m.submit(ev(sim=500))


def test_resubmitting_same_event_id_is_rejected():
    m = EventManager()
    e = ev()
    m.submit(e)
    with pytest.raises(InvalidEventError):
        m.submit(e)


def test_non_event_is_rejected_and_submit_many_skips_it():
    m = EventManager()
    with pytest.raises(InvalidEventError):
        m.submit({"x": 1})
    assert len(m.submit_many([ev(), "bad"])) == 1


def test_duplicates_inside_window_are_dropped_but_later_ones_pass():
    m = EventManager()
    m.advance_clock(100)
    a = m.submit(ev(sim=10, key="cong:A1:HIGH"))
    b = m.submit(ev(sim=20, key="cong:A1:HIGH"))
    c = m.submit(ev(sim=60, key="cong:A1:HIGH"))     # window is 30 s
    assert (a.status, b.status, c.status) == (EventStatus.PENDING, EventStatus.DUPLICATE, EventStatus.PENDING)
    assert len(m.process()) == 2


def test_processing_order_is_priority_then_time_then_arrival():
    m = EventManager()
    m.advance_clock(100)
    seen = []
    for t in EventType:
        m.register_handler(t, lambda e: seen.append(e.payload["n"]))
    m.submit(ev(EventType.PARKING_DEMAND_ALERT, EventPriority.P3_PARKING, 5, n="parking"))
    m.submit(ev(EventType.TRAFFIC_CONGESTION, EventPriority.P2_TRAFFIC, 9, n="traffic-late"))
    m.submit(ev(EventType.TRAFFIC_CONGESTION, EventPriority.P2_TRAFFIC, 3, n="traffic-early"))
    m.submit(ev(EventType.EMERGENCY_DETECTED, EventPriority.P1_EMERGENCY, 50, n="emergency", src=AgentName.GREEN_CORRIDOR))
    m.process()
    assert seen == ["emergency", "traffic-early", "traffic-late", "parking"]


def test_failing_handler_marks_only_that_event_failed():
    m = EventManager()
    def boom(e):
        if e.payload.get("bad"):
            raise RuntimeError("handler broke")
    m.register_handler(EventType.TRAFFIC_CONGESTION, boom)
    m.submit(ev(bad=True)); m.submit(ev(bad=False))
    done = m.process()
    assert sorted(e.status.value for e in done) == ["FAILED", "PROCESSED"]
    assert "handler broke" in next(e for e in done if e.status == EventStatus.FAILED).error
    assert m.counts()["FAILED"] == 1


def test_history_is_bounded_and_filterable():
    from backend.orchestrator.config import EventConfig
    m = EventManager(EventConfig(history_size=10))
    for i in range(30):
        m.submit(ev(n=i)); m.process()
    assert len(m.history(limit=100)) == 10
    assert m.history(EventType.PARKING_DEMAND_ALERT) == []
