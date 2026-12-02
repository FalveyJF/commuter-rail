
const MBTA_API_BASE = 'https://api-v3.mbta.com';

export type RailTerminal = 'south' | 'north';

export interface CommuterRailRoute {
    id: string;
    name: string;
    terminal: RailTerminal;
}

// The four commuter rail routes serving North Station.
// All other standard commuter rail routes serve
// South Station in the current MBTA route network.
const NORTH_STATION_ROUTES = new Set([
    'CR-Fitchburg',
    'CR-Haverhill',
    'CR-Lowell',
    'CR-Newburyport'
]);

// Response format from our Express backend.
interface BackendRoute {
    id: string;
    shortName: string | null;
    longName: string | null;
}

interface BackendRoutesResponse {
    count: number;
    routes: BackendRoute[];
}

// Original MBTA response format.
// Retained for the published GitHub Pages application
// until our backend has a public HTTPS address.
interface APIRoute {
    id: string;
    attributes: {
        long_name: string;
        short_name: string;
    };
}

// Sort South Station routes first and North Station
// routes second, alphabetically within each group.
function sortRoutes(
    routes: CommuterRailRoute[]
): CommuterRailRoute[] {
    return routes.sort((a, b) => {
        if (a.terminal !== b.terminal) {
            return a.terminal === 'south' ? -1 : 1;
        }

        return a.name.localeCompare(b.name);
    });
}

/**
 * Retrieve commuter rail routes from our local backend.
 *
 * The backend retrieves its route catalog from MySQL.
 * No direct MBTA API requests are made here.
 */
async function getBackendRoutes():
    Promise<CommuterRailRoute[]> {

    const response = await fetch('/api/routes');

    if (!response.ok) {
        throw new Error(
            `Backend route request failed: HTTP ${response.status}`
        );
    }

    const json: BackendRoutesResponse =
        await response.json();

    if (!Array.isArray(json.routes)) {
        throw new Error('Invalid backend route response');
    }

    const routes = json.routes.map((route) => ({
        id: route.id,
        name:
            route.longName ||
            route.shortName ||
            route.id,
        terminal: (
            NORTH_STATION_ROUTES.has(route.id)
                ? 'north'
                : 'south'
        ) as RailTerminal
    }));

    return sortRoutes(routes);
}

/**
 * Retrieve commuter rail routes serving a Boston
 * terminal directly from the MBTA API.
 *
 * This remains the production fallback until our
 * backend is deployed to a public HTTPS address.
 */
async function getRoutesForTerminal(
    stopId: string,
    terminal: RailTerminal
): Promise<CommuterRailRoute[]> {

    const url = new URL(`${MBTA_API_BASE}/routes`);

    url.searchParams.set('filter[type]', '2');
    url.searchParams.set('filter[stop]', stopId);

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error(
            `Unable to retrieve commuter rail routes: HTTP ${response.status}`
        );
    }

    const json: { data: APIRoute[] } =
        await response.json();

    return json.data.map((route) => ({
        id: route.id,
        name:
            route.attributes.long_name ||
            route.attributes.short_name ||
            route.id,
        terminal
    }));
}

/**
 * Public function already used by +page.svelte.
 *
 * During local development:
 *   Use the Express/MySQL backend.
 *
 * In the published static build:
 *   Preserve the existing MBTA API behavior.
 *
 * The calling page and line selector require
 * no changes.
 */
export async function getCommuterRailRoutes():
    Promise<CommuterRailRoute[]> {

    if (import.meta.env.DEV) {
        return getBackendRoutes();
    }

    const [southRoutes, northRoutes] =
        await Promise.all([
            getRoutesForTerminal('place-sstat', 'south'),
            getRoutesForTerminal('place-north', 'north')
        ]);

    return sortRoutes([
        ...southRoutes,
        ...northRoutes
    ]);
}
