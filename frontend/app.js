const state = {
  dashboard: null,
  statusFilter: 'all',
  pendingAction: null,
  sellDialog: null,
  pollingTimer: null
};

const money = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  maximumFractionDigits: 0
});

const elements = {
  refreshBtn: document.querySelector('#refreshBtn'),
  venueSelect: document.querySelector('#venueSelect'),
  statusFilter: document.querySelector('#statusFilter'),
  performanceForm: document.querySelector('#performanceForm'),
  formMessage: document.querySelector('#formMessage'),
  performanceList: document.querySelector('#performanceList'),
  orderList: document.querySelector('#orderList'),
  totalPerformances: document.querySelector('#totalPerformances'),
  sellingCount: document.querySelector('#sellingCount'),
  revenue: document.querySelector('#revenue'),
  pendingCheckin: document.querySelector('#pendingCheckin'),
  actionDialog: document.querySelector('#actionDialog'),
  actionForm: document.querySelector('#actionForm'),
  dialogTitle: document.querySelector('#dialogTitle'),
  dialogBody: document.querySelector('#dialogBody'),
  dialogSubmit: document.querySelector('#dialogSubmit')
};

async function request(path, options = {}) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await response.json();
  if (!response.ok) {
    const err = new Error(data.error || '请求失败');
    err.code = data.code || null;
    err.details = data.details || null;
    throw err;
  }
  return data;
}

function applyStockSnapshot(performanceId, snapshot) {
  if (!state.dashboard || !snapshot) return;
  const idx = state.dashboard.performances.findIndex(p => p.id === performanceId);
  if (idx < 0) return;
  const perf = state.dashboard.performances[idx];
  if (snapshot.ticketTypes && Array.isArray(snapshot.ticketTypes)) {
    const ticketMap = new Map(snapshot.ticketTypes.map(t => [t.id, t]));
    perf.ticketTypes = (perf.ticketTypes || []).map(orig => {
      const snap = ticketMap.get(orig.id);
      if (!snap) return orig;
      return {
        ...orig,
        sold: snap.sold,
        remaining: snap.remaining,
        soldOut: snap.soldOut
      };
    });
    perf.soldTotal = perf.ticketTypes.reduce((s, t) => s + t.sold, 0);
    perf.remaining = Math.max(0, perf.ticketTotal - perf.soldTotal);
    perf.allSoldOut = perf.ticketTypes.every(t => t.remaining <= 0);
  }
  if (typeof snapshot.remaining === 'number') {
    perf.remaining = snapshot.remaining;
  }
  state.dashboard.activePerformances = state.dashboard.performances
    .filter(item => !['cancelled', 'settled'].includes(item.status))
    .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
}

async function refreshPerformanceDetail(performanceId) {
  try {
    const performance = await request(`/api/performances/${performanceId}`);
    if (state.dashboard) {
      const idx = state.dashboard.performances.findIndex(p => p.id === performanceId);
      if (idx >= 0) {
        state.dashboard.performances[idx] = performance;
        state.dashboard.activePerformances = state.dashboard.performances
          .filter(item => !['cancelled', 'settled'].includes(item.status))
          .sort((a, b) => String(a.startAt).localeCompare(String(b.startAt)));
        const perfOrderIds = new Set(state.dashboard.orders
          .filter(o => o.performanceId === performanceId)
          .map(o => o.id));
        state.dashboard.orders = state.dashboard.orders.filter(o => !perfOrderIds.has(o.id));
        const perfWithLabels = performance.orders ? performance.orders.map(order => ({
          ...order,
          performanceTitle: performance.title,
          ticketTypeName: performance.ticketTypes?.find(t => t.id === order.ticketTypeId)?.name || ''
        })) : [];
        state.dashboard.orders = [...perfWithLabels, ...state.dashboard.orders];
        state.dashboard.orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        state.dashboard.stats = {
          totalPerformances: state.dashboard.performances.length,
          selling: state.dashboard.performances.filter(item => item.status === 'selling').length,
          revenue: state.dashboard.performances.reduce((sum, item) => sum + item.revenue, 0),
          pendingCheckin: state.dashboard.performances.reduce((sum, item) => sum + Math.max(0, item.soldTotal - item.checkedInTotal), 0)
        };
      }
    }
    return performance;
  } catch (e) {
    return null;
  }
}

