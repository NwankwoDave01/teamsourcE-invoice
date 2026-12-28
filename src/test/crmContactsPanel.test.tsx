import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CrmContactsPanel } from "@/components/crm/CrmContactsPanel";
import { CrmBoardNote } from "@/components/crm/views/CrmBoardNote";
import { createEmptyFilterConfig } from "@/lib/crm/filterEngine";
import { currentPeople, ownerGroups } from "@/lib/crm/listViews";

const mocks = vi.hoisted(() => ({ data: null as unknown, done: vi.fn() }));
vi.mock("@/hooks/useMarkActivityDone", () => ({ useMarkActivityDone: () => ({ markDone: mocks.done, isSaving: false }) }));
vi.mock("@/hooks/useCrmListPanels", () => ({
  useContactsToReach: () => ({ data: mocks.data }),
  useCrmRowNextSteps: () => (row: { id: string }) => row.id === "late" ? { state: "late", label: "2 days late", id: "a1", subject: "Call back" } : { state: "none", label: "Nothing planned" },
}));

const person = (id: string, full_name: string, extra = {}) => ({ id, full_name, account_name: "Lagos Foods", phone: null, email: null, last_activity_at: null, ...extra });
const onFilter = vi.fn();
const open = (canPlan = true) => render(<MemoryRouter><CrmContactsPanel filters={createEmptyFilterConfig()} onFilter={onFilter} canPlan={canPlan} /></MemoryRouter>);
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("who to contact next", () => {
  it("names each person, why, and gives the button that settles it", () => {
    mocks.data = { total: 5, late: 1, none: 2, people: [person("late", "Bola Ade", { phone: "+234 800 000 0000", email: "bola@example.test" }), person("quiet", "Ada Obi")] };
    open();
    expect(screen.getByText("2 days late")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mark Call back as done for Bola Ade" }));
    expect(mocks.done).toHaveBeenCalledWith("a1");
    expect(screen.getByRole("link", { name: "Call Bola Ade" })).toHaveAttribute("href", "tel:+2348000000000");
    expect(screen.getByRole("link", { name: "Email Bola Ade" })).toHaveAttribute("href", "mailto:bola@example.test");
    expect(screen.getByText("Not contacted yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Plan a next step for Ada Obi" })).toHaveAttribute("href", "/app/crm/activities?contact=quiet");
    expect(screen.queryByRole("link", { name: "Call Ada Obi" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Nothing planned 2" }));
    expect(onFilter).toHaveBeenCalledWith(expect.objectContaining({ conditions: [expect.objectContaining({ field: "open_activity_count", value: 0 })] }));
  });

  it("does not offer planning to someone who only reads, and says so when all is in hand", () => {
    mocks.data = { total: 1, late: 0, none: 1, people: [person("quiet", "Ada Obi")] };
    open(false);
    expect(screen.queryByRole("link", { name: /Plan a next step/ })).not.toBeInTheDocument();
    cleanup();
    mocks.data = { total: 4, late: 0, none: 0, people: [] };
    open();
    expect(within(screen.getByRole("region", { name: "Who to contact next" })).getByText("You’re up to date.")).toBeInTheDocument();
  });
});

describe("people who can be chosen", () => {
  it("leaves out anyone whose access was removed, and puts Me first", () => {
    const members = [{ user_id: "a", status: "Active" }, { user_id: "b", status: "Disabled" }, { user_id: "c", status: "Invited" }];
    expect(currentPeople(members).map((item) => item.user_id)).toEqual(["a"]);
    expect(ownerGroups([{ value: "z", label: "Ada" }, { value: "a", label: "Me" }]).map((item) => item.label)).toEqual(["Me", "Ada"]);
  });

  it("says when a removed person still looks after records", () => {
    render(<CrmBoardNote noun={{ one: "contact", many: "contacts" }} grouping={{ key: "assigned_user_id", label: "Looked after by", groups: [{ value: "a", label: "Me" }] }} counts={{ total: 3, counts: { a: 1 } }} />);
    expect(screen.getByRole("status")).toHaveTextContent("2 contacts are looked after by someone who is no longer on your team. Use List view to give them to someone else.");
  });
});
