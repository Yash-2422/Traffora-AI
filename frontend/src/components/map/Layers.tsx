export interface MapLayers {
    roads: boolean;
    congestion: boolean;
    signals: boolean;
    vehicles: boolean;
    emergency: boolean;
    parking: boolean;
  }
  
  export const DEFAULT_LAYERS: MapLayers = {
    roads: true,
    congestion: true,
    signals: true,
    vehicles: true,
    emergency: true,
    parking: true,
  };
  
  export type MapSelection =
    | { type: "vehicle"; id: string }
    | { type: "junction"; id: string }
    | { type: "zone"; id: string }
    | null;