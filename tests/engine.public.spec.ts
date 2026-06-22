/**
 * PUBLIC sanity tests — run with `npm test`.
 *
 * These cover the #26144 calibration anchor only. Passing them means your engine
 * reproduces the one published quote. It does NOT mean you are done: the grader
 * runs a larger HIDDEN suite with cases that exercise color cost, scrap placement,
 * setup/purge amortization, markup-vs-margin, unit conversion, tier boundaries,
 * precision, tooling, confidence, and input validation.
 *
 * Read SPEC.md. Add your OWN tests below — we grade your tests too.
 */
import { describe, expect, it } from "vitest";
import {
  costStack,
  confidenceScore,
  priceLadder,
  resolveMarkupTier,
  sellPrice,
  shotWeight,
  toolingEstimate,
  validateQuoteInput,
  weightFromVolume,
} from "../src/engine/engine";
import { ANCHOR_26144, SEED_MARKUP_TIERS } from "../src/engine/seed";
import type { CostInputs } from "../src/engine/types";

const near = (a: number, b: number, dp = 5) =>
  expect(Number(a.toFixed(dp))).toBe(Number(b.toFixed(dp)));

describe("engine basics", () => {
  it("converts volume in inches, mm, and cm", () => {
    near(weightFromVolume(0.0873, "inch", 1.4), 2.00283);
    near(weightFromVolume(1000, "mm", 1.4), 1.4);
    near(weightFromVolume(2, "cm", 1.4), 2.8);
  });

  it("applies scrap before markup", () => {
    near(sellPrice(0.32429, 3, 17), 0.39080);
  });

  it("matches the colorant and scrap example", () => {
    const inputs: CostInputs = {
      cav: 4,
      part_g: 12,
      runner_g: 8,
      resin_lb: 1.8,
      color_lb: 3,
      color_pct: 2,
      purge_lbs: 10,
      machine_rate: 120,
      cycle_s: 22,
      setup_hours: 4,
      setup_rate: 100,
      insert_price: 0,
      insert_freight: 0,
      inserts_per_part: 0,
      secondary_rate: 0,
      secondary_pph: 0,
      outside_cost: 0,
      outside_freight: 0,
      outside_min_qty: 0,
      scrap_pct: 3,
    };

    const stack = costStack(inputs, 5000);
    near(stack.material, 0.05736);
    near(stack.total, 0.32429);
    near(sellPrice(stack.total, inputs.scrap_pct, 17), 0.39080);
  });

  it("matches the insert, secondary, and outside freight example", () => {
    const inputs: CostInputs = {
      cav: 1,
      part_g: 40,
      runner_g: 10,
      resin_lb: 3.2,
      color_lb: 0,
      color_pct: 0,
      purge_lbs: 15,
      machine_rate: 95,
      cycle_s: 48,
      setup_hours: 3,
      setup_rate: 100,
      insert_price: 0.12,
      insert_freight: 200,
      inserts_per_part: 2,
      secondary_rate: 45,
      secondary_pph: 120,
      outside_cost: 0.3,
      outside_freight: 150,
      outside_min_qty: 2000,
      scrap_pct: 0,
    };

    const stack = costStack(inputs, 2000);
    near(stack.material, 0.35242);
    near(stack.purge, 0.024);
    near(stack.molding, 1.26667);
    near(stack.setup, 0.15);
    near(stack.insert, 0.17);
    near(stack.secondary, 0.375);
    near(stack.outside, 0.375);
    near(stack.total, 2.71309);
  });

  it("amortizes tooling only when tooling is not separate", () => {
    const separate = priceLadder(ANCHOR_26144, [10000], SEED_MARKUP_TIERS, 12750, true)[0];
    const folded = priceLadder(ANCHOR_26144, [10000], SEED_MARKUP_TIERS, 12750, false)[0];

    near(separate.unit_price, sellPrice(separate.unit_cost, 0, 16.5));
    near(folded.unit_price, sellPrice(folded.unit_cost, 0, 16.5) + 1.275);
  });
});

describe("tiers, tooling, confidence, validation", () => {
  it("resolves inclusive markup tiers", () => {
    expect(resolveMarkupTier(1000, SEED_MARKUP_TIERS)).toBe(24);
    expect(resolveMarkupTier(1001, SEED_MARKUP_TIERS)).toBe(20);
    expect(resolveMarkupTier(5000, SEED_MARKUP_TIERS)).toBe(17);
    expect(resolveMarkupTier(5001, SEED_MARKUP_TIERS)).toBe(16.5);
  });

  it("computes tooling estimates from the class base", () => {
    const result = toolingEstimate({
      tooling_class: "103",
      cavities: 2,
      size_factor: 1,
      complexity_factor: 1,
      finish_material_factor: 1,
      runner_adder: 0,
    });

    expect(result.point).toBe(20250);
    expect(result.low).toBe(17212.5);
    expect(result.high).toBe(23287.5);
  });

  it("scores confidence deterministically", () => {
    expect(
      confidenceScore({
        material_matched: true,
        weight_from_cad: true,
        tonnage_within_capacity: true,
        cavitation_confirmed: true,
        cycle_from_cad: true,
        tooling_from_quote: false,
        qty_present_sane: true,
        tolerances_readable: true,
      }),
    ).toEqual({ score: 85, band: "green" });
  });

  it("validates in the required order", () => {
    const base = { ...ANCHOR_26144 };

    expect(() => validateQuoteInput({ ...base, cav: 0 }, [1000])).toThrowError(
      /^CAV_INVALID:/,
    );
    expect(() => validateQuoteInput({ ...base, part_g: 0 }, [1000])).toThrowError(
      /^PART_WEIGHT_INVALID:/,
    );
    expect(() => validateQuoteInput({ ...base, cycle_s: 0 }, [1000])).toThrowError(
      /^CYCLE_INVALID:/,
    );
    expect(() => validateQuoteInput(base, [])).toThrowError(/^QTY_INVALID:/);
    expect(() => validateQuoteInput({ ...base, runner_g: -1 }, [1000])).toThrowError(
      /^RUNNER_INVALID:/,
    );
    expect(() => validateQuoteInput({ ...base, scrap_pct: -1 }, [1000])).toThrowError(
      /^SCRAP_INVALID:/,
    );
  });
});
