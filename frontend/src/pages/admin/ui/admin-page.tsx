import { useLocation, useParams } from "@tanstack/react-router";
import type { Domain } from "effector";
import { useUnit } from "effector-react";

import { staffApi } from "../../../entities/staff";
import { analyticsCommands, staffCommands, transferCommands, useLiveRead } from "../../../features";
import { $session, api } from "../../../shared/api";
import { useFactoryInstance } from "../../../shared/effector/factories";
import { collect } from "../../../shared/lib";
import styles from "../admin.module.css";
import { createAdminPageModel } from "../model";
import { Analytics, Snapshot } from "./analytics";
import { Audit } from "./audit";
import { Catalog } from "./catalog";
import { Staff } from "./staff";
import { Transfers } from "./transfers";

const createAdminModel = (domain: Domain) =>
  createAdminPageModel(domain, {
    staff: staffApi,
    staffCommands,
    transferCommands,
    analyticsCommands,
  });

// Поиск и расшифровка ответственных должны видеть не только первую страницу.
function loadDirectory(signal: AbortSignal) {
  return collect((pageToken, s) => api.staff({ pageToken, pageSize: 100 }, s), signal);
}

export function AdminPage() {
  const model = useFactoryInstance(createAdminModel);
  const session = useUnit($session);
  const [selectedStaff, selectStaff, revision, touch] = useUnit([
    model.$selectedStaff,
    model.selectStaff,
    model.$revision,
    model.touch,
  ]);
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
