import { act, fireEvent } from "@testing-library/react-native";
import type { ReactTestInstance } from "react-test-renderer";

/** Presses one key at a time, each on top of what the field shows by then, like a real keyboard. */
export function typeKeys(field: () => ReactTestInstance, text: string): void {
  for (const key of text) {
    fireEvent.changeText(field(), `${field().props.value ?? ""}${key}`);
  }
}

/** Backspaces the field until it is empty, giving up when it refuses to empty. */
export function clearKeys(field: () => ReactTestInstance): void {
  for (let presses = 0; presses < 20 && field().props.value; presses += 1) {
    const shown: string = field().props.value;
    act(() => {
      fireEvent.changeText(field(), shown.slice(0, -1));
    });
  }
}
