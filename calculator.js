/**
 * Pure portfolio allocation calculator shared by the page and the test suite.
 * No DOM or storage access here.
 */
(function (root) {
  const ASSETS = [
    { id: "sp500", name: "标普500 ETF", target: 40, group: "权益类资产", categoryTarget: 85, split: { onExchange: "场内", offExchange: "场外" } },
    { id: "nasdaq100", name: "纳斯达克100 ETF", target: 15, group: "权益类资产", categoryTarget: 85, split: { onExchange: "场内", offExchange: "场外" } },
    { id: "free-cash-flow", name: "中证自由现金流 ETF（南方基金）", target: 10, group: "权益类资产", categoryTarget: 85 },
    { id: "dax", name: "德国 DAX ETF", target: 10, group: "权益类资产", categoryTarget: 85 },
    { id: "hang-seng-dividend", name: "恒生红利 ETF", target: 10, group: "权益类资产", categoryTarget: 85 },
    { id: "gold", name: "黄金 ETF", target: 10, group: "避险资产", categoryTarget: 10 },
    { id: "cash", name: "货币基金 / 现金理财", target: 5, group: "流动性备付金", categoryTarget: 5 },
  ];

  function getSplitInputId(assetId, market) {
    return `${assetId}-${market}`;
  }

  function getAssetAmount(asset, amounts) {
    if (!asset.split) return toAmount(amounts[asset.id]);
    return toAmount(amounts[getSplitInputId(asset.id, "onExchange")])
      + toAmount(amounts[getSplitInputId(asset.id, "offExchange")]);
  }

  /** Coerce raw input text to a non-negative finite number; invalid or negative values become 0. */
  function toAmount(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  /**
   * @param {Array} assets
   * @param {Record<string, number>} amounts keyed by input id (or asset id)
   * @param {{mode?: "total"|"baseline"|"contribution", baselineAssetId?: string, excludedAssets?: string[], contribution?: number}} settings
   */
  function computeAllocation(assets, amounts, settings = {}) {
    const mode = settings.mode === "baseline" || settings.mode === "contribution" ? settings.mode : "total";
    // Baseline mode has no exclusion controls, so stored exclusions must not leak into it.
    const excludedSet = new Set(mode !== "baseline" && Array.isArray(settings?.excludedAssets) ? settings.excludedAssets : []);
    const contribution = toAmount(settings.contribution);

    const enteredTotal = assets.reduce((sum, asset) => sum + getAssetAmount(asset, amounts), 0);
    const baseline = assets.find((asset) => asset.id === settings.baselineAssetId);
    const baselineAmount = baseline ? getAssetAmount(baseline, amounts) : 0;
    let total;
    if (mode === "baseline") {
      total = baselineAmount > 0 ? baselineAmount / (baseline.target / 100) : 0;
    } else if (mode === "contribution") {
      total = enteredTotal + contribution;
    } else {
      total = enteredTotal;
    }

    const enteredCount = assets.filter((asset) => getAssetAmount(asset, amounts) > 0).length;
    const includedAssets = assets.filter((asset) => !excludedSet.has(asset.id));
    const includedTargetTotal = includedAssets.reduce((sum, asset) => sum + asset.target, 0);
    const excludedCurrentTotal = assets.reduce(
      (sum, asset) => sum + (excludedSet.has(asset.id) ? getAssetAmount(asset, amounts) : 0),
      0,
    );
    const rebalanceTotal = Math.max(total - excludedCurrentTotal, 0);

    // New money is spread across underweight assets in proportion to their shortfall at the
    // post-contribution total. Overweight assets receive nothing (no sells).
    const contributionPlan = new Map();
    if (mode === "contribution") {
      const gaps = includedAssets.map((asset) => {
        const current = getAssetAmount(asset, amounts);
        const targetAmount = includedTargetTotal > 0
          ? rebalanceTotal * asset.target / includedTargetTotal
          : 0;
        return { id: asset.id, gap: Math.max(targetAmount - current, 0) };
      });
      const gapTotal = gaps.reduce((sum, gap) => sum + gap.gap, 0);
      for (const gap of gaps) {
        contributionPlan.set(gap.id, gapTotal > 0 ? contribution * gap.gap / gapTotal : 0);
      }
    }

    let absoluteDifference = 0;
    const results = assets.map((asset) => {
      const current = getAssetAmount(asset, amounts);
      const isExcluded = excludedSet.has(asset.id);
      let actualRatio = total > 0 ? current / total * 100 : null;
      let targetRatio = null;
      let ratioDifference = null;
      let adjustment = null;
      let finalAmount = current;

      if (isExcluded) {
        // Excluded assets keep their actual ratio only; they do not rebalance.
      } else if (mode === "baseline") {
        ratioDifference = actualRatio === null ? null : asset.target - actualRatio;
        adjustment = total > 0 ? total * asset.target / 100 - current : null;
      } else if (mode === "contribution") {
        if (total > 0) {
          const targetAmount = includedTargetTotal > 0
            ? rebalanceTotal * asset.target / includedTargetTotal
            : 0;
          const buy = contributionPlan.get(asset.id) || 0;
          finalAmount = current + buy;
          actualRatio = finalAmount / total * 100;
          targetRatio = targetAmount / total * 100;
          ratioDifference = targetRatio - actualRatio;
          adjustment = buy;
        }
      } else if (includedTargetTotal > 0 && rebalanceTotal > 0) {
        const targetAmount = rebalanceTotal * asset.target / includedTargetTotal;
        targetRatio = targetAmount / total * 100;
        ratioDifference = actualRatio === null ? null : targetRatio - actualRatio;
        adjustment = total > 0 ? targetAmount - current : null;
      } else {
        ratioDifference = actualRatio === null ? null : asset.target - actualRatio;
        adjustment = total > 0 ? total * asset.target / 100 - current : null;
      }

      if (ratioDifference !== null) absoluteDifference += Math.abs(ratioDifference);

      return {
        id: asset.id,
        current,
        finalAmount,
        actualRatio,
        targetRatio,
        ratioDifference,
        adjustment,
        excluded: isExcluded,
      };
    });

    return {
      mode,
      total,
      enteredTotal,
      enteredCount,
      contribution,
      baselineAmount,
      deviation: total > 0 ? absoluteDifference / 2 : null,
      assets: results,
    };
  }

  const api = { ASSETS, getSplitInputId, getAssetAmount, toAmount, computeAllocation };
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.PortfolioCalculator = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
