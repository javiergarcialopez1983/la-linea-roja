import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  Compass,
  Crosshair,
  Flag,
  Layers,
  Map as MapIcon,
  Maximize2,
  Minus,
  Plus,
  Trophy,
  WifiOff,
} from "lucide-react";
import { formatKm, formatOriginShort, formatPercent, formatSpanishDate } from "../../shared/constants";
import { decodePolyline, interpolateAlongPolyline } from "../../shared/progress";
import type { AppStateResponse, LegDto } from "../../shared/types";

interface JourneyMapProps {
  state: AppStateResponse;
  focusLeg?: LegDto | null;
  onFocusHandled?: () => void;
  onSelectTrophy: (leg: LegDto) => void;
  onChooseDestination: () => void;
  onOpenNewSession: () => void;
}

const TILE_PROVIDERS = {
  light: {
    label: "Claro",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    referenceUrl:
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    attribution:
      '&copy; <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, OpenStreetMap',
    className: "",
  },
  osm: {
    label: "Callejero",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    referenceUrl: null,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    className: "osm-soft-tiles",
  },
} as const;

const TROPHY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`;
const FLAG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/></svg>`;

export function JourneyMap({
  state,
  focusLeg,
  onFocusHandled,
  onSelectTrophy,
  onChooseDestination,
  onOpenNewSession,
}: JourneyMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const refTileLayerRef = useRef<L.TileLayer | null>(null);
  const routeLayerRef = useRef<L.LayerGroup | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const hasFittedInitiallyRef = useRef(false);
  const tileErrorsRef = useRef(0);

  const [provider, setProvider] = useState<"light" | "osm">("light");
  const [mapUnavailable, setMapUnavailable] = useState(false);

  const { journey, activeLeg, completedLegs, stats } = state;

  const activeRouteDecoded = useMemo(() => {
    if (!activeLeg) return null;
    const points = decodePolyline(activeLeg.routePolyline);
    return interpolateAlongPolyline(points, activeLeg.progressM, activeLeg.distanceM);
  }, [activeLeg]);

  const computeFullBounds = useCallback((): L.LatLngBounds | null => {
    const pts: L.LatLngExpression[] = [[journey.initialOriginLat, journey.initialOriginLng]];
    for (const leg of completedLegs) {
      pts.push([leg.destinationLat, leg.destinationLng]);
      const decoded = decodePolyline(leg.routePolyline);
      const step = Math.max(1, Math.floor(decoded.length / 40));
      for (let i = 0; i < decoded.length; i += step) {
        pts.push(decoded[i]);
      }
    }
    if (activeLeg) {
      pts.push([activeLeg.destinationLat, activeLeg.destinationLng]);
      const decoded = decodePolyline(activeLeg.routePolyline);
      const step = Math.max(1, Math.floor(decoded.length / 40));
      for (let i = 0; i < decoded.length; i += step) {
        pts.push(decoded[i]);
      }
    }
    if (pts.length === 1) return null;
    return L.latLngBounds(pts);
  }, [journey.initialOriginLat, journey.initialOriginLng, completedLegs, activeLeg]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    try {
      const map = L.map(mapContainerRef.current, {
        center: [journey.currentLat, journey.currentLng],
        zoom: 12,
        zoomControl: false,
        attributionControl: true,
        tapTolerance: 18,
      });

      routeLayerRef.current = L.layerGroup().addTo(map);
      markersLayerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;

      return () => {
        map.remove();
        mapRef.current = null;
        tileLayerRef.current = null;
        refTileLayerRef.current = null;
        routeLayerRef.current = null;
        markersLayerRef.current = null;
      };
    } catch {
      setMapUnavailable(true);
    }
  }, []);

  // Manage tile layer & automatic Esri Light Gray -> OSM -> fallback panel
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    tileErrorsRef.current = 0;
    if (tileLayerRef.current) {
      tileLayerRef.current.remove();
      tileLayerRef.current = null;
    }
    if (refTileLayerRef.current) {
      refTileLayerRef.current.remove();
      refTileLayerRef.current = null;
    }

    const cfg = TILE_PROVIDERS[provider];
    const layer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: provider === "light" ? 16 : 19,
      className: cfg.className,
      crossOrigin: true,
    });

    layer.on("tileerror", () => {
      tileErrorsRef.current += 1;
      if (tileErrorsRef.current >= 6) {
        if (provider === "light") {
          setProvider("osm");
        } else {
          setMapUnavailable(true);
        }
      }
    });

    layer.on("tileload", () => {
      if (mapUnavailable) setMapUnavailable(false);
    });

    layer.addTo(map);
    tileLayerRef.current = layer;

    if (cfg.referenceUrl) {
      const refLayer = L.tileLayer(cfg.referenceUrl, {
        maxZoom: 16,
        crossOrigin: true,
        pane: "tilePane",
      });
      refLayer.addTo(map);
      refTileLayerRef.current = refLayer;
    }
  }, [provider]);

  // Draw routes and markers whenever state changes
  useEffect(() => {
    const map = mapRef.current;
    const routeLayer = routeLayerRef.current;
    const markersLayer = markersLayerRef.current;
    if (!map || !routeLayer || !markersLayer) return;

    routeLayer.clearLayers();
    markersLayer.clearLayers();

    // Helper for triple-layer editorial red line
    const drawRedRoute = (points: L.LatLngExpression[]) => {
      if (points.length < 2) return;
      // Soft atmospheric glow
      L.polyline(points, {
        color: "#DC2626",
        weight: 12,
        opacity: 0.14,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(routeLayer);
      // Crisp white casing for contrast against road labels
      L.polyline(points, {
        color: "#FFFFFF",
        weight: 7.5,
        opacity: 0.96,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(routeLayer);
      // Signature crimson stroke
      L.polyline(points, {
        color: "#DC2626",
        weight: 4.5,
        opacity: 1,
        lineCap: "round",
        lineJoin: "round",
        interactive: false,
      }).addTo(routeLayer);
    };

    // Completed legs
    for (const leg of completedLegs) {
      const points = decodePolyline(leg.routePolyline);
      drawRedRoute(points);
    }

    // Active leg (completed crimson portion + dashed pending slate portion)
    if (activeLeg && activeRouteDecoded) {
      if (activeRouteDecoded.remainingPath.length >= 2) {
        L.polyline(activeRouteDecoded.remainingPath, {
          color: "#FFFFFF",
          weight: 5.5,
          opacity: 0.85,
          lineCap: "round",
          lineJoin: "round",
          interactive: false,
        }).addTo(routeLayer);
        L.polyline(activeRouteDecoded.remainingPath, {
          color: "#64748B",
          weight: 3.5,
          opacity: 0.9,
          dashArray: "8 8",
          lineCap: "round",
          lineJoin: "round",
          interactive: false,
        }).addTo(routeLayer);
      }

      if (activeRouteDecoded.completedPath.length >= 2) {
        drawRedRoute(activeRouteDecoded.completedPath);
      }
    }

    // Initial origin marker (Illescas)
    L.marker([journey.initialOriginLat, journey.initialOriginLng], {
      icon: L.divIcon({
        className: "map-marker-reset",
        html: `<div class="origin-marker"><div class="origin-marker-dot"></div></div>`,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      }),
      zIndexOffset: 200,
    })
      .bindTooltip("Salida · Illescas", {
        direction: "bottom",
        offset: [0, 12],
        className: "map-label-tooltip",
      })
      .addTo(markersLayer);

    // Trophy markers for completed destinations (44x44 accessible button)
    for (const leg of completedLegs) {
      const container = document.createElement("button");
      container.type = "button";
      container.className = "trophy-hit-target";
      container.setAttribute("aria-label", `Trofeo: ${leg.destinationShortName}`);
      container.innerHTML = `<span class="trophy-badge">${TROPHY_SVG}</span>`;
      container.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelectTrophy(leg);
      });

      L.marker([leg.destinationLat, leg.destinationLng], {
        icon: L.divIcon({
          className: "map-marker-reset",
          html: container,
          iconSize: [44, 44],
          iconAnchor: [22, 22],
        }),
        zIndexOffset: 600,
      })
        .bindTooltip(leg.destinationShortName, {
          direction: "top",
          offset: [0, -18],
          className: "map-label-tooltip",
        })
        .addTo(markersLayer);
    }

    // Active destination finish flag
    if (activeLeg) {
      L.marker([activeLeg.destinationLat, activeLeg.destinationLng], {
        icon: L.divIcon({
          className: "map-marker-reset",
          html: `<div class="destination-pin">${FLAG_SVG}</div>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
        zIndexOffset: 450,
      })
        .bindTooltip(`Meta · ${activeLeg.destinationShortName}`, {
          direction: "top",
          offset: [0, -18],
          className: "map-label-tooltip",
        })
        .addTo(markersLayer);
    }

    // Current position pulsing crimson beacon
    const currentLat =
      activeLeg && activeRouteDecoded && activeLeg.progressM > 0
        ? activeRouteDecoded.lat
        : journey.currentLat;
    const currentLng =
      activeLeg && activeRouteDecoded && activeLeg.progressM > 0
        ? activeRouteDecoded.lng
        : journey.currentLng;

    L.marker([currentLat, currentLng], {
      icon: L.divIcon({
        className: "map-marker-reset",
        html: `<div class="beacon-wrapper"><span class="beacon-pulse"></span><span class="beacon-core"></span></div>`,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      }),
      zIndexOffset: 700,
    })
      .bindTooltip(`Estás ${journey.currentPlaceLabel}`, {
        direction: "top",
        offset: [0, -16],
        className: "map-label-tooltip",
      })
      .addTo(markersLayer);

    // Initial fit bounds
    if (!hasFittedInitiallyRef.current) {
      hasFittedInitiallyRef.current = true;
      const bounds = computeFullBounds();
      if (bounds) {
        map.fitBounds(bounds, { padding: [72, 72], maxZoom: 13 });
      } else {
        map.setView([journey.initialOriginLat, journey.initialOriginLng], 14);
      }
    }
  }, [
    journey,
    activeLeg,
    activeRouteDecoded,
    completedLegs,
    onSelectTrophy,
    computeFullBounds,
  ]);

  // Focus specific leg when requested from Trophies view
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusLeg) return;
    map.setView([focusLeg.destinationLat, focusLeg.destinationLng], 12, { animate: true });
    onFocusHandled?.();
  }, [focusLeg, onFocusHandled]);

  const handleCenterCurrent = () => {
    const map = mapRef.current;
    if (!map) return;
    const lat =
      activeLeg && activeRouteDecoded && activeLeg.progressM > 0
        ? activeRouteDecoded.lat
        : journey.currentLat;
    const lng =
      activeLeg && activeRouteDecoded && activeLeg.progressM > 0
        ? activeRouteDecoded.lng
        : journey.currentLng;
    map.setView([lat, lng], Math.max(map.getZoom(), 11), { animate: true });
  };

  const handleFitAll = () => {
    const map = mapRef.current;
    if (!map) return;
    const bounds = computeFullBounds();
    if (bounds) {
      map.fitBounds(bounds, { padding: [72, 72], maxZoom: 13, animate: true });
    } else {
      map.setView([journey.initialOriginLat, journey.initialOriginLng], 14, { animate: true });
    }
  };

  const originShort = activeLeg
    ? formatOriginShort(activeLeg.originName)
    : formatOriginShort(journey.currentOriginName);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#EDEAE3]">
      {/* Leaflet Canvas */}
      <div
        ref={mapContainerRef}
        className={`w-full h-full ${mapUnavailable ? "opacity-0 pointer-events-none" : "opacity-100"}`}
      />

      {/* Offline / Tile Error Fallback Panel */}
      {mapUnavailable && (
        <div className="absolute inset-0 z-[500] overflow-y-auto bg-[#F8F7F4] p-6 pb-28 lg:pb-8 flex flex-col items-center justify-center">
          <div className="w-full max-w-lg surface-card rounded-3xl p-6 sm:p-8 space-y-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                <WifiOff className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-slate-900 tracking-[-0.02em]">
                  No se pudo cargar el mapa interactivo
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Las teselas del mapa no están disponibles ahora mismo, pero tu progreso y tus
                  trofeos siguen accesibles.
                </p>
              </div>
            </div>

            {activeLeg ? (
              <div className="rounded-2xl bg-[#F8F7F4] border border-slate-900/6 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 text-sm font-bold text-slate-900">
                  <span>
                    {originShort} → {activeLeg.destinationShortName}
                  </span>
                  <span className="text-red-600 tabular-nums">
                    {formatPercent(activeLeg.percent)} %
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-red-600 transition-all duration-500"
                    style={{ width: `${Math.min(100, activeLeg.percent)}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                  <span>
                    {formatKm(activeLeg.progressKm)} / {formatKm(activeLeg.distanceKm)} km
                  </span>
                  <span>Faltan {formatKm(activeLeg.remainingKm)} km</span>
                </div>
              </div>
            ) : (
              <div className="rounded-2xl bg-[#F8F7F4] border border-slate-900/6 p-4 text-sm text-slate-600">
                Origen actual: <strong className="text-slate-900">{originShort}</strong> · Posición:{" "}
                <strong className="text-slate-900">{journey.currentPlaceLabel}</strong>
              </div>
            )}

            {completedLegs.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-[0.06em] text-slate-500">
                  Trofeos alcanzados ({completedLegs.length})
                </div>
                <div className="space-y-2">
                  {completedLegs.map((leg) => (
                    <button
                      key={leg.id}
                      type="button"
                      onClick={() => onSelectTrophy(leg)}
                      className="w-full rounded-2xl border border-slate-900/8 bg-white hover:bg-amber-50/60 px-4 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer"
                    >
                      <span className="trophy-badge shrink-0">
                        <Trophy className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-slate-900 truncate">
                          {leg.destinationShortName}
                        </div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          {formatKm(leg.distanceKm)} km ·{" "}
                          {leg.completedAt ? formatSpanishDate(leg.completedAt) : ""}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setMapUnavailable(false);
                setProvider("light");
              }}
              className="w-full h-11 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Reintentar cargar mapa
            </button>
          </div>
        </div>
      )}

      {/* Floating Frosted HUD Card (Mobile primary summary, Desktop compact route overlay) */}
      <div className="absolute top-3 left-3 right-3 sm:top-5 sm:left-5 sm:right-auto sm:w-[360px] z-[450] pointer-events-none">
        <div className="pointer-events-auto surface-glass rounded-3xl p-4 sm:p-5">
          {activeLeg ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono-tech text-[10px] font-semibold uppercase tracking-[0.1em] text-red-600">
                    Etapa #{activeLeg.orderIndex} · En curso
                  </div>
                  <div className="text-base sm:text-[17px] font-extrabold text-slate-900 tracking-[-0.02em] truncate mt-0.5">
                    {originShort} <span className="text-slate-400 font-medium">→</span>{" "}
                    {activeLeg.destinationShortName}
                  </div>
                </div>
                <div className="shrink-0 rounded-full bg-red-50 border border-red-200/80 px-2.5 py-1 text-xs font-extrabold text-red-700 tabular-nums">
                  {formatPercent(activeLeg.percent)} %
                </div>
              </div>

              <div className="relative h-2.5 w-full rounded-full bg-slate-200/90 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-red-600 to-red-500 transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, activeLeg.percent))}%` }}
                />
              </div>

              <div className="flex items-baseline justify-between gap-2 text-xs">
                <div className="font-bold text-slate-900 tabular-nums">
                  {formatKm(activeLeg.progressKm)}{" "}
                  <span className="font-medium text-slate-500">
                    / {formatKm(activeLeg.distanceKm)} km
                  </span>
                </div>
                <div className="font-semibold text-slate-600 tabular-nums">
                  Faltan {formatKm(activeLeg.remainingKm)} km
                </div>
              </div>

              <div className="pt-2 border-t border-slate-900/6 flex items-center justify-between gap-2 text-xs text-slate-600">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-red-600 shrink-0" />
                  <span className="truncate">
                    Posición: <strong className="text-slate-900">{journey.currentPlaceLabel}</strong>
                  </span>
                </div>
                <div className="font-mono-tech text-[10px] text-slate-400 shrink-0 tabular-nums">
                  {stats.completedCount} <Trophy className="w-3 h-3 inline -mt-0.5 text-amber-500" />
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                  <Compass className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-slate-900 tracking-[-0.015em]">
                    Sin destino fijado
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5 leading-snug">
                    Origen actual: <strong className="text-slate-900">{originShort}</strong>
                  </div>
                </div>
              </div>

              {stats.unassignedAvailableM > 0 && (
                <div className="rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2 text-xs text-amber-900 font-medium tabular-nums">
                  Tienes <strong>+{formatKm(stats.unassignedAvailableKm, "auto")} km</strong> listos
                  para aplicar en tu próximo destino.
                </div>
              )}

              <button
                type="button"
                onClick={onChooseDestination}
                className="w-full h-11 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shadow-md shadow-red-600/20 transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                <Flag className="w-4 h-4" />
                Elegir destino
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right Map Controls (all >= 44x44 px touch targets) */}
      <div className="absolute right-3 sm:right-5 bottom-[164px] lg:bottom-8 z-[450] flex flex-col gap-2">
        <button
          type="button"
          onClick={handleCenterCurrent}
          title="Centrar en mi posición"
          aria-label="Centrar en mi posición actual"
          className="w-11 h-11 rounded-2xl surface-glass text-slate-800 hover:text-red-600 flex items-center justify-center transition-colors cursor-pointer"
        >
          <Crosshair className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={handleFitAll}
          title="Encuadrar todo el recorrido"
          aria-label="Encuadrar todo el recorrido"
          className="w-11 h-11 rounded-2xl surface-glass text-slate-800 hover:text-slate-950 flex items-center justify-center transition-colors cursor-pointer"
        >
          <Maximize2 className="w-4.5 h-4.5" />
        </button>

        <button
          type="button"
          onClick={() => setProvider((p) => (p === "light" ? "osm" : "light"))}
          title={`Cambiar capa (${provider === "light" ? "Claro" : "Callejero OSM"})`}
          aria-label="Cambiar capa base del mapa"
          className="w-11 h-11 rounded-2xl surface-glass text-slate-800 hover:text-slate-950 flex items-center justify-center transition-colors cursor-pointer"
        >
          {provider === "light" ? (
            <Layers className="w-4.5 h-4.5" />
          ) : (
            <MapIcon className="w-4.5 h-4.5" />
          )}
        </button>

        <div className="hidden sm:flex flex-col rounded-2xl surface-glass overflow-hidden">
          <button
            type="button"
            onClick={() => mapRef.current?.zoomIn()}
            aria-label="Acercar mapa"
            className="w-11 h-11 flex items-center justify-center text-slate-800 hover:bg-white/70 border-b border-slate-900/6 transition-colors cursor-pointer"
          >
            <Plus className="w-4.5 h-4.5" />
          </button>
          <button
            type="button"
            onClick={() => mapRef.current?.zoomOut()}
            aria-label="Alejar mapa"
            className="w-11 h-11 flex items-center justify-center text-slate-800 hover:bg-white/70 transition-colors cursor-pointer"
          >
            <Minus className="w-4.5 h-4.5" />
          </button>
        </div>
      </div>

      {/* Mobile Floating Action Button (+ Sesión) */}
      <button
        type="button"
        onClick={onOpenNewSession}
        aria-label="Registrar sesión"
        className="lg:hidden fixed right-4 bottom-[92px] z-[460] h-14 px-5 rounded-full bg-red-600 hover:bg-red-700 active:scale-95 text-white font-bold text-sm shadow-xl shadow-red-600/35 flex items-center gap-2 transition-transform cursor-pointer"
      >
        <Plus className="w-5 h-5" strokeWidth={2.6} />
        Sesión
      </button>
    </div>
  );
}
