import threading

from backend.orchestrator.schemas import (AgentHealth, AgentName, AgentStatus, EmergencyEvent, EmergencyPhase,
                                          OrchestratorDecision, ParkingState, TrafficState, VehicleSnapshot)
from backend.orchestrator.shared_state import SharedState


def _traffic(t=10.0):
    return TrafficState(sim_time_s=t, total_vehicles=3, halting_vehicles=1, mean_waiting_time_s=2.0, mean_speed_ratio=0.5)


def test_updates_are_visible_in_city_state():
    s = SharedState()
    s.set_simulation(12, True)
    s.update_traffic(_traffic(12))
    s.update_parking(ParkingState(sim_time_s=12, total_capacity=10, total_occupied=4, total_available=6, overall_occupancy_pct=40))
    s.update_emergency(EmergencyEvent(vehicle_id="amb_1", sim_time_s=12))
    s.update_agent_status(AgentStatus(agent=AgentName.TRAFFIC_MIND, health=AgentHealth.READY, available=True))
    c = s.city_state()
    assert c.simulation_running and c.sim_time_s == 12
    assert c.traffic.total_vehicles == 3 and c.parking.total_occupied == 4
    assert c.emergency_active and c.agents["traffic_mind"].available


def test_readers_get_copies_not_live_objects():
    s = SharedState()
    s.update_traffic(_traffic())
    c = s.city_state()
    c.traffic.total_vehicles = 999
    assert s.city_state().traffic.total_vehicles == 3


def test_vehicle_snapshots_are_stored_and_copied():
    s = SharedState()
    s.update_vehicles([VehicleSnapshot(
        vehicle_id="car_1",
        sim_time_s=12,
        x=250,
        y=500,
        angle_deg=90,
        speed_mps=8,
        road_id="A1A2",
        is_emergency=False,
    )])
    city = s.city_state()
    assert len(city.vehicles) == 1
    assert city.vehicles[0].vehicle_id == "car_1"
    city.vehicles[0].speed_mps = 99
    assert s.city_state().vehicles[0].speed_mps == 8


def test_arrived_vehicle_is_not_an_active_emergency():
    s = SharedState()
    s.update_emergency(EmergencyEvent(vehicle_id="amb_1", sim_time_s=1, phase=EmergencyPhase.ARRIVED))
    assert not s.city_state().emergency_active
    assert len(s.emergencies(include_arrived=False)) == 0


def test_decision_history_is_bounded_and_latest_is_returned():
    s = SharedState(decision_history=10)
    for i in range(25):
        s.record_decision(OrchestratorDecision(sim_time_s=i))
    assert len(s.decisions(100)) == 10
    assert s.latest_decision().sim_time_s == 24


def test_concurrent_writes_do_not_corrupt_state():
    s = SharedState()
    def work(n):
        for i in range(200):
            s.update_traffic(_traffic(float(n * 1000 + i)))
            s.city_state()
    ts = [threading.Thread(target=work, args=(n,)) for n in range(4)]
    [t.start() for t in ts]; [t.join() for t in ts]
    assert s.city_state().traffic is not None


def test_reset_clears_everything():
    s = SharedState()
    s.update_traffic(_traffic())
    s.reset()
    assert s.city_state().traffic is None and s.latest_decision() is None
