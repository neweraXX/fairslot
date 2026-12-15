import type { ComponentProps } from "react";
import { Shop } from "./Shop";
import { ConfirmBooking } from "./ConfirmBooking";
import { JudgeView } from "./JudgeView";
import { ManageBookingPage } from "./ManageBookingPage";
import { StatesPage } from "./StatesPage";
import type { Route } from "../router";

export interface AppRoutesProps {
  route: Route;
  headingRef: (node: HTMLHeadingElement | null) => void;
  stateName: string;
  copied: string;
  onCopy: (value: string) => void;
  manageProps: ComponentProps<typeof ManageBookingPage>;
  confirmProps: ComponentProps<typeof ConfirmBooking>;
  shopProps: ComponentProps<typeof Shop>;
}

export function AppRoutes(props: AppRoutesProps) {
  const { route } = props;
  if (import.meta.env.DEV && route.name === "states") {
    return <StatesPage state={props.stateName} headingRef={props.headingRef} />;
  }
  if (route.name === "judge") {
    return <JudgeView headingRef={props.headingRef} copied={props.copied} onCopy={props.onCopy} />;
  }
  if (route.name === "shop") return <ShopStatistics headingRef={props.headingRef} />;
  if (route.name === "booking") return <ManageBookingPage {...props.manageProps} />;
  if (location.hash === "#/reserve") {
    return <ConfirmBooking {...props.confirmProps} />;
  }
  return <Shop {...props.shopProps} />;
}

function ShopStatistics({
  headingRef,
}: {
  headingRef: (node: HTMLHeadingElement | null) => void;
}) {
  return (
    <section className="full-column">
      <h1 ref={headingRef} tabIndex={-1}>Shop statistics</h1>
    </section>
  );
}