function formatDateTime(value) {
  if (!value) return '';
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getBadgeClass(status) {
  if (status === 'settled' || status === 'finished') return 'done';
  if (status === 'planned' || status === 'locked') return 'warning';
  return '';
}

async function loadDashboard() {
  state.dashboard = await request('/api/dashboard');
  render();
}

function renderStats() {
  const stats = state.dashboard.stats;
  elements.totalPerformances.textContent = stats.totalPerformances;
  elements.sellingCount.textContent = stats.selling;
  elements.revenue.textContent = money.format(stats.revenue);
  elements.pendingCheckin.textContent = stats.pendingCheckin;
}

function renderVenueOptions() {
  elements.venueSelect.innerHTML = state.dashboard.venues
    .map(venue => `<option value="${venue.id}">${escapeHtml(venue.name)} · ${venue.capacity}人</option>`)
    .join('');
}

function renderStatusOptions() {
  const current = elements.statusFilter.value || 'all';
  elements.statusFilter.innerHTML = [
    '<option value="all">全部状态</option>',
    ...Object.entries(state.dashboard.statuses).map(([value, label]) => `<option value="${value}">${label}</option>`)
  ].join('');
  elements.statusFilter.value = current;
}

function renderPerformances() {
  const performances = state.dashboard.performances.filter(item => {
    return state.statusFilter === 'all' || item.status === state.statusFilter;
  });

  if (!performances.length) {
    elements.performanceList.innerHTML = '<div class="empty">暂无排期</div>';
    return;
  }

  elements.performanceList.innerHTML = performances.map(item => {
    const allSoldOut = typeof item.allSoldOut === 'boolean'
      ? item.allSoldOut
      : item.ticketTypes.every(t => (t.remaining ?? (t.total - t.sold)) <= 0);
    return `
    <article class="performance-card" data-performance-id="${item.id}">
      <div class="card-head">
        <div>
          <h3>${escapeHtml(item.title)}</h3>
          <p class="meta">
            ${escapeHtml(item.venue?.name || '')} · ${formatDateTime(item.startAt)} - ${formatDateTime(item.endAt)}<br />
            ${escapeHtml(item.organizer)} · ${escapeHtml(item.contactName)} ${escapeHtml(item.contactPhone)}
          </p>
        </div>
        <div class="badges">
          ${allSoldOut && item.status !== 'finished' && item.status !== 'cancelled' && item.status !== 'settled' ? '<span class="badge sold-out">售罄</span>' : ''}
          <span class="badge ${getBadgeClass(item.status)}">${escapeHtml(item.statusLabel)}</span>
        </div>
      </div>
      <div class="ticket-meter">
        <span>票量<strong>${item.ticketTotal}</strong></span>
        <span>已售<strong>${item.soldTotal}</strong></span>
        <span>已核销<strong>${item.checkedInTotal}</strong></span>
        <span>票房<strong>${money.format(item.revenue)}</strong></span>
      </div>
      <div class="ticket-list">
        ${item.ticketTypes.map(ticket => {
          const remain = typeof ticket.remaining === 'number' ? ticket.remaining : Math.max(0, ticket.total - ticket.sold);
          const soldOut = typeof ticket.soldOut === 'boolean' ? ticket.soldOut : remain <= 0;
          return `<span class="ticket-pill ${soldOut ? 'sold-out' : ''}">${escapeHtml(ticket.name)} ${money.format(ticket.price)} · ${ticket.sold}/${ticket.total}${soldOut ? ' · 售罄' : ''}</span>`;
        }).join('')}
      </div>
      <div class="card-actions">
        <button class="primary-btn" data-action="sell" data-id="${item.id}" ${allSoldOut ? 'disabled' : ''}>售票</button>
        <button class="secondary-btn" data-action="finish" data-id="${item.id}">结束</button>
        <button class="secondary-btn" data-action="settle" data-id="${item.id}">结算</button>
        <button class="danger-btn" data-action="cancel" data-id="${item.id}">取消</button>
      </div>
    </article>
  `}).join('');
}

function renderOrders() {
  if (!state.dashboard.orders.length) {
    elements.orderList.innerHTML = '<div class="empty">暂无订单</div>';
    return;
  }

  elements.orderList.innerHTML = state.dashboard.orders.slice(0, 6).map(order => {
    const remaining = order.quantity - order.checkedIn;
    return `
      <article class="order-card">
        <div class="order-head">
          <div>
            <strong>${escapeHtml(order.buyerName)} · ${escapeHtml(order.checkCode)}</strong>
            <p class="order-meta">
              ${escapeHtml(order.performanceTitle)} · ${escapeHtml(order.ticketTypeName)} · ${order.quantity}张 · ${money.format(order.amount)}<br />
              已核销 ${order.checkedIn}/${order.quantity} · ${escapeHtml(order.channel)}
            </p>
          </div>
          <button class="secondary-btn" data-action="checkin" data-id="${order.id}" ${remaining <= 0 ? 'disabled' : ''}>核销</button>
        </div>
      </article>
    `;
  }).join('');
}

function render() {
  if (!state.dashboard) return;
  renderStats();
  renderVenueOptions();
  renderStatusOptions();
  renderPerformances();
  renderOrders();
}

function getTicketTypes(formData) {
  const names = formData.getAll('ticketName');
  const prices = formData.getAll('ticketPrice');
  const totals = formData.getAll('ticketTotal');
  return names.map((name, index) => ({
    name,
    price: Number(prices[index] || 0),
    total: Number(totals[index] || 0)
  })).filter(item => item.name && item.total > 0);
}

async function handlePerformanceSubmit(event) {
  event.preventDefault();
  elements.formMessage.textContent = '';
  const formData = new FormData(elements.performanceForm);
  const payload = Object.fromEntries(formData.entries());
  payload.ticketTypes = getTicketTypes(formData);

  try {
    await request('/api/performances', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    elements.performanceForm.reset();
    elements.performanceForm.ticketName[0].value = '普通票';
    elements.performanceForm.ticketPrice[0].value = '128';
    elements.performanceForm.ticketTotal[0].value = '80';
    elements.performanceForm.ticketName[1].value = '学生票';
    elements.performanceForm.ticketPrice[1].value = '88';
    elements.performanceForm.ticketTotal[1].value = '20';
    elements.formMessage.textContent = '已保存排期';
    await loadDashboard();
  } catch (error) {
    elements.formMessage.textContent = error.message;
  }
}

function findPerformance(id) {
  return state.dashboard.performances.find(item => item.id === id);
}

function findOrder(id) {
  return state.dashboard.orders.find(item => item.id === id);
}

function openSellDialog(initialPerformance) {
  const performanceId = initialPerformance.id;
  state.sellDialog = {
    performanceId,
    performance: initialPerformance,
    errorMessage: null,
    refreshTimer: null
  };

  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    const payload = Object.fromEntries(formData.entries());
    const result = await request('/api/orders', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    if (state.dashboard && result.performance) {
      const idx = state.dashboard.performances.findIndex(p => p.id === performanceId);
      if (idx >= 0) {
        state.dashboard.performances[idx] = result.performance;
      }
    }
    if (result.order) {
      const perf = findPerformance(performanceId);
      const newOrder = {
        ...result.order,
        performanceTitle: perf?.title || '',
        ticketTypeName: perf?.ticketTypes?.find(t => t.id === result.order.ticketTypeId)?.name || ''
      };
      state.dashboard.orders = [newOrder, ...state.dashboard.orders];
      state.dashboard.orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    }
    state.dashboard.stats = {
      totalPerformances: state.dashboard.performances.length,
      selling: state.dashboard.performances.filter(item => item.status === 'selling').length,
      revenue: state.dashboard.performances.reduce((sum, item) => sum + item.revenue, 0),
      pendingCheckin: state.dashboard.performances.reduce((sum, item) => sum + Math.max(0, item.soldTotal - item.checkedInTotal), 0)
    };
    renderPerformances();
    renderStats();
    renderOrders();
    return result;
  };

  async function pollRefresh() {
    if (!state.sellDialog || state.sellDialog.performanceId !== performanceId) return;
    const fresh = await refreshPerformanceDetail(performanceId);
    if (fresh && state.sellDialog && state.sellDialog.performanceId === performanceId) {
      state.sellDialog.performance = fresh;
      try {
        renderSellDialog(fresh);
        renderPerformances();
        renderStats();
        renderOrders();
      } catch (e) {}
    }
  }

  renderSellDialog(initialPerformance);
  state.sellDialog.refreshTimer = setInterval(pollRefresh, 1500);

  const originalClose = elements.actionDialog.close.bind(elements.actionDialog);
  elements.actionDialog.close = function() {
    if (state.sellDialog && state.sellDialog.refreshTimer) {
      clearInterval(state.sellDialog.refreshTimer);
      state.sellDialog.refreshTimer = null;
    }
    state.sellDialog = null;
    elements.actionDialog.close = originalClose;
    return originalClose();
  };

  elements.actionDialog.showModal();
}

function openCheckinDialog(order) {
  const remaining = order.quantity - order.checkedIn;
  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    await request(`/api/orders/${order.id}/checkin`, {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(formData.entries()))
    });
  };
  elements.dialogTitle.textContent = '入场核销';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <label>
        核销数量
        <input name="quantity" type="number" min="1" max="${remaining}" step="1" value="${remaining}" required />
      </label>
      <label>
        操作人
        <input name="operator" value="前台" required />
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

function openSettleDialog(performance) {
  state.pendingAction = async () => {
    const formData = new FormData(elements.actionForm);
    await request(`/api/performances/${performance.id}/settle`, {
      method: 'POST',
      body: JSON.stringify(Object.fromEntries(formData.entries()))
    });
  };
  const venueFee = performance.venue?.baseRent || 0;
  elements.dialogTitle.textContent = '结算场次';
  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <label>
        场租
        <input name="venueFee" type="number" min="0" step="1" value="${venueFee}" required />
      </label>
      <label>
        结算备注
        <textarea name="note" rows="3" placeholder="扣费、补贴或线下约定"></textarea>
      </label>
    </div>
  `;
  elements.actionDialog.showModal();
}

async function setPerformanceStatus(performanceId, status) {
  await request(`/api/performances/${performanceId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status })
  });
  await loadDashboard();
}

