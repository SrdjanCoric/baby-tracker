import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import PumpingSettings from "./settings";
import FeedingSettings from "../feeding/settings";

jest.mock("@/contexts", () => ({ useUnits: () => ({ volumeUnit: "ml" }) }));

describe("pumping quick amounts", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
  });

  it("persists pumping edits independently of feeding and discards an unsaved edit on exit", async () => {
    const pumping = render(<PumpingSettings />);
    await waitFor(() => expect(pumping.getByRole("button", { name: "30 ml" })).toBeEnabled());
    fireEvent.press(pumping.getByRole("button", { name: "30 ml" }));
    fireEvent.changeText(pumping.getByTestId("amount-input"), "15");
    fireEvent.press(pumping.getByRole("button", { name: "common.save" }));
    expect(await pumping.findByRole("button", { name: "15 ml" })).toBeTruthy();
    fireEvent.press(pumping.getByRole("button", { name: "15 ml" }));
    fireEvent.changeText(pumping.getByTestId("amount-input"), "25");
    pumping.unmount();

    const feeding = render(<FeedingSettings />);
    await waitFor(() => expect(feeding.getByRole("button", { name: "30 ml" })).toBeEnabled());
    expect(feeding.queryByRole("button", { name: "15 ml" })).toBeNull();
    feeding.unmount();
    const reopened = render(<PumpingSettings />);
    expect(await reopened.findByRole("button", { name: "15 ml" })).toBeTruthy();
    expect(reopened.queryByRole("button", { name: "25 ml" })).toBeNull();
    expect(reopened.queryByTestId("amount-input")).toBeNull();
  });

  it("allows pumping amounts up to 1,000 ml", async () => {
    const pumping = render(<PumpingSettings />);
    await waitFor(() => expect(pumping.getByRole("button", { name: "30 ml" })).toBeEnabled());
    fireEvent.press(pumping.getByRole("button", { name: "30 ml" }));
    fireEvent.changeText(pumping.getByTestId("amount-input"), "1001");
    fireEvent.press(pumping.getByRole("button", { name: "common.save" }));
    expect(pumping.getByText("quickAmounts.invalidMl")).toBeTruthy();
    fireEvent.changeText(pumping.getByTestId("amount-input"), "600");
    fireEvent.press(pumping.getByRole("button", { name: "common.save" }));
    expect(await pumping.findByRole("button", { name: "600 ml" })).toBeTruthy();
    pumping.unmount();
    const reopened = render(<PumpingSettings />);
    expect(await reopened.findByRole("button", { name: "600 ml" })).toBeTruthy();
  });
});
