
const MBTA_API_BASE = 'https://api-v3.mbta.com';

export interface CommuterRailStation {
    id: string;
    name: string;
}

// Response from our Express/MySQL backend.
interface BackendStation {
    id: string;
    name: string;
}

interface BackendStationsResponse {
    routeId: string;
    serviceDate: string;
    count: number;
    stops: BackendStation[];
}

// Response from the original MBTA API.
interface APIStop {
    id: string;
    attributes: {
        name: string;
        location_type: number;
    };
}

/**
 * Retrieve stations from our Express/MySQL backend.
 *
 * The backend combines individual boarding platforms
 * under their parent stations and returns each station
 * once.
 *
 * This function is used during local development.
 */
async function getBackendStations(
    routeId: string
): Promise<CommuterRailStation[]> {

    const url =
        `/api/routes/${encodeURIComponent(routeId)}/stops`;

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error(
            `Backend station request failed: HTTP ${response.status}`
        );
    }

    const json: BackendStationsResponse =
        await response.json();

    if (!Array.isArray(json.stops)) {
        throw new Error(
            'Invalid backend station response'
        );
    }

    return json.stops
        .map((station) => ({
            id: station.id,
            name: station.name
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Retrieve stations directly from the MBTA API.
 *
 * Retained for the published GitHub Pages website
 * until our backend has a public HTTPS address.
 */
async function getMbtaStations(
    routeId: string
): Promise<CommuterRailStation[]> {

    const url = new URL(`${MBTA_API_BASE}/stops`);

    url.searchParams.set('filter[route]', routeId);
    url.searchParams.set('filter[location_type]', '1');
    url.searchParams.set('page[limit]', '100');

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error(
            `Unable to retrieve commuter rail stations: HTTP ${response.status}`
        );
    }

    const json: {
        data: APIStop[];
        links?: {
            next?: string | null;
        };
    } = await response.json();

    if (json.links?.next) {
        throw new Error(
            'Station list has additional pages; results may be incomplete.'
        );
    }

    return json.data
        .map((stop) => ({
            id: stop.id,
            name: stop.attributes.name
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Public station-loading function.
 *
 * Local development uses MySQL.
 * Published GitHub Pages uses the original MBTA API.
 *
 * Preserve the existing interface so +page.svelte
 * and the station selector do not need changes.
 */
export async function getCommuterRailStations(
    routeId: string
): Promise<CommuterRailStation[]> {

    if (!routeId.trim()) {
        throw new Error(
            'A commuter rail route ID is required.'
        );
    }

    if (import.meta.env.DEV) {
        return getBackendStations(routeId);
    }

    return getMbtaStations(routeId);
}

/**
 * Order commuter rail stations using an outbound
 * stop sequence from the MBTA.
 *
 * Stations not present in the supplied sequence
 * are placed at the end, alphabetically.
 *
 * The original station array is not modified.
 */
export function orderCommuterRailStations(
    stations: CommuterRailStation[],
    outboundStopIds: string[]
): CommuterRailStation[] {

    const stationPositions = new Map<string, number>();

    outboundStopIds.forEach((stopId, index) => {
        if (!stationPositions.has(stopId)) {
            stationPositions.set(stopId, index);
        }
    });

    return [...stations].sort((a, b) => {
        const positionA =
            stationPositions.get(a.id) ?? Infinity;

        const positionB =
            stationPositions.get(b.id) ?? Infinity;

        if (positionA !== positionB) {
            return positionA - positionB;
        }

        return a.name.localeCompare(b.name);
    });
}
