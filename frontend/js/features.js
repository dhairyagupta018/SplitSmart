
import { supabase, API_BASE_URL } from "./supabase-config.js";

const page = document.body.dataset.page;
const app = document.getElementById("app");

const pages = {
    profile: ["My Profile", "Manage your personal and payment information."],
    analytics: ["Analytics", "Understand your shared spending."],
    budgets: ["Budgets", "Set limits and monitor spending."],
    recurring: ["Recurring Expenses", "Keep track of regular payments."],
    scanner: ["Bill Scanner", "Extract bill details for review."],
    assistant: ["AI Assistant", "Describe expenses in your own words."],
    activity: ["Activity History", "Review changes and group activity."],
    hostel: ["Hostel Management", "Manage hostel-related group spending."],
    exports: ["Export Reports", "Download your expense records."],
    settings: ["Settings", "Manage your account preferences."]
};

const featureNav = [
    ["My Profile", "profile.html", "profile"],
    ["Analytics", "analytics.html", "analytics"],
    ["Budgets", "budgets.html", "budgets"],
    ["Recurring Expenses", "recurring.html", "recurring"],
    ["Scan a Bill", "scan-bill.html", "scanner"],
    ["AI Assistant", "ai-assistant.html", "assistant"],
    ["Activity History", "activity.html", "activity"],
    ["Hostel Management", "hostel.html", "hostel"],
    ["Export Reports", "export.html", "exports"],
    ["Settings", "settings.html", "settings"]
];

let currentUser = null;
let groups = [];
let expenses = [];

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function button(text, className = "button", type = "button") {
    const node = el("button", className, text);
    node.type = type;
    return node;
}

function field(labelText, control, full = false) {
    const wrapper = el("div", full ? "field full" : "field");
    wrapper.append(el("label", "", labelText), control);
    return wrapper;
}

function input(id, placeholder = "", type = "text") {
    const node = el("input");
    node.id = id;
    node.type = type;
    node.placeholder = placeholder;
    return node;
}

function select(id, options) {
    const node = el("select");
    node.id = id;

    options.forEach(([value, label]) => {
        const option = el("option", "", label);
        option.value = value;
        node.append(option);
    });

    return node;
}

function textarea(id, placeholder) {
    const node = el("textarea");
    node.id = id;
    node.placeholder = placeholder;
    return node;
}

function panel(title) {
    const box = el("article", "panel");
    box.append(el("h3", "", title));
    return box;
}

function showMessage(message, error = false) {
    let box = document.getElementById("page-message");

    if (!box) {
        box = el("div", "message");
        box.id = "page-message";
        app.prepend(box);
    }

    box.textContent = message;
    box.className = error ? "message show error" : "message show";
}

function money(paise) {
    return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2
    }).format((Number(paise) || 0) / 100);
}

function rupeesToPaise(value) {
    const amount = Number(value);

    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Enter a valid amount greater than zero.");
    }

    return Math.round(amount * 100);
}

