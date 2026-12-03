import pytest

from backend.orchestrator.config import OrchestratorConfig
from backend.orchestrator.network import load_network_from_sumocfg, parking_route_data


def test_parking_routes_use_connected_sumo_edges_and_observed_congestion():
    config = OrchestratorConfig()
    network = load_network_from_sumocfg(
        config.simulation.resolved_sumocfg(), config.resolved_zones_file())
    routes = parking_route_data(network, "A1")

    assert routes
    valid_edges = {edge["id"] for edge in network["edges"]}
    valid_connections = {
        (connection["from_edge"], connection["to_edge"])
        for connection in network["connections"]
    }
    for route in routes.values():
        path = route["route_edges"]
        assert path and set(path) <= valid_edges
        assert all(pair in valid_connections for pair in zip(path, path[1:]))
        assert route["route_distance_m"] >= 0

    zone_id, route = next(iter(routes.items()))
    traffic = {edge_id: "LOW" for edge_id in route["route_edges"]}
    traffic[route["route_edges"][0]] = "HIGH"
    congested = parking_route_data(network, "A1", traffic)[zone_id]
    assert congested["route_congestion_level"] == "HIGH"
    assert congested["route_traffic_coverage_pct"] == 100.0


def test_parking_routes_reject_unknown_origin_junction():
    with pytest.raises(ValueError, match="unknown origin junction"):
        parking_route_data({"junctions": [], "edges": []}, "not-a-junction")
