import { describe, expect, it } from "vitest";
import {
  computeStats,
  decodePolyline,
  encodePolyline,
  evaluateLegCompletion,
  haversineMeters,
  interpolateAlongPolyline,
  metersToKm,
  parseKmToMeters,
} from "./progress";

describe("Aritmética exacta en metros", () => {
  it("suma 0,1 + 0,2 = 0,3 km sin error de coma flotante", () => {
    const m1 = parseKmToMeters("0,1");
    const m2 = parseKmToMeters("0.2");
    expect(m1).toBe(100);
    expect(m2).toBe(200);
    expect(metersToKm(m1 + m2)).toBe(0.3);
  });

  it("acepta coma o punto decimal español y rechaza valores inválidos", () => {
    expect(parseKmToMeters("12,35")).toBe(12_350);
    expect(parseKmToMeters("12.345")).toBe(12_345);
    expect(parseKmToMeters(8.5)).toBe(8_500);
    expect(() => parseKmToMeters("0")).toThrow();
    expect(() => parseKmToMeters("-5")).toThrow();
    expect(() => parseKmToMeters("500,001")).toThrow();
    expect(() => parseKmToMeters("12,3456")).toThrow();
    expect(() => parseKmToMeters("abc")).toThrow();
  });
});

describe("Evaluación de completado de tramos y sobrantes", () => {
  it("no completa el tramo si el avance es menor que la distancia", () => {
    const res = evaluateLegCompletion(
      10_000,
      2_000,
      [
        { id: 1, sessionDate: "2026-05-01", distanceM: 3_000, activityType: "run", createdAt: "2026-05-01T10:00:00Z" },
        { id: 2, sessionDate: "2026-05-02", distanceM: 4_999, activityType: "walk", createdAt: "2026-05-02T10:00:00Z" },
      ],
      "2026-04-30",
    );
    expect(res.completed).toBe(false);
    expect(res.totalCandidateM).toBe(9_999);
    expect(res.lockedSessionIds).toEqual([]);
    expect(res.releasedSessionIds).toEqual([]);
    expect(res.carryoverOutM).toBe(0);
  });

  it("completa exacto cuando avance === distancia", () => {
    const res = evaluateLegCompletion(
      10_000,
      0,
      [
        { id: 1, sessionDate: "2026-05-01", distanceM: 4_000, activityType: "run", createdAt: "2026-05-01T10:00:00Z" },
        { id: 2, sessionDate: "2026-05-03", distanceM: 6_000, activityType: "run", createdAt: "2026-05-03T10:00:00Z" },
      ],
      "2026-04-30",
    );
    expect(res.completed).toBe(true);
    expect(res.completedAt).toBe("2026-05-03");
    expect(res.completingSessionId).toBe(2);
    expect(res.lockedSessionIds).toEqual([1, 2]);
    expect(res.releasedSessionIds).toEqual([]);
    expect(res.carryoverOutM).toBe(0);
  });

  it("completa con sobrante y conserva fecha de llegada de la sesión exacta S_c", () => {
    const res = evaluateLegCompletion(
      10_000,
      1_500,
      [
        { id: 10, sessionDate: "2026-05-05", distanceM: 5_000, activityType: "run", createdAt: "2026-05-05T10:00:00Z" },
        { id: 11, sessionDate: "2026-05-06", distanceM: 6_000, activityType: "run", createdAt: "2026-05-06T10:00:00Z" },
        { id: 12, sessionDate: "2026-05-08", distanceM: 4_000, activityType: "walk", createdAt: "2026-05-08T10:00:00Z" },
      ],
      "2026-04-30",
    );
    expect(res.completed).toBe(true);
    expect(res.completedAt).toBe("2026-05-06");
    expect(res.completingSessionId).toBe(11);
    expect(res.lockedSessionIds).toEqual([10, 11]);
    expect(res.releasedSessionIds).toEqual([12]);
    expect(res.carryoverOutM).toBe(2_500);
  });

  it("auto-completa solo con el sobrante heredado y libera todas las sesiones nuevas", () => {
    const res = evaluateLegCompletion(
      5_000,
      7_200,
      [
        { id: 20, sessionDate: "2026-05-10", distanceM: 3_000, activityType: "run", createdAt: "2026-05-10T10:00:00Z" },
      ],
      "2026-05-09",
    );
    expect(res.completed).toBe(true);
    expect(res.completedAt).toBe("2026-05-09");
    expect(res.completingSessionId).toBeNull();
    expect(res.lockedSessionIds).toEqual([]);
    expect(res.releasedSessionIds).toEqual([20]);
    expect(res.carryoverOutM).toBe(2_200);
  });

  it("ordena cronológicamente aunque las sesiones vengan desordenadas", () => {
    const res = evaluateLegCompletion(
      8_000,
      0,
      [
        { id: 3, sessionDate: "2026-05-10", distanceM: 5_000, activityType: "run", createdAt: "2026-05-10T09:00:00Z" },
        { id: 1, sessionDate: "2026-05-01", distanceM: 5_000, activityType: "run", createdAt: "2026-05-01T09:00:00Z" },
        { id: 2, sessionDate: "2026-05-05", distanceM: 4_000, activityType: "walk", createdAt: "2026-05-05T09:00:00Z" },
      ],
      "2026-04-30",
    );
    expect(res.completed).toBe(true);
    expect(res.completedAt).toBe("2026-05-05");
    expect(res.lockedSessionIds).toEqual([1, 2]);
    expect(res.releasedSessionIds).toEqual([3]);
    expect(res.carryoverOutM).toBe(1_000);
  });
});

