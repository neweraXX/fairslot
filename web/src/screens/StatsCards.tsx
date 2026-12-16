import { Card } from "../components/ui";
import { susd, type ShopStats } from "../lib/shopStats";

function cancellationRate(stats: ShopStats | null): string {
  if (!stats || stats.bookings === 0) return "unknown";
  const percent = ((stats.customerCancellations / stats.bookings) * 100).toFixed(1);
  return `${percent}% (${stats.customerCancellations}/${stats.bookings})`;
}

export function StatsCards({ stats }: { stats: ShopStats | null }) {
  return <>
    <Card>
      <h2>Deposit-backed reviews</h2>
      <p className="stat-big">{stats?.average === null || !stats ? "unknown" : stats.average.toFixed(1)} ★</p>
      <p>{stats ? stats.reviews : "unknown"} reviews</p>
      {[5, 4, 3, 2, 1].map((star) => {
        const count = stats?.stars[star - 1];
        const width = stats?.reviews ? ((count ?? 0) / stats.reviews) * 100 : 0;
        return <div className="star-row" key={star}>
          <span>{star} stars</span>
          <span className="star-track"><span style={{ width: `${width}%` }} /></span>
          <span>{count ?? "unknown"}</span>
        </div>;
      })}
    </Card>
    <Card>
      <h2>Booking activity</h2>
      <p>Bookings: {stats?.bookings ?? "unknown"}</p>
      <p>Cancellation rate: {cancellationRate(stats)}</p>
      <p>Cancelled by the shop: {stats ? stats.shopCancellations : "unknown"}</p>
      <p>Reviews after a shop cancellation: {stats ? stats.reviewsAfterShopCancellation : "unknown"}</p>
    </Card>
    <Card>
      <h2>Deposits and withdrawals</h2>
      <dl className="money-grid">
        <div><dt>Currently held</dt><dd>{stats ? susd(stats.held) : "unknown"}</dd></div>
        <div><dt>Refunded</dt><dd>{stats ? susd(stats.refunded) : "unknown"}</dd></div>
        <div><dt>Settled to the shop</dt><dd>{stats ? susd(stats.settledToShop) : "unknown"}</dd></div>
        <div><dt>Platform fees</dt><dd>{stats ? susd(stats.platformFees) : "unknown"}</dd></div>
        <div><dt>Withdrawn by the shop</dt><dd>{stats ? susd(stats.withdrawn) : "unknown"}</dd></div>
        <div><dt>Fees withdrawn by the treasury</dt><dd>{stats ? susd(stats.feesWithdrawn) : "unknown"}</dd></div>
      </dl>
    </Card>
  </>;
}
