import assert from "node:assert/strict";
import { mean, median, sd, cv, linreg, corr, histogram, quantile } from "../src/lib/salesStats.js";
assert.equal(mean([1, 2, 3]), 2); assert.equal(median([3, 1, 2, 10]), 2.5);
assert.ok(Math.abs(sd([2, 4, 4, 4, 5, 5, 7, 9]) - 2.138) < 0.01);
assert.ok(Math.abs(cv([10, 10, 10])) < 1e-9);
const r = linreg([1, 3, 5, 7]); assert.equal(r.b, 2); assert.equal(r.a, 1); assert.ok(r.r2 > 0.999);
assert.ok(corr([1, 2, 3, 4], [2, 4, 6, 8]) > 0.999); assert.ok(corr([1, 2, 3, 4], [8, 6, 4, 2]) < -0.999);
assert.equal(sum(histogram([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5).map((b) => b.n)), 10);
assert.equal(quantile([1, 2, 3, 4, 5], 0.5), 3);
function sum(a) { return a.reduce((x, v) => x + v, 0); }
console.log("OK sales stats");
