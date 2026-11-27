import { supabase } from "./supabase-config.js";
import { requireUser, $, status, money } from "./app-common.js";

let currentUser = null;
let members = [];
let splitMode = "equal";
let profileMap = {};
let saving = false;

const rupeesToPaise = value => Math.round(Number(value) * 100);
const selectedIds = () => [...document.querySelectorAll(".member-check:checked")].map(x => x.value);

function amountInputFor(id) { return document.querySelector(`[data-share-for="${CSS.escape(id)}"]`); }
function selectedTotalPaise() {
  return selectedIds().reduce((sum, id) => sum + (splitMode === "equal" ? 0 : rupeesToPaise(amountInputFor(id)?.value || 0)), 0);
}
function formatRupeesInput(paise) { return (paise / 100).toFixed(2); }

function renderMembers() {
  const host = $("member-list");
  host.innerHTML = "";
  if (!members.length) {
    host.innerHTML = '<div class="member-empty">No members were found in this group.</div>';
    $("member-count").textContent = "0 members";
    updateSummary();
    return;
  }
  members.forEach((member, index) => {
    const name = member.full_name || (member.username ? `@${member.username}` : `Member ${index + 1}`);
    const initials = name.replace(/^@/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(x => x[0]).join("").toUpperCase() || "M";
    const row = document.createElement("label");
    row.className = "member-row";
    row.innerHTML = `<input class="member-check" type="checkbox" checked><span class="member-avatar"></span><span class="member-identity"><strong></strong><small></small></span><span class="member-share-wrap"><span>Share ₹</span><input class="member-share" type="number" min="0" step="0.01" inputmode="decimal" aria-label="Share amount"></span>`;
    const check = row.querySelector(".member-check");
    check.value = member.user_id;
    row.querySelector(".member-avatar").textContent = initials;
    row.querySelector(".member-identity strong").textContent = name;
    row.querySelector(".member-identity small").textContent = member.user_id === currentUser.id ? "You" : (member.username ? `@${member.username}` : "Group member");
    const share = row.querySelector(".member-share");
    share.dataset.shareFor = member.user_id;
    share.value = "0.00";
    share.disabled = splitMode === "equal";
    check.addEventListener("change", () => { row.classList.toggle("member-unselected", !check.checked); updateSummary(); });
    share.addEventListener("input", updateSummary);
    host.append(row);
  });
  $("member-count").textContent = `${members.length} ${members.length === 1 ? "member" : "members"}`;
  distributeEqually();
}

function distributeEqually() {
  const amount = rupeesToPaise($("amount").value || 0);
  const ids = selectedIds();
  const base = ids.length ? Math.floor(amount / ids.length) : 0;
  let remainder = ids.length ? amount - base * ids.length : 0;
  ids.forEach(id => {
    const field = amountInputFor(id);
    if (field) field.value = formatRupeesInput(base + (remainder-- > 0 ? 1 : 0));
  });
  updateSummary();
}

function getAllocations() {
  const ids = selectedIds();
  if (splitMode === "equal") {
    const total = rupeesToPaise($("amount").value || 0);
    if (!ids.length) return [];
    const base = Math.floor(total / ids.length);
    let remainder = total - base * ids.length;
    return ids.map(user_id => ({ user_id, amount_paise: base + (remainder-- > 0 ? 1 : 0) }));
  }
  return ids.map(user_id => ({ user_id, amount_paise: rupeesToPaise(amountInputFor(user_id)?.value || 0) }));
}

function updateSummary() {
  const total = rupeesToPaise($("amount").value || 0);
  const allocations = getAllocations();
  const allocated = allocations.reduce((sum, x) => sum + x.amount_paise, 0);
  const remaining = total - allocated;
  $("summary-total").textContent = money(total);
  $("summary-allocated").textContent = money(allocated);
  $("summary-remaining").textContent = money(remaining);
  $("summary-remaining").classList.toggle("amount-balanced", remaining === 0 && total > 0 && allocations.length > 0);
  $("summary-remaining").classList.toggle("amount-unbalanced", remaining !== 0);
  $("split-hint").textContent = !selectedIds().length
    ? "Select at least one member to share this expense."
    : remaining === 0 && total > 0
      ? "Your split is balanced and ready to save."
      : remaining > 0
        ? `Allocate ${money(remaining)} more to match the expense total.`
        : `Your allocations exceed the total by ${money(Math.abs(remaining))}.`;
  $("save-expense").disabled = saving || !$("group-id").value || !allocations.length || total <= 0 || remaining !== 0;
}

async function loadMembers(groupId) {
  members = [];
  $("paid-by").innerHTML = '<option value="">Loading members…</option>';
  $("paid-by").disabled = true;
  $("member-list").innerHTML = '<div class="member-empty">Loading group members…</div>';
  const { data: rows, error } = await supabase.from("group_members").select("user_id,role").eq("group_id", groupId);
  if (error) { status(`Could not load group members: ${error.message}`, "error"); return; }
  const userIds = [...new Set((rows || []).map(x => x.user_id).filter(Boolean))];
  if (!userIds.length) { renderMembers(); return; }
  const { data: profiles, error: profileError } = await supabase.from("profiles").select("id,full_name,username,avatar_url").in("id", userIds);
  if (profileError) console.warn("Member profile names are not available; showing member labels.", profileError.message);
  profileMap = Object.fromEntries((profiles || []).map(p => [p.id, p]));
  members = userIds.map(user_id => ({ user_id, ...(profileMap[user_id] || {}) }));
  const payer = $("paid-by");
  payer.innerHTML = "";
  members.forEach((m, index) => {
    const option = document.createElement("option");
    option.value = m.user_id;
    option.textContent = m.full_name || (m.username ? `@${m.username}` : `Member ${index + 1}`);
    payer.append(option);
  });
  payer.value = currentUser.id;
  payer.disabled = false;
  renderMembers();
}

async function init() {
  currentUser = await requireUser();
  if (!currentUser) return;
  $("date").value = new Date().toISOString().slice(0, 10);
  const { data: memberships, error } = await supabase.from("group_members").select("group_id").eq("user_id", currentUser.id);
  if (error) { status(`Could not load your groups: ${error.message}`, "error"); return; }
  const groupIds = [...new Set((memberships || []).map(x => x.group_id))];
  if (!groupIds.length) {
    $("group-id").innerHTML = '<option value="">No groups available</option>';
    status("Create or join a group before adding an expense.", "error");
    return;
  }
  const { data: groups, error: groupsError } = await supabase.from("groups").select("id,name").in("id", groupIds).order("created_at", { ascending: false });
  if (groupsError) { status(`Could not load groups: ${groupsError.message}`, "error"); return; }
  $("group-id").innerHTML = '<option value="">Choose a group</option>';
  (groups || []).forEach(group => {
    const option = document.createElement("option"); option.value = group.id; option.textContent = group.name; $("group-id").append(option);
  });
  const preselected = new URLSearchParams(location.search).get("group");
  if (preselected && groupIds.includes(preselected)) $("group-id").value = preselected;
  if ($("group-id").value) await loadMembers($("group-id").value);
  updateSummary();
}

$("group-id").addEventListener("change", async () => { if ($("group-id").value) await loadMembers($("group-id").value); else { members = []; $("member-list").innerHTML = '<div class="member-empty">Choose a group to load its members.</div>'; $("paid-by").innerHTML = '<option value="">Choose group first</option>'; $("paid-by").disabled = true; updateSummary(); } });
$("amount").addEventListener("input", () => { if (splitMode === "equal") distributeEqually(); else updateSummary(); });
document.querySelectorAll(".split-mode").forEach(button => button.addEventListener("click", () => {
  splitMode = button.dataset.mode;
  document.querySelectorAll(".split-mode").forEach(x => x.classList.toggle("active", x === button));
  document.querySelectorAll(".member-share").forEach(x => x.disabled = splitMode === "equal");
  if (splitMode === "equal") distributeEqually(); else updateSummary();
}));

$("expense-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (saving) return;
  const totalPaise = rupeesToPaise($("amount").value);
  const allocations = getAllocations();
  const allocatedPaise = allocations.reduce((sum, x) => sum + x.amount_paise, 0);
  if (!$("group-id").value || !$("paid-by").value) { status("Choose a group and payer first.", "error"); return; }
  if (!$("title").value.trim()) { status("Enter an expense title.", "error"); return; }
  if (!Number.isSafeInteger(totalPaise) || totalPaise <= 0) { status("Enter a valid expense amount.", "error"); return; }
  if (!allocations.length || allocations.some(x => !Number.isSafeInteger(x.amount_paise) || x.amount_paise < 0)) { status("Select members and enter valid share amounts.", "error"); return; }
  if (allocatedPaise !== totalPaise) { status(`Your split must equal ${money(totalPaise)}. Current allocation is ${money(allocatedPaise)}.`, "error"); return; }
  if (allocations.some(x => x.amount_paise <= 0)) { status("Each selected member must have a share greater than ₹0.00. Remove a member or adjust the split.", "error"); return; }
  saving = true; $("save-expense").textContent = "Saving expense…"; updateSummary();
  const args = {
    p_group_id: $("group-id").value,
    p_title: $("title").value.trim(),
    p_category: $("category").value.toLowerCase(),
    p_amount_paise: totalPaise,
    p_expense_date: $("date").value,
    p_notes: $("note").value.trim() || null,
    p_paid_by: $("paid-by").value,
    p_splits: allocations
  };
  const { data, error } = await supabase.rpc("create_expense_with_splits", args);
  saving = false; $("save-expense").textContent = "Save expense and split →"; updateSummary();
  if (error) { status(`Could not save expense: ${error.message}. Check the setup SQL and Supabase policies.`, "error"); return; }
  status("Expense and member-wise shares saved successfully.", "success");
  setTimeout(() => { location.href = `group-details.html?id=${encodeURIComponent(args.p_group_id)}`; }, 900);
});

init();
