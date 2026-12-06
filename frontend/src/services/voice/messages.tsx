import type { MessageParams, VoiceLang } from "./types";

type Render = (p: MessageParams) => string;
interface Template { en: Render; hi: Render }

const s = (v: unknown, fallback: string): string => (v === null || v === undefined || v === "" ? fallback : String(v));

/** Wording for every announcement. Every template states only what the backend reported; none claims more. */
export const MESSAGES: Record<string, Template> = {
  // ---- emergency workflow -------------------------------------------------
  "gc.detected": {
    en: () => "Attention. Emergency vehicle detected in the city network. GreenCorridor is initiating emergency response coordination.",
    hi: () => "ध्यान दें। शहर के नेटवर्क में आपातकालीन वाहन का पता चला है। ग्रीनकॉरिडोर आपातकालीन प्रतिक्रिया का समन्वय शुरू कर रहा है।",
  },
  "orch.emergency_received": {
    en: () => "Emergency event received. Coordinating TrafficMind, GreenCorridor, and ParkSense agents.",
    hi: () => "आपातकालीन घटना प्राप्त हुई। ट्रैफिकमाइंड, ग्रीनकॉरिडोर और पार्कसेंस एजेंटों का समन्वय किया जा रहा है।",
  },
  "tm.emergency_monitoring": {
    en: () => "TrafficMind is analyzing current traffic conditions and monitoring congestion along the emergency route.",
    hi: () => "ट्रैफिकमाइंड मौजूदा यातायात स्थिति का विश्लेषण कर रहा है और आपातकालीन मार्ग पर भीड़ की निगरानी कर रहा है।",
  },
  "gc.route_planned": {
    en: (p) => (p.tls ? `Emergency route planning is complete. The upcoming intersection is ${s(p.tls, "")}.` : "Emergency route planning is complete."),
    hi: (p) => (p.tls ? `आपातकालीन मार्ग की योजना तैयार है। अगला चौराहा ${s(p.tls, "")} है।` : "आपातकालीन मार्ग की योजना तैयार है।"),
  },
  "orch.route_received": {
    en: () => "Route information received. Sending the required coordination request to the safety validator.",
    hi: () => "मार्ग की जानकारी प्राप्त हुई। आवश्यक समन्वय अनुरोध सुरक्षा सत्यापनकर्ता को भेजा जा रहा है।",
  },
  "gc.route_check": {
    en: () => "GreenCorridor route update. A route check suggests recalculating the emergency route. This is a recommendation only.",
    hi: () => "ग्रीनकॉरिडोर मार्ग अपडेट। मार्ग जांच में आपातकालीन मार्ग दोबारा निकालने का सुझाव मिला है। यह केवल एक सिफारिश है।",
  },
  "gc.priority_request": {
    en: (p) => `Preparing emergency signal priority at junction ${s(p.tls, "ahead")}.`,
    hi: (p) => `जंक्शन ${s(p.tls, "आगे")} पर आपातकालीन सिग्नल प्राथमिकता तैयार की जा रही है।`,
  },
  "orch.validation_pending": {
    en: (p) => `A signal priority request for junction ${s(p.tls, "ahead")} has been submitted for safety validation.`,
    hi: (p) => `जंक्शन ${s(p.tls, "आगे")} के लिए सिग्नल प्राथमिकता अनुरोध सुरक्षा सत्यापन के लिए जमा किया गया है।`,
  },
  "orch.validation_accepted": {
    en: (p) => `Safety validator approved the signal action at junction ${s(p.tls, "ahead")}.`,
    hi: (p) => `सुरक्षा सत्यापनकर्ता ने जंक्शन ${s(p.tls, "आगे")} पर सिग्नल कार्रवाई को मंज़ूरी दी।`,
  },
  "orch.validation_rejected": {
    en: (p) => `Central Orchestrator alert. A safety validation request has been blocked at junction ${s(p.tls, "ahead")}.${p.reason ? ` Reason: ${s(p.reason, "")}` : ""}`,
    hi: (p) => `सेंट्रल ऑर्केस्ट्रेटर चेतावनी। जंक्शन ${s(p.tls, "आगे")} पर सुरक्षा सत्यापन अनुरोध रोक दिया गया है।${p.reason ? ` कारण: ${s(p.reason, "")}` : ""}`,
  },
  "orch.validation_deferred": {
    en: (p) => `Safety validation at junction ${s(p.tls, "ahead")} has been deferred.`,
    hi: (p) => `जंक्शन ${s(p.tls, "आगे")} पर सुरक्षा सत्यापन स्थगित कर दिया गया है।`,
  },
  "gc.clearance_pending": {
    en: (p) => `Signal sequence at junction ${s(p.tls, "ahead")} is approved. Waiting for it to be applied to the simulation.`,
    hi: (p) => `जंक्शन ${s(p.tls, "आगे")} का सिग्नल क्रम मंज़ूर हो गया है। सिमुलेशन में लागू होने की प्रतीक्षा है।`,
  },
  "gc.priority_granted": {
    en: (p) => `Emergency priority has been granted at junction ${s(p.tls, "ahead")}.`,
    hi: (p) => `जंक्शन ${s(p.tls, "आगे")} पर आपातकालीन प्राथमिकता दी गई है।`,
  },
  "orch.priority_updated": {
    en: () => "Emergency priority state updated. Monitoring vehicle progress and intersection status.",
    hi: () => "आपातकालीन प्राथमिकता की स्थिति अपडेट हुई। वाहन की प्रगति और चौराहे की स्थिति की निगरानी जारी है।",
  },
  "gc.priority_blocked": {
    en: (p) => `GreenCorridor alert. Emergency priority at junction ${s(p.tls, "ahead")} was not granted.`,
    hi: (p) => `ग्रीनकॉरिडोर चेतावनी। जंक्शन ${s(p.tls, "आगे")} पर आपातकालीन प्राथमिकता नहीं दी गई।`,
  },
  "gc.priority_released": {
    en: (p) => `GreenCorridor update. Signal restoration has been observed at junction ${s(p.tls, "ahead")}. Normal signal operation has resumed.`,
    hi: (p) => `ग्रीनकॉरिडोर अपडेट। जंक्शन ${s(p.tls, "आगे")} पर सिग्नल की बहाली देखी गई। सामान्य सिग्नल संचालन फिर शुरू हो गया है।`,
  },
  "orch.intersection_updated": {
    en: () => "Intersection state updated. Normal traffic operation restoration is being monitored.",
    hi: () => "चौराहे की स्थिति अपडेट हुई। सामान्य यातायात संचालन की बहाली की निगरानी की जा रही है।",
  },
  "gc.completed": {
    en: (p) => `Emergency journey completed.${p.journey ? ` Journey time was ${s(p.journey, "")} seconds.` : ""}`,
    hi: (p) => `आपातकालीन यात्रा पूरी हुई।${p.journey ? ` यात्रा का समय ${s(p.journey, "")} सेकंड रहा।` : ""}`,
  },
  "orch.emergency_completed": {
    en: () => "Emergency response sequence completed.",
    hi: () => "आपातकालीन प्रतिक्रिया क्रम पूरा हुआ।",
  },

  // ---- TrafficMind ---------------------------------------------------------
  "tm.congestion": {
    en: (p) => `TrafficMind alert. ${s(p.level, "Congestion")} congestion has been detected near junction ${s(p.junction, "unknown")}.`,
    hi: (p) => `ट्रैफिकमाइंड चेतावनी। जंक्शन ${s(p.junction, "अज्ञात")} के पास ${s(p.levelHi, "")} भीड़ का पता चला है।`,
  },
  "tm.prediction": {
    en: (p) => `TrafficMind early warning. The model predicts ${s(p.level, "higher")} congestion near junction ${s(p.junction, "unknown")}.`,
    hi: (p) => `ट्रैफिकमाइंड पूर्व चेतावनी। मॉडल के अनुसार जंक्शन ${s(p.junction, "अज्ञात")} के पास ${s(p.levelHi, "")} भीड़ की आशंका है।`,
  },
  "tm.congestion_reduced": {
    en: (p) => `TrafficMind update. Congestion near junction ${s(p.junction, "unknown")} has decreased to ${s(p.level, "a lower level")}.`,
    hi: (p) => `ट्रैफिकमाइंड अपडेट। जंक्शन ${s(p.junction, "अज्ञात")} के पास भीड़ घटकर ${s(p.levelHi, "कम स्तर")} हो गई है।`,
  },
  "tm.recommendation": {
    en: (p) => `TrafficMind has generated a signal recommendation for junction ${s(p.tls, "unknown")} based on current traffic conditions.`,
    hi: (p) => `ट्रैफिकमाइंड ने मौजूदा यातायात स्थिति के आधार पर जंक्शन ${s(p.tls, "अज्ञात")} के लिए सिग्नल सिफारिश तैयार की है।`,
  },
  "tm.recommendation_applied": {
    en: (p) => `TrafficMind recommendation for junction ${s(p.tls, "unknown")} was validated and applied to the simulation.`,
    hi: (p) => `जंक्शन ${s(p.tls, "अज्ञात")} के लिए ट्रैफिकमाइंड की सिफारिश सत्यापित होकर सिमुलेशन में लागू की गई।`,
  },

  // ---- ParkSense -----------------------------------------------------------
  "ps.zone_full": {
    en: (p) => `ParkSense alert. ${s(p.zone, "A parking zone")} is now full.`,
    hi: (p) => `पार्कसेंस चेतावनी। ${s(p.zone, "एक पार्किंग क्षेत्र")} अब भर गया है।`,
  },
  "ps.demand_alert": {
    en: (p) => `ParkSense alert. Parking demand is high at ${s(p.zone, "a monitored zone")}.`,
    hi: (p) => `पार्कसेंस चेतावनी। ${s(p.zone, "निगरानी वाले क्षेत्र")} में पार्किंग की मांग अधिक है।`,
  },
  "ps.occupancy_changed": {
    en: (p) => `ParkSense update. Parking occupancy changed at ${s(p.zone, "a monitored zone")}.`,
    hi: (p) => `पार्कसेंस अपडेट। ${s(p.zone, "निगरानी वाले क्षेत्र")} में पार्किंग अधिभोग बदला है।`,
  },
  "ps.availability_increased": {
    en: (p) => `ParkSense update. More parking is now available at ${s(p.zone, "a monitored zone")}.`,
    hi: (p) => `पार्कसेंस अपडेट। ${s(p.zone, "निगरानी वाले क्षेत्र")} में अब अधिक पार्किंग उपलब्ध है।`,
  },
  "ps.recommendation": {
    en: (p) => `ParkSense update. A parking recommendation is available${p.zone ? `: ${s(p.zone, "")}` : " for the selected destination"}.`,
    hi: (p) => `पार्कसेंस अपडेट। पार्किंग की सिफारिश उपलब्ध है${p.zone ? `: ${s(p.zone, "")}` : ""}।`,
  },
  "ps.vehicle_entered": {
    en: (p) => `ParkSense update. A vehicle entered ${s(p.zone, "a parking zone")}.`,
    hi: (p) => `पार्कसेंस अपडेट। एक वाहन ${s(p.zone, "पार्किंग क्षेत्र")} में दाखिल हुआ।`,
  },
  "ps.vehicle_left": {
    en: (p) => `ParkSense update. A vehicle left ${s(p.zone, "a parking zone")}.`,
    hi: (p) => `पार्कसेंस अपडेट। एक वाहन ${s(p.zone, "पार्किंग क्षेत्र")} से बाहर निकला।`,
  },

  // ---- Central Orchestrator ------------------------------------------------
  "orch.sim_started": { en: () => "Central Orchestrator update. The simulation has started.", hi: () => "सेंट्रल ऑर्केस्ट्रेटर अपडेट। सिमुलेशन शुरू हो गया है।" },
  "orch.sim_stopped": { en: () => "Central Orchestrator update. The simulation has stopped.", hi: () => "सेंट्रल ऑर्केस्ट्रेटर अपडेट। सिमुलेशन रुक गया है।" },
  "orch.connection_lost": {
    en: () => "Central Orchestrator alert. The connection to the backend has been lost.",
    hi: () => "सेंट्रल ऑर्केस्ट्रेटर चेतावनी। बैकएंड से कनेक्शन टूट गया है।",
  },
  "orch.connection_restored": {
    en: () => "Central Orchestrator update. The backend connection has been restored.",
    hi: () => "सेंट्रल ऑर्केस्ट्रेटर अपडेट। बैकएंड कनेक्शन बहाल हो गया है।",
  },
  "orch.agent_registered": {
    en: (p) => `Central Orchestrator update. ${s(p.agent, "An agent")} has been registered.`,
    hi: (p) => `सेंट्रल ऑर्केस्ट्रेटर अपडेट। ${s(p.agent, "एक एजेंट")} पंजीकृत हो गया है।`,
  },
  "orch.agent_status": {
    en: (p) => `Central Orchestrator update. ${s(p.agent, "An agent")} status changed to ${s(p.health, "unknown")}.`,
    hi: (p) => `सेंट्रल ऑर्केस्ट्रेटर अपडेट। ${s(p.agent, "एक एजेंट")} की स्थिति बदलकर ${s(p.health, "अज्ञात")} हो गई।`,
  },
  "orch.decision_blocked": {
    en: (p) => `Central Orchestrator alert. A safety validation request has been blocked${p.tls ? ` at junction ${s(p.tls, "")}` : ""}.`,
    hi: (p) => `सेंट्रल ऑर्केस्ट्रेटर चेतावनी। सुरक्षा सत्यापन अनुरोध रोक दिया गया है${p.tls ? ` (जंक्शन ${s(p.tls, "")})` : ""}।`,
  },
  "orch.test": {
    en: () => "Voice test. Traffora AI voice announcements are working.",
    hi: () => "आवाज़ परीक्षण। ट्रैफ़ोरा एआई की आवाज़ घोषणाएँ काम कर रही हैं।",
  },
};

export const LEVEL_HI: Record<string, string> = { LOW: "कम", MEDIUM: "मध्यम", HIGH: "उच्च" };

export function hasMessage(id: string): boolean {
  return id in MESSAGES;
}

export function renderMessage(id: string, params: MessageParams, lang: VoiceLang): string {
  const template = MESSAGES[id];
  if (!template) return "";
  return template[lang](params);
}