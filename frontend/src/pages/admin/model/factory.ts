import {
  combine,
  createEvent,
  createStore,
  type Domain,
  type EventCallable,
  sample,
  type Store,
  withRegion,
} from "effector";

import {
  createStaffModel,
  type Staff,
  type StaffApi,
  type StaffModel,
  type StaffQuery,
} from "../../../entities/staff";
import {
  type AnalyticsCommands,
  type AnalyticsModel,
  createAnalyticsModel,
} from "../../../features/analytics";
import {
  createStaffCommandModel,
  type StaffCommandModel,
  type StaffCommands,
} from "../../../features/staff";
import {
  createTransferModel,
  type TransferCommands,
  type TransferModel,
} from "../../../features/transfer";
import {
  analyticsRefreshed,
  appointmentChanged,
  encounterChanged,
  orderChanged,
  recordSaved,
  resultCreated,
  reviewCreated,
  sessionChanged,
  staffChanged,
  transferChanged,
} from "../../../shared/contracts";

export type AdminPageDeps = {
  staff: StaffApi;
  staffCommands: StaffCommands;
  transferCommands: TransferCommands;
  analyticsCommands: AnalyticsCommands;
};

export type AdminPageModel = {
  gate: EventCallable<StaffQuery>;
  reload: EventCallable<void>;
  reset: EventCallable<void>;
  touch: EventCallable<void>;
  $revision: Store<number>;
  $filter: Store<StaffQuery | null>;
  $isPending: Store<boolean>;
  selectStaff: EventCallable<Staff | null>;
  $selectedStaffName: Store<string | null>;
  $selectedStaff: Store<Staff | null>;
  staff: StaffModel;
  staffCommands: StaffCommandModel;
  transfer: TransferModel;
  analytics: AnalyticsModel;
};

export function createAdminPageModel(
  domain: Domain,
  deps: AdminPageDeps,
): AdminPageModel {
  return withRegion(domain, () => {
    const gate = createEvent<StaffQuery>();
    const reload = createEvent<void>();
    const reset = createEvent<void>();
    const invalidate = createEvent<void>();
    const selectStaff = createEvent<Staff | null>();

    const touch = createEvent<void>();
    const $revision = createStore(0);
    sample({
      clock: touch,
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });
    sample({
      clock: [
        appointmentChanged,
        encounterChanged,
        recordSaved,
        resultCreated,
        reviewCreated,
        orderChanged,
        transferChanged,
        staffChanged,
        analyticsRefreshed,
      ],
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });
    sample({
      clock: reset,
      source: $revision,
      fn: (value) => value + 1,
      target: $revision,
    });

    const $filter = createStore<StaffQuery | null>(null).reset(reset);
    sample({ clock: gate, fn: (filter) => ({ ...filter }), target: $filter });

    const staff = createStaffModel(domain, {
      api: deps.staff,
      invalidate,
    });
    const staffCommands = createStaffCommandModel(domain, {
      commands: deps.staffCommands,
    });
    const transfer = createTransferModel(domain, { commands: deps.transferCommands });
    const analytics = createAnalyticsModel(domain, {
      commands: deps.analyticsCommands,
    });

    sample({ clock: gate, target: staff.gate });
    sample({ clock: reload, target: invalidate });

    const $selectedStaff = createStore<Staff | null>(null).reset(reset);
    sample({ clock: selectStaff, target: $selectedStaff });
    const $selectedStaffName = $selectedStaff.map(
      (selected) => selected?.name ?? null,
    );

    const $isPending = combine(
      [staff.$pending, staffCommands.$isPending, transfer.$isPending, analytics.$isPending],
      ([staffPending, staffCommandsPending, transferPending, analyticsPending]) =>
        staffCommandsPending ||
        transferPending ||
        analyticsPending ||
        Object.keys(staffPending).length > 0,
    );

    sample({ clock: staffChanged, fn: () => undefined, target: invalidate });
    sample({ clock: transferChanged, fn: () => undefined, target: invalidate });
    sample({ clock: analyticsRefreshed, fn: () => undefined, target: invalidate });

    sample({ clock: reset, target: staff.reset });
    sample({ clock: reset, target: staffCommands.reset });
    sample({ clock: reset, target: transfer.reset });
    sample({ clock: reset, target: analytics.reset });
    sample({ clock: sessionChanged, target: reset });

    return {
      gate,
      reload,
      reset,
      touch,
      $revision,
      $filter,
      $isPending,
      selectStaff,
      $selectedStaffName,
      $selectedStaff,
      staff,
      staffCommands,
      transfer,
      analytics,
    };
  });
}
