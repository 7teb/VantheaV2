import { Skeleton } from "../../components/Skeleton.tsx";

const rows = [
  { name: 34, detail: 24 },
  { name: 48, detail: 30 },
  { name: 40, detail: 22 },
];

export const ScheduledSkeleton = () => (
  <div className="scheduled-list" aria-busy="true">
    {rows.map((row) => (
      <div key={row.name} className="agenda-row is-skeleton" aria-hidden="true">
        <div className="agenda-summary">
          <span className="agenda-time">
            <Skeleton width={40} height={12} radius={5} />
          </span>
          <span className="agenda-caption">
            <Skeleton width={`${row.name}%`} height={12} radius={5} />
            <Skeleton width={`${row.detail}%`} height={10} radius={5} />
          </span>
        </div>
      </div>
    ))}
  </div>
);
