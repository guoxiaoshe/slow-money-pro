const test = require("node:test");
const assert = require("node:assert/strict");
const { ASSETS, getSplitInputId, getAssetAmount, toAmount, computeAllocation } = require("../calculator.js");

const balanced = {
  [getSplitInputId("sp500", "onExchange")]: 4000,
  [getSplitInputId("nasdaq100", "onExchange")]: 1500,
  "free-cash-flow": 1000,
  dax: 1000,
  "hang-seng-dividend": 1000,
  gold: 1000,
  cash: 500,
};

function byId(result) {
  return Object.fromEntries(result.assets.map((asset) => [asset.id, asset]));
}

function approx(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}: expected ${expected}, got ${actual}`);
}

test("asset targets add up to 100 and every group target matches its members", () => {
  assert.equal(ASSETS.reduce((sum, asset) => sum + asset.target, 0), 100);
  for (const asset of ASSETS) {
    const members = ASSETS.filter((item) => item.group === asset.group);
    assert.equal(members.reduce((sum, item) => sum + item.target, 0), asset.categoryTarget);
  }
});

test("toAmount coerces values: digits in text work, invalid and negative values become zero", () => {
  assert.equal(toAmount("12.5"), 12.5);
  assert.equal(toAmount(7), 7);
  assert.equal(toAmount(""), 0);
  assert.equal(toAmount("abc"), 0);
  assert.equal(toAmount(NaN), 0);
  assert.equal(toAmount(Infinity), 0);
  assert.equal(toAmount(-5), 0);
  assert.equal(toAmount(0), 0);
});

test("split asset sums on-exchange and off-exchange amounts", () => {
  const sp500 = ASSETS.find((asset) => asset.id === "sp500");
  assert.equal(getAssetAmount(sp500, { sp500: 999 }), 0);
  assert.equal(getAssetAmount(sp500, { "sp500-onExchange": 3000, "sp500-offExchange": 1000 }), 4000);
  assert.equal(getAssetAmount(sp500, { "sp500-onExchange": "3000", "sp500-offExchange": 1000 }), 4000);
  assert.equal(getAssetAmount(sp500, { "sp500-onExchange": 3000, "sp500-offExchange": -10 }), 3000);
  assert.equal(getAssetAmount(sp500, {}), 0);
});

test("total mode: perfectly balanced portfolio has zero deviation and no adjustment", () => {
  const result = computeAllocation(ASSETS, balanced, { mode: "total" });
  assert.equal(result.total, 10000);
  assert.equal(result.enteredCount, 7);
  approx(result.deviation, 0, "deviation");
  for (const asset of result.assets) {
    approx(asset.adjustment, 0, `${asset.id} adjustment`);
    approx(asset.ratioDifference, 0, `${asset.id} ratio difference`);
  }
});

test("total mode: buys underweight and sells overweight, adjustments sum to zero", () => {
  const amounts = { ...balanced, [getSplitInputId("sp500", "onExchange")]: 5000, gold: 500, cash: "" };
  const result = computeAllocation(ASSETS, amounts, { mode: "total" });
  const assets = byId(result);
  assert.equal(result.total, 10000);
  approx(assets.sp500.adjustment, -1000, "sp500 sell");
  approx(assets.sp500.ratioDifference, -10, "sp500 ratio difference");
  approx(assets.nasdaq100.adjustment, 0, "nasdaq100 unchanged");
  approx(assets.gold.adjustment, 500, "gold buy");
  approx(assets.gold.ratioDifference, 5, "gold ratio difference");
  approx(assets.cash.adjustment, 500, "cash buy");
  approx(assets.cash.ratioDifference, 5, "cash ratio difference");
  approx(result.deviation, 10, "deviation is half the absolute difference sum");
  const sum = result.assets.reduce((total, asset) => total + asset.adjustment, 0);
  approx(sum, 0, "sum of adjustments");
});

test("total mode: excluded assets are not rebalanced and drop out of deviation", () => {
  const amounts = { ...balanced, gold: 2000 };
  const result = computeAllocation(ASSETS, amounts, { mode: "total", excludedAssets: ["gold"] });
  const assets = byId(result);
  assert.equal(result.total, 11000);
  assert.equal(assets.gold.adjustment, null);
  assert.equal(assets.gold.excluded, true);
  approx(assets.gold.actualRatio, 2000 / 11000 * 100, "gold actual ratio");
  // The remaining 9000 is spread across the 90% of targets that is included.
  approx(assets.sp500.adjustment, 9000 * 40 / 90 - 4000, "sp500 adjustment");
  approx(assets.nasdaq100.adjustment, 9000 * 15 / 90 - 1500, "nasdaq adjustment");
  approx(assets.cash.adjustment, 9000 * 5 / 90 - 500, "cash adjustment");
  const included = result.assets.filter((asset) => !asset.excluded);
  approx(included.reduce((total, asset) => total + asset.adjustment, 0), 0, "included adjustments sum to zero");
});

test("baseline mode: total is derived from the baseline asset amount", () => {
  const result = computeAllocation(ASSETS, balanced, {
    mode: "baseline",
    baselineAssetId: "gold",
    excludedAssets: ["gold"],
  });
  const assets = byId(result);
  assert.equal(result.total, 10000);
  approx(assets.sp500.adjustment, 0, "sp500 adjustment");
  approx(assets.gold.adjustment, 0, "baseline asset is not excluded in baseline mode");
  assert.equal(assets.gold.excluded, false);
});

test("baseline mode: a larger baseline scales every target", () => {
  const amounts = { ...balanced, gold: 2000 };
  const result = computeAllocation(ASSETS, amounts, { mode: "baseline", baselineAssetId: "gold" });
  const assets = byId(result);
  assert.equal(result.total, 20000);
  approx(assets.sp500.adjustment, 20000 * 0.4 - 4000, "sp500 buy");
  approx(assets.gold.adjustment, 0, "gold already at target");
  approx(assets.cash.adjustment, 500, "cash buy");
});

test("baseline mode: unknown baseline or zero baseline amount yields empty result", () => {
  const unknown = computeAllocation(ASSETS, balanced, { mode: "baseline", baselineAssetId: "nope" });
  assert.equal(unknown.total, 0);
  assert.equal(unknown.assets[0].adjustment, null);
  const zero = computeAllocation(ASSETS, { ...balanced, gold: 0 }, { mode: "baseline", baselineAssetId: "gold" });
  assert.equal(zero.total, 0);
  assert.equal(zero.assets[0].adjustment, null);
  assert.equal(zero.deviation, null);
});

test("contribution mode: empty portfolio puts all new money at target weights", () => {
  const result = computeAllocation(ASSETS, {}, { mode: "contribution", contribution: 10000 });
  assert.equal(result.total, 10000);
  for (const asset of result.assets) {
    const definition = ASSETS.find((item) => item.id === asset.id);
    approx(asset.adjustment, 10000 * definition.target / 100, `${asset.id} buy`);
    approx(asset.finalAmount, 10000 * definition.target / 100, `${asset.id} final`);
    approx(asset.ratioDifference, 0, `${asset.id} ratio difference`);
  }
  approx(result.deviation, 0, "deviation");
});

test("contribution mode: overweight assets get nothing, underweight assets share the money", () => {
  const result = computeAllocation(ASSETS, { "sp500-onExchange": 5000 }, { mode: "contribution", contribution: 5000 });
  const assets = byId(result);
  assert.equal(result.total, 10000);
  approx(assets.sp500.adjustment, 0, "sp500 gets nothing");
  approx(assets.sp500.finalAmount, 5000, "sp500 unchanged");
  approx(assets.sp500.ratioDifference, -10, "sp500 still overweight");
  // Underweight gaps at the new total: 1500 + 1000 + 1000 + 1000 + 1000 + 500 = 6000.
  approx(assets.nasdaq100.adjustment, 5000 * 1500 / 6000, "nasdaq buy");
  approx(assets["free-cash-flow"].adjustment, 5000 * 1000 / 6000, "free cash flow buy");
  approx(assets.dax.adjustment, 5000 * 1000 / 6000, "dax buy");
  approx(assets["hang-seng-dividend"].adjustment, 5000 * 1000 / 6000, "hang seng buy");
  approx(assets.gold.adjustment, 5000 * 1000 / 6000, "gold buy");
  approx(assets.cash.adjustment, 5000 * 500 / 6000, "cash buy");
  const sum = result.assets.reduce((total, asset) => total + asset.adjustment, 0);
  approx(sum, 5000, "every yuan of new money is allocated");
  const finalTotal = result.assets.reduce((total, asset) => total + asset.finalAmount, 0);
  approx(finalTotal, 10000, "final holdings equal the new total");
  const finalDeviation = result.assets.reduce((total, asset) => total + Math.abs(asset.ratioDifference), 0) / 2;
  approx(result.deviation, finalDeviation, "deviation measures the portfolio after buying");
});

test("contribution mode: buyers stay underweight and never sell", () => {
  const result = computeAllocation(ASSETS, { "sp500-onExchange": 5000 }, { mode: "contribution", contribution: 5000 });
  for (const asset of result.assets) {
    assert.ok(asset.adjustment >= 0, `${asset.id} never sells`);
    if (asset.id === "sp500") continue;
    assert.ok(asset.adjustment > 0, `${asset.id} receives money`);
    assert.ok(asset.ratioDifference > 0, `${asset.id} still underweight after buying`);
  }
});

test("contribution mode: excluded assets are skipped and the rest share the full contribution", () => {
  const result = computeAllocation(ASSETS, balanced, {
    mode: "contribution",
    contribution: 1000,
    excludedAssets: ["gold"],
  });
  const assets = byId(result);
  assert.equal(result.total, 11000);
  assert.equal(assets.gold.excluded, true);
  assert.equal(assets.gold.adjustment, null);
  approx(assets.gold.finalAmount, 1000, "gold unchanged");
  // Rebalance pool = 11000 - 1000 = 10000; included targets = 90; every included asset sits at
  // its target for that pool, so the whole 1000 fills the gaps exactly.
  approx(assets.sp500.adjustment, 10000 * 40 / 90 - 4000, "sp500 buy");
  approx(assets.nasdaq100.adjustment, 10000 * 15 / 90 - 1500, "nasdaq buy");
  approx(assets.cash.adjustment, 10000 * 5 / 90 - 500, "cash buy");
  const sum = result.assets.reduce((total, asset) => total + (asset.adjustment || 0), 0);
  approx(sum, 1000, "full contribution allocated");
  const finalTotal = result.assets.reduce((total, asset) => total + asset.finalAmount, 0);
  approx(finalTotal, 11000, "final holdings equal the new total");
});

test("contribution mode: zero or missing contribution changes nothing", () => {
  const given = computeAllocation(ASSETS, balanced, { mode: "contribution", contribution: 0 });
  assert.equal(given.total, 10000);
  for (const asset of given.assets) {
    approx(asset.finalAmount, asset.current, `${asset.id} final equals current`);
    approx(asset.adjustment, 0, `${asset.id} no buy`);
  }
  const missing = computeAllocation(ASSETS, balanced, { mode: "contribution" });
  approx(missing.total, 10000, "missing contribution treated as zero");
});

test("total mode: empty and invalid input produces no adjustments", () => {
  for (const amounts of [{}, { "sp500-onExchange": "", gold: "abc", cash: -100 }, { sp500: "  " }]) {
    const result = computeAllocation(ASSETS, amounts, { mode: "total" });
    assert.equal(result.total, 0);
    assert.equal(result.deviation, null);
    assert.equal(result.enteredCount, 0);
    for (const asset of result.assets) {
      assert.equal(asset.adjustment, null);
      assert.equal(asset.ratioDifference, null);
      assert.equal(asset.actualRatio, null);
    }
  }
});

test("unknown mode falls back to total mode", () => {
  const result = computeAllocation(ASSETS, balanced, { mode: "bogus" });
  assert.equal(result.mode, "total");
  assert.equal(result.total, 10000);
});

test("invalid settings shapes are tolerated", () => {
  const result = computeAllocation(ASSETS, balanced, { excludedAssets: "gold", contribution: "abc" });
  assert.equal(result.mode, "total");
  assert.equal(result.total, 10000);
  assert.ok(result.assets.every((asset) => asset.excluded === false));
});
