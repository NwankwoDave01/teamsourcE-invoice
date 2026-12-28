/**
 * NRS wants state and local government codes (NG-LA, NG-AB-ANO). People type names,
 * so names stay on the record and are turned into codes when the invoice is built.
 */
export interface NrsPlace {
  code: string;
  label: string;
  metadata?: unknown;
}

export interface NrsPlaces {
  states: readonly NrsPlace[];
  lgas: readonly NrsPlace[];
}

export const NO_PLACES: NrsPlaces = { states: [], lgas: [] };

const key = (value: unknown) =>
  String(value ?? "").trim().toLowerCase().replace(/\s+state$/, "").replace(/[^a-z0-9]+/g, " ").trim();

const find = (places: readonly NrsPlace[], value: unknown) => {
  const wanted = key(value);
  return wanted ? places.find((place) => key(place.code) === wanted || key(place.label) === wanted) : undefined;
};

export const findState = (places: NrsPlaces, state: unknown) => find(places.states, state);

/** Local governments of one state. Some names exist in more than one state. */
export function lgasOf(places: NrsPlaces, state: unknown): NrsPlace[] {
  const code = findState(places, state)?.code;
  if (!code) return [];
  return places.lgas.filter((lga) => {
    const stateCode = (lga.metadata as { state_code?: unknown } | null | undefined)?.state_code;
    return stateCode ? stateCode === code : lga.code.startsWith(`${code}-`);
  });
}

export const findLga = (places: NrsPlaces, state: unknown, lga: unknown) => find(lgasOf(places, state), lga);

export const isNigeria = (country: unknown) =>
  (String(country ?? "").trim().toUpperCase() || "NG") === "NG";

/** Codes where the NRS list has a match; otherwise exactly what was typed. */
export function placeCodes(
  source: { state?: unknown; lga?: unknown; country_code?: unknown } | null,
  places: NrsPlaces,
): { state: string | null; lga: string | null } {
  const state = String(source?.state ?? "").trim() || null;
  const lga = String(source?.lga ?? "").trim() || null;
  if (!isNigeria(source?.country_code)) return { state, lga };
  return {
    state: findState(places, state)?.code ?? state,
    lga: findLga(places, state, lga)?.code ?? lga,
  };
}
