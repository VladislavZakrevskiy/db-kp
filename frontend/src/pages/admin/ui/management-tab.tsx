import type { Staff as StaffDto } from "../../../entities/staff";
import { Staff } from "./staff";
import { Transfers } from "./transfers";
import { Audit } from "./audit";
import { Snapshot } from "./analytics";

export type ManagementTabProps = {
  revision: number;
  onSaved: () => void;
  selectedStaff?: StaffDto;
  onSelectStaff: (staff: StaffDto | null) => void;
};

export function ManagementTab({
  revision,
  onSaved,
  selectedStaff,
  onSelectStaff,
}: ManagementTabProps) {
  return (
    <>
      <Staff
        revision={revision}
        onSaved={onSaved}
        selectedStaff={selectedStaff}
        onSelectStaff={onSelectStaff}
      />
      <Transfers revision={revision} onSaved={onSaved} />
      <Audit revision={revision} />
      <Snapshot revision={revision} onSaved={onSaved} />
    </>
  );
}
