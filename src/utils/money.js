/**
 * Money is stored as integer cents everywhere in the DB. Floats are never
 * allowed to touch a balance — 0.1 + 0.2 problems in a wallet are unforgivable.
 * Dollars exist only at the API boundary.
 */
export const toCents = (dollars) => Math.round(Number(dollars) * 100);
export const toDollars = (cents) => Number((Number(cents) / 100).toFixed(2));
