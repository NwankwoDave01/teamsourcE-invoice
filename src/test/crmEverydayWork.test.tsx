import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { CrmActivityCalendar } from "@/components/crm/calendar/CrmActivityCalendar";
import { CrmActivityFormDialog } from "@/components/crm/CrmActivityFormDialog";
import { CrmEditableCell, type CrmCellEdit } from "@/components/crm/CrmEditableCell";
import { CrmNotificationsPopover } from "@/components/crm/CrmNotificationsPopover";
import type { CrmActivitySearchRow, CrmInAppNotification } from "@/integrations/supabase/appSchema";
import { REMINDER_NONE, REMINDER_OPTIONS, toLocalInput } from "@/lib/crm/activities";
import { calendarDays, calendarTitle, layoutDay, moveToDay, moveToMinutes, stepCalendar } from "@/lib/crm/calendar";
import { createEmptyFilterConfig } from "@/lib/crm/filterEngine";

const mocks = vi.hoisted(() => ({
  update: vi.fn(), toast: vi.fn(), success: vi.fn(), error: vi.fn(), markDone: vi.fn(), markRead: vi.fn(), calendar: vi.fn(),
  rows: [] as unknown[], reminder: { installed: true, minutes: null as number | null },
  notifications: { rows: [] as unknown[], migrationPending: false }, followUps: { items: [] as unknown[], hasMore: false },
}));
vi.mock("sonner", () => ({ toast: Object.assign(mocks.toast, { success: mocks.success, error: mocks.error }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, companyId: "co", roles: ["company_admin"] }) }));
vi.mock("@/hooks/useCrm", () => ({ useUpdateCrmActivity: () => ({ mutateAsync: mocks.update, isPending: false }) }));
vi.mock("@/hooks/useMarkActivityDone", () => ({ useMarkActivityDone: () => ({ markDone: mocks.markDone, isSaving: false }) }));
vi.mock("@/hooks/useCrmPagedLists", () => {
  let last: unknown[] = []; let data = { rows: last, totalCount: 0 };
  return { useCrmActivityCalendar: (options: unknown) => {
    mocks.calendar(options);
    if (last !== mocks.rows) { last = mocks.rows; data = { rows: last, totalCount: last.length }; }
    return { data, isFetching: false, isError: false };
  } };
});
vi.mock("@/hooks/useCrmLookups", () => ({ useCrmLookupOption: () => ({ data: undefined, isLoading: false }) }));
vi.mock("@/components/crm/CrmAsyncRecordSelect", () => ({ CrmAsyncRecordSelect: () => null }));
vi.mock("@/hooks/useCrmReminders", () => ({
  useCrmActivityReminder: () => ({ data: mocks.reminder }),
  useCrmMyFollowUps: () => ({ data: mocks.followUps, refetch: vi.fn() }),
}));
vi.mock("@/hooks/useCrmEnterprise", () => ({
  useCrmNotifications: () => ({ data: mocks.notifications }),
  useMarkCrmNotificationRead: () => ({ mutateAsync: mocks.markRead, isPending: false }),
}));

const at = (hours: number, minutes = 0) => { const date = new Date(); date.setHours(hours, minutes, 0, 0); return date.toISOString(); };
const activity = (more: Partial<CrmActivitySearchRow> = {}) => ({
  id: "a1", activity_type: "Call", subject: "Call Bola", details: null, due_at: at(10), completed_at: null, lead_id: "l1", lead_business_name: "Lagos Foods",
  deal_id: null, contact_id: null, customer_id: null, assigned_user_id: "me", created_by: "me", ...more,
}) as CrmActivitySearchRow;

