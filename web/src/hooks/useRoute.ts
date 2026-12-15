import { useEffect, useRef, useState } from "react";
import { parseRoute, type Route } from "../router";

export function useRoute() {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const [heading, setHeading] = useState<HTMLHeadingElement | null>(null);
  const routeChanged = useRef(false);

  useEffect(() => {
    const change = () => {
      routeChanged.current = true;
      setRoute(parseRoute(location.hash));
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);

  useEffect(() => {
    if (!routeChanged.current || !heading) return;
    heading.focus();
    routeChanged.current = false;
  }, [route, heading]);

  return { route, bindHeading: setHeading };
}
