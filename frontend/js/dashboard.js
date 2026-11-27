
import { supabase } from "./supabase-config.js";

const $ = id => document.getElementById(id);

let currentUser = null;
let profile = null;
let groups = [];
let expenses = [];
let splitRows = [];
let expenseChart = null;

function money(paise) {
    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2
    }).format((Number(paise) || 0) / 100);
}

function showMessage(message, isError = false) {
    const box = $("dashboard-message");
    box.textContent = message;
    box.className = isError ? "message show error" : "message show";
}

function clearMessage() {
    const box = $("dashboard-message");
    box.textContent = "";
    box.className = "message";
}

function safeText(value) {
    return String(value ?? "");
}

async function loadCurrentUser() {
    const { data, error } = await supabase.auth.getUser();

    if (error || !data.user) {
        window.location.href = "login.html";
        return false;
    }

    currentUser = data.user;
    return true;
}

async function loadProfile() {
    const { data, error } = await supabase
        .from("profiles")
        .select("id,full_name,username,upi_id,avatar_url,created_at")
        .eq("id", currentUser.id)
        .maybeSingle();

    if (error) throw error;

    profile = data || {};

    const name = profile.full_name || "User";
    const username = profile.username
        ? `@${profile.username}`
        : currentUser.email || "Your account";

    $("welcome-name").textContent = name;
    $("welcome-username").textContent = username;
    $("welcome-title").textContent = `Hello, ${name.split(" ")[0]}!`;

    $("user-avatar").src = profile.avatar_url ||
        "https://placehold.co/80x80/e9e1f3/594a70?text=User";

    $("user-avatar").alt = name;
}

async function loadGroups() {
    const { data: memberships, error: membershipError } = await supabase
        .from("group_members")
        .select("group_id")
        .eq("user_id", currentUser.id);

    if (membershipError) throw membershipError;

    const groupIds = [
        ...new Set((memberships || []).map(item => item.group_id))
    ];

    if (!groupIds.length) {
        groups = [];
        return;
    }

    const { data, error } = await supabase
        .from("groups")
        .select("id,name,group_type,created_at")
        .in("id", groupIds)
        .order("created_at", { ascending: false });

    if (error) throw error;

    groups = data || [];
}

async function loadExpenses() {
    const groupIds = groups.map(group => group.id);

    if (!groupIds.length) {
        expenses = [];
        splitRows = [];
        return;
    }

    const { data, error } = await supabase
        .from("expenses")
        .select(`
            id,
            group_id,
            created_by,
            paid_by,
            title,
            category,
            amount_paise,
            expense_date,
            notes,
            created_at
        `)
        .in("group_id", groupIds)
        .order("expense_date", { ascending: false });

    if (error) throw error;

    expenses = data || [];

    const expenseIds = expenses.map(item => item.id);

    if (!expenseIds.length) {
        splitRows = [];
        return;
    }

    const { data: splits, error: splitError } = await supabase
        .from("expense_splits")
        .select("expense_id,user_id,amount_paise")
        .in("expense_id", expenseIds);

    if (splitError) {
        splitRows = [];
        showMessage(
            "Expenses loaded, but split details could not be loaded. Your net balance may be incomplete.",
            true
        );
        return;
    }

    splitRows = splits || [];
}

function renderStats() {
    const totalExpense = expenses.reduce(
        (sum, item) => sum + Number(item.amount_paise || 0),
        0
    );

    const totalPaid = expenses.reduce((sum, item) => {
        if (item.paid_by === currentUser.id) {
            return sum + Number(item.amount_paise || 0);
        }
        return sum;
    }, 0);

    const totalShare = splitRows.reduce((sum, item) => {
        if (item.user_id === currentUser.id) {
            return sum + Number(item.amount_paise || 0);
        }
        return sum;
    }, 0);

    const netBalance = totalPaid - totalShare;

    $("total-groups").textContent = String(groups.length);
    $("total-expenses").textContent = money(totalExpense);
    $("total-paid").textContent = money(totalPaid);
    $("net-balance").textContent = money(netBalance);

    const description = $("balance-description");

    if (netBalance > 0) {
        description.textContent = "Others owe you, before settlements";
    } else if (netBalance < 0) {
        description.textContent = "You owe others, before settlements";
    } else {
        description.textContent = "Your recorded paid and share amounts match";
    }
}

