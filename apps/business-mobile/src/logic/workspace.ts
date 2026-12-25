/**
 * Which place of the business the app works in. Pure: the business's active places and the one the person chose last go
 * in, the place to work in comes out. A business with one place needs no choice; with several, the person's choice
 * counts while that place is still active, else the first.
 */

/** The parts of a place this module reads. */
export interface PlaceView {
  id: string;
}

/** The chosen place when it is still among the active ones, else the first active place (`undefined` for a business with none). */
export function pickPlace<P extends PlaceView>(
  places: readonly P[],
  chosenId: string | null,
): P | undefined {
  return places.find((p) => p.id === chosenId) ?? places[0];
}

/** Whether the person has a choice to make: more than one active place. */
export const hasChoice = (places: readonly PlaceView[]): boolean => places.length > 1;
