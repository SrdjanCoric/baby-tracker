import { renderHook } from "@testing-library/react-native";
import { useBabySwitch } from "./useBabySwitch";

type Props = { babyId: string | null; userScope: string | null };

function renderSwitch(initial: Props) {
  const onSwitch = jest.fn();
  const view = renderHook(
    ({ babyId, userScope }: Props) => useBabySwitch(babyId, userScope, onSwitch),
    { initialProps: initial }
  );
  return { onSwitch, view };
}

describe("useBabySwitch", () => {
  it("never reports a switch for a household with one baby", () => {
    const { onSwitch, view } = renderSwitch({ babyId: null, userScope: "user-1" });

    view.rerender({ babyId: "baby-a", userScope: "user-1" }); // first load
    view.rerender({ babyId: "baby-a", userScope: "user-1" }); // refresh, same baby
    view.rerender({ babyId: null, userScope: "user-1" }); // baby briefly missing
    view.rerender({ babyId: "baby-a", userScope: "user-1" });

    expect(onSwitch).not.toHaveBeenCalled();
    expect(view.result.current.isSwitchPending).toBe(false);
    expect(view.result.current.isBabySelected("baby-a")).toBe(true);
  });

  it("keeps the baby selected while it is briefly missing", () => {
    const { view } = renderSwitch({ babyId: "baby-a", userScope: "user-1" });

    view.rerender({ babyId: null, userScope: "user-1" });

    expect(view.result.current.isBabySelected("baby-a")).toBe(true);
  });

  it("reports each switch between two babies once", () => {
    const { onSwitch, view } = renderSwitch({ babyId: "baby-a", userScope: "user-1" });

    view.rerender({ babyId: "baby-b", userScope: "user-1" });
    expect(onSwitch).toHaveBeenCalledTimes(1);
    expect(view.result.current.isSwitchPending).toBe(false);
    expect(view.result.current.isBabySelected("baby-b")).toBe(true);
    expect(view.result.current.isBabySelected("baby-a")).toBe(false);

    view.rerender({ babyId: "baby-b", userScope: "user-1" });
    expect(onSwitch).toHaveBeenCalledTimes(1);

    view.rerender({ babyId: "baby-a", userScope: "user-1" });
    expect(onSwitch).toHaveBeenCalledTimes(2);
  });

  it("counts a switch made while no baby was selected", () => {
    const { onSwitch, view } = renderSwitch({ babyId: "baby-a", userScope: "user-1" });

    view.rerender({ babyId: null, userScope: "user-1" });
    view.rerender({ babyId: "baby-b", userScope: "user-1" });

    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it("does not count a guest's baby moving into an account as a switch", () => {
    const { onSwitch, view } = renderSwitch({ babyId: "guest-baby", userScope: "guest" });

    // Signing in: the baby list is empty for the render where the user
    // changes, then the account's copy of the baby arrives with a new id.
    view.rerender({ babyId: null, userScope: "user-1:household-1" });
    view.rerender({ babyId: "account-baby", userScope: "user-1:household-1" });

    expect(onSwitch).not.toHaveBeenCalled();
    expect(view.result.current.isSwitchPending).toBe(false);

    // A later real switch under the new account still counts.
    view.rerender({ babyId: "second-baby", userScope: "user-1:household-1" });
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });

  it("does not count a baby id that changes in the same render as the user", () => {
    const { onSwitch, view } = renderSwitch({ babyId: "guest-baby", userScope: "guest" });

    view.rerender({ babyId: "account-baby", userScope: "user-1:household-1" });

    expect(onSwitch).not.toHaveBeenCalled();
    expect(view.result.current.isSwitchPending).toBe(false);
  });
});