beforeEach(() => {
  localStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  mocks.update.mockResolvedValue({});
  mocks.markRead.mockResolvedValue(undefined);
  mocks.rows = [activity()];
  mocks.reminder = { installed: true, minutes: null };
  mocks.notifications = { rows: [], migrationPending: false };
  mocks.followUps = { items: [], hasMore: false };
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("calendar dates", () => {
  it("covers whole weeks from Monday and steps through short months", () => {
    const days = calendarDays("month", new Date(2027, 0, 15));
    expect([days[0].getDay(), days.length % 7, days[0].getDate()]).toEqual([1, 0, 28]);
    expect(calendarTitle("week", new Date(2026, 11, 30))).toBe("28 Dec 2026 – 3 Jan 2027");
    expect(stepCalendar("month", new Date(2027, 0, 31), 1).getMonth()).toBe(1);
  });

  it("keeps the time when changing day, and snaps a picked time to half an hour", () => {
    expect(new Date(moveToDay(new Date(2027, 0, 4, 14, 20).toISOString(), new Date(2027, 0, 9)))).toEqual(new Date(2027, 0, 9, 14, 20));
    expect(new Date(moveToMinutes(new Date(2027, 0, 9), 10 * 60 + 40))).toEqual(new Date(2027, 0, 9, 10, 30));
    expect(new Date(moveToMinutes(new Date(2027, 0, 9), 9999))).toEqual(new Date(2027, 0, 9, 23, 30));
    expect(new Date(moveToMinutes(new Date(2027, 0, 9), -50))).toEqual(new Date(2027, 0, 9, 0, 0));
  });

  it("places overlapping activities side by side and reuses a free column", () => {
    const placed = layoutDay([600, 615, 650, 800], (start) => start);
    expect(placed.map(({ column, columns }) => [column, columns])).toEqual([[0, 2], [1, 2], [0, 2], [0, 1]]);
  });
});

describe("activity calendar", () => {
  const show = (props: Partial<Parameters<typeof CrmActivityCalendar>[0]> = {}) => render(<MemoryRouter><CrmActivityCalendar search="" filters={createEmptyFilterConfig()} canEdit={() => true} canCreate ownerName={() => "Me"} onCreate={vi.fn()} onEdit={vi.fn()} {...props} /></MemoryRouter>);
  const data = { setData: vi.fn(), effectAllowed: "" };

  it("moves an activity to another day at the same time, and can undo it", async () => {
    localStorage.setItem("tsflow-crm-calendar", "month");
    show();
    const event = screen.getByRole("button", { name: /Call: Call Bola, 10:00 AM/ });
    const target = screen.getAllByRole("button", { name: /^Open \d/ }).map((button) => button.closest("section")!).find((day) => !day.contains(event))!;
    fireEvent.dragStart(event, { dataTransfer: data });
    fireEvent.drop(target, { dataTransfer: data });
    await waitFor(() => expect(mocks.success).toHaveBeenCalled());
    const moved = new Date(mocks.update.mock.calls[0][0].due_at);
    expect([moved.getHours(), moved.getMinutes(), moved.toDateString() === new Date().toDateString()]).toEqual([10, 0, false]);
    expect(target.contains(screen.getByRole("button", { name: /Call Bola/ }))).toBe(true);
    mocks.success.mock.calls[0][1].action.onClick();
    await waitFor(() => expect(mocks.update).toHaveBeenLastCalledWith({ id: "a1", due_at: at(10) }));
  });

  it("puts the activity back when the move is refused", async () => {
    localStorage.setItem("tsflow-crm-calendar", "month");
    mocks.update.mockRejectedValue(new Error("No access"));
    show();
    const home = screen.getByRole("button", { name: /Call Bola/ }).closest("section")!;
    const target = [...document.querySelectorAll("section")].find((day) => day !== home)!;
    fireEvent.dragStart(screen.getByRole("button", { name: /Call Bola/ }), { dataTransfer: data });
    fireEvent.drop(target, { dataTransfer: data });
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(home.contains(screen.getByRole("button", { name: /Call Bola/ }))).toBe(true);
  });

  it("does not let someone drag or edit what is not theirs", () => {
    show({ canEdit: () => false, canCreate: false });
    const event = screen.getByRole("button", { name: /Call Bola/ });
    expect(event).toHaveAttribute("draggable", "false");
    fireEvent.click(event);
    expect(screen.getByRole("link", { name: "Lagos Foods" })).toHaveAttribute("href", "/app/crm/leads/l1");
    expect(screen.queryByRole("button", { name: "Mark done" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Add an activity/ })).toBeNull();
  });

  it("opens a new activity at nine on the chosen day, and marks one done", () => {
    const onCreate = vi.fn();
    show({ onCreate });
    fireEvent.click(screen.getAllByRole("button", { name: /^Add an activity/ })[0]);
    expect(new Date(onCreate.mock.calls[0][0]).getHours()).toBe(9);
    fireEvent.keyDown(screen.getByRole("button", { name: /Call Bola/ }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Mark done" }));
    expect(mocks.markDone).toHaveBeenCalledWith("a1");
  });
});

describe("activity form", () => {
  const show = (props: Partial<Parameters<typeof CrmActivityFormDialog>[0]>) => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<CrmActivityFormDialog open onOpenChange={vi.fn()} allowLeadActivities allowCustomerActivities allowContactActivities currentUserId="me" isPending={false} onSave={onSave} {...props} />);
    return onSave;
  };
  const submit = () => fireEvent.submit(screen.getByLabelText("Title").closest("form")!);

  it("starts at the picked time with a reminder 15 minutes before", async () => {
    const onSave = show({ initialLeadId: "l1", initialDueAt: at(9) });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Call back" } });
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).toMatchObject({ due_at: at(9), lead_id: "l1", remind_before_minutes: 15 });
  });

  it("leaves reminders out where the database does not have them yet", async () => {
    mocks.reminder = { installed: false, minutes: null };
    const onSave = show({ initialLeadId: "l1", initialDueAt: at(9) });
    expect(screen.queryByLabelText("Reminder")).toBeNull();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Call back" } });
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][0]).not.toHaveProperty("remind_before_minutes");
  });

  it("edits an activity without touching its record or an unchanged reminder", async () => {
    mocks.reminder = { installed: true, minutes: 60 };
    const onSave = show({ activity: activity() });
    expect(screen.getByLabelText("Reminder")).toHaveTextContent("1 hour before");
    expect(screen.queryByLabelText("Related record type")).toBeNull();
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Call Bola again" } });
    submit();
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave.mock.calls[0][1]).toBe("a1");
    expect(onSave.mock.calls[0][0]).toMatchObject({ subject: "Call Bola again", due_at: at(10) });
    expect(onSave.mock.calls[0][0]).not.toHaveProperty("remind_before_minutes");
  });

  it("offers exactly the reminder times the database accepts", () => {
    const migration = readFileSync("supabase/migrations/20261229090000_crm_phase12_activity_reminders.sql", "utf8");
    const allowed = migration.match(/remind_before_minutes IN \(([^)]+)\)/)![1].split(", ");
    expect(REMINDER_OPTIONS.map((option) => option.value).filter((value) => value !== REMINDER_NONE)).toEqual(allowed);
    expect(migration).toContain("REVOKE ALL ON FUNCTION private.crm_send_due_reminders() FROM PUBLIC, anon, authenticated, service_role");
  });
});

