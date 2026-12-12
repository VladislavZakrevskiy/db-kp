import { Skeleton } from "@gravity-ui/uikit";
import { TableSkeleton } from "../../../shared/ui";
import "../registrar.css";

export function ScheduleSkeleton({ single }: { single?: boolean }) {
  const columns = single ? [0] : [0, 1, 2, 3];
  return (
    <div className="slot-grid" role="status" aria-label="Загружаем расписание">
      <table aria-hidden="true">
        <thead>
          <tr>
            <th><Skeleton variant="text" /></th>
            {columns.map((col) => (
              <th key={col}>
                <Skeleton variant="text" width="76%" />
                <small><Skeleton variant="text" width="48%" /></small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 12 }, (_, row) => (
            <tr key={row}>
              <th><Skeleton variant="text" width={36} /></th>
              {columns.map((col) => <td key={col}><Skeleton size="xl" /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RegistrarPending() {
  return (
    <div className="registrar">
      <div className="reg-layout">
        <div className="reg-search">
          <div className="reg-fields">
            <Skeleton height={60} />
            <Skeleton height={60} />
            <Skeleton height={60} />
            <Skeleton size="l" width={148} />
          </div>
          <div className="reg-results"><TableSkeleton rows={3} cols={3} /></div>
          <div className="reg-tools"><Skeleton size="m" width={134} /></div>
        </div>
        <div className="day-board">
          <div className="board-filters">
            <Skeleton height="calc(1.45em + 41px)" />
            <Skeleton height="calc(1.45em + 41px)" />
            <Skeleton size="l" width={196} />
          </div>
          <div className="reg-summary">
            <div className="board-day"><Skeleton variant="text" width={270} /></div>
            <Skeleton size="l" width={210} />
          </div>
          <ScheduleSkeleton />
        </div>
        <div className="reg-inspector" aria-hidden="true">
          <Skeleton size="s" width="62%" />
          <TableSkeleton rows={6} cols={1} />
          <Skeleton size="l" />
        </div>
      </div>
    </div>
  );
}
