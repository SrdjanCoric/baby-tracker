import { describe, expect, it } from "vitest";
import { applyEntryEdit, editedField } from "./entry-edit";

describe("editedField", () => {
  it("leaves out an untouched field, whatever kind of empty it holds", () => {
    expect(editedField("note", "note")).toBeUndefined();
    expect(editedField(undefined, "")).toBeUndefined();
    expect(editedField(null, "")).toBeUndefined();
    expect(editedField("", undefined)).toBeUndefined();
  });

  it("sends an emptied field as null and a changed one as its value", () => {
    expect(editedField("note", "")).toBeNull();
    expect(editedField<string>("green", undefined)).toBeNull();
    expect(editedField(120, 90)).toBe(90);
  });
});

describe("applyEntryEdit", () => {
  it("keeps undefined fields and empties null ones", () => {
    const entry = { id: "1", notes: "note", amountMl: 120 };
    expect(applyEntryEdit(entry, { notes: null, amountMl: undefined })).toEqual({
      id: "1", notes: undefined, amountMl: 120,
    });
  });
});