function localDateString() {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

function makeShell() {
    app.replaceChildren();

    const shell = el("div", "app-shell");
    const sidebar = el("aside", "sidebar");
    sidebar.id = "sidebar";

    const brand = el("a", "brand", "SplitSmart");
    brand.href = "dashboard.html";

    sidebar.append(
        brand,
        el("div", "workspace-label", "WORKSPACE")
    );

    const mainNav = el("nav", "main-nav");

    const primaryLinks = [
        ["⌂", "Overview", "dashboard.html", "dashboard"],
        ["◫", "My Groups", "groups.html", "groups"],
        ["↗", "Expenses", "expenses.html", "expenses"],
        ["＋", "Create Group", "create-group.html", "create-group"],
        ["⇄", "Settlements", "settlements.html", "settlements"],
        ["▥", "Insights", "insights.html", "insights"],
        ["♧", "Notifications", "notifications.html", "notifications"]
    ];

    primaryLinks.forEach(([icon, label, href, key]) => {
        const link = el(
            "a",
            `nav-link${key === page ? " active" : ""}`
        );

        link.href = href;
        link.append(
            el("span", "nav-icon", icon),
            document.createTextNode(label)
        );

        mainNav.append(link);
    });

    sidebar.append(
        mainNav,
        el("div", "workspace-label", "MANAGE")
    );

    const manageNav = el("nav", "main-nav");

    featureNav.forEach(([label, href, key]) => {
        const link = el(
            "a",
            `nav-link${key === page ? " active" : ""}`,
            label
        );

        link.href = href;
        manageNav.append(link);
    });

    sidebar.append(manageNav);

    const bottom = el("div", "sidebar-bottom");
    const profileButton = button("", "profile-mini");
    profileButton.id = "profile-mini";

    const miniAvatar = el("span", "mini-avatar", "S");
    miniAvatar.id = "mini-avatar";

    const miniUser = el("span", "mini-user");
    const miniName = el("strong", "", "Your account");
    miniName.id = "mini-name";

    const miniUsername = el("small", "", "SplitSmart member");
    miniUsername.id = "mini-username";

    miniUser.append(miniName, miniUsername);
    profileButton.append(miniAvatar, miniUser);

    const logout = button("↪ Log out", "logout-link");
    logout.id = "feature-logout";

    bottom.append(profileButton, logout);
    sidebar.append(bottom);

    const main = el("main", "main-content");
    const topbar = el("header", "topbar");

    const menu = button("☰", "mobile-menu");
    menu.id = "mobile-menu";

    const breadcrumb = el("div", "breadcrumb");
    breadcrumb.append(
        document.createTextNode("Workspace / "),
        el("strong", "", pages[page][0])
    );

    const right = el("div", "topbar-right");
    right.append(el("span", "today-pill", "SplitSmart workspace"));

    const username = el("span", "today-pill", "Loading...");
    username.id = "header-username";

    const avatar = el("img", "top-avatar");
    avatar.id = "header-avatar";
    avatar.alt = "Profile";
    avatar.src = "https://placehold.co/80x80/e9e1f3/594a70?text=S";

    right.append(username, avatar);
    topbar.append(menu, breadcrumb, right);

    const wrap = el("div", "content-wrap");
    const heading = el("section", "page-heading");
    const headingText = el("div");

    headingText.append(
        el("div", "eyebrow", "SPLITSMART WORKSPACE"),
        el("h1", "", pages[page][0]),
        el("p", "", pages[page][1])
    );

    heading.append(headingText);

    const message = el("div", "message");
    message.id = "page-message";

    const content = el("div", "stack");
    content.id = "feature-content";

    wrap.append(
        heading,
        message,
        content,
        el("footer", "footer-note", "SplitSmart · Shared spending, made simpler.")
    );

    main.append(topbar, wrap);
    shell.append(sidebar, main);
    app.append(shell);

    menu.addEventListener("click", () => {
        sidebar.classList.toggle("sidebar-open");
    });

    profileButton.addEventListener("click", () => {
        window.location.href = "profile.html";
    });

    logout.addEventListener("click", async () => {
        const { error } = await supabase.auth.signOut();

        if (error) {
            showMessage(error.message, true);
        } else {
            window.location.href = "login.html";
        }
    });

    return content;
}

async function loadUser() {
    const { data, error } = await supabase.auth.getUser();

    if (error || !data.user) {
        window.location.href = "login.html";
        return null;
    }

    currentUser = data.user;

    const { data: profile } = await supabase
        .from("profiles")
        .select("full_name,username,upi_id,avatar_url,created_at")
        .eq("id", currentUser.id)
        .maybeSingle();

    const name = profile?.full_name || currentUser.email || "User";
    const username = profile?.username
        ? `@${profile.username}`
        : name;

    const headerName = document.getElementById("header-username");
    const headerAvatar = document.getElementById("header-avatar");
    const miniName = document.getElementById("mini-name");
    const miniUsername = document.getElementById("mini-username");
    const miniAvatar = document.getElementById("mini-avatar");

    if (headerName) headerName.textContent = username;

    if (headerAvatar) {
        headerAvatar.src = profile?.avatar_url ||
            "https://placehold.co/80x80/e9e1f3/594a70?text=S";
    }

    if (miniName) miniName.textContent = name;

    if (miniUsername) {
        miniUsername.textContent = profile?.username
            ? `@${profile.username}`
            : "SplitSmart member";
    }

    if (miniAvatar) {
        miniAvatar.textContent = name
            .split(/\s+/)
            .map(part => part[0])
            .slice(0, 2)
            .join("")
            .toUpperCase();
    }

    return profile || {};
}

async function loadGroups() {
    const { data: memberships, error: memberError } = await supabase
        .from("group_members")
        .select("group_id")
        .eq("user_id", currentUser.id);

    if (memberError) throw memberError;

    const ids = [
        ...new Set((memberships || []).map(item => item.group_id))
    ];

    if (!ids.length) {
        groups = [];
        return groups;
    }

    const { data, error } = await supabase
        .from("groups")
        .select("id,name,group_type,created_at")
        .in("id", ids)
        .order("created_at", { ascending: false });

    if (error) throw error;

    groups = data || [];
    return groups;
}

async function loadExpenses(groupIds = null) {
    const ids = groupIds || groups.map(group => group.id);

    if (!ids.length) {
        expenses = [];
        return expenses;
    }

    const { data, error } = await supabase
        .from("expenses")
        .select("id,group_id,created_by,paid_by,title,category,amount_paise,expense_date,notes,created_at")
        .in("group_id", ids)
        .order("expense_date", { ascending: false });

    if (error) throw error;

    expenses = data || [];
    return expenses;
}

function makeGroupSelect(id, includeAll = false) {
    const options = [];

    if (includeAll) {
        options.push(["", "All groups"]);
    }

    groups.forEach(group => {
        options.push([group.id, group.name]);
    });

    return select(id, options);
}

function addStat(parent, label, value, color = "") {
    const box = el("article", `stat ${color}`.trim());
    box.append(
        el("small", "", label),
        el("strong", "", value)
    );

    parent.append(box);
}

function makeTable(headers, rows) {
    const wrap = el("div", "table-wrap");
    const table = document.createElement("table");
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");

    headers.forEach(value => {
        headerRow.append(el("th", "", value));
    });

    thead.append(headerRow);

    const tbody = document.createElement("tbody");

    rows.forEach(row => {
        const tr = document.createElement("tr");

        row.forEach(value => {
            tr.append(el("td", "", String(value ?? "—")));
        });

        tbody.append(tr);
    });

    table.append(thead, tbody);
    wrap.append(table);

    return wrap;
}

function makeEmpty(text) {
    return el("div", "empty", text);
}

async function renderProfile(content) {
    const profile = await loadUser();
    const box = el("div", "grid-2");

    const formPanel = panel("Personal information");
    const form = el("form", "form-grid");

    const name = input("profile-name", "Your full name");
    name.value = profile.full_name || "";

    const username = input("profile-username", "Your unique username");
    username.value = profile.username || "";

    const upi = input("profile-upi", "example@bank");
    upi.value = profile.upi_id || "";

    const avatar = input("profile-avatar", "https://...", "url");
    avatar.value = profile.avatar_url || "";

    const email = input("profile-email", "", "email");
    email.value = currentUser.email || "";
    email.disabled = true;

    form.append(
        field("Full name", name),
        field("Username", username),
        field("Email address", email),
        field("UPI ID", upi),
        field("Profile picture URL", avatar, true)
    );

    const actions = el("div", "field full button-row");
    actions.append(button("Save profile", "button", "submit"));
    form.append(actions);
    formPanel.append(form);

    const preview = panel("Profile preview");
    preview.classList.add("profile-preview");

    const image = el("img", "profile-image");
    image.src = profile.avatar_url ||
        "https://placehold.co/120x120/e9e1f3/594a70?text=User";
    image.alt = "Profile picture";

    preview.append(image);
    preview.append(el("h2", "", profile.full_name || "Your name"));
    preview.append(
        el("p", "muted", profile.username ? `@${profile.username}` : "@username")
    );
    preview.append(
        el("div", "detail-row", `Email: ${currentUser.email || "—"}`)
    );
    preview.append(
        el("div", "detail-row", `UPI ID: ${profile.upi_id || "Not added"}`)
    );
    preview.append(
        el(
            "div",
            "detail-row",
            `Member since: ${profile.created_at
                ? new Date(profile.created_at).toLocaleDateString("en-IN")
                : "—"}`
        )
    );

    form.addEventListener("submit", async event => {
        event.preventDefault();

        const cleanUsername = username.value.trim().replace(/^@/, "");

        if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanUsername)) {
            showMessage(
                "Username must be 3–24 characters and contain only letters, numbers or underscores.",
                true
            );
            return;
        }

        const { error } = await supabase
            .from("profiles")
            .update({
                full_name: name.value.trim(),
                username: cleanUsername,
                upi_id: upi.value.trim() || null,
                avatar_url: avatar.value.trim() || null
            })
            .eq("id", currentUser.id);

        if (error) {
            showMessage(error.message, true);
        } else {
            showMessage("Profile updated successfully.");
        }
    });

    box.append(formPanel, preview);
    content.append(box);
}

