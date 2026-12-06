import type { CardFlight } from './model.ts';

export function createFlightTracker<T extends { seq: number } = CardFlight>() {
  let last = 0;
  return {
    update(flights: readonly T[], animate: boolean) {
      const result = animate ? flights.filter(flight => flight.seq > last) : [];
      last = flights.at(-1)?.seq ?? 0;
      return result;
    },
    reset() { last = 0; },
  };
}
