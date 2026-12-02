import { PRICE_SCALE } from "./database.js";
import { calculateOperationHistory, calculatePortfolio, calculateTotalReturn } from "./portfolio.js";

const dayMs = 86_400_000;
const warsawDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw", dateStyle: "short" });

function valuePortfolio(transactions, quotes, cashBalance, cashOperations, costMethod) {
  const positions = calculatePortfolio(transactions, quotes, costMethod).map(position => {
    if (position.quantity <= 1e-9 || Object.hasOwn(quotes, position.ticker)) return position;
    return { ...position, quote: null, marketValue: null, unrealized: null };
  });
  const totals = positions.reduce((sum, position) => ({
    marketValue: sum.marketValue + (position.marketValue ?? 0),
    cost: sum.cost + position.cost,
    realized: sum.realized + position.realized,
    complete: sum.complete && position.marketValue !== null,
  }), { marketValue: 0, cost: 0, realized: 0, complete: true });
  const { totalDeposits, returnRate } = calculateTotalReturn(totals.marketValue, cashBalance, cashOperations);
  return {
    cashBalance, totalDeposits, cost: totals.cost, realized: totals.realized,
    portfolioValue: totals.complete ? totals.marketValue + cashBalance : null,
    unrealized: totals.complete ? totals.marketValue - totals.cost : null,
    returnRate: totals.complete ? returnRate : null,
    positions,
  };
}

export function createValuationHistory(db, prices, readLedger) {
  db.exec(`CREATE TABLE IF NOT EXISTS portfolio_valuations (
    captured_at INTEGER PRIMARY KEY,
    valuation TEXT NOT NULL CHECK(json_valid(valuation))
  )`);
  const latest = db.prepare("SELECT MAX(captured_at) AS time FROM portfolio_valuations");
  const insert = db.prepare(`INSERT INTO portfolio_valuations VALUES (?, ?)
    ON CONFLICT(captured_at) DO NOTHING`);
  const first = db.prepare("SELECT MIN(captured_at) AS time FROM portfolio_valuations");
  // Keep the full resolution in SQLite and bound the number of points sent to the browser.
  const chartRows = db.prepare(`SELECT captured_at, valuation FROM portfolio_valuations
    WHERE captured_at IN (
      SELECT MAX(captured_at) FROM portfolio_valuations
      GROUP BY CASE
        WHEN captured_at >= ? THEN captured_at
        WHEN captured_at >= ? THEN captured_at / 3600000 * 3600000
        ELSE captured_at / 86400000 * 86400000
      END
    ) ORDER BY captured_at`);
  const datedQuotes = db.prepare(`SELECT a.ticker, o.price_units, o.quoted_at
    FROM price_observations o JOIN assets a ON a.id = o.asset_id
    WHERE o.quoted_at < ? AND o.currency = a.currency
      AND a.id IN (SELECT asset_id FROM transactions)
    ORDER BY o.quoted_at, o.received_at, o.id`);

  function capture(time = Date.now()) {
    if (time - (latest.get().time ?? -Infinity) < 60_000) return;
    db.exec("BEGIN IMMEDIATE");
    try {
      if (time - (latest.get().time ?? -Infinity) >= 60_000) {
        const { transactions, cashOperations, cashBalance, costMethod } = readLedger();
        const today = warsawDate.format(time);
        const trades = transactions.filter(item => item.date <= today);
        const cash = cashOperations.filter(item => item.date <= today);
        if (trades.length || cash.length || cashBalance || latest.get().time !== null) {
          const operations = calculateOperationHistory(transactions, cashOperations, cashBalance);
          const futureCents = operations.filter(item => item.date > today).reduce((sum, item) => sum + item.cashChangeCents, 0);
          const balance = (Math.round(cashBalance * 100) - futureCents) / 100;
          const valuation = valuePortfolio(trades, prices.getQuotes(), balance, cash, costMethod);
          insert.run(time, JSON.stringify(valuation));
        }
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function history(now = Date.now()) {
    const firstCapture = first.get().time;
    const { transactions, cashOperations, cashBalance, costMethod } = readLedger();
    const operations = calculateOperationHistory(transactions, cashOperations, cashBalance).reverse();
    const today = warsawDate.format(now);
    const cutoff = firstCapture === null ? today : warsawDate.format(firstCapture);
    const points = [];
    let balance = Math.round(cashBalance * 100) - operations.reduce((sum, item) => sum + item.cashChangeCents, 0);
    const start = operations.find(item => Number.isFinite(Date.parse(item.date)))?.date ?? (balance ? today : null);
    if (start && (start < cutoff || (firstCapture === null && start === cutoff))) {
      const trades = [], cash = [];
      const lastTrade = new Map(), marketQuotes = new Map();
      const quoteRows = datedQuotes.iterate(firstCapture ?? now + 1);
      let operationIndex = 0;
      let quote = quoteRows.next();
      try {
        for (let day = Date.parse(start); ; day += dayMs) {
          const date = new Date(day).toISOString().slice(0, 10);
          if (date > cutoff || (date === cutoff && firstCapture !== null)) break;
          while (operationIndex < operations.length && operations[operationIndex].date <= date) {
            const item = operations[operationIndex++];
            balance += item.cashChangeCents;
            if (item.isStock) {
              trades.push(item);
              lastTrade.set(item.ticker, item.price);
            } else cash.push(item);
          }
          while (!quote.done && warsawDate.format(quote.value.quoted_at) <= date) {
            marketQuotes.set(quote.value.ticker, quote.value.price_units / PRICE_SCALE);
            quote = quoteRows.next();
          }
          const quotes = Object.fromEntries([...lastTrade, ...marketQuotes]);
          const { positions, ...valuation } = valuePortfolio(trades, quotes, balance / 100, cash, costMethod);
          points.push({ time: date === today ? now : day, approximate: true, ...valuation });
        }
      } finally {
        quoteRows.return();
      }
    }
    for (const row of chartRows.all(now - 2 * dayMs, now - 30 * dayMs)) {
      const { positions, ...valuation } = JSON.parse(row.valuation);
      points.push({ time: row.captured_at, approximate: false, ...valuation });
    }
    return points;
  }

  return { capture, history };
}