async function renderAnalytics(content) {
    await loadGroups();
    await loadExpenses();

    const filter = makeGroupSelect("analytics-group", true);
    const controls = el("div", "panel");
    controls.append(field("Filter by group", filter));
    content.append(controls);

    const stats = el("div", "grid-3");
    const total = expenses.reduce(
        (sum, item) => sum + Number(item.amount_paise || 0),
        0
    );

    addStat(stats, "Total recorded expenses", money(total));
    addStat(stats, "Number of expenses", String(expenses.length), "rose");
    addStat(stats, "Groups", String(groups.length), "blue");
    content.append(stats);

    const chartGrid = el("div", "grid-2");

    const categoryPanel = panel("Spending by category");
    const categoryCanvas = document.createElement("canvas");
    const categoryBox = el("div", "chart-box");
    categoryBox.append(categoryCanvas);
    categoryPanel.append(categoryBox);

    const monthlyPanel = panel("Monthly spending");
    const monthlyCanvas = document.createElement("canvas");
    const monthlyBox = el("div", "chart-box");
    monthlyBox.append(monthlyCanvas);
    monthlyPanel.append(monthlyBox);

    chartGrid.append(categoryPanel, monthlyPanel);
    content.append(chartGrid);

    const recent = panel("Recent expenses");

    recent.append(makeTable(
        ["Expense", "Category", "Date", "Amount"],
        expenses.slice(0, 30).map(item => [
            item.title,
            item.category,
            item.expense_date,
            money(item.amount_paise)
        ])
    ));

    content.append(recent);

    function drawCharts(list) {
        if (typeof Chart === "undefined") {
            showMessage("Charts could not load. Check your internet connection.", true);
            return;
        }

        [categoryCanvas, monthlyCanvas].forEach(canvas => {
            const existing = Chart.getChart(canvas);
            if (existing) existing.destroy();
        });

        const categoryTotals = {};
        const monthTotals = {};

        list.forEach(item => {
            const category = item.category || "Other";

            categoryTotals[category] =
                (categoryTotals[category] || 0) +
                Number(item.amount_paise || 0);

            const month = String(item.expense_date || "").slice(0, 7) || "Unknown";

            monthTotals[month] =
                (monthTotals[month] || 0) +
                Number(item.amount_paise || 0);
        });

        new Chart(categoryCanvas, {
            type: "doughnut",
            data: {
                labels: Object.keys(categoryTotals),
                datasets: [{
                    data: Object.values(categoryTotals).map(value => value / 100)
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false
            }
        });

        const months = Object.keys(monthTotals).sort();

        new Chart(monthlyCanvas, {
            type: "line",
            data: {
                labels: months,
                datasets: [{
                    label: "Expenses (₹)",
                    data: months.map(month => monthTotals[month] / 100),
                    tension: 0.35,
                    fill: true
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false
            }
        });
    }

    drawCharts(expenses);

    filter.addEventListener("change", () => {
        const filtered = filter.value
            ? expenses.filter(item => item.group_id === filter.value)
            : expenses;

        drawCharts(filtered);
    });
}

async function apiHeaders(json = true) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;

    if (!token) {
        throw new Error("Please sign in again.");
    }

    const headers = {
        Authorization: `Bearer ${token}`
    };

    if (json) {
        headers["Content-Type"] = "application/json";
    }

    return headers;
}

async function apiRequest(path, options = {}) {
    const response = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        headers: {
            ...(await apiHeaders(options.body instanceof FormData ? false : true)),
            ...(options.headers || {})
        }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(
            data.detail || data.message || `Request failed (${response.status})`
        );
    }

    return data;
}

async function renderBudgets(content) {
    await loadGroups();

    const intro = panel("Create a budget");
    const form = el("form", "form-grid");

    const name = input("budget-name", "Monthly food budget");
    const group = makeGroupSelect("budget-group");

    const category = select("budget-category", [
        ["all", "All categories"],
        ["Food", "Food"],
        ["Groceries", "Groceries"],
        ["Transport", "Transport"],
        ["Rent", "Rent"],
        ["Electricity", "Electricity"],
        ["Laundry", "Laundry"],
        ["Shopping", "Shopping"],
        ["Other", "Other"]
    ]);

    const limit = input("budget-limit", "Example: 5000", "number");
    limit.min = "0.01";
    limit.step = "0.01";

    const period = select("budget-period", [
        ["monthly", "Monthly"],
        ["weekly", "Weekly"],
        ["yearly", "Yearly"]
    ]);

    const starts = input("budget-starts", "", "date");
    starts.value = localDateString();

    form.append(
        field("Budget name", name),
        field("Group", group),
        field("Category", category),
        field("Limit (₹)", limit),
        field("Period", period),
        field("Starts on", starts)
    );

    const actions = el("div", "field full button-row");
    actions.append(button("Save budget", "button", "submit"));
    form.append(actions);
    intro.append(form);

    const list = panel("Your budgets");
    const listBody = el("div");
    list.append(listBody);

    content.append(intro, list);

    async function refresh() {
        listBody.replaceChildren();

        if (!group.value) {
            listBody.append(makeEmpty("Select a group to view its budgets."));
            return;
        }

        try {
            const rows = await apiRequest(
                `/api/groups/${encodeURIComponent(group.value)}/budgets`
            );

            if (!rows.length) {
                listBody.append(
                    makeEmpty("No budgets have been created for this group.")
                );
                return;
            }

            rows.forEach(item => {
                const row = el("div", "data-row");
                const info = el("div");

                info.append(
                    el("strong", "", item.name),
                    el(
                        "small",
                        "muted",
                        `${item.category || "All categories"} · ${item.period} · starts ${item.starts_on}`
                    )
                );

                row.append(info, el("b", "", money(item.amount_paise)));

                const remove = button("Delete", "button soft");

                remove.addEventListener("click", async () => {
                    try {
                        await apiRequest(`/api/budgets/${item.id}`, {
                            method: "DELETE"
                        });

                        showMessage("Budget deleted.");
                        await refresh();
                    } catch (error) {
                        showMessage(error.message, true);
                    }
                });

                row.append(remove);
                listBody.append(row);
            });
        } catch (error) {
            listBody.append(makeEmpty(error.message));
        }
    }

    group.addEventListener("change", refresh);

    form.addEventListener("submit", async event => {
        event.preventDefault();

        try {
            if (!group.value) {
                throw new Error("Choose a group first.");
            }

            await apiRequest("/api/budgets", {
                method: "POST",
                body: JSON.stringify({
                    name: name.value.trim(),
                    group_id: group.value,
                    category: category.value,
                    amount_paise: rupeesToPaise(limit.value),
                    period: period.value,
                    starts_on: starts.value
                })
            });

            showMessage("Budget saved.");
            form.reset();
            starts.value = localDateString();
            await refresh();
        } catch (error) {
            showMessage(error.message, true);
        }
    });

    await refresh();
}

async function renderRecurring(content) {
    await loadGroups();

    const box = panel("Add recurring expense");
    const form = el("form", "form-grid");

    const title = input("recurring-title", "Monthly hostel rent");
    const amount = input("recurring-amount", "Amount in rupees", "number");
    amount.min = "0.01";
    amount.step = "0.01";

    const group = makeGroupSelect("recurring-group");

    const category = select("recurring-category", [
        ["Rent", "Rent"],
        ["Food", "Food"],
        ["Electricity", "Electricity"],
        ["Internet", "Internet"],
        ["Laundry", "Laundry"],
        ["Other", "Other"]
    ]);

    const frequency = select("recurring-frequency", [
        ["weekly", "Weekly"],
        ["monthly", "Monthly"],
        ["quarterly", "Quarterly"],
        ["yearly", "Yearly"]
    ]);

    const nextDate = input("recurring-date", "", "date");
    nextDate.value = localDateString();

    form.append(
        field("Expense name", title),
        field("Amount (₹)", amount),
        field("Group", group),
        field("Category", category),
        field("Frequency", frequency),
        field("Next due date", nextDate)
    );

    const actions = el("div", "field full");
    actions.append(button("Save recurring expense", "button", "submit"));
    form.append(actions);
    box.append(form);

    const list = panel("Scheduled expenses");
    const processDue = button("Generate due expenses now", "button soft");

    const listBody = el("div");
    list.append(processDue, listBody);
    content.append(box, list);

    processDue.addEventListener("click", async () => {
        if (!group.value) {
            showMessage("Choose a group first.", true);
            return;
        }

        try {
            processDue.disabled = true;

            const result = await apiRequest(
                `/api/groups/${encodeURIComponent(group.value)}/recurring/generate-due`,
                { method: "POST" }
            );

            showMessage(`${result.generated_count || 0} recurring expense(s) generated.`);
            await refresh();
        } catch (error) {
            showMessage(error.message, true);
        } finally {
            processDue.disabled = false;
        }
    });

    async function refresh() {
        listBody.replaceChildren();

        if (!group.value) {
            listBody.append(
                makeEmpty("Select a group to view scheduled expenses.")
            );
            return;
        }

        try {
            const rows = await apiRequest(
                `/api/groups/${encodeURIComponent(group.value)}/recurring`
            );

            if (!rows.length) {
                listBody.append(
                    makeEmpty("No recurring expenses for this group yet.")
                );
                return;
            }

            rows.forEach(item => {
                const row = el("div", "data-row");
                const info = el("div");

                info.append(
                    el("strong", "", item.title),
                    el(
                        "small",
                        "muted",
                        `${item.frequency} · due ${item.next_due} · ${item.is_active ? "Active" : "Paused"}`
                    )
                );

                row.append(info, el("b", "", money(item.amount_paise)));

                const toggle = button(
                    item.is_active ? "Pause" : "Activate",
                    "button soft"
                );

                toggle.addEventListener("click", async () => {
                    try {
                        await apiRequest(
                            `/api/recurring/${item.id}/toggle?active=${!item.is_active}`,
                            { method: "PATCH" }
                        );

                        await refresh();
                    } catch (error) {
                        showMessage(error.message, true);
                    }
                });

                row.append(toggle);
                listBody.append(row);
            });
        } catch (error) {
            listBody.append(makeEmpty(error.message));
        }
    }

    group.addEventListener("change", refresh);

    form.addEventListener("submit", async event => {
        event.preventDefault();

        try {
            if (!group.value) {
                throw new Error("Choose a group.");
            }

            await apiRequest("/api/recurring", {
                method: "POST",
                body: JSON.stringify({
                    title: title.value.trim(),
                    amount_paise: rupeesToPaise(amount.value),
                    group_id: group.value,
                    paid_by: currentUser.id,
                    category: category.value,
                    frequency: frequency.value,
                    next_due: nextDate.value
                })
            });

            showMessage("Recurring expense saved.");
            form.reset();
            nextDate.value = localDateString();
            await refresh();
        } catch (error) {
            showMessage(error.message, true);
        }
    });

    await refresh();
}

/* -------------------------------------------------------
   BILL SCANNER
   Scan receipt -> review details -> create group expense
------------------------------------------------------- */

async function loadBillGroupMembers(groupId) {
    const { data, error } = await supabase.rpc(
        "get_group_member_profiles",
        { p_group_id: groupId }
    );

    if (error) {
        throw new Error(
            "Could not load group members: " + error.message
        );
    }

    return (data || []).map(member => ({
        id: member.id,
        full_name: member.full_name || member.username || "Member",
        username: member.username || ""
    }));
}

function parseReceiptAmount(value) {
    if (value === null || value === undefined || value === "") {
        return null;
    }

    const cleaned = String(value)
        .replace(/[₹,\s]/g, "")
        .replace(/[^\d.-]/g, "");

    const parsed = Number(cleaned);

    return Number.isFinite(parsed) && parsed > 0
        ? parsed
        : null;
}

async function renderScanner(content) {
    await loadGroups();

    const box = panel("Upload a receipt");
    const upload = el("div", "upload-area");

    upload.append(
        el("h3", "", "Choose a bill or receipt"),
        el(
            "p",
            "muted",
            "Upload a JPG, PNG, WEBP or PDF receipt. Review the extracted details before saving the expense."
        )
    );

    const group = makeGroupSelect("bill-group");
    const file = input("bill-file", "", "file");

    file.accept = "image/png,image/jpeg,image/webp,application/pdf";

    upload.append(
        field("Select group", group),
        field("Receipt file", file)
    );

    box.append(upload);

    const scan = button("Scan receipt", "button");
    box.append(scan);

    const resultPanel = panel("Extracted bill details");
    resultPanel.id = "bill-result";

    resultPanel.append(
        makeEmpty("Select a group and upload a receipt to begin.")
    );

    content.append(box, resultPanel);

    scan.addEventListener("click", async () => {
        if (!group.value) {
            showMessage("Choose a group first.", true);
            return;
        }

        if (!file.files || !file.files.length) {
            showMessage("Select a receipt first.", true);
            return;
        }

        const selected = file.files[0];

        if (selected.size > 10 * 1024 * 1024) {
            showMessage("File must be smaller than 10 MB.", true);
            return;
        }

        const allowedTypes = [
            "image/jpeg",
            "image/png",
            "image/webp",
            "application/pdf"
        ];

        if (!allowedTypes.includes(selected.type)) {
            showMessage("Upload a JPG, PNG, WEBP or PDF file.", true);
            return;
        }

        const selectedGroupId = group.value;
        const formData = new FormData();

        formData.append("file", selected);
        formData.append("group_id", selectedGroupId);

        try {
            scan.disabled = true;
            scan.textContent = "Scanning...";

            resultPanel.replaceChildren(
                el("p", "muted", "Scanning receipt. Please wait...")
            );

            const response = await fetch(
                `${API_BASE_URL}/api/bills/scan`,
                {
                    method: "POST",
                    headers: await apiHeaders(false),
                    body: formData
                }
            );

            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(
                    data.detail || "Bill scanning failed."
                );
            }

            if (data.duplicate) {
                resultPanel.replaceChildren(
                    el("h3", "", "Possible duplicate receipt"),
                    el(
                        "p",
                        "message show error",
                        data.notice || "This receipt was already scanned."
                    )
                );

                if (data.duplicate_receipt) {
                    const previous = data.duplicate_receipt;

                    resultPanel.append(
                        el(
                            "p",
                            "muted",
                            `Previously scanned: ${previous.merchant || "Unknown merchant"} · ${previous.created_at || ""}`
                        )
                    );
                }

                return;
            }

            const members = await loadBillGroupMembers(selectedGroupId);

            if (!members.length) {
                throw new Error("No group members were found.");
            }

            renderBillExpenseForm(
                resultPanel,
                data,
                members,
                selectedGroupId
            );

        } catch (error) {
            resultPanel.replaceChildren(
                el("p", "message show error", error.message)
            );

            showMessage(error.message, true);

        } finally {
            scan.disabled = false;
            scan.textContent = "Scan receipt";
        }
    });
}

function renderBillExpenseForm(resultPanel, data, members, groupId) {
    resultPanel.replaceChildren();

    resultPanel.append(
        el("h3", "", "Review and save group expense"),
        el(
            "p",
            "muted",
            "Verify the extracted information. Choose who paid and which members should share this expense."
        )
    );

    const title = input("bill-expense-title", "Expense title");
    title.value = data.merchant || "Scanned bill";

    const category = select("bill-expense-category", [
        ["Food", "Food"],
        ["Groceries", "Groceries"],
        ["Transport", "Transport"],
        ["Rent", "Rent"],
        ["Electricity", "Electricity"],
        ["Laundry", "Laundry"],
        ["Internet", "Internet / Wi-Fi"],
        ["Shopping", "Shopping"],
        ["Maintenance", "Maintenance"],
        ["Other", "Other"]
    ]);

    const amount = input(
        "bill-expense-amount",
        "Total amount in rupees",
        "number"
    );

    amount.min = "0.01";
    amount.step = "0.01";

    const detectedTotal = parseReceiptAmount(data.total);

    if (detectedTotal !== null) {
        amount.value = detectedTotal.toFixed(2);
    }

    const date = input("bill-expense-date", "", "date");

    const extractedDate = data.date
        ? String(data.date).slice(0, 10)
        : "";

    date.value = /^\d{4}-\d{2}-\d{2}$/.test(extractedDate)
        ? extractedDate
        : localDateString();

    const payer = select(
        "bill-expense-payer",
        members.map(member => [
            member.id,
            `${member.full_name}${member.username ? ` (@${member.username})` : ""}`
        ])
    );

    if (currentUser && members.some(member => member.id === currentUser.id)) {
        payer.value = currentUser.id;
    }

    const splitBox = el("div", "bill-split-members");
    splitBox.append(
        el("h4", "", "Split expense between")
    );

    const checkboxes = [];

    members.forEach(member => {
        const label = el("label", "bill-member-option");

        const checkbox = input(
            `bill-member-${member.id}`,
            "",
            "checkbox"
        );

        checkbox.value = member.id;
        checkbox.checked = true;

        label.append(
            checkbox,
            el(
                "span",
                "",
                `${member.full_name}${member.username ? ` (@${member.username})` : ""}`
            )
        );

        splitBox.append(label);
        checkboxes.push(checkbox);
    });

    const receiptInfo = panel("Extracted receipt information");

    const details = [
        ["Merchant", data.merchant],
        ["Invoice number", data.invoice_number],
        ["Receipt date", data.date],
        ["Subtotal", data.subtotal],
        ["Tax", data.tax],
        ["Discount", data.discount],
        ["Service charge", data.service_charge],
        ["Payment method", data.payment_method]
    ];

    details.forEach(([label, value]) => {
        receiptInfo.append(
            el(
                "div",
                "detail-row",
                `${label}: ${value ?? "Not detected"}`
            )
        );
    });

    if (Array.isArray(data.items) && data.items.length) {
        receiptInfo.append(
            el("h4", "", "Detected items")
        );

        receiptInfo.append(
            makeTable(
                ["Item", "Quantity", "Unit price", "Total"],
                data.items.map(item => [
                    item.name || "—",
                    item.quantity ?? "—",
                    item.unit_price ?? "—",
                    item.total ?? "—"
                ])
            )
        );
    }

    const notes = textarea(
        "bill-expense-notes",
        "Additional notes (optional)"
    );

    const save = button(
        "Save expense to selected group",
        "button"
    );

    resultPanel.append(
        receiptInfo,
        field("Expense title", title),
        field("Category", category),
        field("Total amount (₹)", amount),
        field("Expense date", date),
        field("Paid by", payer),
        splitBox,
        field("Notes", notes, true),
        el(
            "p",
            "muted",
            "The expense will be saved only after you click the button below."
        ),
        save
    );

    save.addEventListener("click", async () => {
        try {
            if (!title.value.trim()) {
                throw new Error("Enter an expense title.");
            }

            const amountPaise = rupeesToPaise(amount.value);

            if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
                throw new Error("Enter a valid expense amount.");
            }

            if (!date.value) {
                throw new Error("Select the expense date.");
            }

            if (!payer.value) {
                throw new Error("Select who paid for this expense.");
            }

            const selectedMembers = checkboxes
                .filter(checkbox => checkbox.checked)
                .map(checkbox => checkbox.value);

            if (!selectedMembers.length) {
                throw new Error(
                    "Select at least one member to split the expense."
                );
            }

            // Split in paise to avoid floating-point rounding errors.
            const base = Math.floor(
                amountPaise / selectedMembers.length
            );

            const remainder = amountPaise % selectedMembers.length;

            const splits = selectedMembers.map((user_id, index) => ({
                user_id,
                amount_paise: base + (index < remainder ? 1 : 0)
            }));

            const receiptNotes = [
                "Scanned receipt",
                data.invoice_number
                    ? `Invoice: ${data.invoice_number}`
                    : "",
                data.merchant
                    ? `Merchant: ${data.merchant}`
                    : "",
                notes.value.trim()
            ].filter(Boolean).join(" | ");

            save.disabled = true;
            save.textContent = "Saving expense...";

            const { data: savedExpense, error } = await supabase.rpc(
                "create_expense_with_splits",
                {
                    p_group_id: groupId,
                    p_title: title.value.trim(),
                    p_category: category.value,
                    p_amount_paise: amountPaise,
                    p_expense_date: date.value,
                    p_notes: receiptNotes,
                    p_paid_by: payer.value,
                    p_splits: splits
                }
            );

            if (error) {
                throw new Error(error.message);
            }

            showMessage("Scanned bill saved as a group expense.");

            resultPanel.replaceChildren(
                el("h3", "", "Expense saved successfully"),
                el(
                    "p",
                    "message show",
                    "Your scanned receipt has been added to the selected group."
                ),
                el(
                    "p",
                    "detail-row",
                    `Amount: ${money(amountPaise)}`
                ),
                el(
                    "p",
                    "detail-row",
                    `Paid by: ${payer.options[payer.selectedIndex]?.text || "Selected member"}`
                ),
                el(
                    "p",
                    "detail-row",
                    `Members sharing: ${selectedMembers.length}`
                )
            );

            const link = el("a", "button", "Open group");
            link.href =
                "group-details.html?id=" + encodeURIComponent(groupId);

            resultPanel.append(link);

        } catch (error) {
            showMessage(
                "Could not save expense: " + error.message,
                true
            );

            save.disabled = false;
            save.textContent = "Save expense to selected group";
        }
    });
}

