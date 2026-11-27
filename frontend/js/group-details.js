import { supabase } from "./supabase-config.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(window.location.search);
const groupId = params.get("id");
let currentUser = null;
let isAdmin = false;
let existingMemberIds = new Set();

function showNotice(message, type = "error") {
  const box = $("notice");
  box.textContent = message;
  box.className = `notice show ${type}`;
}
function clearNotice() {
  $("notice").textContent = "";
  $("notice").className = "notice";
}
function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
  }[c]));
}
function avatarMarkup(person) {
  if (person.avatar_url) {
    return `<span class="avatar"><img src="${escapeHtml(person.avatar_url)}" alt=""></span>`;
  }
  const initial = (person.full_name || person.username || "?").trim().charAt(0).toUpperCase();
  return `<span class="avatar">${escapeHtml(initial)}</span>`;
}
function renderMembers(members) {
  $("member-count").textContent = members.length;
  if (!members.length) {
    $("members-list").innerHTML = `<div class="empty-state">No members are listed in this group yet.</div>`;
    return;
  }
  $("members-list").innerHTML = members.map((m) => `
    <div class="member-row">
      ${avatarMarkup(m)}
      <div class="member-copy">
        <span class="member-name">${escapeHtml(m.full_name || m.username || "SplitSmart member")}</span>
        <span class="member-username">@${escapeHtml(m.username || "username unavailable")}</span>
      </div>
      <span class="role-pill">${escapeHtml(m.role || "member")}</span>
    </div>
  `).join("");
  existingMemberIds = new Set(members.map((m) => m.id));
}
async function loadPage() {
  if (!groupId) {
    showNotice("This page needs a group ID. Open it from a group card.", "error");
    $("group-name").textContent = "Group not selected";
    $("members-list").innerHTML = "";
    return;
  }
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError || !sessionData.session) {
    window.location.href = "login.html";
    return;
  }
  currentUser = sessionData.session.user;

  const { data: group, error: groupError } = await supabase
    .from("groups")
    .select("id,name,group_type,created_by")
    .eq("id", groupId)
    .single();

  if (groupError) {
    showNotice(`Could not load this group: ${groupError.message}`);
    $("group-name").textContent = "Group unavailable";
    return;
  }
  $("group-name").textContent = group.name;
  $("group-meta").textContent = `${group.group_type || "Personal"} group`;
  isAdmin = group.created_by === currentUser.id;

  const { data: roster, error: rosterError } = await supabase.rpc("get_group_member_profiles", {
    p_group_id: groupId
  });
  if (rosterError) {
    showNotice(`Could not load members: ${rosterError.message}`);
    $("members-list").innerHTML = "";
    return;
  }
  renderMembers(roster || []);
  if (!isAdmin) {
    $("open-add-member").hidden = true;
  }
}
async function searchUsers() {
  clearNotice();
  const term = $("username-search").value.trim().replace(/^@/, "");
  const results = $("search-results");
  if (term.length < 2) {
    results.innerHTML = `<div class="empty-state">Enter at least 2 characters to search.</div>`;
    return;
  }
  $("search-button").disabled = true;
  $("search-button").textContent = "Searching…";
  const { data, error } = await supabase.rpc("search_profiles_by_username", {
    search_term: term
  });
  $("search-button").disabled = false;
  $("search-button").textContent = "Search";
  if (error) {
    results.innerHTML = `<div class="empty-state">Search failed: ${escapeHtml(error.message)}</div>`;
    return;
  }
  const users = (data || []).filter((u) => !existingMemberIds.has(u.id));
  if (!users.length) {
    results.innerHTML = `<div class="empty-state">No new registered users found for “${escapeHtml(term)}”.</div>`;
    return;
  }
  results.innerHTML = users.map((u) => `
    <div class="result-row">
      ${avatarMarkup(u)}
      <div class="result-copy">
        <span class="result-name">${escapeHtml(u.full_name || u.username)}</span>
        <span class="result-username">@${escapeHtml(u.username)}</span>
      </div>
      <button class="secondary-button add-user-button" type="button"
        data-user-id="${escapeHtml(u.id)}" data-username="${escapeHtml(u.username)}">Add</button>
    </div>
  `).join("");
  results.querySelectorAll(".add-user-button").forEach((button) => {
    button.addEventListener("click", () => addUser(button.dataset.userId, button.dataset.username, button));
  });
}
async function addUser(userId, username, button) {
  clearNotice();
  button.disabled = true;
  button.textContent = "Adding…";
  const { error } = await supabase.from("group_members").insert({
    group_id: groupId,
    user_id: userId,
    role: "member"
  });
  if (error) {
    button.disabled = false;
    button.textContent = "Add";
    showNotice(error.code === "23505"
      ? `@${username} is already a member of this group.`
      : `Could not add @${username}: ${error.message}`);
    return;
  }
  existingMemberIds.add(userId);
  showNotice(`@${username} has been added to this group. The same group will appear in their account.`, "success");
  await loadRosterOnly();
  button.closest(".result-row")?.remove();
}
async function loadRosterOnly() {
  const { data, error } = await supabase.rpc("get_group_member_profiles", {
    p_group_id: groupId
  });
  if (error) {
    showNotice(`Member added, but roster refresh failed: ${error.message}`);
    return;
  }
  renderMembers(data || []);
}
$("open-add-member").addEventListener("click", () => {
  $("add-member-panel").hidden = false;
  $("username-search").focus();
});
$("close-add-member").addEventListener("click", () => {
  $("add-member-panel").hidden = true;
});
$("search-button").addEventListener("click", searchUsers);
$("username-search").addEventListener("keydown", (event) => {
  if (event.key === "Enter") searchUsers();
});
loadPage().catch((error) => showNotice(error.message || "Unexpected error loading group."));
