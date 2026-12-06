import { Navigate, Route, Routes } from "react-router-dom";
import { AppLayout } from "./components/AppLayout";
import { Overview } from "./pages/Overview";
import { CityMap } from "./pages/CityMap";
import { TrafficMind } from "./pages/TrafficMind";
import { GreenCorridor } from "./pages/GreenCorridor";
import { ParkSense } from "./pages/ParkSense";
import { Orchestrator } from "./pages/Orchestrator";
import { Analytics } from "./pages/Analytics";
import { DriverAssistant } from "./pages/DriverAssistant";
import { Settings } from "./pages/Settings";
import { VoiceControlCenter } from "./pages/VoiceControlCenter";

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<Overview />} />
        <Route path="/map" element={<CityMap />} />
        <Route path="/traffic" element={<TrafficMind />} />
        <Route path="/emergency" element={<GreenCorridor />} />
        <Route path="/parking" element={<ParkSense />} />
        <Route path="/orchestrator" element={<Orchestrator />} />
        <Route path="/analytics" element={<Analytics />} />
        <Route path="/driver" element={<DriverAssistant />} />
        <Route path="/voice" element={<VoiceControlCenter />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}