import { fireEvent, render, screen } from "@testing-library/react-native";
import { NewYearModal } from "./NewYearModal";

jest.mock("@/contexts/theme-context", () => ({ useTheme: () => ({ isDark: false }) }));

describe("NewYearModal", () => {
  it("shows the given year, the message and the signature", () => {
    render(<NewYearModal visible year={2028} onClose={jest.fn()} />);
    expect(screen.getByText("2028")).toBeTruthy();
    expect(screen.getByText("newYear.title")).toBeTruthy();
    expect(screen.getByText("newYear.message")).toBeTruthy();
    expect(screen.getByText("Srdjan")).toBeTruthy();
    expect(screen.getByText("newYear.role")).toBeTruthy();
  });

  it("closes from the close button and from outside the card", () => {
    const onClose = jest.fn();
    render(<NewYearModal visible year={2027} onClose={onClose} />);
    fireEvent.press(screen.getByTestId("new-year-close"));
    fireEvent.press(screen.getByTestId("new-year-backdrop", { includeHiddenElements: true }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("renders nothing when hidden", () => {
    render(<NewYearModal visible={false} year={2027} onClose={jest.fn()} />);
    expect(screen.queryByTestId("new-year-card")).toBeNull();
  });
});