/* -------------------------------------------------------
   AI ASSISTANT
------------------------------------------------------- */

async function renderAssistant(content) {
    const box = panel("Talk to SplitSmart");

    box.append(
        el(
            "p",
            "muted",
            "Describe expenses in English, Hindi or Roman Hinglish. The assistant will show a proposed interpretation before an expense is saved."
        )
    );

    const chat = el("div", "chat-box");
    chat.id = "chat-messages";

    chat.append(
        el(
            "div",
            "chat-message",
            "Hello! Describe an expense, for example: “Aaj 500 ka khana maine pay kiya.”"
        )
    );

    box.append(chat);

    const form = el("form", "form-grid");
    const message = textarea(
        "assistant-message",
        "Type your expense in English, Hindi or Hinglish..."
    );

    form.append(field("Your message", message, true));

    const actions = el("div", "field full");
    const send = button("Send message", "button", "submit");

    actions.append(send);
    form.append(actions);
    box.append(form);

    form.addEventListener("submit", async event => {
        event.preventDefault();

        const text = message.value.trim();

        if (!text) return;

        chat.append(el("div", "chat-message mine", text));
        message.value = "";

        try {
            const response = await fetch(
                `${API_BASE_URL}/api/ai/expense-parse`,
                {
                    method: "POST",
                    headers: await apiHeaders(),
                    body: JSON.stringify({ message: text })
                }
            );

            const data = await response.json();

            if (!response.ok) {
                throw new Error(
                    data.detail || "AI assistant is not connected yet."
                );
            }

            const preview = el("div", "chat-message");

            const summary =
                data.summary ||
                data.interpretation ||
                "I prepared a proposed expense interpretation.";

            preview.append(el("strong", "", summary));

            if (data.proposed_expense) {
                const details = data.proposed_expense;

                preview.append(
                    el(
                        "p",
                        "",
                        `Title: ${details.title || "—"} · Amount: ${details.amount_rupees ?? "—"} · Category: ${details.category || "—"}`
                    )
                );

                preview.append(
                    el(
                        "p",
                        "muted",
                        "This is a preview only. No expense has been saved."
                    )
                );
            } else {
                preview.append(
                    el("pre", "muted", JSON.stringify(data, null, 2))
                );
            }

            chat.append(preview);
            chat.scrollTop = chat.scrollHeight;

        } catch (error) {
            chat.append(
                el("div", "chat-message", error.message)
            );

            chat.scrollTop = chat.scrollHeight;
        }
    });

    content.append(box);
}