async function handleListClick(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;
  const id = button.dataset.id;

  if (action === 'sell') {
    openSellDialog(findPerformance(id));
  }
  if (action === 'checkin') {
    openCheckinDialog(findOrder(id));
  }
  if (action === 'settle') {
    openSettleDialog(findPerformance(id));
  }
  if (action === 'finish') {
    await setPerformanceStatus(id, 'finished');
  }
  if (action === 'cancel') {
    await setPerformanceStatus(id, 'cancelled');
  }
}

async function handleDialogSubmit(event) {
  event.preventDefault();
  if (!state.pendingAction) return;
  try {
    await state.pendingAction();
    state.pendingAction = null;
    if (state.sellDialog && state.sellDialog.refreshTimer) {
      clearInterval(state.sellDialog.refreshTimer);
      state.sellDialog.refreshTimer = null;
    }
    state.sellDialog = null;
    elements.actionDialog.close();
    await loadDashboard();
  } catch (error) {
    if ((error.code === 'INSUFFICIENT_STOCK' || error.code === 'TICKET_SOLD_OUT' || error.code === 'STOCK_RACE_CONFLICT') && state.sellDialog) {
      state.sellDialog.errorMessage = error.message;
      let perf = state.sellDialog.performance;
      const snapshot = error.details?.snapshot;
      if (snapshot) {
        applyStockSnapshot(state.sellDialog.performanceId, snapshot);
        const idx = state.dashboard.performances.findIndex(p => p.id === state.sellDialog.performanceId);
        if (idx >= 0) {
          perf = state.dashboard.performances[idx];
          state.sellDialog.performance = perf;
        }
        renderPerformances();
        renderStats();
        renderOrders();
      } else {
        const fresh = await refreshPerformanceDetail(state.sellDialog.performanceId);
        if (fresh) {
          state.sellDialog.performance = fresh;
          perf = fresh;
          renderPerformances();
          renderStats();
          renderOrders();
        }
      }
      if (perf) {
        renderSellDialog(perf);
      }
      if (error.details) {
        const item = document.querySelector(`.ticket-stock-item[data-ticket-id="${error.details.ticketTypeId}"]`);
        if (item) {
          item.classList.add('flash');
          setTimeout(() => item.classList.remove('flash'), 1500);
        }
      }
    } else {
      const banner = document.querySelector('.error-banner');
      if (banner) {
        banner.textContent = error.message;
      } else {
        alert(error.message);
      }
    }
  }
}

