# 🚦 Traffora-AI
### Multi-Agent AI-Powered Intelligent Urban Mobility System

Traffora-AI is an intelligent urban mobility platform that uses **Agentic AI, multi-agent coordination, and traffic simulation** to improve urban transportation. It integrates traffic management, emergency vehicle prioritization, and smart parking into a unified system.

🏆 **Winner – Agentic AI Hackathon 2026 | Team - TripleX**

---

## 🌟 Key Features

### 1. TrafficMind – Intelligent Traffic Management
- Monitors vehicle movement and traffic conditions.
- Detects traffic congestion.
- Analyzes traffic patterns.
- Supports adaptive traffic signal decisions.
- Coordinates traffic information across intersections.

### 2. GreenCorridor – Emergency Vehicle Priority
- Detects and tracks emergency vehicles in simulation.
- Supports route-based emergency prioritization.
- Coordinates traffic signals along emergency routes.
- Uses safe signal transitions before granting priority.
- Restores normal traffic operation after emergency passage.

### 3. ParkSense – Intelligent Parking Management
- Monitors actual SUMO parking-area capacity and zone-level occupancy, including vehicle entry/exit activity.
- Compares available zones and recommendations using measured availability and destination information.
- Shows connected SUMO network paths and observed route congestion when those data are available.
- Does not claim individual stall occupancy or validated live demand forecasts where the simulation does not provide them.

### 4. Central Orchestrator
- Coordinates the individual agents.
- Maintains shared simulation state.
- Manages agent communication and decisions.
- Validates decisions before execution.
- Provides a unified control layer for the system.

---

## 🏗️ System Architecture

```mermaid
flowchart TD
    A[Frontend Dashboard] <--> B[FastAPI Backend]
    B <--> C[Central Orchestrator]
    C <--> D[TrafficMind Agent]
    C <--> E[GreenCorridor Agent]
    C <--> F[ParkSense Agent]
    C <--> G[Safety Validator]
    D <--> H[SUMO Traffic Simulation]
    E <--> H
    F <--> H
    G <--> H
```

The Central Orchestrator coordinates the agents and manages their interaction with the shared traffic simulation environment.

---

## 🛠️ Technology Stack

| Component | Technologies |
|---|---|
| Programming Language | Python |
| Backend | FastAPI |
| Frontend | React, TypeScript, Vite |
| Traffic Simulation | SUMO |
| Simulation Interface | TraCI |
| AI / Machine Learning | Python ML ecosystem |
| API Communication | REST API |
| Version Control | Git, GitHub |

---

## 📊 Dashboard Modules

Traffora-AI provides a unified dashboard for:

- Overview – Overall system status and key metrics.
- City Map – Traffic and simulation visualization.
- TrafficMind – Traffic monitoring and management.
- GreenCorridor – Emergency vehicle prioritization.
- ParkSense – Smart parking management.
- Orchestrator – Agent coordination and decisions.
- Analytics – Traffic and parking performance.
- Driver Assistant – Parking recommendations and assistance.

---

## 🎯 Project Objectives

- Reduce traffic congestion through intelligent traffic management.
- Improve emergency vehicle movement through coordinated signal prioritization.
- Make parking discovery more efficient.
- Demonstrate collaboration between specialized AI agents.
- Build a scalable intelligent transportation simulation platform.

---

## 🏆 Achievement

**Winner – Agentic AI Hackathon 2026**

- Team: TripleX
- Members: Somil Jain, Yash Agrawal, Nishit Saxena
- Event Dates: 21–22 November 2026
- Organized by: Ulster University, UK
- Technical Support: American Society for Engineers, USA

---

## 👥 Team TripleX

| Member | Contribution |
|---|---|
| Somil Jain | Development and integration |
| Yash Agrawal | Development and integration |
| Nishit Saxena | Development and integration |

---

## 🔮 Future Improvements

- Advanced traffic prediction using historical and real-time simulation data.
- Improved multi-agent coordination.
- More realistic city-scale traffic scenarios.
- Enhanced parking demand forecasting.
- Additional analytics and performance evaluation.

---

## ⚠️ Disclaimer

Traffora-AI is a simulation-based research and development project. Its traffic and emergency-response decisions are intended for simulation and demonstration, not direct control of real-world traffic infrastructure.

---

**Built with Python, AI, SUMO, and a vision for smarter urban mobility. 🚦**