/* -------------------------------------------------------
   ACTIVITY HISTORY
------------------------------------------------------- */

async function renderActivity(content) {
    await loadGroups();

    const box = panel("Recent group activity");
    const group = makeGroupSelect("activity-group");

    box.append(field("Group", group));

    const list = el("div");
    box.append(list);
    content.append(box);

    async function refresh() {
        list.replaceChildren();

        if (!group.value) {
            list.append(
                makeEmpty("Choose a group to view its activity.")
            );
            return;
        }

        try {
            const rows = await apiRequest(
                `/api/groups/${encodeURIComponent(group.value)}/activity?limit=100`
            );

            if (!rows.length) {
                list.append(
                    makeEmpty("No activity has been recorded for this group yet.")
                );
                return;
            }

            list.append(
                makeTable(
                    ["Activity", "When"],
                    rows.map(item => [
                        item.description ||
                            item.action ||
                            item.event_type ||
                            "Group activity",
                        item.created_at
                            ? new Date(item.created_at).toLocaleString("en-IN")
                            : "—"
                    ])
                )
            );

        } catch (error) {
            list.append(makeEmpty(error.message));
        }
    }

    group.addEventListener("change", refresh);
    await refresh();
}

/* -------------------------------------------------------
   HOSTEL MANAGEMENT
------------------------------------------------------- */

