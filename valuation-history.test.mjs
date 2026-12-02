import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createAssetStore } from "./assets.js";
import { migrateDatabase } from "./database.js";
import { createPriceStore } from "./prices.js";
import { createValuationHistory } from "./valuation-history.js";

const db = new DatabaseSync(":memory:");
migrateDatabase(db);
const assetId = createAssetStore(db).ensure("PKO");
const buy = { id: "buy", createdAt: 1, date: "2026-03-28", ticker: "PKO", type: "BUY", quantity: 2, price: 100, fee: 2 };
db.prepare(`INSERT INTO transactions (id, created_at, date, asset_id, type, quantity, price, fee)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(buy.id, buy.createdAt, buy.date, assetId, buy.type, buy.quantity, buy.price, buy.fee);
const pureCash = [{ id: 1, date: "2026-03-28", createdAt: 0, type: "DEPOSIT", amount: 500 }];
const prices = createPriceStore(db);
function quote(price, date) {
  prices.record({ assetId, price, sourceId: "manual", priceType: "manual",
    currency: "PLN", quotedAt: Date.parse(date), dedupKey: date });
}
const start = Date.parse("2026-03-30T12:00:00Z");
const future = { ...buy, id: "future", date: "2026-03-31", quantity: 1, fee: 0 };
const ledger = { transactions: [buy, future], cashOperations: pureCash, cashBalance: 198, costMethod: "FIFO" };
const store = createValuationHistory(db, prices, () => ledger);

// This quote falls on March 29 in Warsaw, after the first day's trade-price estimate.
quote(120, "2026-03-28T23:30:00Z");
assert.equal(store.history(start)[0].portfolioValue, 498);
assert.equal(store.history(start)[1].portfolioValue, 538);
store.capture(start);
quote(130, "2026-03-30T12:00:30Z");
createValuationHistory(db, prices, () => ledger).capture(start + 59_999);
store.capture(start + 60_000);
const chart = store.history(start + 60_000);
assert.deepEqual(chart.map(point => point.approximate), [true, true, false, false]);
assert.deepEqual(chart.slice(-2).map(point => point.portfolioValue), [538, 558]);
assert.equal(chart.at(-1).unrealized, 58);
assert.ok(Math.abs(chart.at(-1).returnRate - 0.116) < 1e-10);
const stored = JSON.parse(db.prepare("SELECT valuation FROM portfolio_valuations ORDER BY captured_at LIMIT 1").get().valuation);
assert.equal(stored.positions[0].marketValue, 240);
assert.equal(stored.positions[0].quantity, 2);
assert.equal(stored.cashBalance, 298);

// Missing quotes preserve the position and known accounting figures without an artificial loss.
const missing = createValuationHistory(db, { getQuotes: () => ({}) }, () => ledger);
missing.capture(start + 120_000);
const last = missing.history(start + 120_000).at(-1);
assert.equal(last.portfolioValue, null);
assert.equal(last.unrealized, null);
assert.equal(last.returnRate, null);
assert.equal(last.cost, 202);
assert.equal(last.totalDeposits, 500);
db.close();
console.log("Testy historii wycen: przybliżenia, strefa Warszawy, trwałość, limit minuty i braki kursów OK");
