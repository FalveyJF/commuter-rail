
import type {
    MBTASchedule,
    MBTAPrediction
} from '#lib/mbta-types.ts';

import type {
    MatchedTrain,
    TrainLookupResult
} from '#lib/api/mbta.ts';

/**
 * The train information returned by our Express/MySQL API.
 * Includes the fields required by the current frontend.
 */
interface BackendTrain {
    tripId: string;
    trainNumber: string;
    vehicleLabel: string | null;
    // Source of the vehicle assignment reported by the backend.
    vehicleSource: 'explicit' | 'previous' | 'predicted' | 'unknown';
    // Next station of the vehicle's currently reported trip.
    vehicleNextStation: string | null;
    // UTC timestamp of the vehicle's last reported location.
    vehicleLocationUpdatedAt: string | null;
    // Last station reported through trip boarding predictions.
    tripLastStation: string | null;

    // UTC timestamp of the last boarding-status observation.
    tripLocationObservedAt: string | null;
    directionId: number;
    scheduledDeparture: string;
    scheduledArrival: string;
    predictedDeparture: string | null;
    predictedArrival: string | null;
    // Scheduled or predicted track assignments.
    departureTrack: string | null;
    arrivalTrack: string | null;
}

interface BackendTrainResponse {
    routeId: string;
    serviceDate: string;
    count: number;
    trains: BackendTrain[];
}

/**
 * Convert one backend timestamp into an MBTA-compatible
 * schedule object.
 *
 * The synthetic stop sequences (0 and 1) are used only
 * for matching origin/destination predictions. They
 * are not the actual MBTA stop sequence numbers.
 */
function createSchedule(
    train: BackendTrain,
    stopId: string,
    stopSequence: number,
    isDeparture: boolean
): MBTASchedule {
    return {
        id: `backend-schedule-${train.tripId}-${stopSequence}`,
        type: 'schedule',
        attributes: {
            arrival_time: isDeparture
                ? null
                : train.scheduledArrival,
            departure_time: isDeparture
                ? train.scheduledDeparture
                : null,
            stop_sequence: stopSequence,
            direction_id: train.directionId,
            pickup_type: 0,
            drop_off_type: 0,
            schedule_relationship: null
        },
        relationships: {
            trip: {
                data: {
                    id: train.tripId,
                    type: 'trip'
                }
            },
            stop: {
                data: {
                    id: stopId,
                    type: 'stop'
                }
            }
        }
    };
}

/**
 * Convert a backend prediction into the structure used
 * by our existing prediction-matching functions.
 */
function createPrediction(
    train: BackendTrain,
    stopId: string,
    stopSequence: number,
    isDeparture: boolean
): MBTAPrediction | null {
    const predictedTime = isDeparture
        ? train.predictedDeparture
        : train.predictedArrival;

    // Do not interpret a missing prediction as on time.
    if (!predictedTime) {
        return null;
    }

    return {
        id: `backend-prediction-${train.tripId}-${stopSequence}`,
        type: 'prediction',
        attributes: {
            arrival_time: isDeparture ? null : predictedTime,
            departure_time: isDeparture ? predictedTime : null,
            stop_sequence: stopSequence,
            status: null,
            schedule_relationship: null
        },
        relationships: {
            trip: {
                data: {
                    id: train.tripId,
                    type: 'trip'
                }
            },
            stop: {
                data: {
                    id: stopId,
                    type: 'stop'
                }
            }
        }
    };
}

/**
 * Retrieve station-to-station trains from Express/MySQL
 * and adapt them to the existing frontend interface.
 */
export async function getBackendTrainLookup(
    originStopId: string,
    destinationStopId: string,
    directionId: number | null,
    date: string,
    routeId: string
): Promise<TrainLookupResult> {
    const query = new URLSearchParams({
        route: routeId,
        from: originStopId,
        to: destinationStopId,
        date
    });

    const response = await fetch(`/api/trains?${query.toString()}`);

    if (!response.ok) {
        throw new Error(
            `Backend train request failed: HTTP ${response.status}`
        );
    }

    const result: BackendTrainResponse = await response.json();

    const matchedTrains: MatchedTrain[] = [];
    const departurePredictions: MBTAPrediction[] = [];
    const arrivalPredictions: MBTAPrediction[] = [];

    for (const train of result.trains) {
        // Preserve the existing direction filter.
        if (train.directionId !== 0 && train.directionId !== 1) {
            continue;
        }

        if (
            directionId !== null &&
            train.directionId !== directionId
        ) {
            continue;
        }

        const departure = createSchedule(
            train,
            originStopId,
            0,
            true
        );

        const arrival = createSchedule(
            train,
            destinationStopId,
            1,
            false
        );

        matchedTrains.push({
            tripId: train.tripId,
            trainNumber: train.trainNumber,
            directionId: train.directionId as 0 | 1,
            vehicleLabel: train.vehicleLabel,
            vehicleSource: train.vehicleSource,
            // Preserve the vehicle's next station across rail lines.
            vehicleNextStation: train.vehicleNextStation,
            // Preserve the timestamp for stale-location styling.
            vehicleLocationUpdatedAt: train.vehicleLocationUpdatedAt,
            // Preserve trip-based location when a vehicle is unknown.
            tripLastStation: train.tripLastStation,
            tripLocationObservedAt: train.tripLocationObservedAt,
            // Preserve track assignments supplied by MySQL.
            departureTrack: train.departureTrack,
            arrivalTrack: train.arrivalTrack,

            departure,
            arrival
        });

        const departurePrediction = createPrediction(
            train,
            originStopId,
            0,
            true
        );

        const arrivalPrediction = createPrediction(
            train,
            destinationStopId,
            1,
            false
        );

        if (departurePrediction) {
            departurePredictions.push(departurePrediction);
        }

        if (arrivalPrediction) {
            arrivalPredictions.push(arrivalPrediction);
        }
    }

    matchedTrains.sort((a, b) =>
        (a.departure.attributes.departure_time ?? '').localeCompare(
            b.departure.attributes.departure_time ?? ''
        )
    );

    return {
        trains: matchedTrains,
        departurePredictions,
        arrivalPredictions
    };
}