async function renderHostel(content) {
    await loadGroups();

    const hostelGroups = groups.filter(
        group => group.group_type === "hostel"
    );

    const group = select(
        "hostel-group",
        hostelGroups.map(item => [item.id, item.name])
    );

    const chooser = panel("Select hostel group");
    chooser.append(field("Hostel group", group));
    content.append(chooser);

    if (!hostelGroups.length) {
        chooser.append(
            makeEmpty(
                "No hostel groups found. Create a group and choose the Hostel group type."
            )
        );
        return;
    }

    const detailsPanel = panel("Hostel information");
    const detailsForm = el("form", "form-grid");

    const hostelName = input("hostel-name", "Hostel name");
    const block = input("hostel-block", "Block name");
    const floor = input("hostel-floor", "Floor name");
    const year = input("hostel-year", "2026–27");

    detailsForm.append(
        field("Hostel name", hostelName),
        field("Block", block),
        field("Floor", floor),
        field("Academic year", year)
    );

    const saveDetails = button(
        "Save hostel information",
        "button",
        "submit"
    );

    const detailsActions = el("div", "field full");
    detailsActions.append(saveDetails);
    detailsForm.append(detailsActions);
    detailsPanel.append(detailsForm);

    const roomPanel = panel("Room allocation");
    const roomForm = el("form", "form-grid");

    const roomCode = input("hostel-room-code", "e.g. A-204");
    const capacity = input("hostel-room-capacity", "4", "number");

    capacity.value = "4";
    capacity.min = "1";
    capacity.max = "30";

    const roomFloor = input("hostel-room-floor", "Floor (optional)");

    roomForm.append(
        field("Room number", roomCode),
        field("Capacity", capacity),
        field("Floor", roomFloor)
    );

    const createRoom = button("Add room", "button", "submit");
    const roomActions = el("div", "field full");

    roomActions.append(createRoom);
    roomForm.append(roomActions);
    roomPanel.append(roomForm);

    const roomsBody = el("div");
    roomPanel.append(roomsBody);

    const assignmentPanel = panel("Assign a registered member");
    const assignForm = el("form", "form-grid");

    const roomSelect = select("hostel-assign-room", []);
    const memberSelect = select("hostel-assign-member", []);

    assignForm.append(
        field("Room", roomSelect),
        field("Member", memberSelect)
    );

    const assignButton = button(
        "Assign member",
        "button",
        "submit"
    );

    const assignActions = el("div", "field full");
    assignActions.append(assignButton);
    assignForm.append(assignActions);
    assignmentPanel.append(assignForm);

    content.append(detailsPanel, roomPanel, assignmentPanel);

    let hostelData = {
        rooms: [],
        members: [],
        assignments: []
    };

    async function refresh() {
        if (!group.value) return;

        try {
            hostelData = await apiRequest(
                `/api/groups/${encodeURIComponent(group.value)}/hostel`
            );

            const details = hostelData.details || {};

            hostelName.value = details.hostel_name || "";
            block.value = details.block_name || "";
            floor.value = details.floor_name || "";
            year.value = details.academic_year || "";

            roomSelect.replaceChildren();

            hostelData.rooms.forEach(room => {
                roomSelect.append(
                    new Option(
                        `${room.room_code} (${room.capacity} beds)`,
                        room.id
                    )
                );
            });

            memberSelect.replaceChildren();

            (hostelData.members || []).forEach(member => {
                memberSelect.append(
                    new Option(
                        `${member.full_name || member.username || "Member"} ${member.username ? `@${member.username}` : ""}`,
                        member.id
                    )
                );
            });

            roomsBody.replaceChildren();

            if (!hostelData.rooms.length) {
                roomsBody.append(makeEmpty("No rooms added yet."));
            }

            hostelData.rooms.forEach(room => {
                const assignments = hostelData.assignments.filter(
                    item => item.room_id === room.id
                );

                const row = el("article", "data-row");
                const info = el("div");

                info.append(
                    el("strong", "", room.room_code),
                    el(
                        "small",
                        "muted",
                        `${assignments.length}/${room.capacity} occupied${room.floor_name ? ` · ${room.floor_name}` : ""}`
                    )
                );

                row.append(info);

                if (assignments.length) {
                    const names = assignments.map(assignment => {
                        const person = (hostelData.members || []).find(
                            member => member.id === assignment.user_id
                        );

                        return person?.full_name ||
                            person?.username ||
                            "Member";
                    });

                    row.append(
                        el("span", "muted", names.join(", "))
                    );
                }

                assignments.forEach(assignment => {
                    const person = (hostelData.members || []).find(
                        member => member.id === assignment.user_id
                    );

                    const remove = button(
                        `Remove ${person?.full_name || "member"}`,
                        "button soft"
                    );

                    remove.addEventListener("click", async () => {
                        try {
                            await apiRequest(
                                `/api/hostel/rooms/${room.id}/members/${assignment.user_id}`,
                                { method: "DELETE" }
                            );

                            await refresh();
                        } catch (error) {
                            showMessage(error.message, true);
                        }
                    });

                    row.append(remove);
                });

                roomsBody.append(row);
            });

        } catch (error) {
            roomsBody.replaceChildren(makeEmpty(error.message));
        }
    }

    group.addEventListener("change", refresh);

    detailsForm.addEventListener("submit", async event => {
        event.preventDefault();

        try {
            await apiRequest(
                `/api/groups/${encodeURIComponent(group.value)}/hostel/details`,
                {
                    method: "PUT",
                    body: JSON.stringify({
                        hostel_name: hostelName.value.trim() || null,
                        block_name: block.value.trim() || null,
                        floor_name: floor.value.trim() || null,
                        academic_year: year.value.trim() || null
                    })
                }
            );

            showMessage("Hostel information saved.");

        } catch (error) {
            showMessage(error.message, true);
        }
    });

    roomForm.addEventListener("submit", async event => {
        event.preventDefault();

        try {
            if (!group.value) {
                throw new Error("Choose a hostel group first.");
            }

            await apiRequest("/api/hostel/rooms", {
                method: "POST",
                body: JSON.stringify({
                    group_id: group.value,
                    room_code: roomCode.value.trim(),
                    capacity: Number(capacity.value),
                    floor_name: roomFloor.value.trim() || null
                })
            });

            roomForm.reset();
            capacity.value = "4";

            showMessage("Room added.");
            await refresh();

        } catch (error) {
            showMessage(error.message, true);
        }
    });

    assignForm.addEventListener("submit", async event => {
        event.preventDefault();

        if (!roomSelect.value || !memberSelect.value) {
            showMessage("Choose a room and member.", true);
            return;
        }

        try {
            await apiRequest(
                `/api/hostel/rooms/${roomSelect.value}/assign`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        user_id: memberSelect.value
                    })
                }
            );

            showMessage("Member assigned to room.");
            await refresh();

        } catch (error) {
            showMessage(error.message, true);
        }
    });

    await refresh();
}

