import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Settings from "./settings";

jest.mock("@/contexts", () => ({ useUnits: () => ({ volumeUnit: "ml" }) }));

describe("feeding quick amounts", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it("edits only on save, validates the active unit, and resets only that list", async () => {
    const ui = render(<Settings />);
    const press = (name: string) => fireEvent.press(ui.getByRole("button", { name }));
    const field = () => ui.getByTestId("amount-input");
    const chip = (value: string) => ui.getByRole("button", { name: value });
    await waitFor(() => expect(chip("30 ml")).toBeEnabled());
    press("30 ml");
    for (const value of ["", "0", "501", "1.5", "1,000", "60"]) {
      fireEvent.changeText(field(), value);
      press("common.save");
      expect(
        ui.getByText(value === "60" ? "quickAmounts.duplicate" : "quickAmounts.invalidMl")
      ).toBeTruthy();
      expect(chip("30 ml")).toBeTruthy();
    }
    fireEvent.changeText(field(), "10");
    press("60 ml");
    expect(field().props.value).toBe("60");
    press("60 ml");
    expect(ui.queryByTestId("amount-input")).toBeNull();
    press("30 ml");
    fireEvent.changeText(field(), "10");
    press("common.save");
    await waitFor(() => expect(chip("10 ml")).toBeTruthy());
    press("oz");
    await waitFor(() => expect(chip("1 oz")).toBeEnabled());
    press("1 oz");
    for (const value of ["0", "1.25", "16.5"]) {
      fireEvent.changeText(field(), value);
      press("common.save");
      expect(ui.getByText("quickAmounts.invalidOz")).toBeTruthy();
    }
    fireEvent.changeText(field(), "1,5");
    press("common.save");
    await waitFor(() => expect(chip("1.5 oz")).toBeTruthy());
    press("1.5 oz");
    fireEvent.changeText(field(), "3.5");
    press("quickAmounts.reset");
    await waitFor(() => expect(chip("1 oz")).toBeTruthy());
    expect(ui.queryByTestId("amount-input")).toBeNull();
    ui.unmount();
    const reopened = render(<Settings />);
    expect(await reopened.findByRole("button", { name: "10 ml" })).toBeTruthy();
  });
});
