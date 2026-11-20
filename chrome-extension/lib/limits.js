export const DEFAULT_STOP_AT = 4.2
export const MIN_STOP_AT = 0.5
export const MAX_STOP_AT = 1000

export const inRange = (value) => Number.isFinite(value) && value >= MIN_STOP_AT && value <= MAX_STOP_AT

export const effectiveStopAt = (stored) => (inRange(Number(stored)) ? Number(stored) : DEFAULT_STOP_AT)
