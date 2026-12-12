import { Skeleton } from "@gravity-ui/uikit";
import { useSearch } from "@tanstack/react-router";
import "../doctor.css";

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Загружаем список">
      <ul className="dr-list" aria-hidden="true">
        {Array.from({ length: rows }, (_, index) => (
          <li key={index}>
            <div className="dr-row">
              <Skeleton variant="text" width="20%" />
              <Skeleton size="xs" width="30%" />
            </div>
            <Skeleton variant="text" width={index % 2 ? "68%" : "84%"} />
            <Skeleton size="m" width="48%" />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function VisitHeaderSkeleton() {
  return (
    <div className="dr-header" aria-hidden="true">
      <div className="dr-row">
        <Skeleton size="m" width="54%" />
        <Skeleton size="m" width="28%" />
      </div>
      <Skeleton variant="text" width="42%" />
    </div>
  );
}

export function VisitSkeleton({ stage = "visit" }: { stage?: "opening" | "visit" | "protocol" }) {
  return (
    <div role="status" aria-label="Загружаем приём">
      {stage === "opening" && (
        <div className="dr-row">
          <Skeleton size="m" width="18%" />
          <Skeleton size="m" width="26%" />
        </div>
      )}
      {stage !== "protocol" && <VisitHeaderSkeleton />}
      <div className="dr-tabs"><Skeleton size="l" width="76%" /></div>
      <div className="dr-row">
        <Skeleton variant="text" width="40%" />
        <Skeleton size="l" width="26%" />
      </div>
      <div className="dr-fields">
        {Array.from({ length: 5 }, (_, index) => (
          <div key={index} data-field={index === 4 ? "recommendations" : undefined}>
            <Skeleton variant="text" width="34%" />
            <Skeleton height={58} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DoctorPending() {
  const { encounter, referral, patient } = useSearch({ from: "/doctor" });
  return (
    <div className="dr-workspace">
      <div className="dr-split" data-detail={Boolean(encounter || referral || patient)} data-chart="false">
        <div className="dr-queue">
          <div className="dr-row">
            <Skeleton width="62%" size="l" />
            <Skeleton width="32%" size="l" />
          </div>
          <div className="dr-date"><Skeleton height={65} /></div>
          <div className="dr-row"><Skeleton size="xs" width="48%" /></div>
          <ListSkeleton />
        </div>
        <div className="dr-detail"><VisitSkeleton stage="opening" /></div>
      </div>
    </div>
  );
}
