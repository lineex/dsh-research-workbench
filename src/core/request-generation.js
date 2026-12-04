/** Create a small latest-request gate for race-safe async UI updates. */
export function createRequestGeneration() {
  let generation = 0
  return {
    begin() {
      generation += 1
      return generation
    },
    invalidate() {
      generation += 1
      return generation
    },
    isCurrent(requestId) {
      return requestId === generation
    },
  }
}
