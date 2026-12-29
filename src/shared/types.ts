export type ActivityType = "run" | "walk";
export type LegStatus = "active" | "completed";

export interface JourneyStateDto {
  id: number;
  initialOriginName: string;
  initialOriginLat: number;
  initialOriginLng: number;
  currentOriginName: string;
  currentOriginLat: number;
  currentOriginLng: number;
  activeLegId: number | null;
  unassignedCarryoverM: number;
  unassignedCarryoverKm: number;
  currentLat: number;
  currentLng: number;
  currentPlaceLabel: string;
  currentPlaceGeocodedLat: number | null;
  currentPlaceGeocodedLng: number | null;
  updatedAt: string;
}

export interface LegDto {
  id: number;
  orderIndex: number;
  status: LegStatus;
  originName: string;
  originLat: number;
  originLng: number;
  destinationName: string;
  destinationShortName: string;
  destinationLat: number;
  destinationLng: number;
  distanceM: number;
  distanceKm: number;
  carryoverInM: number;
  carryoverInKm: number;
  carryoverOutM: number;
  carryoverOutKm: number;
  routePolyline: string;
  routeProvider: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ActiveLegDto extends LegDto {
  sessionsDistanceM: number;
  sessionsDistanceKm: number;
  progressM: number;
  progressKm: number;
  remainingM: number;
  remainingKm: number;
  percent: number;
  sessions: SessionDto[];
}

export interface SessionDto {
  id: number;
  sessionDate: string;
  distanceM: number;
  distanceKm: number;
  activityType: ActivityType;
  note: string | null;
  legId: number | null;
  locked: boolean;
  createdAt: string;
  updatedAt: string;
  legDestinationShortName?: string | null;
  legOrderIndex?: number | null;
}

export interface StatsDto {
  totalMeters: number;
  totalKm: number;
  totalSessions: number;
  runSessions: number;
  walkSessions: number;
  runMeters: number;
  runKm: number;
  walkMeters: number;
  walkKm: number;
  completedCount: number;
  activeProgressM: number;
  activeProgressKm: number;
  activeDistanceM: number;
  activeDistanceKm: number;
  activeRemainingM: number;
  activeRemainingKm: number;
  activePercent: number;
  unassignedPendingM: number;
  unassignedPendingKm: number;
  unassignedAvailableM: number;
  unassignedAvailableKm: number;
}

export interface AppStateResponse {
  journey: JourneyStateDto;
  stats: StatsDto;
  activeLeg: ActiveLegDto | null;
  completedLegs: LegDto[];
  pendingSessions: SessionDto[];
}

export interface PlaceSearchResult {
  displayName: string;
  shortName: string;
  subtitle: string;
  lat: number;
  lng: number;
}

export interface AutoCompleteRequiredResponse {
  error: string;
  code: "AUTO_COMPLETE_CONFIRMATION_REQUIRED";
  requiresConfirmation: true;
  currentProgressKm: number;
  newDistanceKm: number;
  surplusKm: number;
  destinationShortName: string;
}

export interface CelebrationPayload {
  leg: LegDto;
  surplusM: number;
  surplusKm: number;
  releasedSessionsCount: number;
}

export interface SessionsListResponse {
  sessions: SessionDto[];
  monthTotalM: number;
  monthTotalKm: number;
  monthCount: number;
  runCount: number;
  walkCount: number;
}

export interface ExportBackupPayload {
  schemaVersion: number;
  appName: string;
  exportedAt: string;
  journeyState: Record<string, unknown>;
  legs: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
}

export interface ApiErrorResponse {
  error: string;
  code?: string;
}