/* -------------------------------------------------------
   EXPORT REPORTS
------------------------------------------------------- */

async function renderExports(content) {
    await loadGroups();
    await loadExpenses();

    const box = panel("Export your expense records");

    box.append(
        el(
            "p",
            "muted",
            "Download expenses visible to your signed-in account. CSV is available directly. PDF uses your browser's print dialog."
        )
    );

    const groupFilter = makeGroupSelect("export-group", true);
    box.append(field("Group filter", groupFilter));

    const actions = el("div", "button-row");

    const csvButton = button("Download CSV", "button");
    const pdfButton = button("Print / Save as PDF", "button soft");

    actions.append(csvButton, pdfButton);
    box.append(actions);
    content.append(box);

    function selectedExpenses() {
        return groupFilter.value
            ? expenses.filter(item => item.group_id === groupFilter.value)
            : expenses;
    }

    csvButton.addEventListener("click", () => {
        const rows = [
            ["Title", "Category", "Date", "Amount (INR)", "Notes"],
            ...selectedExpenses().map(item => [
                item.title,
                item.category,
                item.expense_date,
                (Number(item.amount_paise || 0) / 100).toFixed(2),
                item.notes || ""
            ])
        ];

        const csv = rows.map(row =>
            row.map(value =>
                `"${String(value ?? "").replaceAll('"', '""')}"`
            ).join(",")
        ).join("\r\n");

        const blob = new Blob(
            [csv],
            { type: "text/csv;charset=utf-8;" }
        );

        const url = URL.createObjectURL(blob);
        const link = el("a");

        link.href = url;
        link.download = "splitsmart-expenses.csv";

        document.body.append(link);
        link.click();
        link.remove();

        URL.revokeObjectURL(url);
    });

    pdfButton.addEventListener("click", () => {
        const rows = selectedExpenses();
        const printWindow = window.open("", "_blank");

        if (!printWindow) {
            showMessage(
                "Allow pop-ups to create the print report.",
                true
            );
            return;
        }

        const report = document.createElement("div");
        const heading = document.createElement("h1");

        heading.textContent = "SplitSmart Expense Report";
        report.append(heading);

        rows.forEach(item => {
            const line = document.createElement("p");

            line.textContent =
                `${item.expense_date} | ${item.title} | ${item.category} | ${money(item.amount_paise)}`;

            report.append(line);
        });

        printWindow.document.body.append(report);
        printWindow.document.title = "SplitSmart Expense Report";
        printWindow.focus();
        printWindow.print();
    });
}

