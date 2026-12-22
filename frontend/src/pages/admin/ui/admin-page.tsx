import { useLocation, useParams } from "@tanstack/react-router";
import { useReducer, useState } from "react";
import { useUnit } from "effector-react";

import type { Staff as Employee } from "../../../entities/staff";
import { useLiveRead } from "../../../shared/lib/live";
import { api } from "../../../shared/api";
import { $session, collect } from "../../../shared/lib";
import styles from "../admin.module.css";
import { Analytics, Snapshot } from "./analytics";
import { Audit } from "./audit";
import { Catalog } from "./catalog";
import { Staff } from "./staff";
import { Transfers } from "./transfers";

// Поиск и расшифровка ответственных должны видеть не только первую страницу.
function loadDirectory(signal: AbortSignal) {
  return collect((pageToken, s) => api.staff({ pageToken, pageSize: 100 }, s), signal);
}

export function AdminPage() {
  const session = useUnit($session);
  const [selectedStaff, selectStaff] = useState<Employee | null>(null);
  const [revision, touch] = useReducer((value: number) => value + 1, 0);
  const { pathname, searchStr } = useLocation();
  const params = useParams({ strict: false });
  const section =
    pathname === "/admin"
      ? new URLSearchParams(searchStr).get("tab") === "analytics"
        ? "analytics"
        : "management"
      : params.section;
  const directory = useLiveRead(
    section === "snapshots" ? null : "directory",
    loadDirectory,
    revision,
  );
  const management = section === "management";
  const staff = directory.data ?? [];
  const directoryProps = { staff, error: directory.error, directoryLoading: directory.loading };

  return (
    <div className={styles.admin}>
      {(management || section === "staff") && session?.staff?.role === "admin" && (
        <Catalog key={session.staff.name} {...directoryProps} />
      )}
      {(management || section === "staff") && (
        <Staff
          staff={staff}
          loading={directory.loading}
          error={directory.error}
          onSaved={touch}
          selectedStaff={selectedStaff ?? undefined}
          onSelectStaff={selectStaff}
        />
      )}
      {(management || section === "transfers") && (
        <Transfers revision={revision} onSaved={touch} {...directoryProps} />
      )}
      {(management || section === "audit") && (
        <Audit revision={revision} {...directoryProps} />
      )}
      {(management || section === "snapshots") && <Snapshot revision={revision} onSaved={touch} />}
      {section === "analytics" && (
        <Analytics revision={revision} {...directoryProps} />
      )}
    </div>
  );
}