describe("Polilíneas e interpolación sobre carretera", () => {
  const route: [number, number][] = [
    [40.14669, -3.83063],
    [40.24669, -3.83063],
    [40.34669, -3.83063],
  ];

  it("codifica y decodifica polilíneas con precisión de 5 decimales", () => {
    const encoded = encodePolyline(route);
    const decoded = decodePolyline(encoded);
    expect(decoded).toHaveLength(route.length);
    for (let i = 0; i < route.length; i++) {
      expect(decoded[i][0]).toBeCloseTo(route[i][0], 5);
      expect(decoded[i][1]).toBeCloseTo(route[i][1], 5);
    }
  });

  it("interpola 0 %, 50 % y 100 % correctamente", () => {
    const total = haversineMeters(route[0][0], route[0][1], route[2][0], route[2][1]);

    const p0 = interpolateAlongPolyline(route, 0, total);
    expect(p0.ratio).toBe(0);
    expect(p0.lat).toBeCloseTo(route[0][0], 5);
    expect(p0.completedPath).toHaveLength(1);
    expect(p0.remainingPath).toHaveLength(3);

    const p50 = interpolateAlongPolyline(route, total / 2, total);
    expect(p50.ratio).toBeCloseTo(0.5, 4);
    expect(p50.lat).toBeCloseTo(route[1][0], 4);
    expect(p50.completedPath.length).toBeGreaterThanOrEqual(2);
    expect(p50.remainingPath.length).toBeGreaterThanOrEqual(2);

    const p100 = interpolateAlongPolyline(route, total, total);
    expect(p100.ratio).toBe(1);
    expect(p100.lat).toBeCloseTo(route[2][0], 5);
    expect(p100.completedPath).toHaveLength(3);
    expect(p100.remainingPath).toHaveLength(1);
  });
});

describe("Cálculo de estadísticas sin duplicar sobrantes", () => {
  it("calcula el total exclusivamente como suma de sesiones reales", () => {
    const stats = computeStats({
      completedCount: 1,
      activeLeg: { distanceM: 20_000, progressM: 7_500 },
      unassignedCarryoverM: 0,
      allSessions: [
        { distanceM: 12_500, activityType: "run", legId: 1 },
        { distanceM: 5_000, activityType: "walk", legId: 2 },
      ],
    });
    expect(stats.totalMeters).toBe(17_500);
    expect(stats.totalKm).toBe(17.5);
    expect(stats.runSessions).toBe(1);
    expect(stats.walkSessions).toBe(1);
    expect(stats.activePercent).toBeCloseTo(37.5, 4);
    expect(stats.activeRemainingKm).toBe(12.5);
  });

  it("muestra disponible = sobrante + sesiones pendientes cuando no hay destino activo", () => {
    const stats = computeStats({
      completedCount: 1,
      activeLeg: null,
      unassignedCarryoverM: 2_300,
      allSessions: [
        { distanceM: 12_300, activityType: "run", legId: 1 },
        { distanceM: 4_200, activityType: "walk", legId: null },
      ],
    });
    expect(stats.unassignedPendingM).toBe(4_200);
    expect(stats.unassignedAvailableM).toBe(6_500);
    expect(stats.unassignedAvailableKm).toBe(6.5);
    expect(stats.totalKm).toBe(16.5);
  });
});
