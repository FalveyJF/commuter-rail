
/**
 * Equipment connection predictions from our Express/MySQL backend.
 *
 * These are inferred connections based on historical observations
 * and schedule compatibility, not confirmed vehicle assignments.
 */

export interface CompetingEquipmentAssignment {
    vehicle_id: string;
    competing_trip_id: string;
    competing_train: string;
    competing_line: string;
    first_competing_observed_utc: string;
}

export interface EquipmentSourceCandidate {
    status: "EXPECTED" | "CONFLICTED";
    inboundTripId: string;
    inboundLine: string;
    inboundTrain: string;
    confirmedHistoricalDates: number;
    historicalServiceDates: string[];
    connectingStation: string;
    turnaroundMinutes: number;
    inboundArrivalUtc: string;
    outboundDepartureUtc: string;
    competingAssignments: CompetingEquipmentAssignment[];
}

export interface EquipmentConnectionResponse {
    status:
        | "EXPECTED"
        | "CONFLICTED"
        | "NO_ELIGIBLE_CANDIDATES";
    outboundTripId: string;
    serviceDate: string;
    observationCutoffUtc: string;
    candidates: EquipmentSourceCandidate[];
}

/**
 * Retrieve expected inbound equipment sources for an outbound trip.
 *
 * The backend automatically supplies the historical date range
 * and observation cutoff when they are omitted.
 */
export async function getEquipmentConnections(
    tripId: string,
    serviceDate: string,
): Promise<EquipmentConnectionResponse> {
    const query = new URLSearchParams({
        trip_id: tripId,
        date: serviceDate,
    });

    const response = await fetch(
        `/api/equipment-connections?${query.toString()}`,
    );

    if (!response.ok) {
        throw new Error(
            `Equipment connection request failed: HTTP ${response.status}`,
        );
    }

    return (await response.json()) as EquipmentConnectionResponse;
}
// Cache equipment predictions for five minutes.
// Vehicle assignments can change, so cached predictions
// must not be treated as permanent.
const EQUIPMENT_CACHE_MS = 5 * 60 * 1000;

interface CachedEquipmentConnection {
    result: EquipmentConnectionResponse;
    fetchedAt: number;
}

const equipmentCache = new Map<string, CachedEquipmentConnection>();

// Reuse requests already underway for the same trip/date.
const pendingEquipmentRequests = new Map<
    string,
    Promise<EquipmentConnectionResponse>
>();

/**
 * Retrieve equipment predictions using a short-lived cache.
 *
 * Cache keys include both service date and trip ID to prevent
 * vehicle information from leaking between different runs.
 */
export async function getCachedEquipmentConnections(
    tripId: string,
    serviceDate: string,
): Promise<EquipmentConnectionResponse> {
    const key = `${serviceDate}:${tripId}`;
    const cached = equipmentCache.get(key);

    if (
        cached &&
        Date.now() - cached.fetchedAt < EQUIPMENT_CACHE_MS
    ) {
        return cached.result;
    }

    const pending = pendingEquipmentRequests.get(key);

    if (pending) {
        return pending;
    }

    const request = getEquipmentConnections(tripId, serviceDate);

    pendingEquipmentRequests.set(key, request);

    try {
        const result = await request;

        equipmentCache.set(key, {
            result,
            fetchedAt: Date.now(),
        });

        return result;
    } finally {
        pendingEquipmentRequests.delete(key);
    }
}