import { Card } from "../components/ui";
import type { ShopStats } from "../lib/shopStats";
import { formatSusd } from "../ui/format";

const amount = (value: bigint | undefined) => {
  if (value === undefined) return "unknown";
  const rounded = (value + 5_000n) / 10_000n * 10_000n;
  const formatted = formatSusd(rounded);
  return `${formatted.includes(".") ? formatted.padEnd(formatted.indexOf(".") + 3, "0") : `${formatted}.00`} sUSD`;
};

function ReviewsCard({ stats }: { stats: ShopStats | null }) {
  return <Card className="stats-reviews">
    <h2>Customer reviews</h2>
    <div className="stats-rating">
      <strong>{stats ? stats.reviews ? stats.average?.toFixed(1) : "No reviews yet" : "unknown"}</strong>
      {stats && stats.reviews > 0 && <span aria-label="out of 5 stars">★ / 5</span>}
      <small>{stats ? `${stats.reviews} reviews` : "unknown reviews"}</small>
    </div>
    <div className="stats-stars" aria-label="Review distribution">
      {[5, 4, 3, 2, 1].map((star) => {
        const count = stats?.stars[star - 1];
        const width = stats?.reviews ? (count ?? 0) / stats.reviews * 100 : 0;
        return <div className="star-row" key={star}>
          <span>{star} star{star === 1 ? "" : "s"}</span>
          <span className="star-track" aria-hidden="true"><span style={{ width: `${width}%` }} /></span>
          <span>{count ?? "unknown"}</span>
        </div>;
      })}
    </div>
    <p className="stats-note">
      Reviews after a shop cancellation: {stats ? stats.reviewsAfterShopCancellation : "unknown"}
    </p>
  </Card>;
}

function ActivityCard({ stats }: { stats: ShopStats | null }) {
  const rate = !stats ? "unknown" : stats.bookings === 0 ? "No bookings yet" :
    `${(stats.customerCancellations / stats.bookings * 100).toFixed(1)}%`;
  return <Card className="stats-activity">
    <h2>Booking activity</h2>
    <div className="stats-activity-item"><span>Bookings</span><strong>{stats?.bookings ?? "unknown"}</strong></div>
    <div className="stats-activity-item">
      <span>Cancellation rate <small>Customer only</small></span>
      <strong>{rate}</strong>
      {stats && stats.bookings > 0 && <small>{stats.customerCancellations} of {stats.bookings} bookings</small>}
    </div>
    <div className="stats-activity-item">
      <span>Cancelled by the shop</span><strong>{stats?.shopCancellations ?? "unknown"}</strong>
    </div>
  </Card>;
}

function MoneyCard({ stats }: { stats: ShopStats | null }) {
  const rows = [
    ["Currently held", stats?.held], ["Refunded", stats?.refunded],
    ["Settled to the shop", stats?.settledToShop], ["Platform fees", stats?.platformFees],
    ["Withdrawn by the shop", stats?.withdrawn],
    ["Fees withdrawn by the treasury", stats?.feesWithdrawn],
  ] as const;
  return <Card className="stats-money">
    <h2>Deposits and withdrawals</h2>
    <dl className="stats-money-grid">{rows.map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{amount(value)}</dd></div>)}</dl>
  </Card>;
}

export function StatsCards({ stats }: { stats: ShopStats | null }) {
  return <div className="stats-grid">
    <ReviewsCard stats={stats} />
    <ActivityCard stats={stats} />
    <MoneyCard stats={stats} />
  </div>;
}
