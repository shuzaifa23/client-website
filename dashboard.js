(function () {
    'use strict';

    const STORAGE_KEY = 'pin_enterprises_plant_os_live_v2';
    const LEGACY_KEY = 'pin_enterprises_plant_os_v1';
    const CHANNEL_NAME = 'pin_enterprises_live_sync';

    function getTodayIso() {
        const now = new Date();
        const y = now.getFullYear();
        const m = String(now.getMonth() + 1).padStart(2, '0');
        const d = String(now.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    function getOffsetIso(baseIso, offsetDays) {
        const [y, m, d] = baseIso.split('-').map(Number);
        const dt = new Date(y, m - 1, d + offsetDays);
        const yy = dt.getFullYear();
        const mm = String(dt.getMonth() + 1).padStart(2, '0');
        const dd = String(dt.getDate()).padStart(2, '0');
        return `${yy}-${mm}-${dd}`;
    }

    function getWeekDates(anchorIso) {
        const [y, m, d] = anchorIso.split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        const dayOfWeek = dt.getDay(); // 0=Sun..6=Sat
        const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
        const dates = [];
        for (let i = 0; i < 7; i++) {
            dates.push(getOffsetIso(anchorIso, diffToMonday + i));
        }
        return dates;
    }

    function getEmptyState() {
        return {
            skus: [
                {
                    id: 'fly-ash',
                    name: 'Fly Ash Bricks (9x4x3")',
                    shortName: 'Fly Ash Bricks 9x4x3',
                    stock: 0,
                    wageRate: 0.80,
                    salePrice: 0,
                    iconClass: 'brick-flyash',
                    icon: 'fa-th-large'
                },
                {
                    id: 'interlock-6',
                    name: '6" Interlocking Bricks',
                    shortName: '6-inch Interlocking Bricks',
                    stock: 0,
                    wageRate: 5.00,
                    salePrice: 0,
                    iconClass: 'brick-interlock',
                    icon: 'fa-cubes'
                },
                {
                    id: 'interlock-8',
                    name: '8" Interlocking Bricks',
                    shortName: '8-inch Interlocking Bricks',
                    stock: 0,
                    wageRate: 5.00,
                    salePrice: 0,
                    iconClass: 'brick-interlock',
                    icon: 'fa-cubes'
                },
                {
                    id: 'solid-4',
                    name: 'Solid Concrete Blocks 16×8×4"',
                    shortName: 'Solid Concrete Blocks 16x8x4',
                    stock: 0,
                    wageRate: 4.00,
                    salePrice: 0,
                    iconClass: 'brick-solid',
                    icon: 'fa-cube'
                },
                {
                    id: 'solid-6',
                    name: 'Solid Concrete Blocks 16×8×6"',
                    shortName: 'Solid Concrete Blocks 16x8x6',
                    stock: 0,
                    wageRate: 4.00,
                    salePrice: 0,
                    iconClass: 'brick-solid',
                    icon: 'fa-cube'
                }
            ],
            productionEntries: [],
            materials: [
                { id: 'cement', name: 'Cement Bags', qty: 0, maxCapacity: 500, unit: 'Bags', lastInward: 'No inward load recorded yet', icon: 'fa-clipboard-list' },
                { id: 'flyash', name: 'Fly Ash', qty: 0, maxCapacity: 80, unit: 'Tons', lastInward: 'No inward load recorded yet', icon: 'fa-mountain' },
                { id: 'stonedust', name: 'Stone Dust', qty: 0, maxCapacity: 90, unit: 'Tons', lastInward: 'No inward load recorded yet', icon: 'fa-layer-group' },
                { id: 'hardener', name: 'Chemical Hardener', qty: 0, maxCapacity: 600, unit: 'Litres', lastInward: 'No inward load recorded yet', icon: 'fa-tint' }
            ],
            materialUsageLog: [],
            workers: [],
            attendanceByDate: {}, // { 'YYYY-MM-DD': { workerId: true/false } }
            advances: [], // [{ id, workerId, date, amount, settled }]
            payouts: [], // [{ id, workerId, weekStart, amount, date }]
            invoices: []
        };
    }

    // Remove legacy demo key if present so zero fake data remains
    try {
        if (localStorage.getItem(LEGACY_KEY)) {
            localStorage.removeItem(LEGACY_KEY);
        }
    } catch (_) {}

    let state = loadState();
    let activeTodayIso = getTodayIso();
    let ledgerFilter = 'All';
    let ledgerSearch = '';
    const syncChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

    function normalizeState(parsed) {
        if (!parsed || !Array.isArray(parsed.skus) || !Array.isArray(parsed.materials)) {
            return null;
        }
        parsed.productionEntries = Array.isArray(parsed.productionEntries) ? parsed.productionEntries : [];
        parsed.materialUsageLog = Array.isArray(parsed.materialUsageLog) ? parsed.materialUsageLog : [];
        parsed.workers = Array.isArray(parsed.workers) ? parsed.workers : [];
        parsed.attendanceByDate = parsed.attendanceByDate && typeof parsed.attendanceByDate === 'object' ? parsed.attendanceByDate : {};
        parsed.advances = Array.isArray(parsed.advances) ? parsed.advances : [];
        parsed.payouts = Array.isArray(parsed.payouts) ? parsed.payouts : [];
        parsed.invoices = Array.isArray(parsed.invoices) ? parsed.invoices : [];
        return parsed;
    }

    function loadState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return getEmptyState();
            return normalizeState(JSON.parse(raw)) || getEmptyState();
        } catch (err) {
            return getEmptyState();
        }
    }

    function saveState() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
            if (syncChannel) {
                syncChannel.postMessage({ type: 'state-updated', ts: Date.now() });
            }
            const syncLabel = document.getElementById('liveSyncStatus');
            if (syncLabel) {
                const now = new Date();
                const timeStr = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
                syncLabel.textContent = `Live Synced • ${timeStr}`;
            }
        } catch (err) {
            console.warn('Unable to persist dashboard state:', err);
        }
    }

    /* ================= LIVE CLOCK & DATE ROLLOVER ================= */
    function updateLiveClock() {
        const now = new Date();
        const datePart = now.toLocaleDateString('en-IN', {
            weekday: 'long',
            day: '2-digit',
            month: 'short',
            year: 'numeric'
        });
        const timePart = now.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
        const headerEl = document.getElementById('headerDateDisplay');
        if (headerEl) {
            headerEl.textContent = `${datePart} • ${timePart}`;
        }

        const currentIso = getTodayIso();
        if (currentIso !== activeTodayIso) {
            activeTodayIso = currentIso;
            syncDefaultDateInputs();
            renderAll();
        }
    }

    function syncDefaultDateInputs() {
        const today = getTodayIso();
        ['prodDate', 'usageDate', 'labourDatePicker', 'inwardDate'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = today;
        });
        const badge = document.getElementById('labourTodayBadge');
        if (badge) badge.textContent = `Today: ${fmtDateDisplay(today)}`;
    }

    /* ================= FORMATTERS & HELPERS ================= */
    function fmtNum(n) {
        return new Intl.NumberFormat('en-IN').format(Math.round(Number(n) || 0));
    }

    function fmtCurrency(n) {
        return '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.round(Number(n) || 0));
    }

    function fmtDecimal(n, digits = 2) {
        return Number(n || 0).toFixed(digits);
    }

    function fmtDateDisplay(isoStr) {
        if (!isoStr) return '';
        const parts = isoStr.split('-');
        if (parts.length !== 3) return isoStr;
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const m = months[parseInt(parts[1], 10) - 1] || parts[1];
        return `${parts[2]} ${m} ${parts[0]}`;
    }

    function esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    let toastTimer = null;
    function showToast(msg) {
        const el = document.getElementById('toastBanner');
        if (!el) return;
        el.textContent = msg;
        el.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
    }

    /* ================= REAL-TIME COMPUTATIONS ================= */
    function getProductionForDate(dateIso) {
        return state.productionEntries.filter(e => e.date === dateIso);
    }

    function getPiecePoolForDate(dateIso) {
        return getProductionForDate(dateIso).reduce((sum, e) => sum + (Number(e.wages) || 0), 0);
    }

    function getOutputForDate(dateIso) {
        return getProductionForDate(dateIso).reduce((sum, e) => sum + (Number(e.qty) || 0), 0);
    }

    function isWorkerPresentOn(workerId, dateIso) {
        const dayMap = state.attendanceByDate[dateIso];
        if (!dayMap || typeof dayMap[workerId] === 'undefined') return false;
        return Boolean(dayMap[workerId]);
    }

    function computeDateLabourStats(dateIso) {
        const piecePool = getPiecePoolForDate(dateIso);
        const dayOutput = getOutputForDate(dateIso);
        const presentWorkers = state.workers.filter(w => isWorkerPresentOn(w.id, dateIso));
        const presentPieceWorkers = presentWorkers.filter(w => w.type === 'piece');
        const pieceShare = presentPieceWorkers.length > 0
            ? Math.round(piecePool / presentPieceWorkers.length)
            : 0;

        const unsettledAdvancesTotal = state.advances
            .filter(a => !a.settled)
            .reduce((sum, a) => sum + (Number(a.amount) || 0), 0);

        return {
            dateIso,
            dayOutput,
            piecePool,
            totalWorkers: state.workers.length,
            presentCount: presentWorkers.length,
            presentPieceCount: presentPieceWorkers.length,
            pieceShare,
            unsettledAdvancesTotal
        };
    }

    function getWorkerAdvanceOnDate(workerId, dateIso) {
        return state.advances
            .filter(a => !a.settled && a.workerId === workerId && a.date === dateIso)
            .reduce((sum, a) => sum + (Number(a.amount) || 0), 0);
    }

    function computeWeeklyWorkerRow(worker, weekDates) {
        let daysPresent = 0;
        let weeklyGross = 0;

        weekDates.forEach(d => {
            if (isWorkerPresentOn(worker.id, d)) {
                daysPresent += 1;
                if (worker.type === 'piece') {
                    const stats = computeDateLabourStats(d);
                    weeklyGross += stats.pieceShare;
                } else {
                    weeklyGross += Number(worker.dailyRate) || 0;
                }
            }
        });

        const advanceDeducted = state.advances
            .filter(a => !a.settled && a.workerId === worker.id)
            .reduce((sum, a) => sum + (Number(a.amount) || 0), 0);

        const weekStart = weekDates[0];
        const alreadyPaid = (state.payouts || [])
            .filter(p => p.weekStart === weekStart && p.workerId === worker.id)
            .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);

        const netDue = Math.max(0, weeklyGross - advanceDeducted - alreadyPaid);
        return { daysPresent, weeklyGross, advanceDeducted, netDue };
    }

    /* ================= TAB NAVIGATION ================= */
    function switchTab(tabName) {
        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tabName);
        });
        document.querySelectorAll('.m-nav-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === tabName);
        });
        document.querySelectorAll('.tab-panel').forEach(panel => {
            panel.classList.toggle('active', panel.id === `tab-${tabName}`);
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    /* ================= RENDERING ================= */
    function renderAll() {
        renderOverview();
        renderProduction();
        renderMaterials();
        renderLabour();
        renderSales();
        renderSettings();
    }

    function renderOverview() {
        const todayIso = getTodayIso();
        const yesterdayIso = getOffsetIso(todayIso, -1);

        const todayOutput = getOutputForDate(todayIso);
        const yesterdayOutput = getOutputForDate(yesterdayIso);
        const totalStock = state.skus.reduce((s, sku) => s + sku.stock, 0);

        const todayDispatches = state.invoices.filter(inv => inv.date === todayIso);
        const todayDispatchQty = todayDispatches.reduce((s, inv) => s + (inv.totalQty || 0), 0);
        const pendingInvoices = state.invoices.filter(inv => inv.status !== 'Paid');
        const pendingDues = pendingInvoices.reduce((s, inv) => s + Math.max(0, inv.totalValue - inv.advancePaid), 0);

        document.getElementById('kpiTodayOutput').textContent = `${fmtNum(todayOutput)} pcs`;
        let trendText = 'No production logged today';
        if (todayOutput > 0 && yesterdayOutput === 0) {
            trendText = 'Logged today (0 pcs yesterday)';
        } else if (yesterdayOutput > 0) {
            const pct = Math.round(((todayOutput - yesterdayOutput) / yesterdayOutput) * 100);
            trendText = `${pct >= 0 ? '+' : ''}${pct}% vs yesterday (${fmtNum(yesterdayOutput)} pcs)`;
        }
        document.getElementById('kpiOutputTrend').textContent = trendText;

        document.getElementById('kpiTotalStock').textContent = `${fmtNum(totalStock)} pcs`;
        document.getElementById('kpiTodayDispatch').textContent = `${todayDispatches.length} Load${todayDispatches.length === 1 ? '' : 's'} (${fmtNum(todayDispatchQty)} pcs)`;
        document.getElementById('kpiDispatchSub').textContent = `${todayDispatches.length} truck${todayDispatches.length === 1 ? '' : 's'} dispatched today`;
        document.getElementById('kpiPendingDues').textContent = fmtCurrency(pendingDues);
        document.getElementById('kpiPendingBillsCount').textContent = `${pendingInvoices.length} pending bill${pendingInvoices.length === 1 ? '' : 's'}`;

        // Yard Stock & Pricing Grid
        const pricingGrid = document.getElementById('overviewStockPricingGrid');
        pricingGrid.innerHTML = state.skus.map(sku => `
            <div class="pricing-sku-card">
                <div class="sku-top-info">
                    <div class="brick-icon-badge ${sku.iconClass}"><i class="fas ${sku.icon}"></i></div>
                    <div>
                        <div class="sku-title">${esc(sku.shortName)}</div>
                        <div class="sku-stock-sub">${fmtNum(sku.stock)} pcs</div>
                    </div>
                </div>
                <div class="price-input-box">
                    <label for="price-${sku.id}">Enter Price (₹ / pc)</label>
                    <div class="price-input-wrap">
                        <span>₹</span>
                        <input type="number" step="0.10" min="0" id="price-${sku.id}" data-sku-price="${sku.id}" value="${fmtDecimal(sku.salePrice, 2)}">
                        <span>/ pc</span>
                    </div>
                </div>
            </div>
        `).join('');

        pricingGrid.querySelectorAll('input[data-sku-price]').forEach(input => {
            input.addEventListener('change', function () {
                const sku = state.skus.find(s => s.id === this.dataset.skuPrice);
                if (!sku) return;
                const val = parseFloat(this.value);
                if (!isNaN(val) && val >= 0) {
                    sku.salePrice = val;
                    saveState();
                    renderSettings();
                    showToast(`Updated ${sku.shortName} price to ₹${val.toFixed(2)}/pc`);
                }
            });
        });

        // Overview Materials Snapshot
        const matList = document.getElementById('overviewMaterialsList');
        matList.innerHTML = state.materials.map(m => {
            const pct = Math.min(100, Math.round((m.qty / m.maxCapacity) * 100));
            return `
                <div class="mini-mat-row">
                    <div class="mini-mat-head">
                        <span><strong>${esc(m.name)}</strong></span>
                        <span>${m.qty} ${esc(m.unit)}</span>
                    </div>
                    <div class="progress-track">
                        <div class="progress-fill ${pct < 25 ? 'low' : ''}" style="width: ${pct}%"></div>
                    </div>
                </div>
            `;
        }).join('');

        // Overview Labour Snapshot (for today)
        const labourStats = computeDateLabourStats(todayIso);
        document.getElementById('overviewLabourSummary').innerHTML = `
            <div class="mini-stat-box"><span>Total Workers</span><strong>${labourStats.totalWorkers}</strong></div>
            <div class="mini-stat-box"><span>Present Today</span><strong>${labourStats.presentCount}</strong></div>
            <div class="mini-stat-box"><span>Today's Wage Pool</span><strong>${fmtCurrency(labourStats.piecePool)}</strong></div>
            <div class="mini-stat-box"><span>Pending Advances</span><strong>${fmtCurrency(labourStats.unsettledAdvancesTotal)}</strong></div>
        `;
    }

    function renderProduction() {
        const skuSelect = document.getElementById('prodSku');
        const currentVal = skuSelect.value;
        skuSelect.innerHTML = state.skus.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
        if (currentVal) skuSelect.value = currentVal;

        updateProductionWageHint();

        const cardsContainer = document.getElementById('productionSkuCards');
        cardsContainer.innerHTML = state.skus.map(sku => `
            <div class="sku-stock-card">
                <div class="sku-top-info">
                    <div class="brick-icon-badge ${sku.iconClass}"><i class="fas ${sku.icon}"></i></div>
                    <div class="sku-title">${esc(sku.name)}</div>
                </div>
                <div>
                    <div class="sku-stock-qty">${fmtNum(sku.stock)} pcs</div>
                    <div class="sku-wage-rate">Wage: ₹${fmtDecimal(sku.wageRate, 2)}/pc</div>
                </div>
            </div>
        `).join('');

        document.getElementById('prodEntryCount').textContent = `${state.productionEntries.length} entr${state.productionEntries.length === 1 ? 'y' : 'ies'}`;
        const tbody = document.getElementById('productionEntriesBody');
        if (state.productionEntries.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:1.5rem;">No production entries recorded yet. Log production using the form on the left.</td></tr>`;
            return;
        }
        tbody.innerHTML = state.productionEntries.map(entry => `
            <tr>
                <td><span class="date-chip">${esc(fmtDateDisplay(entry.date))}</span></td>
                <td><strong>${esc(entry.product)}</strong></td>
                <td>${esc(entry.shift)}</td>
                <td>${fmtNum(entry.qty)} pcs</td>
                <td>${fmtCurrency(entry.wages)}</td>
                <td><span class="status-badge status-updated">${esc(entry.status)}</span></td>
            </tr>
        `).join('');
    }

    function updateProductionWageHint() {
        const skuId = document.getElementById('prodSku').value;
        const qty = parseFloat(document.getElementById('prodQty').value) || 0;
        const sku = state.skus.find(s => s.id === skuId);
        const est = sku ? qty * sku.wageRate : 0;
        document.getElementById('prodWageHint').textContent = `Estimated Wage Pool: ${fmtCurrency(est)}`;
    }

    function renderMaterials() {
        const cards = document.getElementById('materialInventoryCards');
        cards.innerHTML = state.materials.map(m => {
            const pct = Math.min(100, Math.round((m.qty / m.maxCapacity) * 100));
            const statusText = m.qty <= 0
                ? 'Empty — Record Inward Load'
                : (pct < 25 ? 'Low Stock Alert' : 'Good Stock');
            return `
                <div class="material-card">
                    <div class="material-head">
                        <i class="fas ${m.icon}"></i>
                        <span>${esc(m.name)}</span>
                    </div>
                    <div class="material-qty">${m.qty} ${esc(m.unit)}</div>
                    <div class="material-last-inward">${esc(m.lastInward)}</div>
                    <div class="progress-track">
                        <div class="progress-fill ${pct < 25 ? 'low' : ''}" style="width: ${pct}%"></div>
                    </div>
                    <div class="material-status-label">${esc(statusText)}</div>
                </div>
            `;
        }).join('');

        const usageSelect = document.getElementById('usageMaterial');
        const inwardSelect = document.getElementById('inwardMaterialSelect');
        const prevUsage = usageSelect.value;
        const opts = state.materials.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('');
        usageSelect.innerHTML = opts;
        inwardSelect.innerHTML = opts;
        if (prevUsage) usageSelect.value = prevUsage;
        updateUsageUnitLabel();

        document.getElementById('usageLogCount').textContent = `${state.materialUsageLog.length} entr${state.materialUsageLog.length === 1 ? 'y' : 'ies'}`;
        const tbody = document.getElementById('materialUsageLogBody');
        if (state.materialUsageLog.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:1.5rem;">No material usage logged yet.</td></tr>`;
            return;
        }
        tbody.innerHTML = state.materialUsageLog.map(row => `
            <tr>
                <td>${esc(fmtDateDisplay(row.date))}</td>
                <td><strong>${esc(row.materialName)}</strong></td>
                <td>${row.qty} ${esc(row.unit)}</td>
                <td>${esc(row.loggedBy)}</td>
                <td>${esc(row.purpose)}</td>
            </tr>
        `).join('');
    }

    function updateUsageUnitLabel() {
        const matId = document.getElementById('usageMaterial').value;
        const mat = state.materials.find(m => m.id === matId);
        document.getElementById('usageUnitLabel').textContent = mat ? mat.unit : '';
    }

    function renderLabour() {
        const selectedDate = document.getElementById('labourDatePicker').value || getTodayIso();
        document.getElementById('labourTodayBadge').textContent = selectedDate === getTodayIso()
            ? `Today: ${fmtDateDisplay(selectedDate)}`
            : `Selected: ${fmtDateDisplay(selectedDate)}`;

        const stats = computeDateLabourStats(selectedDate);
        document.getElementById('lblTotalWorkers').textContent = stats.totalWorkers;
        document.getElementById('lblPresentToday').textContent = stats.presentCount;
        document.getElementById('lblWagePool').textContent = fmtCurrency(stats.piecePool);
        document.getElementById('lblPendingAdvances').textContent = fmtCurrency(stats.unsettledAdvancesTotal);

        document.getElementById('wageSplitBannerText').textContent = stats.piecePool > 0
            ? `${fmtDateDisplay(selectedDate)} production: ${fmtNum(stats.dayOutput)} bricks. Piece-rate pool ${fmtCurrency(stats.piecePool)} split among ${stats.presentPieceCount} present piece-rate worker${stats.presentPieceCount === 1 ? '' : 's'} (${fmtCurrency(stats.pieceShare)} each).`
            : `No piece-rate production logged for ${fmtDateDisplay(selectedDate)} yet. Log production in "Production & Yard" to compute the wage pool.`;

        const attBody = document.getElementById('labourAttendanceBody');
        const weeklyBody = document.getElementById('weeklyWagesBody');
        const weeklyFoot = document.getElementById('weeklyWagesFoot');

        if (state.workers.length === 0) {
            attBody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:1.5rem;">No workers added yet. Click "+ Add Worker" above to add your plant workers.</td></tr>`;
            weeklyBody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:1.5rem;">Weekly summary will appear once workers are added and attendance is marked.</td></tr>`;
            weeklyFoot.innerHTML = '';
            return;
        }

        attBody.innerHTML = state.workers.map(w => {
            const present = isWorkerPresentOn(w.id, selectedDate);
            const todayWage = !present ? 0 : (w.type === 'piece' ? stats.pieceShare : w.dailyRate);
            const advToday = getWorkerAdvanceOnDate(w.id, selectedDate);
            const netPay = Math.max(0, todayWage - advToday);
            const typeLabel = w.type === 'piece'
                ? `Piece-Rate Split (${stats.presentPieceCount > 0 ? `1 of ${stats.presentPieceCount}` : '0 present'})`
                : `Daily Wage (${fmtCurrency(w.dailyRate)}/day)`;

            return `
                <tr>
                    <td><strong>${esc(w.name)}</strong></td>
                    <td>
                        <button type="button" class="attendance-toggle ${present ? 'attendance-present' : 'attendance-absent'}" data-toggle-worker="${w.id}">
                            <i class="fas ${present ? 'fa-check' : 'fa-times'}"></i>
                            ${present ? 'Present' : 'Absent'}
                        </button>
                    </td>
                    <td>${esc(typeLabel)}</td>
                    <td>${fmtCurrency(todayWage)}</td>
                    <td>${fmtCurrency(advToday)}</td>
                    <td><strong>${fmtCurrency(netPay)}</strong></td>
                    <td>
                        <button type="button" class="btn-small-outline" data-advance-worker="${w.id}">Record Advance</button>
                    </td>
                </tr>
            `;
        }).join('');

        attBody.querySelectorAll('[data-toggle-worker]').forEach(btn => {
            btn.addEventListener('click', () => {
                const workerId = btn.dataset.toggleWorker;
                if (!state.attendanceByDate[selectedDate]) {
                    state.attendanceByDate[selectedDate] = {};
                }
                const current = isWorkerPresentOn(workerId, selectedDate);
                state.attendanceByDate[selectedDate][workerId] = !current;
                saveState();
                renderLabour();
                renderOverview();
            });
        });

        attBody.querySelectorAll('[data-advance-worker]').forEach(btn => {
            btn.addEventListener('click', () => {
                const w = state.workers.find(item => item.id === btn.dataset.advanceWorker);
                if (!w) return;
                document.getElementById('advWorkerId').value = w.id;
                document.getElementById('advWorkerNameLabel').textContent = w.name;
                document.getElementById('advAmount').value = '';
                openModal('advanceModal');
            });
        });

        // Weekly Wages Summary (real calculation for current Mon-Sun week)
        const weekDates = getWeekDates(selectedDate);
        let sumGross = 0;
        let sumAdv = 0;
        let sumNet = 0;

        weeklyBody.innerHTML = state.workers.map(w => {
            const row = computeWeeklyWorkerRow(w, weekDates);
            sumGross += row.weeklyGross;
            sumAdv += row.advanceDeducted;
            sumNet += row.netDue;
            const statusText = row.netDue > 0 ? 'Ready to Pay' : 'Settled';
            const statusCls = row.netDue > 0 ? 'status-ready' : 'status-paid';
            return `
                <tr>
                    <td><strong>${esc(w.name)}</strong></td>
                    <td>${row.daysPresent} Day${row.daysPresent === 1 ? '' : 's'}</td>
                    <td>${fmtCurrency(row.weeklyGross)}</td>
                    <td>${fmtCurrency(row.advanceDeducted)}</td>
                    <td><strong>${fmtCurrency(row.netDue)}</strong></td>
                    <td><span class="status-badge ${statusCls}">${statusText}</span></td>
                </tr>
            `;
        }).join('');

        weeklyFoot.innerHTML = `
            <tr>
                <td>Totals</td>
                <td>${state.workers.length} Workers</td>
                <td>${fmtCurrency(sumGross)}</td>
                <td>${fmtCurrency(sumAdv)}</td>
                <td>${fmtCurrency(sumNet)}</td>
                <td><button type="button" class="btn-table-pay" id="settleAllFooterBtn">Settle &amp; Pay All</button></td>
            </tr>
        `;

        const settleBtn = document.getElementById('settleAllFooterBtn');
        if (settleBtn) {
            settleBtn.addEventListener('click', handleSettleWeek);
        }
    }

    function renderSales() {
        const todayIso = getTodayIso();
        const todayDispatches = state.invoices.filter(i => i.date === todayIso).length;
        const totalSales = state.invoices.reduce((s, i) => s + i.totalValue, 0);
        const pendingReceivables = state.invoices.reduce((s, i) => s + Math.max(0, i.totalValue - i.advancePaid), 0);
        const gstCollected = state.invoices.reduce((s, i) => s + (i.gstAmount || 0), 0);

        document.getElementById('salesKpiDispatches').textContent = `${todayDispatches} Truck${todayDispatches === 1 ? '' : 's'}`;
        document.getElementById('salesKpiTotal').textContent = fmtCurrency(totalSales);
        document.getElementById('salesKpiReceivables').textContent = fmtCurrency(pendingReceivables);
        document.getElementById('salesKpiGst').textContent = fmtCurrency(gstCollected);

        const filtered = state.invoices.filter(inv => {
            const matchesTab = ledgerFilter === 'All' || inv.status === ledgerFilter;
            const q = ledgerSearch.trim().toLowerCase();
            const matchesSearch = !q ||
                inv.customer.toLowerCase().includes(q) ||
                inv.id.toLowerCase().includes(q) ||
                inv.vehicleNo.toLowerCase().includes(q) ||
                inv.itemsSummary.toLowerCase().includes(q);
            return matchesTab && matchesSearch;
        });

        const tbody = document.getElementById('billingLedgerBody');
        if (filtered.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:1.5rem;">${state.invoices.length === 0 ? 'No dispatches or invoices created yet.' : 'No matching dispatches found.'}</td></tr>`;
            return;
        }

        tbody.innerHTML = filtered.map(inv => {
            const statusCls = inv.status === 'Paid'
                ? 'status-paid'
                : (inv.status === 'Pending' ? 'status-pending' : 'status-partial');
            const taxTag = inv.isGst ? '18% GST' : '0% Cash Memo';
            const balance = Math.max(0, inv.totalValue - inv.advancePaid);

            return `
                <tr>
                    <td>${esc(fmtDateDisplay(inv.date))}</td>
                    <td>
                        <strong>${esc(inv.id)}</strong><br>
                        <span class="muted-note">${esc(inv.customer)}</span>
                    </td>
                    <td>${esc(inv.vehicleNo)}</td>
                    <td>${esc(inv.itemsSummary)}</td>
                    <td>
                        <strong>${fmtCurrency(inv.totalValue)}</strong><br>
                        <span class="muted-note">${taxTag}${balance > 0 ? ` &bull; Due ${fmtCurrency(balance)}` : ''}</span>
                    </td>
                    <td><span class="status-badge ${statusCls}">${esc(inv.status)}</span></td>
                    <td>
                        <div class="table-actions">
                            <button type="button" class="btn-table-print" data-print-inv="${inv.id}">
                                <i class="fas fa-print"></i> Print
                            </button>
                            <button type="button" class="btn-table-whatsapp" data-wa-inv="${inv.id}">
                                <i class="fab fa-whatsapp"></i> WhatsApp
                            </button>
                            ${inv.status !== 'Paid' ? `<button type="button" class="btn-table-pay" data-pay-inv="${inv.id}">Mark Paid</button>` : ''}
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('[data-print-inv]').forEach(btn => {
            btn.addEventListener('click', () => openPrintInvoice(btn.dataset.printInv));
        });
        tbody.querySelectorAll('[data-wa-inv]').forEach(btn => {
            btn.addEventListener('click', () => shareInvoiceWhatsApp(btn.dataset.waInv));
        });
        tbody.querySelectorAll('[data-pay-inv]').forEach(btn => {
            btn.addEventListener('click', () => {
                const inv = state.invoices.find(i => i.id === btn.dataset.payInv);
                if (!inv) return;
                inv.advancePaid = inv.totalValue;
                inv.status = 'Paid';
                saveState();
                renderSales();
                renderOverview();
                showToast(`Marked ${inv.id} as Paid`);
            });
        });
    }

    function renderSettings() {
        const tbody = document.getElementById('settingsSkuBody');
        tbody.innerHTML = state.skus.map(sku => `
            <tr>
                <td><strong>${esc(sku.name)}</strong></td>
                <td>
                    <input type="number" step="1" min="0" class="settings-inline-input" data-setting-stock="${sku.id}" value="${sku.stock}">
                </td>
                <td>
                    <input type="number" step="0.10" min="0" class="settings-inline-input" data-setting-wage="${sku.id}" value="${fmtDecimal(sku.wageRate, 2)}">
                </td>
                <td>
                    <input type="number" step="0.10" min="0" class="settings-inline-input" data-setting-price="${sku.id}" value="${fmtDecimal(sku.salePrice, 2)}">
                </td>
            </tr>
        `).join('');

        tbody.querySelectorAll('[data-setting-stock]').forEach(inp => {
            inp.addEventListener('change', function () {
                const sku = state.skus.find(s => s.id === this.dataset.settingStock);
                const val = parseInt(this.value, 10);
                if (sku && !isNaN(val) && val >= 0) {
                    sku.stock = val;
                    saveState();
                    renderOverview();
                    renderProduction();
                    showToast(`Updated ${sku.shortName} stock to ${fmtNum(val)} pcs`);
                }
            });
        });

        tbody.querySelectorAll('[data-setting-wage]').forEach(inp => {
            inp.addEventListener('change', function () {
                const sku = state.skus.find(s => s.id === this.dataset.settingWage);
                const val = parseFloat(this.value);
                if (sku && !isNaN(val) && val >= 0) {
                    sku.wageRate = val;
                    saveState();
                    renderProduction();
                    showToast(`Updated wage rate for ${sku.shortName}`);
                }
            });
        });

        tbody.querySelectorAll('[data-setting-price]').forEach(inp => {
            inp.addEventListener('change', function () {
                const sku = state.skus.find(s => s.id === this.dataset.settingPrice);
                const val = parseFloat(this.value);
                if (sku && !isNaN(val) && val >= 0) {
                    sku.salePrice = val;
                    saveState();
                    renderOverview();
                    showToast(`Updated sale price for ${sku.shortName}`);
                }
            });
        });
    }

    /* ================= INVOICE LINE ITEMS BUILDER ================= */
    function addInvoiceLineRow(defaultSkuId) {
        const container = document.getElementById('invoiceLineItemsContainer');
        const sku = state.skus.find(s => s.id === defaultSkuId) || state.skus[0];
        const row = document.createElement('div');
        row.className = 'line-item-row';
        row.innerHTML = `
            <select class="li-sku">
                ${state.skus.map(s => `<option value="${s.id}" ${s.id === sku.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
            <input type="number" class="li-qty" min="1" step="1" placeholder="Qty">
            <input type="number" class="li-price" min="0" step="0.1" value="${fmtDecimal(sku.salePrice, 2)}">
            <button type="button" class="remove-line-btn" title="Remove item"><i class="fas fa-trash-alt"></i></button>
        `;

        const skuSel = row.querySelector('.li-sku');
        const priceInp = row.querySelector('.li-price');
        const qtyInp = row.querySelector('.li-qty');

        skuSel.addEventListener('change', () => {
            const selected = state.skus.find(s => s.id === skuSel.value);
            if (selected) priceInp.value = fmtDecimal(selected.salePrice, 2);
            recalculateInvoiceForm();
        });
        qtyInp.addEventListener('input', recalculateInvoiceForm);
        priceInp.addEventListener('input', recalculateInvoiceForm);
        row.querySelector('.remove-line-btn').addEventListener('click', () => {
            if (container.children.length > 1) {
                row.remove();
                recalculateInvoiceForm();
            } else {
                showToast('At least one product line item is required.');
            }
        });

        container.appendChild(row);
        recalculateInvoiceForm();
    }

    function recalculateInvoiceForm() {
        const isGst = document.getElementById('invGstToggle').checked;
        document.getElementById('lblMemoMode').classList.toggle('active', !isGst);
        document.getElementById('lblGstMode').classList.toggle('active', isGst);

        let subtotal = 0;
        document.querySelectorAll('#invoiceLineItemsContainer .line-item-row').forEach(row => {
            const qty = parseFloat(row.querySelector('.li-qty').value) || 0;
            const price = parseFloat(row.querySelector('.li-price').value) || 0;
            subtotal += qty * price;
        });

        const tax = isGst ? subtotal * 0.18 : 0;
        const total = subtotal + tax;
        const advance = parseFloat(document.getElementById('invAdvancePaid').value) || 0;
        const balance = Math.max(0, total - advance);

        document.getElementById('invSubtotalTax').textContent = `${fmtCurrency(subtotal)} (Tax: ${fmtCurrency(tax)})`;
        document.getElementById('invTotalAmount').textContent = fmtCurrency(total);
        document.getElementById('invBalanceDue').textContent = fmtCurrency(balance);
    }

    /* ================= INVOICE PRINT & WHATSAPP ================= */
    function openPrintInvoice(invId) {
        const inv = state.invoices.find(i => i.id === invId);
        if (!inv) return;
        const balance = Math.max(0, inv.totalValue - inv.advancePaid);

        const rowsHtml = (inv.lineItems || []).map(li => `
            <tr>
                <td>${esc(li.name)}</td>
                <td>${fmtNum(li.qty)} pcs</td>
                <td>₹${fmtDecimal(li.price, 2)}</td>
                <td>${fmtCurrency(li.qty * li.price)}</td>
            </tr>
        `).join('');

        document.getElementById('printableInvoiceArea').innerHTML = `
            <div class="inv-sheet-head">
                <div>
                    <h2 style="margin-bottom:0.2rem;">PIN Enterprises</h2>
                    <p style="font-size:0.85rem;color:#475569;">Chinnappanaickenur, Uthangarai, Krishnagiri, TN</p>
                    <p style="font-size:0.82rem;color:#475569;">Ph: +91 90033 29921 &bull; Proprietors: S. Vijayakumar &amp; S. Vignesh</p>
                </div>
                <div style="text-align:right;">
                    <strong style="font-size:1.05rem;">${inv.isGst ? 'TAX INVOICE (18% GST)' : 'CASH MEMO / ESTIMATE'}</strong>
                    <p style="font-size:0.88rem;">Bill No: <strong>${esc(inv.id)}</strong></p>
                    <p style="font-size:0.85rem;">Date: ${esc(fmtDateDisplay(inv.date))}</p>
                </div>
            </div>
            <div style="display:flex;justify-content:space-between;margin-bottom:1rem;font-size:0.9rem;">
                <div>
                    <strong>Billed To:</strong> ${esc(inv.customer)}<br>
                    Phone: ${esc(inv.phone || 'N/A')}
                </div>
                <div style="text-align:right;">
                    <strong>Vehicle No:</strong> ${esc(inv.vehicleNo)}<br>
                    <strong>Status:</strong> ${esc(inv.status)}
                </div>
            </div>
            <table class="plant-table" style="margin-bottom:1rem;">
                <thead>
                    <tr>
                        <th>Item Description</th>
                        <th>Quantity</th>
                        <th>Rate</th>
                        <th>Amount</th>
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>
            <div style="margin-left:auto;max-width:260px;font-size:0.9rem;display:flex;flex-direction:column;gap:0.35rem;">
                <div style="display:flex;justify-content:space-between;"><span>Subtotal:</span><span>${fmtCurrency(inv.subtotal)}</span></div>
                <div style="display:flex;justify-content:space-between;"><span>GST (18%):</span><span>${fmtCurrency(inv.gstAmount)}</span></div>
                <div style="display:flex;justify-content:space-between;font-weight:700;border-top:1px solid #cbd5e1;padding-top:0.35rem;"><span>Total Value:</span><span>${fmtCurrency(inv.totalValue)}</span></div>
                <div style="display:flex;justify-content:space-between;"><span>Advance Paid:</span><span>${fmtCurrency(inv.advancePaid)}</span></div>
                <div style="display:flex;justify-content:space-between;font-weight:700;color:#d45a28;"><span>Balance Due:</span><span>${fmtCurrency(balance)}</span></div>
            </div>
        `;
        openModal('printInvoiceModal');
    }

    function shareInvoiceWhatsApp(invId) {
        const inv = state.invoices.find(i => i.id === invId);
        if (!inv) return;
        const balance = Math.max(0, inv.totalValue - inv.advancePaid);
        const msg = `*PIN Enterprises — Dispatch & Bill Summary*\n` +
            `Bill No: ${inv.id}\nDate: ${fmtDateDisplay(inv.date)}\n` +
            `Customer: ${inv.customer}\nVehicle: ${inv.vehicleNo}\n` +
            `Items: ${inv.itemsSummary}\n` +
            `Total Value: ${fmtCurrency(inv.totalValue)} (${inv.isGst ? '18% GST' : 'Cash Memo'})\n` +
            `Paid: ${fmtCurrency(inv.advancePaid)} | Balance Due: ${fmtCurrency(balance)}\n` +
            `Status: ${inv.status}`;
        const cleanPhone = (inv.phone || '').replace(/\D/g, '');
        const waPrefix = cleanPhone.length >= 10 ? `https://wa.me/91${cleanPhone.slice(-10)}` : `https://wa.me/`;
        window.open(`${waPrefix}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener');
    }

    /* ================= MODALS & ACTIONS ================= */
    function openModal(id) {
        const el = document.getElementById(id);
        if (el) el.classList.add('open');
    }

    function closeModal(id) {
        const el = document.getElementById(id);
        if (el) el.classList.remove('open');
    }

    function handleSettleWeek() {
        const selectedDate = document.getElementById('labourDatePicker').value || getTodayIso();
        const weekDates = getWeekDates(selectedDate);
        const weekStart = weekDates[0];
        if (!Array.isArray(state.payouts)) state.payouts = [];

        let settledAny = false;
        state.workers.forEach(w => {
            const row = computeWeeklyWorkerRow(w, weekDates);
            if (row.netDue > 0) {
                state.payouts.push({
                    id: 'pay' + Date.now() + w.id,
                    workerId: w.id,
                    weekStart,
                    amount: row.netDue,
                    date: getTodayIso()
                });
                settledAny = true;
            }
        });

        state.advances.forEach(a => {
            if (!a.settled) {
                a.settled = true;
                settledAny = true;
            }
        });

        if (!settledAny) {
            showToast('No pending weekly wages or advances to settle.');
            return;
        }
        saveState();
        renderLabour();
        renderOverview();
        showToast('Weekly wages and advances settled.');
    }

    function clearAllData() {
        if (!confirm('Clear all stored plant records (stock, production, materials, labour, invoices)?')) {
            return;
        }
        state = getEmptyState();
        saveState();
        renderAll();
        showToast('All plant data cleared.');
    }

    /* ================= EVENT BINDINGS ================= */
    document.addEventListener('DOMContentLoaded', () => {
        syncDefaultDateInputs();
        updateLiveClock();
        setInterval(updateLiveClock, 1000);

        // Multi-tab real-time sync
        window.addEventListener('storage', e => {
            if (e.key === STORAGE_KEY) {
                state = loadState();
                renderAll();
            }
        });
        if (syncChannel) {
            syncChannel.onmessage = () => {
                state = loadState();
                renderAll();
            };
        }

        // Tab Switching
        document.querySelectorAll('.tab-btn, .m-nav-btn').forEach(btn => {
            btn.addEventListener('click', () => switchTab(btn.dataset.tab));
        });

        // Overview Quick Action Jumps
        document.querySelectorAll('[data-jump]').forEach(btn => {
            btn.addEventListener('click', () => {
                switchTab(btn.dataset.jump);
                if (btn.dataset.action === 'open-inward') {
                    openModal('inwardModal');
                }
            });
        });

        // Modal Close Buttons & Backdrop
        document.querySelectorAll('[data-close]').forEach(btn => {
            btn.addEventListener('click', () => closeModal(btn.dataset.close));
        });
        document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
            backdrop.addEventListener('click', e => {
                if (e.target === backdrop) backdrop.classList.remove('open');
            });
        });

        // Production Shift Pill styling + Live wage calculation
        document.querySelectorAll('input[name="prodShift"]').forEach(radio => {
            radio.addEventListener('change', () => {
                document.querySelectorAll('.radio-pill').forEach(p => p.classList.remove('active'));
                radio.closest('.radio-pill').classList.add('active');
            });
        });
        document.getElementById('prodSku').addEventListener('change', updateProductionWageHint);
        document.getElementById('prodQty').addEventListener('input', updateProductionWageHint);

        // Production Submit
        document.getElementById('productionForm').addEventListener('submit', e => {
            e.preventDefault();
            const date = document.getElementById('prodDate').value || getTodayIso();
            const skuId = document.getElementById('prodSku').value;
            const shift = document.querySelector('input[name="prodShift"]:checked').value;
            const qty = parseInt(document.getElementById('prodQty').value, 10);
            const sku = state.skus.find(s => s.id === skuId);
            if (!sku || isNaN(qty) || qty <= 0) return;

            const wages = Math.round(qty * sku.wageRate);
            sku.stock += qty;
            state.productionEntries.unshift({
                id: Date.now(),
                date,
                skuId: sku.id,
                product: sku.name,
                shift,
                qty,
                wages,
                status: 'Stock Updated'
            });
            saveState();
            renderAll();
            document.getElementById('prodQty').value = '';
            updateProductionWageHint();
            showToast(`Added ${fmtNum(qty)} pcs of ${sku.shortName} & updated stock!`);
        });

        // Raw Material Usage Form
        document.getElementById('usageMaterial').addEventListener('change', updateUsageUnitLabel);
        document.getElementById('materialUsageForm').addEventListener('submit', e => {
            e.preventDefault();
            const matId = document.getElementById('usageMaterial').value;
            const qty = parseFloat(document.getElementById('usageQty').value);
            const date = document.getElementById('usageDate').value || getTodayIso();
            const purpose = document.getElementById('usagePurpose').value;
            const mat = state.materials.find(m => m.id === matId);
            if (!mat || isNaN(qty) || qty <= 0) return;

            mat.qty = Math.max(0, Number((mat.qty - qty).toFixed(2)));
            state.materialUsageLog.unshift({
                id: Date.now(),
                date,
                materialName: mat.name,
                qty,
                unit: mat.unit,
                loggedBy: purpose,
                purpose: 'Supervised'
            });
            saveState();
            renderMaterials();
            renderOverview();
            document.getElementById('usageQty').value = '';
            showToast(`Recorded ${qty} ${mat.unit} of ${mat.name} used.`);
        });

        // Inward Purchase Modal
        document.getElementById('openInwardModalBtn').addEventListener('click', () => openModal('inwardModal'));
        document.getElementById('inwardMaterialForm').addEventListener('submit', e => {
            e.preventDefault();
            const matId = document.getElementById('inwardMaterialSelect').value;
            const qty = parseFloat(document.getElementById('inwardQty').value);
            const date = document.getElementById('inwardDate').value || getTodayIso();
            const mat = state.materials.find(m => m.id === matId);
            if (!mat || isNaN(qty) || qty <= 0) return;

            mat.qty = Number((mat.qty + qty).toFixed(2));
            mat.lastInward = `Last inward: ${qty} ${mat.unit} on ${fmtDateDisplay(date)}`;
            saveState();
            renderMaterials();
            renderOverview();
            closeModal('inwardModal');
            document.getElementById('inwardQty').value = '';
            showToast(`Added ${qty} ${mat.unit} to ${mat.name}.`);
        });

        // Labour: Date Picker, Add Worker, Advance, Settle Week
        document.getElementById('labourDatePicker').addEventListener('change', renderLabour);
        document.getElementById('openAddWorkerBtn').addEventListener('click', () => openModal('addWorkerModal'));
        document.getElementById('newWorkerType').addEventListener('change', function () {
            document.getElementById('newWorkerDailyRateGroup').style.display = this.value === 'daily' ? 'flex' : 'none';
        });
        document.getElementById('addWorkerForm').addEventListener('submit', e => {
            e.preventDefault();
            const name = document.getElementById('newWorkerName').value.trim();
            const type = document.getElementById('newWorkerType').value;
            const dailyRate = parseInt(document.getElementById('newWorkerDailyRate').value, 10) || 650;
            if (!name) return;

            const workerId = 'w' + Date.now();
            const selectedDate = document.getElementById('labourDatePicker').value || getTodayIso();
            state.workers.push({
                id: workerId,
                name,
                type,
                dailyRate: type === 'daily' ? dailyRate : 0
            });
            if (!state.attendanceByDate[selectedDate]) {
                state.attendanceByDate[selectedDate] = {};
            }
            state.attendanceByDate[selectedDate][workerId] = true;

            saveState();
            renderLabour();
            renderOverview();
            closeModal('addWorkerModal');
            document.getElementById('newWorkerName').value = '';
            showToast(`Added worker ${name} (marked Present).`);
        });

        document.getElementById('advanceForm').addEventListener('submit', e => {
            e.preventDefault();
            const workerId = document.getElementById('advWorkerId').value;
            const amt = parseInt(document.getElementById('advAmount').value, 10);
            const selectedDate = document.getElementById('labourDatePicker').value || getTodayIso();
            const worker = state.workers.find(w => w.id === workerId);
            if (!worker || isNaN(amt) || amt <= 0) return;

            state.advances.push({
                id: 'adv' + Date.now(),
                workerId,
                date: selectedDate,
                amount: amt,
                settled: false
            });
            saveState();
            renderLabour();
            renderOverview();
            closeModal('advanceModal');
            showToast(`Recorded ₹${amt} cash advance for ${worker.name}.`);
        });

        document.getElementById('settleWeekBtn').addEventListener('click', handleSettleWeek);

        // Sales & Billing: Invoice Builder
        document.getElementById('focusInvoiceFormBtn').addEventListener('click', () => {
            document.getElementById('invCustomer').focus();
        });
        document.getElementById('invGstToggle').addEventListener('change', recalculateInvoiceForm);
        document.getElementById('invAdvancePaid').addEventListener('input', recalculateInvoiceForm);
        document.getElementById('addLineItemBtn').addEventListener('click', () => addInvoiceLineRow());

        document.getElementById('invoiceForm').addEventListener('submit', e => {
            e.preventDefault();
            const customer = document.getElementById('invCustomer').value.trim();
            const phone = document.getElementById('invPhone').value.trim();
            const vehicleNo = document.getElementById('invVehicle').value.trim();
            const isGst = document.getElementById('invGstToggle').checked;
            const advancePaid = parseFloat(document.getElementById('invAdvancePaid').value) || 0;
            const todayIso = getTodayIso();

            const lineItems = [];
            let subtotal = 0;
            let totalQty = 0;

            document.querySelectorAll('#invoiceLineItemsContainer .line-item-row').forEach(row => {
                const skuId = row.querySelector('.li-sku').value;
                const qty = parseInt(row.querySelector('.li-qty').value, 10) || 0;
                const price = parseFloat(row.querySelector('.li-price').value) || 0;
                const sku = state.skus.find(s => s.id === skuId);
                if (sku && qty > 0) {
                    lineItems.push({ skuId, name: sku.name, qty, price });
                    subtotal += qty * price;
                    totalQty += qty;
                    sku.stock = Math.max(0, sku.stock - qty);
                }
            });

            if (lineItems.length === 0) {
                showToast('Please enter a valid quantity for at least one line item.');
                return;
            }

            const gstAmount = isGst ? Math.round(subtotal * 0.18) : 0;
            const totalValue = Math.round(subtotal + gstAmount);
            const status = advancePaid >= totalValue ? 'Paid' : (advancePaid > 0 ? 'Partially Paid' : 'Pending');
            const billPrefix = isGst ? `INV-${todayIso.slice(0, 4)}-` : 'EST-';
            const nextNum = String(state.invoices.length + 1).padStart(3, '0');
            const itemsSummary = lineItems.length === 1
                ? `${lineItems[0].name.split(' ')[0]} - ${fmtNum(lineItems[0].qty)} pcs`
                : `${lineItems.length} SKUs - ${fmtNum(totalQty)} pcs`;

            state.invoices.unshift({
                id: `${billPrefix}${nextNum}`,
                date: todayIso,
                customer,
                phone,
                vehicleNo,
                isGst,
                itemsSummary,
                totalQty,
                subtotal: Math.round(subtotal),
                gstAmount,
                totalValue,
                advancePaid: Math.min(advancePaid, totalValue),
                status,
                lineItems
            });

            saveState();
            renderAll();
            document.getElementById('invoiceForm').reset();
            document.getElementById('invoiceLineItemsContainer').innerHTML = '';
            addInvoiceLineRow('fly-ash');
            showToast(`Saved ${billPrefix}${nextNum} & updated yard stock!`);
        });

        // Ledger Filter & Search
        document.querySelectorAll('#ledgerFilterTabs .filter-pill').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#ledgerFilterTabs .filter-pill').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                ledgerFilter = btn.dataset.filter;
                renderSales();
            });
        });
        document.getElementById('ledgerSearchInput').addEventListener('input', function () {
            ledgerSearch = this.value;
            renderSales();
        });

        // Clear, Export & Import Data
        document.getElementById('resetAllDataBtn').addEventListener('click', clearAllData);
        document.getElementById('settingsResetBtn').addEventListener('click', clearAllData);

        document.getElementById('exportDataBtn').addEventListener('click', () => {
            const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `pin-enterprises-plant-data-${getTodayIso()}.json`;
            a.click();
            URL.revokeObjectURL(url);
            showToast('Exported plant data JSON.');
        });

        document.getElementById('importDataInput').addEventListener('change', function () {
            const file = this.files && this.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = ev => {
                try {
                    const normalized = normalizeState(JSON.parse(ev.target.result));
                    if (!normalized) {
                        showToast('Invalid plant data JSON file.');
                        return;
                    }
                    state = normalized;
                    saveState();
                    renderAll();
                    showToast('Imported plant data successfully.');
                } catch (err) {
                    showToast('Could not parse JSON file.');
                }
            };
            reader.readAsText(file);
            this.value = '';
        });

        // Initial Render
        renderAll();
        addInvoiceLineRow('fly-ash');
    });
})();
