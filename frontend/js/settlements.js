
import { supabase } from './supabase-config.js';

const $ = (id) => document.getElementById(id);

const money = (paise) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR'
  }).format((Number(paise) || 0) / 100);

let currentUser = null;
let currentGroupId = null;
let people = new Map();
let settlements = [];
let isLoading = false;

function showStatus(message, type = 'info') {
  const el = $('page-status');
  el.textContent = message;
  el.className = `notice ${type}`;
  el.hidden = false;
}

function clearStatus() {
  $('page-status').hidden = true;
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function displayName(id) {
  const person = people.get(id);

  return person?.full_name ||
    (person?.username ? `@${person.username}` : 'SplitSmart member');
}

function makeUpiLink(settlement) {
  const payee = people.get(settlement.payee_id);
  const upi = payee?.upi_id;

  if (!upi) return '';

  const params = new URLSearchParams({
    pa: upi,
    pn: displayName(settlement.payee_id),
    am: (Number(settlement.amount_paise) / 100).toFixed(2),
    cu: 'INR',
    tn: settlement.note || 'SplitSmart settlement'
  });

  return `upi://pay?${params.toString()}`;
}

async function init() {
  const {
    data: { user },
    error
  } = await supabase.auth.getUser();

  if (error || !user) {
    location.href = 'login.html';
    return;
  }

  currentUser = user;

  const { data: memberships, error: memberError } =
    await supabase
      .from('group_members')
      .select('group_id')
      .eq('user_id', user.id);

  if (memberError) {
    showStatus(memberError.message, 'error');
    return;
  }

  const ids = [
    ...new Set((memberships || []).map(x => x.group_id))
  ];

  if (!ids.length) {
    $('group-select').innerHTML =
      '<option value="">No groups yet</option>';

    renderEmpty('Create or join a group to view settlements.');
    return;
  }

  const { data: groups, error: groupError } =
    await supabase
      .from('groups')
      .select('id,name')
      .in('id', ids)
      .order('created_at', { ascending: false });

  if (groupError) {
    showStatus(groupError.message, 'error');
    return;
  }

  $('group-select').innerHTML = (groups || [])
    .map(group =>
      `<option value="${escapeHtml(group.id)}">${escapeHtml(group.name)}</option>`
    )
    .join('');

  const requested =
    new URLSearchParams(location.search).get('group_id');

  if (requested && ids.includes(requested)) {
    $('group-select').value = requested;
  }

  $('group-select').addEventListener('change', () =>
    loadGroup($('group-select').value)
  );

  await loadGroup($('group-select').value);
}

function renderEmpty(message) {
  $('suggestions').innerHTML =
    `<div class="empty-state">${escapeHtml(message)}</div>`;

  $('history').innerHTML =
    '<div class="empty-state">No settlement activity yet.</div>';
}

async function loadGroup(groupId) {
  if (!groupId || isLoading) return;

  isLoading = true;
  currentGroupId = groupId;
  clearStatus();

  $('suggestions').innerHTML =
    '<div class="empty-state">Calculating group balances…</div>';

  try {
    const [
      rosterRes,
      expenseRes,
      splitRes,
      settlementRes
    ] = await Promise.all([
      supabase.rpc('get_group_payment_profiles', {
        p_group_id: groupId
      }),

      supabase
        .from('expenses')
        .select('id,paid_by,amount_paise,expense_date,title')
        .eq('group_id', groupId),

      supabase
        .from('expense_splits')
        .select('expense_id,user_id,amount_paise'),

      supabase
        .from('settlements')
        .select(`
          id,
          group_id,
          payer_id,
          payee_id,
          amount_paise,
          status,
          note,
          created_at,
          paid_at,
          confirmed_by,
          confirmed_at
        `)
        .eq('group_id', groupId)
        .order('created_at', { ascending: false })
    ]);

    const failed = [
      rosterRes,
      expenseRes,
      splitRes,
      settlementRes
    ].find(result => result.error);

    if (failed) {
      showStatus(failed.error.message, 'error');
      renderEmpty('Unable to load settlement data.');
      return;
    }

    people = new Map(
      (rosterRes.data || []).map(person => [
        person.id,
        person
      ])
    );

    const expenses = expenseRes.data || [];

    const expenseIds = new Set(
      expenses.map(expense => expense.id)
    );

    const splits = (splitRes.data || []).filter(
      split => expenseIds.has(split.expense_id)
    );

    settlements = settlementRes.data || [];

    const balances = new Map();

    const add = (id, value) => {
      balances.set(
        id,
        (balances.get(id) || 0) + value
      );
    };

    // Actual expense payments.
    for (const expense of expenses) {
      add(
        expense.paid_by,
        Number(expense.amount_paise) || 0
      );
    }

    // Actual expense shares.
    for (const split of splits) {
      add(
        split.user_id,
        -(Number(split.amount_paise) || 0)
      );
    }

    // Only confirmed settlements affect actual balances.
    for (const settlement of settlements) {
      if (settlement.status === 'confirmed') {
        const amount = Number(settlement.amount_paise) || 0;

        add(settlement.payer_id, amount);
        add(settlement.payee_id, -amount);
      }
    }

    // Pending payments reserve their amount for suggestions only.
    // They do NOT change the actual balances displayed above.
    const availableBalances = new Map(balances);

    for (const settlement of settlements) {
      if (
        settlement.status === 'pending' ||
        settlement.status === 'marked_paid'
      ) {
        const amount = Number(settlement.amount_paise) || 0;

        availableBalances.set(
          settlement.payer_id,
          (availableBalances.get(settlement.payer_id) || 0) + amount
        );

        availableBalances.set(
          settlement.payee_id,
          (availableBalances.get(settlement.payee_id) || 0) - amount
        );
      }
    }

    const suggestions = makeSuggestions(availableBalances);
    const myNet = balances.get(currentUser.id) || 0;

    $('you-owe').textContent = money(
      Math.max(0, -myNet)
    );

    $('owed-to-you').textContent = money(
      Math.max(0, myNet)
    );

    $('pending-count').textContent = String(
      settlements.filter(settlement =>
        ['pending', 'marked_paid'].includes(settlement.status) &&
        (
          settlement.payer_id === currentUser.id ||
          settlement.payee_id === currentUser.id
        )
      ).length
    );

    renderSuggestions(suggestions);
    renderHistory();

  } catch (error) {
    showStatus(error.message || 'Unable to load settlements.', 'error');
  } finally {
    isLoading = false;
  }
}

// Matches debtors and creditors to minimize transfers.
function makeSuggestions(balances) {
  const debtors = [];
  const creditors = [];

  for (const [id, value] of balances) {
    if (value < -1) {
      debtors.push({
        id,
        amount: -value
      });
    } else if (value > 1) {
      creditors.push({
        id,
        amount: value
      });
    }
  }

  debtors.sort((a, b) => b.amount - a.amount);
  creditors.sort((a, b) => b.amount - a.amount);

  const result = [];

  let i = 0;
  let j = 0;

  while (
    i < debtors.length &&
    j < creditors.length
  ) {
    const amount = Math.min(
      debtors[i].amount,
      creditors[j].amount
    );

    if (amount > 0) {
      result.push({
        payer_id: debtors[i].id,
        payee_id: creditors[j].id,
        amount_paise: Math.round(amount)
      });
    }

    debtors[i].amount -= amount;
    creditors[j].amount -= amount;

    if (debtors[i].amount < 1) i++;
    if (creditors[j].amount < 1) j++;
  }

  return result;
}

function renderSuggestions(items) {
  if (!items.length) {
    $('suggestions').innerHTML =
      '<div class="empty-state">No additional payments need to be started. Check settlement history for payments awaiting confirmation.</div>';

    return;
  }

  $('suggestions').innerHTML = items.map((item, index) => {
    const isMe = item.payer_id === currentUser.id;

    return `
      <article class="transfer-row">

        <div class="transfer-main">
          <div class="transfer-title">
            ${escapeHtml(displayName(item.payer_id))}
            <span class="muted">pays</span>
            ${escapeHtml(displayName(item.payee_id))}
          </div>

          <div class="transfer-meta">
            ${
              isMe
                ? 'You need to pay this member'
                : item.payee_id === currentUser.id
                  ? 'This member needs to pay you'
                  : 'Suggested group settlement'
            }
          </div>
        </div>

        <strong class="amount">
          ${money(item.amount_paise)}
        </strong>

        <div class="row-actions">
          ${
            isMe
              ? `<button class="btn btn-primary"
                   type="button"
                   data-start="${index}">
                   Start Payment
                 </button>`
              : ''
          }
        </div>

      </article>
    `;
  }).join('');

  $('suggestions')
    .querySelectorAll('[data-start]')
    .forEach(button => {
      button.addEventListener('click', async () => {
        const item = items[Number(button.dataset.start)];

        button.disabled = true;
        button.textContent = 'Creating…';

        await createSettlement(item);
      });
    });
}

async function createSettlement(item) {
  if (!item || item.payer_id !== currentUser.id) {
    return;
  }

  const { data, error } = await supabase.rpc(
    'create_settlement',
    {
      p_group_id: currentGroupId,
      p_payee_id: item.payee_id,
      p_amount_paise: item.amount_paise,
      p_note: 'SplitSmart group settlement'
    }
  );

  if (error) {
    showStatus(error.message, 'error');
    await loadGroup(currentGroupId);
    return;
  }

  showStatus(
    'Payment record created. Open the UPI link in settlement history to pay.',
    'success'
  );

  await loadGroup(currentGroupId);
}

function getStatusLabel(status) {
  const labels = {
    pending: 'Awaiting payment',
    marked_paid: 'Awaiting receiver confirmation',
    confirmed: 'Confirmed',
    rejected: 'Rejected',
    cancelled: 'Cancelled'
  };

  return labels[status] || status;
}

function renderHistory() {
  if (!settlements.length) {
    $('history').innerHTML =
      '<div class="empty-state">No settlement activity yet.</div>';

    return;
  }

  $('history').innerHTML = settlements.map(settlement => {
    const date = new Date(
      settlement.created_at
    ).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });

    let action = '';

    // Sender: payment is created but not yet marked as sent.
    if (
      settlement.status === 'pending' &&
      settlement.payer_id === currentUser.id
    ) {
      const upiUrl = makeUpiLink(settlement);

      action = `
        <div class="settlement-actions">
          ${
            upiUrl
              ? `<a class="btn btn-primary"
                   href="${escapeHtml(upiUrl)}">
                   Pay via UPI
                 </a>`
              : `<span class="small-note">
                   Receiver has not added a UPI ID.
                 </span>`
          }

          <button class="btn btn-soft"
            type="button"
            data-paid="${escapeHtml(settlement.id)}">
            I Have Sent
          </button>
        </div>
      `;
    }

    // Receiver: sender has marked the payment as sent.
    if (
      settlement.status === 'marked_paid' &&
      settlement.payee_id === currentUser.id
    ) {
      action = `
        <div class="settlement-actions">
          <button class="btn btn-primary"
            type="button"
            data-confirm="${escapeHtml(settlement.id)}">
            Confirm Received
          </button>

          <button class="btn btn-soft"
            type="button"
            data-reject="${escapeHtml(settlement.id)}">
            Reject
          </button>
        </div>
      `;
    }

    let extraMessage = '';

    if (
      settlement.status === 'pending' &&
      settlement.payer_id !== currentUser.id
    ) {
      extraMessage = 'Waiting for the sender to make the payment.';
    }

    if (
      settlement.status === 'marked_paid' &&
      settlement.payer_id === currentUser.id
    ) {
      extraMessage = 'Waiting for the receiver to confirm the payment.';
    }

    if (settlement.status === 'rejected') {
      extraMessage = 'The receiver rejected this payment claim. A new payment can be started if money is still owed.';
    }

    if (settlement.status === 'confirmed') {
      extraMessage = 'Payment received and group balances updated.';
    }

    return `
      <article class="history-row">

        <div class="transfer-main">
          <div class="transfer-title">
            ${escapeHtml(displayName(settlement.payer_id))}
            →
            ${escapeHtml(displayName(settlement.payee_id))}
          </div>

          <div class="small-note">
            ${date}
            ${
              settlement.note
                ? ` · ${escapeHtml(settlement.note)}`
                : ''
            }
          </div>

          ${
            extraMessage
              ? `<div class="small-note">${escapeHtml(extraMessage)}</div>`
              : ''
          }
        </div>

        <div class="right">
          <strong class="amount">
            ${money(settlement.amount_paise)}
          </strong>

          <span class="status ${escapeHtml(settlement.status)}">
            ${escapeHtml(getStatusLabel(settlement.status))}
          </span>

          ${action}
        </div>

      </article>
    `;
  }).join('');

  $('history')
    .querySelectorAll('[data-paid]')
    .forEach(button => {
      button.addEventListener('click', () =>
        updateStatus(
          'mark_settlement_paid',
          {
            p_settlement_id: button.dataset.paid
          },
          'You marked the payment as sent. The receiver must confirm it.'
        )
      );
    });

  $('history')
    .querySelectorAll('[data-confirm]')
    .forEach(button => {
      button.addEventListener('click', () =>
        updateStatus(
          'confirm_settlement_received',
          {
            p_settlement_id: button.dataset.confirm
          },
          'Payment confirmed. Group balances have been updated.'
        )
      );
    });

  $('history')
    .querySelectorAll('[data-reject]')
    .forEach(button => {
      button.addEventListener('click', () => {
        const confirmed = window.confirm(
          'Are you sure you did not receive this payment?'
        );

        if (!confirmed) return;

        updateStatus(
          'reject_settlement',
          {
            p_settlement_id: button.dataset.reject
          },
          'Payment claim rejected. The outstanding balance remains unchanged.'
        );
      });
    });
}

async function updateStatus(fn, args, success) {
  const { error } = await supabase.rpc(fn, args);

  if (error) {
    showStatus(error.message, 'error');
    return;
  }

  showStatus(success, 'success');

  await loadGroup(currentGroupId);
}

init();
