import { Droplets, Flower2, Leaf, Waves } from "lucide-react";

const icons = [Leaf, Waves, Flower2, Droplets];

export function RoomIcon({ room }: { room: string }) {
  const number = Number(room.match(/\d+$/)?.[0]);
  const Icon = icons[number - 1] ?? Leaf;
  return <span className={`room-icon room-icon-${number || 1}`} aria-hidden="true">
    <Icon size={24} strokeWidth={1.6} />
  </span>;
}
