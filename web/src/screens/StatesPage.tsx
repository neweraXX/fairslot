import { Button, Card } from "../components/ui";
import { States, fixtureStates } from "./States";
import { navigate } from "../router";

export function StatesPage({
  state,
  headingRef,
}: {
  state: string;
  headingRef: (node: HTMLHeadingElement | null) => void;
}) {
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
      {["confirmed", "result-missing-evidence", "result-attribution-unknown"].includes(state)
        ? <States state={state} /> : <Card><States state={state} /></Card>}
    </section>
  );
}
