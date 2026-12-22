import { describe, expect, it } from "vitest";
import { parseDecimalInput, parseDosageInput } from "./decimal-input";

describe("parseDecimalInput", () => {
  it.each([
    ["2,5", 2.5],
    ["2.5", 2.5],
    ["0,5", 0.5],
    [",5", 0.5],
    [".5", 0.5],
    ["250", 250],
    ["1000", 1000],
    ["0", 0],
    ["0,125", 0.125],
    ["12,25", 12.25],
    ["1,875", 1.875],
    ["1.875", 1.875],
    [" 2,5 ", 2.5],
  ])("reads %j as %s", (text, expected) => {
    expect(parseDecimalInput(text)).toBe(expected);
  });

  it.each(["", "  "])("treats %j as nothing entered", (text) => {
    expect(parseDecimalInput(text)).toBeUndefined();
  });

  it.each([
    "2,", "2.", ",", "2.5.1", "2,5,1", "1.000,5", "1,000", "1.000", "12,500", "abc", "2a", "2 ml", "1 000",
    "-1", "+1", "1e3", "Infinity", "9".repeat(400),
  ])("does not guess at %j", (text) => {
    expect(parseDecimalInput(text)).toBeNull();
  });

  it("accepts round three decimals for measurements", () => {
    expect(parseDecimalInput("3,250", { threeDecimals: "accept" })).toBe(3.25);
    expect(parseDecimalInput("3,250,1", { threeDecimals: "accept" })).toBeNull();
  });

  it.each([
    ["ml", 1.875],
    ["tsp", 1.875],
    ["mg", null],
    ["drops", null],
  ] as const)("reads a dose of 1,875 %s as %s", (unit, expected) => {
    expect(parseDosageInput("1,875", unit)).toBe(expected);
    expect(parseDosageInput("1,000", unit)).toBeNull();
    expect(parseDosageInput("2,5", unit)).toBe(2.5);
  });
});
