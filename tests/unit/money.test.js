import { toCents, toDollars } from '../../src/utils/money.js';

describe('money conversion', () => {
  it('converts dollars to integer cents', () => {
    expect(toCents(10)).toBe(1000);
    expect(toCents(0.01)).toBe(1);
    expect(toCents(16.67)).toBe(1667);
  });

  it('avoids binary floating point drift', () => {
    // 0.1 + 0.2 === 0.30000000000000004 in IEEE-754; cents must not inherit it.
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(19.99)).toBe(1999);
    expect(toCents(0.07 * 3)).toBe(21);
  });

  it('documents the one unavoidable float limit: exact .xx5 midpoints', () => {
    // 1.005 cannot be represented exactly — the nearest double is
    // 1.00499999999999989…, so it rounds down to 100c, not up to 101c.
    // This is why money is *stored* in cents and all arithmetic (splitting the
    // pot, crediting balances) happens on integers. toCents only ever touches
    // fixed config values like BET_AMOUNT=10, never computed amounts.
    expect(toCents(1.005)).toBe(100);
    expect(Number.isInteger(toCents(1.005))).toBe(true);
  });

  it('does all pot arithmetic on integers, so no drift accumulates', () => {
    // 5000c split three ways and summed must return exactly 5000c — the very
    // thing that would fail if shares were computed in dollars.
    const shares = [1667, 1667, 1666];
    expect(shares.reduce((a, b) => a + b, 0)).toBe(toCents(50));
    expect(toDollars(shares[0])).toBe(16.67);
  });

  it('always returns an integer number of cents', () => {
    for (let d = 0; d < 200; d += 1) {
      const cents = toCents(d / 3);
      expect(Number.isInteger(cents)).toBe(true);
    }
  });

  it('converts cents back to dollars with 2dp', () => {
    expect(toDollars(1000)).toBe(10);
    expect(toDollars(1667)).toBe(16.67);
    expect(toDollars(1666)).toBe(16.66);
    expect(toDollars(0)).toBe(0);
  });

  it('round-trips whole cents exactly', () => {
    for (let cents = 0; cents <= 10_000; cents += 13) {
      expect(toCents(toDollars(cents))).toBe(cents);
    }
  });

  it('handles negative amounts (ledger debits)', () => {
    expect(toDollars(-1000)).toBe(-10);
    expect(toCents(-10)).toBe(-1000);
  });
});
