export type Route =
  | { name: "home" }
  | { name: "booking"; id: string }
  | { name: "shop" }
  | { name: "judge" }
  | { name: "states"; state?: string };
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "booking" && parts[1])
    return { name: "booking", id: decodeURIComponent(parts[1]) };
  if (parts[0] === "shop") return { name: "shop" };
  if (parts[0] === "judge") return { name: "judge" };
  if (import.meta.env.DEV && parts[0] === "__states")
    return { name: "states", state: parts[1] };
  return { name: "home" };
}
export function navigate(path: string) {
  location.hash = `#/${path.replace(/^\//, "")}`;
}