describe("editing in the list", () => {
  const show = (edit: Partial<CrmCellEdit> & { save: CrmCellEdit["save"] }) => {
    render(<><CrmEditableCell edit={{ type: "text", label: "phone", value: "0803", ...edit } as CrmCellEdit}>0803</CrmEditableCell><p>elsewhere</p></>);
    fireEvent.click(screen.getByRole("button", { name: `Edit ${edit.label ?? "phone"}` }));
  };

  it("saves on Enter, and does nothing when the value is unchanged", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    show({ save });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Edit phone" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " 0805 " } });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    await waitFor(() => expect(save).toHaveBeenCalledWith("0805"));
  });

  it("stays open and explains a value that is wrong or refused", async () => {
    const save = vi.fn().mockRejectedValue({ code: "42501", message: "new row violates row-level security policy" });
    show({ save, type: "email", label: "email", value: "a@b.co" });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "nope" } });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("valid email");
    expect(save).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "c@d.co" } });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(await screen.findByText(/don’t have access/)).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toHaveValue("c@d.co");
  });

  it("refuses to clear a required value, and saves a choice in one click", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    show({ save, required: true });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "  " } });
    fireEvent.submit(screen.getByRole("textbox").closest("form")!);
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter the phone.");
    cleanup();
    show({ save, type: "select", label: "status", value: "New", options: [{ value: "New", label: "New" }, { value: "Won", label: "Won" }] } as never);
    fireEvent.click(screen.getByRole("button", { name: "Won" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("Won"));
  });

  it("shows only the value to people who cannot change it", () => {
    render(<CrmEditableCell edit={null}>0803</CrmEditableCell>);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("the bell", () => {
  const notice = (id: string, more: Partial<CrmInAppNotification> = {}) => ({ id, title: `Notice ${id}`, body: "Call · due in 15 minutes", route: "/app/crm/leads/l1", category: "reminder", is_read: false, created_at: at(8), ...more });
  const bell = () => <MemoryRouter><CrmNotificationsPopover followUps /></MemoryRouter>;

  it("pops up a reminder only when it arrives while the app is open", () => {
    mocks.notifications = { rows: [notice("old")], migrationPending: false };
    const view = render(bell());
    expect(mocks.toast).not.toHaveBeenCalled();
    mocks.notifications = { rows: [notice("new"), notice("read", { is_read: true }), notice("other", { category: "workflow" }), notice("old")], migrationPending: false };
    view.rerender(bell());
    expect(mocks.toast.mock.calls.map(([title]) => title)).toEqual(["Notice new"]);
    view.rerender(bell());
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  });

  it("lists late work first and marks it done from there", () => {
    const yesterday = new Date(Date.now() - 864e5).toISOString();
    mocks.followUps = { items: [{ id: "a1", kind: "activity", title: "Call Bola", label: "Call", due: yesterday, to: "/x" }, { id: "l1", kind: "lead", title: "Follow up with Acme", label: "Lead", due: new Date(Date.now() + 60_000).toISOString(), to: "/y" }], hasMore: false };
    render(bell());
    fireEvent.click(screen.getByRole("button", { name: "Notifications (1 overdue)" }));
    const list = within(screen.getByRole("region", { name: "Your follow-ups" }));
    expect(list.getByText(/Call · overdue/)).toBeInTheDocument();
    fireEvent.click(list.getByRole("button", { name: "Mark Call Bola done" }));
    expect(mocks.markDone).toHaveBeenCalledWith("a1");
    expect(list.queryByRole("button", { name: /Mark Follow up/ })).toBeNull();
  });
});

it("writes a date the way date inputs read it", () => {
  expect(new Date(toLocalInput(at(14, 30))).toISOString()).toBe(at(14, 30));
  expect(toLocalInput(null)).toBe("");
});
