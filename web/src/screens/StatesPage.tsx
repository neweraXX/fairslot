import { Button, Card } from "../components/ui";
import { States, fixtureStates } from "./States";
import { navigate } from "../router";
import { ManageBookingShowcase } from "./ManageBookingShowcase";

export function StatesPage({
  state,
  headingRef,
}: {
  state: string;
  headingRef: (node: HTMLHeadingElement | null) => void;
}) {
  if (state.startsWith("manage-")) return <ManageBookingShowcase mode={state} />;
  return (
    <section className="full-column">
      <button className="back-link" onClick={() => navigate("")}>Back to shop</button>
      <h1 ref={headingRef} tabIndex={-1}>State showcase</h1>
      <p className="lead">Development fixtures only. No wallet signing or RPC calls.</p>
      <div className="state-selector">
        {fixtureStates.map((fixture) => (
          <Button
            key={fixture}
            variant={state === fixture ? "primary" : "secondary"}
            onClick={() => navigate(`__states/${fixture}`)}
          >
            {fixture}
          </Button>
        ))}
      </div>
      {["confirmed", "result-missing-evidence", "result-attribution-unknown",
        "booking-steps", "booking-steps-failed", "booking-steps-unknown",
        "result-pending", "result-unknown", "result-failed"].includes(state)
        ? <States state={state} /> : <Card><States state={state} /></Card>}
    </section>
  );
}
