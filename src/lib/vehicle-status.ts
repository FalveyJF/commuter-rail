/**
 * Current trip-specific MBTA evidence for commuter rail vehicles.
 * No tracking parameters. Non-200 and malformed responses are unverified.
 */
export type VehicleSource = 'explicit' | 'previous' | 'predicted' | 'unknown';
export interface VehicleStatus {
    label: string | null;
    source: VehicleSource;
    confirmedOnce: boolean;
    struck: boolean;
}
export type VehicleCheck =
    | { kind: 'match' }
    | { kind: 'different-trip' }
    | { kind: 'unverified' };

interface ApiVehicle {
    id?: string;
    attributes?: { label?: string | null; updated_at?: string | null };
    relationships?: { trip?: { data?: { id?: string } | null } };
}
const MAX_VEHICLE_AGE_MS = 10 * 60 * 1000;
function isFreshVehicle(vehicle: ApiVehicle): boolean {
    const updated = Date.parse(vehicle.attributes?.updated_at ?? '');
    return Number.isFinite(updated) &&
        updated <= Date.now() + 60_000 &&
        Date.now() - updated <= MAX_VEHICLE_AGE_MS;
}

/** Discover current vehicles by their exact MBTA trip IDs. */
export async function getExplicitVehiclesForTrips(
    tripIds: string[],
): Promise<Map<string, { label: string }> | null> {
    const matches = new Map<string, { label: string }>();
    if (!tripIds.length) return matches;
    try {
        // The MBTA documents filter[trip], including comma-separated trip IDs.
        // Use small batches so that request URLs stay within reasonable limits.
        for (let offset = 0; offset < tripIds.length; offset += 15) {
            const part = tripIds.slice(offset, offset + 15);
            const query = new URLSearchParams({ 'filter[trip]': part.join(',') });
            const response = await fetch('https://api-v3.mbta.com/vehicles?' + query, { cache: 'no-store' });
            if (!response.ok) return null;
            const json: { data?: ApiVehicle[] } = await response.json();
            if (!Array.isArray(json.data)) return null;
            for (const vehicle of json.data) {
                const trip = vehicle.relationships?.trip?.data?.id;
                const label = vehicle.attributes?.label;
                if (trip && part.includes(trip) && label && isFreshVehicle(vehicle)) {
                    matches.set(trip, { label });
                }
            }
        }
        return matches;
    } catch {
        return null;
    }
}

/** Verify whether an earlier vehicle still belongs to its former trip. */
export async function checkVehicleAssignment(label: string, tripId: string): Promise<VehicleCheck> {
    try {
        const response = await fetch('https://api-v3.mbta.com/vehicles/' + encodeURIComponent(label), {
            cache: 'no-store',
        });
        if (!response.ok) return { kind: 'unverified' };
        const json: { data?: ApiVehicle } = await response.json();
        const vehicle = json.data;
        const assignedTrip = vehicle?.relationships?.trip?.data?.id;
        if (!vehicle || vehicle.attributes?.label !== label || !isFreshVehicle(vehicle) || !assignedTrip) {
            return { kind: 'unverified' };
        }
        return assignedTrip === tripId ? { kind: 'match' } : { kind: 'different-trip' };
    } catch {
        return { kind: 'unverified' };
    }
}

// Terminal schedule times do not change often. Cache once per service date.
const terminalCache = new Map<string, number>();
/** Fetch true trip-terminal arrival times rather than selected station times. */
export async function getTerminalArrivalTimes(
    tripIds: string[], date: string,
): Promise<Map<string, number> | null> {
    const results = new Map<string, number>();
    const missing = tripIds.filter(id => !terminalCache.has(date + ':' + id));
    for (const id of tripIds) {
        const known = terminalCache.get(date + ':' + id);
        if (known !== undefined) results.set(id, known);
    }
    try {
        for (let offset = 0; offset < missing.length; offset += 15) {
            const part = missing.slice(offset, offset + 15);
            const query = new URLSearchParams({
                'filter[trip]': part.join(','),
                'filter[date]': date,
                'filter[stop_sequence]': 'last',
            });
            const response = await fetch('https://api-v3.mbta.com/schedules?' + query, { cache: 'no-store' });
            if (!response.ok) return null;
            const json: {
                data?: Array<{
                    attributes?: { arrival_time?: string | null; departure_time?: string | null };
                    relationships?: { trip?: { data?: { id?: string } | null } };
                }>;
            } = await response.json();
            if (!Array.isArray(json.data)) return null;
            for (const schedule of json.data) {
                const tripId = schedule.relationships?.trip?.data?.id;
                const time = Date.parse(schedule.attributes?.arrival_time ?? schedule.attributes?.departure_time ?? '');
                if (tripId && part.includes(tripId) && Number.isFinite(time)) {
                    const value = Math.max(results.get(tripId) ?? 0, time);
                    results.set(tripId, value);
                    terminalCache.set(date + ':' + tripId, value);
                }
            }
        }
        return results;
    } catch {
        return null;
    }
}
