import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { Modal } from "react-native";

import { DisplayNamePrompt } from "./DisplayNamePrompt";

const mockUpdateDisplayName = jest.fn();

jest.mock("@/contexts", () => ({
  useTheme: () => ({ isDark: false }),
  useAuth: () => ({ updateDisplayName: mockUpdateDisplayName }),
}));

jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

describe("DisplayNamePrompt", () => {
  beforeEach(() => jest.clearAllMocks());

  it("renders nothing while hidden", () => {
    const view = render(<DisplayNamePrompt visible={false} onComplete={jest.fn()} />);
    expect(view.toJSON()).toBeNull();
  });

  it("draws inside the screen instead of opening a native modal", () => {
    const view = render(<DisplayNamePrompt visible onComplete={jest.fn()} />);
    expect(view.getByTestId("display-name-prompt")).toBeTruthy();
    expect(view.UNSAFE_queryByType(Modal)).toBeNull();
  });

  it("saves the trimmed name and continues", async () => {
    mockUpdateDisplayName.mockResolvedValue({ error: null });
    const onComplete = jest.fn();
    const view = render(<DisplayNamePrompt visible onComplete={onComplete} />);
    fireEvent.changeText(view.getByPlaceholderText("auth.displayNamePlaceholder"), "  Ana ");
    fireEvent.press(view.getByText("common.continue"));
    await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
    expect(mockUpdateDisplayName).toHaveBeenCalledWith("Ana");
  });
});