function startGlobalPolling() {
  if (state.pollingTimer) return;
  state.pollingTimer = setInterval(async () => {
    if (!state.dashboard || document.visibilityState !== 'visible') return;
    try {
      await loadDashboard();
    } catch (e) {}
  }, 10000);
}

function renderSellDialog(perf) {
  if (!state.sellDialog) return;
  const ticketTypes = perf.ticketTypes.map(ticket => {
    const remain = typeof ticket.remaining === 'number' ? ticket.remaining : Math.max(0, ticket.total - ticket.sold);
    const soldOut = typeof ticket.soldOut === 'boolean' ? ticket.soldOut : remain <= 0;
    return { ...ticket, remain, soldOut };
  });
  const hasAvailable = ticketTypes.some(t => !t.soldOut);
  const formDataSnapshot = {};
  const form = elements.actionForm;
  if (form) {
    ['buyerName', 'buyerPhone', 'channel', 'ticketTypeId', 'quantity'].forEach(name => {
      const field = form.elements[name];
      if (field) formDataSnapshot[name] = field.value;
    });
  }

  elements.dialogBody.innerHTML = `
    <div class="dialog-fields">
      <input type="hidden" name="performanceId" value="${perf.id}" />
      <div class="ticket-stock-list">
        ${ticketTypes.map(ticket => `
          <div class="ticket-stock-item ${ticket.soldOut ? 'sold-out' : ''}" data-ticket-id="${ticket.id}">
            <div class="ticket-stock-info">
              <span class="ticket-stock-name">${escapeHtml(ticket.name)}</span>
              <span class="ticket-stock-price">${money.format(ticket.price)}</span>
            </div>
            <div class="ticket-stock-count">
              <span class="stock-label">剩余</span>
              <strong class="stock-num ${ticket.soldOut ? 'sold-out' : ticket.remain <= 5 ? 'low' : ''}">${ticket.remain}</strong>
              <span class="stock-total">/ ${ticket.total}</span>
              ${ticket.soldOut ? '<span class="sold-tag">售罄</span>' : ''}
            </div>
          </div>
        `).join('')}
      </div>
      <label>
        票种
        <select name="ticketTypeId" id="sellTicketType" required ${!hasAvailable ? 'disabled' : ''}>
          ${ticketTypes.map(ticket => `
            <option value="${ticket.id}" data-remain="${ticket.remain}" ${ticket.soldOut ? 'disabled' : ''} ${formDataSnapshot.ticketTypeId === ticket.id && !ticket.soldOut ? 'selected' : ''}>
              ${escapeHtml(ticket.name)} · ${money.format(ticket.price)}${ticket.soldOut ? '（已售罄）' : ` · 余 ${ticket.remain}`}
            </option>
          `).join('')}
        </select>
      </label>
      <label>
        购票人
        <input name="buyerName" required placeholder="姓名" value="${escapeHtml(formDataSnapshot.buyerName || '')}" />
      </label>
      <label>
        联系电话
        <input name="buyerPhone" required placeholder="手机号" value="${escapeHtml(formDataSnapshot.buyerPhone || '')}" />
      </label>
      <label>
        数量
        <input name="quantity" id="sellQuantity" type="number" min="1" step="1" value="${formDataSnapshot.quantity || 1}" required ${!hasAvailable ? 'disabled' : ''} />
        <span class="field-hint" id="quantityHint"></span>
      </label>
      <label>
        渠道
        <select name="channel">
          ${['现场', '小程序', '合作方', '电话预留'].map(ch => `<option ${formDataSnapshot.channel === ch ? 'selected' : ''}>${ch}</option>`).join('')}
        </select>
      </label>
      ${state.sellDialog.errorMessage ? `<div class="error-banner" role="alert">${escapeHtml(state.sellDialog.errorMessage)}</div>` : ''}
      <div class="refresh-hint">
        <span>余票实时更新中</span>
        <span class="refresh-dot" aria-hidden="true"></span>
      </div>
    </div>
  `;

  const ticketSelect = document.getElementById('sellTicketType');
  const quantityInput = document.getElementById('sellQuantity');
  const quantityHint = document.getElementById('quantityHint');

  function updateQuantityLimit() {
    if (!ticketSelect || !ticketSelect.options) return;
    const selectedOption = ticketSelect.options[ticketSelect.selectedIndex];
    const remain = Number(selectedOption?.dataset.remain || 0);
    if (!quantityInput) return;
    if (remain <= 0) {
      quantityInput.disabled = true;
      quantityInput.value = '';
      if (quantityHint) {
        quantityHint.textContent = '请选择有余票的票种';
        quantityHint.classList.add('error');
      }
      return;
    }
    quantityInput.disabled = false;
    quantityInput.max = remain;
    if (Number(quantityInput.value) > remain) {
      quantityInput.value = remain;
    }
    if (!quantityInput.value) {
      quantityInput.value = 1;
    }
    if (quantityHint) {
      quantityHint.textContent = `最多可购 ${remain} 张`;
      quantityHint.classList.remove('error');
    }
  }

  if (ticketSelect) {
    if (!hasAvailable) {
      const firstAvailableIdx = Array.from(ticketSelect.options).findIndex(o => Number(o.dataset.remain) > 0);
      if (firstAvailableIdx >= 0) ticketSelect.selectedIndex = firstAvailableIdx;
    } else if (!formDataSnapshot.ticketTypeId || !ticketSelect.querySelector(`option[value="${formDataSnapshot.ticketTypeId}"]:not([disabled])`)) {
      const firstAvailableIdx = Array.from(ticketSelect.options).findIndex(o => Number(o.dataset.remain) > 0);
      if (firstAvailableIdx >= 0) ticketSelect.selectedIndex = firstAvailableIdx;
    }
    updateQuantityLimit();
    ticketSelect.addEventListener('change', updateQuantityLimit);
    quantityInput.addEventListener('input', () => {
      const max = Number(quantityInput.max || 999999);
      const val = Number(quantityInput.value || 0);
      if (val > max) {
        quantityInput.value = max;
      }
      if (val < 1 && val !== 0) {
        quantityInput.value = 1;
      }
    });
  }

  elements.dialogSubmit.disabled = !hasAvailable;
}

elements.refreshBtn.addEventListener('click', loadDashboard);
elements.performanceForm.addEventListener('submit', handlePerformanceSubmit);
elements.statusFilter.addEventListener('change', event => {
  state.statusFilter = event.target.value;
  renderPerformances();
});
elements.performanceList.addEventListener('click', handleListClick);
elements.orderList.addEventListener('click', handleListClick);
elements.actionForm.addEventListener('submit', handleDialogSubmit);

loadDashboard()
  .then(() => startGlobalPolling())
  .catch(error => {
  elements.performanceList.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
});
