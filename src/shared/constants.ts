export const INITIAL_ORIGIN = {
  name: "Calle Mario Benedetti, 9, Illescas, Toledo",
  shortName: "Illescas",
  lat: 40.146691,
  lng: -3.830631,
  placeLabel: "en Illescas",
} as const;

export const MAX_SESSION_DISTANCE_M = 500_000; // 500 km por sesión
export const MAX_NOTE_LENGTH = 500;
export const GEOCODE_MIN_MOVE_M = 500;
export const RESET_CONFIRMATION_WORD = "REINICIAR";
export const RESET_HEADER_NAME = "X-Requested-With";
export const RESET_HEADER_VALUE = "la-linea-roja";
export const BACKUP_SCHEMA_VERSION = 1;

const SPANISH_MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

const kmFormatter1 = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const kmFormatterAuto = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});

const kmFormatterExact = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

const percentFormatter = new Intl.NumberFormat("es-ES", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatKm(km: number, mode: "fixed1" | "auto" | "exact" = "fixed1"): string {
  const safe = Number.isFinite(km) ? km : 0;
  if (mode === "exact") return kmFormatterExact.format(safe);
  if (mode === "auto") return kmFormatterAuto.format(safe);
  return kmFormatter1.format(safe);
}

export function formatMetersAsKm(meters: number, mode: "fixed1" | "auto" | "exact" = "fixed1"): string {
  return formatKm(meters / 1000, mode);
}

export function formatPercent(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return percentFormatter.format(safe);
}

export function formatSpanishDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = SPANISH_MONTHS[monthIdx];
  if (!monthName) return isoDate;
  return `${day} de ${monthName} de ${year}`;
}

export function formatShortSpanishDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const day = Number(match[3]);
  const monthIdx = Number(match[2]) - 1;
  const monthName = SPANISH_MONTHS[monthIdx];
  if (!monthName) return isoDate;
  return `${day} ${monthName.slice(0, 3)}.`;
}

export function formatMonthTitle(yearMonth: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth);
  if (!match) return yearMonth;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  const monthName = SPANISH_MONTHS[monthIdx];
  if (!monthName) return yearMonth;
  return `${monthName.charAt(0).toUpperCase()}${monthName.slice(1)} ${year}`;
}

export function todayIsoDate(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value ?? String(now.getUTCFullYear());
  const month = parts.find((p) => p.type === "month")?.value ?? String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = parts.find((p) => p.type === "day")?.value ?? String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function currentYearMonth(): string {
  return todayIsoDate().slice(0, 7);
}

export function formatOriginShort(fullName: string): string {
  if (fullName === INITIAL_ORIGIN.name || fullName.startsWith("Calle Mario Benedetti, 9")) {
    return INITIAL_ORIGIN.shortName;
  }
  return fullName.split(",")[0]?.trim() || fullName;
}
