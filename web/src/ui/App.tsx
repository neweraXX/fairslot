import { useAppController } from "../hooks/useAppController";
import { AppView } from "./AppView";

export function App() {
  const model = useAppController();
  return <AppView model={model} />;
}
