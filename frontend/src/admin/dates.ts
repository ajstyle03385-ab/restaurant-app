export type Dates = { from: string; to: string }

/** True when a restaurant-local day (YYYY-MM-DD) falls in the range; an empty end of the range is open. */
export const inDates = (day: string, dates: Dates) => (!dates.from || day >= dates.from) && (!dates.to || day <= dates.to)
