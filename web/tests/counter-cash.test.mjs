import test from "node:test";
import assert from "node:assert/strict";
import { cashChange, cashInCents } from "../lib/counter-cash.ts";

test("counter calculates exact peso change using centavos", () => {
  assert.equal(cashChange(cashInCents("20"), 1825), 175);
  assert.equal(cashChange(cashInCents("18.25"), 1825), 0);
  assert.equal(cashInCents("18.5"), 1850);
});

test("counter rejects invalid or insufficient tender", () => {
  for (const value of ["", "1.111", "-1", "1e2", "1,20", "0.0.0"]) assert.equal(cashInCents(value), null);
  for (const value of [null, undefined, 1824, 1825.5, Infinity, "1825"]) assert.equal(cashChange(value, 1825), null);
});
