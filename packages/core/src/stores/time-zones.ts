/** Whether this is a time zone the platform knows, such as "Asia/Dubai". */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone.length <= 64;
  } catch {
    return false;
  }
}

/** The time zones of a country: one for the United Arab Emirates, many for the United States. */
export function zonesOf(country: string): string[] {
  try {
    // Node has it; TypeScript's own description of Intl does not yet.
    const locale = new Intl.Locale(`und-${country}`) as Intl.Locale & { getTimeZones?: () => string[] };
    return locale.getTimeZones?.() ?? [];
  } catch {
    return [];
  }
}

/** A country's time zone when it has only one; otherwise the person chooses. */
export function zoneOf(country: string): string | undefined {
  const zones = zonesOf(country);
  return zones.length === 1 ? zones[0] : undefined;
}