/* -------------------------------------------------------
   SETTINGS
------------------------------------------------------- */

async function renderSettings(content) {
    const box = panel("Notification preferences");

    box.append(
        el(
            "p",
            "muted",
            "Choose which in-app updates SplitSmart should send to your account."
        )
    );

    const preferenceNames = [
        ["group_updates", "Group invitations and membership updates"],
        ["expense_updates", "New and updated expenses"],
        ["settlement_updates", "Settlement and payment updates"],
        ["reminders", "Group reminders"],
        [
            "email_notifications",
            "Email notifications (preference only; email delivery requires a configured provider)"
        ]
    ];

    const controls = {};

    preferenceNames.forEach(([key, label]) => {
        const wrapper = el("label", "preference-row");
        const check = input(`pref-${key}`, "", "checkbox");

        controls[key] = check;

        wrapper.append(check, el("span", "", label));
        box.append(wrapper);
    });

    const save = button("Save notification preferences", "button");

    box.append(save);
    content.append(box);

    try {
        const prefs = await apiRequest("/api/notification-preferences");

        preferenceNames.forEach(([key]) => {
            controls[key].checked = prefs[key] !== false;
        });

    } catch (error) {
        showMessage(error.message, true);
    }

    save.addEventListener("click", async () => {
        try {
            const payload = {};

            preferenceNames.forEach(([key]) => {
                payload[key] = controls[key].checked;
            });

            await apiRequest("/api/notification-preferences", {
                method: "PUT",
                body: JSON.stringify(payload)
            });

            showMessage("Notification preferences saved.");

        } catch (error) {
            showMessage(error.message, true);
        }
    });

    await loadGroups();

    const reminderPanel = panel("Group reminders");
    const group = makeGroupSelect("reminder-group");
    const title = input("reminder-title", "Electricity bill due");
    const message = textarea("reminder-message", "Reminder details...");
    const remindAt = input("reminder-at", "", "datetime-local");

    const reminderForm = el("form", "form-grid");

    reminderForm.append(
        field("Group", group),
        field("Reminder title", title),
        field("Message", message, true),
        field("Remind at", remindAt)
    );

    const create = button("Schedule reminder", "button", "submit");
    const runDue = button("Deliver due reminders now", "button soft");

    const actions = el("div", "field full button-row");
    actions.append(create, runDue);
    reminderForm.append(actions);

    const remindersBody = el("div");

    reminderPanel.append(reminderForm, remindersBody);
    content.append(reminderPanel);

    async function refreshReminders() {
        remindersBody.replaceChildren();

        if (!group.value) {
            remindersBody.append(
                makeEmpty("Choose a group to view reminders.")
            );
            return;
        }

        try {
            const rows = await apiRequest(
                `/api/groups/${encodeURIComponent(group.value)}/reminders`
            );

            if (!rows.length) {
                remindersBody.append(
                    makeEmpty("No reminders scheduled for this group.")
                );
                return;
            }

            remindersBody.append(
                makeTable(
                    ["Reminder", "Scheduled", "Status"],
                    rows.map(row => [
                        row.title,
                        new Date(row.remind_at).toLocaleString("en-IN"),
                        row.delivered_at ? "Delivered" : "Scheduled"
                    ])
                )
            );

        } catch (error) {
            remindersBody.append(makeEmpty(error.message));
        }
    }

    group.addEventListener("change", refreshReminders);

    reminderForm.addEventListener("submit", async event => {
        event.preventDefault();

        if (!group.value || !remindAt.value) {
            showMessage(
                "Choose a group and reminder date/time.",
                true
            );
            return;
        }

        try {
            await apiRequest(
                `/api/groups/${encodeURIComponent(group.value)}/reminders`,
                {
                    method: "POST",
                    body: JSON.stringify({
                        title: title.value.trim(),
                        message: message.value.trim(),
                        remind_at: new Date(remindAt.value).toISOString()
                    })
                }
            );

            showMessage("Reminder scheduled.");
            reminderForm.reset();

            await refreshReminders();

        } catch (error) {
            showMessage(error.message, true);
        }
    });

    runDue.addEventListener("click", async () => {
        try {
            const result = await apiRequest(
                "/api/reminders/process-due",
                { method: "POST" }
            );

            showMessage(
                `${result.delivered_reminders || 0} due reminder(s) delivered.`
            );

            await refreshReminders();

        } catch (error) {
            showMessage(error.message, true);
        }
    });

    await refreshReminders();

    const security = panel("Account security");

    security.append(
        el(
            "p",
            "muted",
            "Your login and account security are managed by Supabase Authentication."
        )
    );

    const passwordButton = button(
        "Send password reset email",
        "button soft"
    );

    passwordButton.addEventListener("click", async () => {
        const email = currentUser.email;

        if (!email) {
            showMessage(
                "No email address is available for this account.",
                true
            );
            return;
        }

        const { error } = await supabase.auth.resetPasswordForEmail(
            email,
            {
                redirectTo: `${window.location.origin}/update-password.html`
            }
        );

        if (error) {
            showMessage(error.message, true);
        } else {
            showMessage(
                "Password reset email requested. Check your inbox."
            );
        }
    });

    security.append(passwordButton);
    content.append(security);
}

/* -------------------------------------------------------
   PAGE INITIALIZATION
------------------------------------------------------- */

async function start() {
    if (!pages[page]) {
        app.textContent = "Unknown page.";
        return;
    }

    const content = makeShell();

    try {
        await loadUser();

        if (!currentUser) return;

        const renderers = {
            profile: renderProfile,
            analytics: renderAnalytics,
            budgets: renderBudgets,
            recurring: renderRecurring,
            scanner: renderScanner,
            assistant: renderAssistant,
            activity: renderActivity,
            hostel: renderHostel,
            exports: renderExports,
            settings: renderSettings
        };

        await renderers[page](content);

    } catch (error) {
        showMessage(
            error.message || "Something went wrong while loading this page.",
            true
        );
    }
}

start();