function renderGroups() {
    const container = $("groups-list");
    container.replaceChildren();

    if (!groups.length) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = "You have not joined any groups yet.";
        container.append(empty);
        return;
    }

    groups.slice(0, 6).forEach(group => {
        const row = document.createElement("a");
        row.className = "group-row";
        row.href = `group-details.html?id=${encodeURIComponent(group.id)}`;

        const info = document.createElement("div");
        info.className = "group-info";

        const name = document.createElement("strong");
        name.textContent = group.name;

        const date = document.createElement("small");
        date.textContent = group.created_at
            ? `Created ${new Date(group.created_at).toLocaleDateString("en-IN")}`
            : "Group";

        info.append(name, date);

        const type = document.createElement("span");
        type.className = "group-type";
        type.textContent = group.group_type === "hostel"
            ? "Hostel"
            : "Personal";

        row.append(info, type);
        container.append(row);
    });
}

function renderRecentExpenses() {
    const container = $("recent-expenses");
    container.replaceChildren();

    if (!expenses.length) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.textContent = "No expenses have been recorded yet.";
        container.append(empty);
        return;
    }

    const groupNames = new Map(
        groups.map(group => [group.id, group.name])
    );

    expenses.slice(0, 6).forEach(item => {
        const row = document.createElement("div");
        row.className = "expense-row";

        const info = document.createElement("div");
        info.className = "expense-info";

        const title = document.createElement("strong");
        title.textContent = item.title || "Untitled expense";

        const detail = document.createElement("small");
        const date = item.expense_date
            ? new Date(`${item.expense_date}T00:00:00`).toLocaleDateString("en-IN")
            : "Date unavailable";

        detail.textContent =
            `${groupNames.get(item.group_id) || "Group"} · ${date}`;

        info.append(title, detail);

        const amount = document.createElement("span");
        amount.className = "expense-amount";
        amount.textContent = money(item.amount_paise);

        row.append(info, amount);
        container.append(row);
    });
}

function renderExpenseChart() {
    const canvas = $("expense-chart");
    const empty = $("chart-empty");

    if (expenseChart) {
        expenseChart.destroy();
        expenseChart = null;
    }

    if (!expenses.length) {
        canvas.classList.add("hidden");
        empty.classList.remove("hidden");
        return;
    }

    canvas.classList.remove("hidden");
    empty.classList.add("hidden");

    if (typeof Chart === "undefined") {
        showMessage("Chart library did not load. Check your internet connection.", true);
        return;
    }

    const totals = {};

    expenses.forEach(item => {
        const category = item.category || "Other";
        totals[category] =
            (totals[category] || 0) + Number(item.amount_paise || 0);
    });

    const labels = Object.keys(totals);
    const values = Object.values(totals).map(value => value / 100);

    expenseChart = new Chart(canvas, {
        type: "doughnut",
        data: {
            labels,
            datasets: [{
                data: values,
                backgroundColor: [
                    "#b6a4ce",
                    "#dbaeb9",
                    "#a9bfd4",
                    "#e6c7aa",
                    "#c8b9d8",
                    "#d9c5ce",
                    "#a9b8c8"
                ],
                borderWidth: 3,
                borderColor: "#fffdfa",
                hoverOffset: 5
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: "67%",
            plugins: {
                legend: {
                    position: "bottom",
                    labels: {
                        usePointStyle: true,
                        pointStyle: "circle",
                        padding: 16,
                        font: {
                            family: "DM Sans",
                            size: 11
                        }
                    }
                },
                tooltip: {
                    callbacks: {
                        label(context) {
                            return `${context.label}: ${money(
                                Math.round(context.raw * 100)
                            )}`;
                        }
                    }
                }
            }
        }
    });
}

async function logout() {
    const { error } = await supabase.auth.signOut();

    if (error) {
        showMessage(error.message, true);
        return;
    }

    window.location.href = "login.html";
}

async function initializeDashboard() {
    try {
        clearMessage();

        const authenticated = await loadCurrentUser();
        if (!authenticated) return;

        await loadProfile();
        await loadGroups();
        await loadExpenses();

        renderStats();
        renderGroups();
        renderRecentExpenses();
        renderExpenseChart();

    } catch (error) {
        showMessage(
            error.message || "Unable to load dashboard information.",
            true
        );

        $("groups-list").textContent = "Could not load groups.";
        $("recent-expenses").textContent = "Could not load expenses.";
    }
}

$("logout-button").addEventListener("click", logout);

initializeDashboard();
