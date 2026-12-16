(function () {
    'use strict';

    const STORAGE_KEY = 'pin_enterprises_plant_os_live_v2';
    const LEGACY_KEY = 'pin_enterprises_plant_os_v1';
    const CHANNEL_NAME = 'pin_enterprises_live_sync';
    const CLOUD_SYNC_KEY = 'pin_enterprises_cloud_sync_v1';
    const BILLING_MODE_KEY = 'pin_enterprises_billing_mode_v1';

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
            materialPurchases: [],
            workers: [],
            attendanceByDate: {}, // { 'YYYY-MM-DD': { workerId: true/false } }
            advances: [], // [{ id, workerId, date, amount, settled }]
            payouts: [], // [{ id, workerId, weekStart, amount, date }]
            expenses: [], // [{ id, date, category, note, mode, amount }]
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
    let ledgerDateFrom = '';
    let ledgerDateTo = '';
    let expenseCategoryFilter = 'All';
    let expensePaidByFilter = 'All';
    let serverSyncAvailable = null; // null = unknown, true = active, false = static host
    let pendingServerPush = false;
    let isPushingToServer = false;
    let eventSource = null;
    let pendingCloudPush = false;
    let isPushingToCloud = false;
    let cloudEventSource = null;
    let cloudPollTimer = null;
    let isPollingCloudVersion = false;
    let needsCloudPushRetry = false;
    let cloudConnected = false;
    let cloudStorageBackend = '';
    let cloudLastError = '';
    let cloudConfig = readCloudConfig();
    const syncChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null;

    function toArray(val) {
        if (Array.isArray(val)) return val;
        if (val && typeof val === 'object') return Object.values(val);
        return [];
    }

    function normalizeState(parsed) {
        const skus = toArray(parsed && parsed.skus);
        const materials = toArray(parsed && parsed.materials);
        if (!parsed || skus.length === 0 || materials.length === 0) {
            return null;
        }
        parsed.skus = skus;
        parsed.materials = materials;
        parsed.productionEntries = toArray(parsed.productionEntries);
        parsed.materialUsageLog = toArray(parsed.materialUsageLog);
        parsed.materialPurchases = toArray(parsed.materialPurchases);
        parsed.workers = toArray(parsed.workers);
        parsed.attendanceByDate = parsed.attendanceByDate && typeof parsed.attendanceByDate === 'object' ? parsed.attendanceByDate : {};
        parsed.advances = toArray(parsed.advances);
        parsed.payouts = toArray(parsed.payouts);
        parsed.expenses = toArray(parsed.expenses);
        parsed.invoices = toArray(parsed.invoices).map(inv => ({
            ...inv,
            lineItems: toArray(inv.lineItems)
        }));
        parsed._updatedAt = Number(parsed._updatedAt) || 0;
        return parsed;
    }

    function hasMeaningfulData(st) {
        if (!st) return false;
        const hasSkuChanges = (st.skus || []).some(s => (Number(s.stock) || 0) > 0 || (Number(s.salePrice) || 0) > 0);
        const hasMaterialChanges = (st.materials || []).some(m => (Number(m.qty) || 0) > 0);
        const hasAttendance = Object.keys(st.attendanceByDate || {}).length > 0;
        return hasSkuChanges ||
            hasMaterialChanges ||
            hasAttendance ||
            (st.productionEntries || []).length > 0 ||
            (st.materialUsageLog || []).length > 0 ||
            (st.materialPurchases || []).length > 0 ||
            (st.workers || []).length > 0 ||
            (st.advances || []).length > 0 ||
            (st.payouts || []).length > 0 ||
            (st.expenses || []).length > 0 ||
            (st.invoices || []).length > 0;
    }

    function readCloudConfig() {
        try {
            const raw = localStorage.getItem(CLOUD_SYNC_KEY);
            if (!raw) return { url: '', room: 'pin-enterprises-live', token: '' };
            const parsed = JSON.parse(raw);
            return {
                url: sanitizeCloudUrl(parsed && parsed.url),
                room: sanitizeCloudRoom(parsed && parsed.room),
                token: sanitizeCloudToken(parsed && parsed.token)
            };
        } catch (_) {
            return { url: '', room: 'pin-enterprises-live', token: '' };
        }
    }

    function sanitizeCloudUrl(url) {
        let trimmed = String(url || '').trim().replace(/\/+$/, '');
        if (!trimmed) return '';
        trimmed = trimmed.replace(/\/api\/(state|version|health)$/i, '').replace(/\/+$/, '');
        if (/^https:\/\/[a-zA-Z0-9.-]+(:\d+)?(\/.*)?$/.test(trimmed)) return trimmed;
        if (/^http:\/\/(localhost|127\.0\.0\.1|10\.[0-9.]+|192\.168\.[0-9.]+|172\.(1[6-9]|2\d|3[01])\.[0-9.]+)(:\d+)?(\/.*)?$/i.test(trimmed)) {
            return trimmed;
        }
        return '';
    }

    function sanitizeCloudRoom(room) {
        const clean = String(room || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        return clean || 'pin-enterprises-live';
    }

    function sanitizeCloudToken(token) {
        return String(token || '').trim();
    }

    function isFirebaseCloudUrl(url) {
        return /\.(firebaseio\.com|firebasedatabase\.app)(:\d+)?(\/|$)/i.test(String(url || ''));
    }

    function getCloudProvider(cfg) {
        const c = cfg || cloudConfig;
        if (!c || !c.url) return '';
        return isFirebaseCloudUrl(c.url) ? 'firebase' : 'worker';
    }

    function getCloudHeaders(cfg, includeJsonContentType) {
        const c = cfg || cloudConfig;
        const headers = {};
        if (includeJsonContentType) {
            headers['Content-Type'] = 'application/json';
        }
        if (c && c.token) {
            headers['X-Sync-Token'] = c.token;
        }
        return headers;
    }

    function getCloudEndpoint(cfg) {
        const c = cfg || cloudConfig;
        if (!c || !c.url) return '';
        const room = encodeURIComponent(c.room || 'pin-enterprises-live');
        if (isFirebaseCloudUrl(c.url)) {
            return `${c.url}/plants/${room}.json`;
        }
        return `${c.url}/api/state?room=${room}`;
    }

    function getCloudVersionEndpoint(cfg) {
        const c = cfg || cloudConfig;
        if (!c || !c.url || isFirebaseCloudUrl(c.url)) return '';
        const room = encodeURIComponent(c.room || 'pin-enterprises-live');
        return `${c.url}/api/version?room=${room}`;
    }

    function saveCloudConfig(url, room, token) {
        cloudConfig = {
            url: sanitizeCloudUrl(url),
            room: sanitizeCloudRoom(room),
            token: sanitizeCloudToken(token)
        };
        try {
            if (cloudConfig.url) {
                localStorage.setItem(CLOUD_SYNC_KEY, JSON.stringify(cloudConfig));
            } else {
                localStorage.removeItem(CLOUD_SYNC_KEY);
            }
        } catch (_) {}
        updateSyncStatusIndicators();
    }

    function updateSyncStatusIndicators() {
        const syncLabel = document.getElementById('liveSyncStatus');
        const statusPill = document.getElementById('cloudStatusPill');
        const modeLabel = document.getElementById('storageModeLabel');
        const cloudBadge = document.getElementById('cloudSyncBadge');
        const now = new Date();
        const timeStr = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const hasConfiguredCloud = Boolean(cloudConfig.url);

        if (statusPill) {
            statusPill.classList.toggle('local-only', !cloudConnected && !hasConfiguredCloud && serverSyncAvailable !== true);
            statusPill.classList.toggle('sync-error', !cloudConnected && hasConfiguredCloud && serverSyncAvailable !== true);
        }
        if (syncLabel) {
            if (cloudConnected) {
                syncLabel.textContent = `Cloud Synced • ${timeStr}`;
            } else if (hasConfiguredCloud && serverSyncAvailable !== true) {
                syncLabel.textContent = `Sync Retry • Tap to Check`;
            } else if (serverSyncAvailable === true) {
                syncLabel.textContent = `LAN Synced • ${timeStr}`;
            } else {
                syncLabel.textContent = `Local Only • Tap to Sync`;
            }
        }
        if (modeLabel) {
            if (cloudConnected) {
                const backendDesc =
                    cloudStorageBackend === 'd1'
                        ? 'Cloudflare D1 SQLite'
                        : cloudStorageBackend === 'kv'
                            ? 'Cloudflare KV'
                            : getCloudProvider() === 'worker'
                                ? 'Cloudflare Worker'
                                : 'Cross-Device Cloud';
                modeLabel.textContent = `${backendDesc} Sync + LocalStorage`;
            } else if (hasConfiguredCloud && serverSyncAvailable !== true) {
                modeLabel.textContent = 'Cloud Sync Unreachable / Retrying (+ LocalStorage)';
            } else if (serverSyncAvailable === true) {
                modeLabel.textContent = 'Local Server + Wi-Fi LAN Sync';
            } else {
                modeLabel.textContent = 'Single Browser LocalStorage (Connect Cloud Sync below for multi-device)';
            }
        }
        if (cloudBadge) {
            if (cloudConnected) {
                const backendTag =
                    cloudStorageBackend === 'd1'
                        ? 'D1'
                        : cloudStorageBackend === 'kv'
                            ? 'KV'
                            : getCloudProvider() === 'worker'
                                ? 'Worker'
                                : 'Firebase';
                cloudBadge.textContent = `Connected ${backendTag} (${cloudConfig.room})`;
                cloudBadge.className = 'status-badge status-paid';
            } else if (cloudConfig.url) {
                cloudBadge.textContent = cloudLastError ? 'Check URL / Passcode' : 'Connecting / Check URL';
                cloudBadge.className = 'status-badge status-partial';
            } else {
                cloudBadge.textContent = serverSyncAvailable === true ? 'LAN Only' : 'Local Only';
                cloudBadge.className = 'status-badge status-pending';
            }
        }
    }

    function persistLocalOnly(st) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
            return true;
        } catch (err) {
            console.warn('Unable to persist to localStorage:', err);
            return false;
        }
    }

    function applyRemoteState(remoteState) {
        const normalized = normalizeState(remoteState);
        if (!normalized) return false;
        state = normalized;
        persistLocalOnly(state);
        renderAll();
        updateSyncStatusIndicators();
        return true;
    }

    async function reconcileRemoteData(remoteRaw, pushLocalFn) {
        if (remoteRaw) {
            const remote = normalizeState(remoteRaw);
            if (!remote) return;
            const remoteTs = remote._updatedAt || 0;
            const localTs = state._updatedAt || 0;
            if (remoteTs > localTs || (!hasMeaningfulData(state) && hasMeaningfulData(remote))) {
                applyRemoteState(remote);
            } else if (localTs > remoteTs && hasMeaningfulData(state)) {
                await pushLocalFn();
            } else {
                updateSyncStatusIndicators();
            }
        } else if (hasMeaningfulData(state)) {
            state._updatedAt = state._updatedAt || Date.now();
            persistLocalOnly(state);
            await pushLocalFn();
        } else {
            updateSyncStatusIndicators();
        }
    }

    async function pushStateToServer() {
        if (serverSyncAvailable === false || !window.location.protocol.startsWith('http')) return;
        if (isPushingToServer) {
            pendingServerPush = true;
            return;
        }
        isPushingToServer = true;
        try {
            const res = await fetch('/api/state', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ state })
            });
            if (res.ok) {
                serverSyncAvailable = true;
                updateSyncStatusIndicators();
            } else if (res.status === 404 || res.status === 405) {
                serverSyncAvailable = false;
                updateSyncStatusIndicators();
            }
        } catch (_) {
            // Static host or offline
        } finally {
            isPushingToServer = false;
            if (pendingServerPush) {
                pendingServerPush = false;
                pushStateToServer();
            }
        }
    }

    async function pullStateFromServer() {
        if (serverSyncAvailable === false || !window.location.protocol.startsWith('http')) return;
        try {
            const res = await fetch('/api/state', { cache: 'no-store' });
            if (!res.ok) {
                if (res.status === 404 || res.status === 405) {
                    serverSyncAvailable = false;
                    updateSyncStatusIndicators();
                }
                return;
            }
            const data = await res.json();
            if (!data || !data.ok) return;
            serverSyncAvailable = true;
            await reconcileRemoteData(data.state, pushStateToServer);
        } catch (_) {
            // Static host or offline
        }
    }

    function connectServerEvents() {
        if (serverSyncAvailable !== true || typeof EventSource === 'undefined' || eventSource) return;
        try {
            eventSource = new EventSource('/api/events');
            eventSource.addEventListener('state-updated', ev => {
                try {
                    const payload = JSON.parse(ev.data || '{}');
                    if (payload.updatedAt && payload.updatedAt !== state._updatedAt) {
                        pullStateFromServer();
                    }
                } catch (_) {
                    pullStateFromServer();
                }
            });
            eventSource.onerror = () => {};
        } catch (_) {}
    }

    async function pushStateToCloud() {
        const endpoint = getCloudEndpoint();
        const provider = getCloudProvider();
        if (!endpoint || !provider) return;
        if (isPushingToCloud) {
            pendingCloudPush = true;
            return;
        }
        isPushingToCloud = true;
        try {
            if (provider === 'firebase') {
                const res = await fetch(endpoint, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(state)
                });
                if (res.ok) {
                    cloudConnected = true;
                    cloudStorageBackend = 'firebase';
                    cloudLastError = '';
                    needsCloudPushRetry = false;
                } else {
                    cloudConnected = false;
                    needsCloudPushRetry = true;
                    cloudLastError = `HTTP ${res.status}`;
                }
            } else {
                const res = await fetch(endpoint, {
                    method: 'POST',
                    headers: getCloudHeaders(cloudConfig, true),
                    body: JSON.stringify({ room: cloudConfig.room, state })
                });
                let data = null;
                try {
                    data = await res.json();
                } catch (_) {}
                if (res.ok && data && data.ok) {
                    cloudConnected = true;
                    cloudStorageBackend = data.storage || 'worker';
                    cloudLastError = '';
                    needsCloudPushRetry = false;
                    if (data.updatedAt && Number(data.updatedAt) > (Number(state._updatedAt) || 0)) {
                        state._updatedAt = Number(data.updatedAt);
                        persistLocalOnly(state);
                    }
                } else {
                    cloudConnected = false;
                    needsCloudPushRetry = true;
                    cloudLastError = (data && data.error) || `HTTP ${res.status}`;
                }
            }
            updateSyncStatusIndicators();
        } catch (err) {
            cloudConnected = false;
            needsCloudPushRetry = true;
            cloudLastError = (err && err.message) || 'Network error';
            updateSyncStatusIndicators();
        } finally {
            isPushingToCloud = false;
            if (pendingCloudPush) {
                pendingCloudPush = false;
                pushStateToCloud();
            }
        }
    }

    async function pullStateFromCloud() {
        const endpoint = getCloudEndpoint();
        const provider = getCloudProvider();
        if (!endpoint || !provider) return false;
        try {
            const res = await fetch(endpoint, {
                headers: provider === 'worker' ? getCloudHeaders(cloudConfig, false) : undefined,
                cache: 'no-store'
            });
            let payload = null;
            try {
                payload = await res.json();
            } catch (_) {}

            if (!res.ok) {
                cloudConnected = false;
                cloudLastError = (payload && payload.error) || `HTTP ${res.status}`;
                updateSyncStatusIndicators();
                return false;
            }

            if (provider === 'firebase') {
                cloudConnected = true;
                cloudStorageBackend = 'firebase';
                cloudLastError = '';
                await reconcileRemoteData(payload, pushStateToCloud);
                return true;
            }

            if (!payload || !payload.ok) {
                cloudConnected = false;
                cloudLastError = (payload && payload.error) || 'Invalid Worker API response';
                updateSyncStatusIndicators();
                return false;
            }

            cloudConnected = true;
            cloudStorageBackend = payload.storage || 'worker';
            cloudLastError = '';
            await reconcileRemoteData(payload.state || null, pushStateToCloud);
            return true;
        } catch (err) {
            cloudConnected = false;
            cloudLastError = (err && err.message) || 'Network error';
            updateSyncStatusIndicators();
            return false;
        }
    }

    function disconnectCloudStream(resetStatus) {
        if (cloudEventSource) {
            cloudEventSource.close();
            cloudEventSource = null;
        }
        if (cloudPollTimer) {
            clearInterval(cloudPollTimer);
            cloudPollTimer = null;
        }
        if (resetStatus !== false) {
            cloudConnected = false;
            cloudStorageBackend = '';
            cloudLastError = '';
            needsCloudPushRetry = false;
        }
    }

    function connectCloudEvents() {
        const endpoint = getCloudEndpoint();
        const provider = getCloudProvider();
        if (!endpoint || !provider) return;
        disconnectCloudStream(false);

        if (provider === 'firebase') {
            if (typeof EventSource === 'undefined') return;
            try {
                cloudEventSource = new EventSource(endpoint);
                cloudEventSource.addEventListener('put', ev => {
                    cloudConnected = true;
                    cloudStorageBackend = 'firebase';
                    try {
                        const payload = JSON.parse(ev.data || '{}');
                        if (payload.path === '/' && payload.data) {
                            const remote = normalizeState(payload.data);
                            if (remote && (remote._updatedAt || 0) > (state._updatedAt || 0)) {
                                applyRemoteState(remote);
                                return;
                            }
                        } else if (payload.path && payload.path !== '/') {
                            pullStateFromCloud();
                            return;
                        }
                        updateSyncStatusIndicators();
                    } catch (_) {
                        pullStateFromCloud();
                    }
                });
                cloudEventSource.addEventListener('patch', () => pullStateFromCloud());
                cloudEventSource.onerror = () => {
                    cloudConnected = false;
                    updateSyncStatusIndicators();
                };
            } catch (_) {}
            return;
        }

        // Cloudflare Worker / custom REST endpoint: lightweight /api/version poll while tab is visible
        const versionUrl = getCloudVersionEndpoint();
        if (!versionUrl) return;
        cloudPollTimer = setInterval(async () => {
            if (document.visibilityState !== 'visible' || isPushingToCloud || isPollingCloudVersion) return;
            isPollingCloudVersion = true;
            try {
                if (needsCloudPushRetry) {
                    await pullStateFromCloud();
                    return;
                }
                const res = await fetch(versionUrl, {
                    headers: getCloudHeaders(cloudConfig, false),
                    cache: 'no-store'
                });
                if (res.status === 404) {
                    await pullStateFromCloud();
                    return;
                }
                let ver = null;
                try {
                    ver = await res.json();
                } catch (_) {}
                if (!res.ok || !ver || !ver.ok) {
                    cloudConnected = false;
                    cloudLastError = (ver && ver.error) || `HTTP ${res.status}`;
                    updateSyncStatusIndicators();
                    return;
                }
                cloudConnected = true;
                cloudLastError = '';
                cloudStorageBackend = ver.storage || cloudStorageBackend || 'worker';
                const remoteTs = Number(ver.updatedAt) || 0;
                const localTs = Number(state._updatedAt) || 0;
                if (remoteTs > localTs || (!hasMeaningfulData(state) && remoteTs > 0)) {
                    await pullStateFromCloud();
                } else if (localTs > remoteTs && hasMeaningfulData(state)) {
                    await pushStateToCloud();
                } else {
                    updateSyncStatusIndicators();
                }
            } catch (err) {
                cloudConnected = false;
                cloudLastError = (err && err.message) || 'Network error';
                updateSyncStatusIndicators();
            } finally {
                isPollingCloudVersion = false;
            }
        }, 8000);
    }

    async function initSyncEngines() {
        await pullStateFromServer();
        if (serverSyncAvailable === true) {
            connectServerEvents();
        }
        if (getCloudEndpoint()) {
            const ok = await pullStateFromCloud();
            if (ok) connectCloudEvents();
        } else {
            disconnectCloudStream(true);
        }
        updateSyncStatusIndicators();
    }

    function pullActiveSyncSources() {
        pullStateFromServer();
        if (getCloudEndpoint()) pullStateFromCloud();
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

    function saveState(options) {
        const opts = options || {};
        if (!opts.keepTimestamp) {
            state._updatedAt = Math.max(Date.now(), (Number(state._updatedAt) || 0) + 1);
        }
        const savedLocal = persistLocalOnly(state);
        if (!savedLocal && serverSyncAvailable !== true && !cloudConnected) {
            showToast('Warning: Browser blocked localStorage. Data may not persist.');
        }
        if (syncChannel) {
            try {
                syncChannel.postMessage({ type: 'state-updated', updatedAt: state._updatedAt });
            } catch (_) {}
        }
        updateSyncStatusIndicators();
        if (!opts.skipServer) {
            pushStateToServer();
            if (getCloudEndpoint()) pushStateToCloud();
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

    function fmtMonthDisplay(ymStr) {
        if (!ymStr || !/^\d{4}-\d{2}$/.test(ymStr)) return ymStr || '';
        const [y, mStr] = ymStr.split('-');
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const m = months[parseInt(mStr, 10) - 1] || mStr;
        return `${m} ${y}`;
    }

    function getPrevMonthYm(ymStr) {
        const [y, m] = ymStr.split('-').map(Number);
        const dt = new Date(y, m - 2, 1);
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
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

    function computeMonthlyWagesSummary() {
        const monthMap = {};
        const ensureMonth = ym => {
            if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return null;
            if (!monthMap[ym]) {
                monthMap[ym] = { monthKey: ym, plantWages: 0, luWages: 0, prodCount: 0, dispatchCount: 0 };
            }
            return monthMap[ym];
        };

        const currentYm = getTodayIso().slice(0, 7);
        ensureMonth(currentYm);

        (state.productionEntries || []).forEach(entry => {
            const bucket = ensureMonth((entry.date || '').slice(0, 7));
            if (bucket) {
                bucket.plantWages += Number(entry.wages) || 0;
                bucket.prodCount += 1;
            }
        });

        const dailyWorkers = (state.workers || []).filter(w => w.type === 'daily');
        if (dailyWorkers.length > 0) {
            Object.keys(state.attendanceByDate || {}).forEach(dateIso => {
                const bucket = ensureMonth((dateIso || '').slice(0, 7));
                if (!bucket) return;
                const dayMap = state.attendanceByDate[dateIso] || {};
                dailyWorkers.forEach(w => {
                    if (dayMap[w.id]) {
                        bucket.plantWages += Number(w.dailyRate) || 0;
                    }
                });
            });
        }

        (state.invoices || []).forEach(inv => {
            const bucket = ensureMonth((inv.date || '').slice(0, 7));
            if (bucket) {
                bucket.luWages += Number(inv.totalLUWages) || 0;
                bucket.dispatchCount += 1;
            }
        });

        return Object.values(monthMap)
            .sort((a, b) => b.monthKey.localeCompare(a.monthKey))
            .map(m => ({ ...m, totalWages: m.plantWages + m.luWages }));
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
        renderMonthlyWages();
        renderExpenses();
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
                        <input type="number" step="any" min="0" id="price-${sku.id}" data-sku-price="${sku.id}" value="${fmtDecimal(sku.salePrice, 2)}">
                        <span>/ pc</span>
                    </div>
                </div>
            </div>
        `).join('');

        pricingGrid.querySelectorAll('input[data-sku-price]').forEach(input => {
            let timer = null;
            const applyPrice = (showFeedback) => {
                const sku = state.skus.find(s => s.id === input.dataset.skuPrice);
                if (!sku) return;
                const val = parseFloat(input.value);
                if (!isNaN(val) && val >= 0) {
                    sku.salePrice = val;
                    saveState();
                    renderSettings();
                    if (showFeedback) showToast(`Updated ${sku.shortName} price to ₹${val.toFixed(2)}/pc`);
                }
            };
            input.addEventListener('input', () => {
                clearTimeout(timer);
                timer = setTimeout(() => applyPrice(false), 350);
            });
            input.addEventListener('change', () => {
                clearTimeout(timer);
                applyPrice(true);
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

        // Overview Labour Snapshot (for today + monthly wages tally)
        const labourStats = computeDateLabourStats(todayIso);
        const todayExpensesTotal = (state.expenses || [])
            .filter(exp => exp.date === todayIso)
            .reduce((sum, exp) => sum + (Number(exp.amount) || 0), 0);
        const grandExpensesTotal = (state.expenses || [])
            .reduce((sum, exp) => sum + (Number(exp.amount) || 0), 0);
        const currentYm = todayIso.slice(0, 7);
        const prevYm = getPrevMonthYm(currentYm);
        const monthlyRows = computeMonthlyWagesSummary();
        const thisMonthRow = monthlyRows.find(r => r.monthKey === currentYm);
        const prevMonthRow = monthlyRows.find(r => r.monthKey === prevYm);
        document.getElementById('overviewLabourSummary').innerHTML = `
            <div class="mini-stat-box"><span>Total Workers</span><strong>${labourStats.totalWorkers}</strong></div>
            <div class="mini-stat-box"><span>Present Today</span><strong>${labourStats.presentCount}</strong></div>
            <div class="mini-stat-box"><span>Today's Wage Pool</span><strong>${fmtCurrency(labourStats.piecePool)}</strong></div>
            <div class="mini-stat-box"><span>Pending Advances</span><strong>${fmtCurrency(labourStats.unsettledAdvancesTotal)}</strong></div>
            <div class="mini-stat-box"><span>Today's Petty Cash</span><strong>${fmtCurrency(todayExpensesTotal)}</strong></div>
            <div class="mini-stat-box"><span>Total Plant Expenses</span><strong>${fmtCurrency(grandExpensesTotal)}</strong></div>
            <div class="mini-stat-box"><span>${esc(fmtMonthDisplay(currentYm))} Wages (Prod + L&amp;U)</span><strong>${fmtCurrency(thisMonthRow ? thisMonthRow.totalWages : 0)}</strong></div>
            <div class="mini-stat-box"><span>${esc(fmtMonthDisplay(prevYm))} Wages (Prod + L&amp;U)</span><strong>${fmtCurrency(prevMonthRow ? prevMonthRow.totalWages : 0)}</strong></div>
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
                <div class="sku-stock-footer">
                    <div>
                        <div class="sku-stock-qty">${fmtNum(sku.stock)} pcs</div>
                        <div class="sku-wage-rate">Wage: ₹${fmtDecimal(sku.wageRate, 2)}/pc</div>
                    </div>
                    <button type="button" class="btn-table-edit" data-edit-stock="${esc(sku.id)}" title="Edit Yard Stock">
                        <i class="fas fa-pen"></i> Edit
                    </button>
                </div>
            </div>
        `).join('');

        cardsContainer.querySelectorAll('[data-edit-stock]').forEach(btn => {
            btn.addEventListener('click', () => openEditStockModal(btn.dataset.editStock));
        });

        document.getElementById('prodEntryCount').textContent = `${state.productionEntries.length} entr${state.productionEntries.length === 1 ? 'y' : 'ies'}`;
        const tbody = document.getElementById('productionEntriesBody');
        if (state.productionEntries.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:1.5rem;">No production entries recorded yet. Log production using the form on the left.</td></tr>`;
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
                <td>
                    <div class="table-actions">
                        <button type="button" class="btn-table-edit" data-edit-prod="${esc(entry.id)}">
                            <i class="fas fa-pen"></i> Edit
                        </button>
                        <button type="button" class="btn-table-delete" data-del-prod="${esc(entry.id)}" title="Delete production entry &amp; adjust stock">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `).join('');

        tbody.querySelectorAll('[data-edit-prod]').forEach(btn => {
            btn.addEventListener('click', () => openEditProductionModal(btn.dataset.editProd));
        });
        tbody.querySelectorAll('[data-del-prod]').forEach(btn => {
            btn.addEventListener('click', () => deleteProductionEntry(btn.dataset.delProd));
        });
    }

    function deleteProductionEntry(prodId) {
        const entry = state.productionEntries.find(e => String(e.id) === String(prodId));
        if (!entry) return;
        if (!confirm(`Delete production entry "${entry.product}" (${fmtNum(entry.qty)} pcs on ${fmtDateDisplay(entry.date)})? Yard stock and wages will be adjusted.`)) {
            return;
        }
        const sku = state.skus.find(s => s.id === entry.skuId);
        if (sku) {
            sku.stock = Math.max(0, sku.stock - (Number(entry.qty) || 0));
        }
        state.productionEntries = state.productionEntries.filter(e => String(e.id) !== String(prodId));
        saveState();
        renderAll();
        showToast(`Deleted production entry & adjusted ${sku ? sku.shortName : 'yard'} stock.`);
    }

    function updateWageHintFor(skuSelectId, qtyInputId, hintId) {
        const skuId = document.getElementById(skuSelectId).value;
        const qty = parseFloat(document.getElementById(qtyInputId).value) || 0;
        const sku = state.skus.find(s => s.id === skuId);
        const est = sku ? qty * sku.wageRate : 0;
        document.getElementById(hintId).textContent = `Estimated Wage Pool: ${fmtCurrency(est)}`;
    }

    function updateProductionWageHint() {
        updateWageHintFor('prodSku', 'prodQty', 'prodWageHint');
    }

    function updateEditProductionWageHint() {
        updateWageHintFor('editProdSku', 'editProdQty', 'editProdWageHint');
    }

    function openEditStockModal(skuId) {
        const sku = state.skus.find(s => s.id === skuId);
        if (!sku) return;
        document.getElementById('editStockSkuId').value = sku.id;
        document.getElementById('editStockSkuBadge').textContent = `— ${sku.shortName}`;
        document.getElementById('editStockQty').value = sku.stock;
        document.getElementById('editStockWage').value = fmtDecimal(sku.wageRate, 2);
        document.getElementById('editStockPrice').value = fmtDecimal(sku.salePrice, 2);
        openModal('editStockModal');
    }

    function openEditProductionModal(prodId) {
        const entry = state.productionEntries.find(e => String(e.id) === String(prodId));
        if (!entry) return;

        const skuSelect = document.getElementById('editProdSku');
        skuSelect.innerHTML = state.skus.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
        skuSelect.value = entry.skuId || state.skus[0].id;

        document.getElementById('editProdId').value = entry.id;
        document.getElementById('editProdDate').value = entry.date || getTodayIso();
        document.getElementById('editProdQty').value = entry.qty || '';

        const shiftVal = entry.shift || 'Day Shift';
        document.querySelectorAll('input[name="editProdShift"]').forEach(radio => {
            const matched = radio.value === shiftVal;
            radio.checked = matched;
            radio.closest('.radio-pill').classList.toggle('active', matched);
        });

        updateEditProductionWageHint();
        openModal('editProductionModal');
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
        } else {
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

        // Render Inward Material Purchases (with Price column)
        const purchases = state.materialPurchases || [];
        const totalSpend = purchases.reduce((sum, p) => sum + (Number(p.price) || 0), 0);
        const spendEl = document.getElementById('inwardTotalSpend');
        if (spendEl) spendEl.textContent = fmtCurrency(totalSpend);

        const pBody = document.getElementById('materialPurchasesBody');
        if (!pBody) return;
        if (purchases.length === 0) {
            pBody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:1.5rem;">No inward purchases recorded yet. Click "+ Record Purchase / Load Unloaded" above.</td></tr>`;
            return;
        }
        pBody.innerHTML = purchases.map(pur => `
            <tr>
                <td><span class="date-chip">${esc(fmtDateDisplay(pur.date))}</span></td>
                <td><strong>${esc(pur.materialName)}</strong></td>
                <td>${pur.qty} ${esc(pur.unit)}</td>
                <td><strong>${fmtCurrency(pur.price)}</strong></td>
                <td>
                    <div class="table-actions">
                        <button type="button" class="btn-table-edit" data-edit-pur="${esc(pur.id)}">
                            <i class="fas fa-pen"></i> Edit
                        </button>
                        <button type="button" class="btn-table-delete" data-del-pur="${esc(pur.id)}" title="Delete purchase">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                    </div>
                </td>
            </tr>
        `).join('');

        pBody.querySelectorAll('[data-edit-pur]').forEach(btn => {
            btn.addEventListener('click', () => openInwardModal(btn.dataset.editPur));
        });
        pBody.querySelectorAll('[data-del-pur]').forEach(btn => {
            btn.addEventListener('click', () => deletePurchaseEntry(btn.dataset.delPur));
        });
    }

    function openInwardModal(purchaseId) {
        const pur = purchaseId ? (state.materialPurchases || []).find(p => String(p.id) === String(purchaseId)) : null;
        document.getElementById('inwardEditId').value = pur ? pur.id : '';
        document.getElementById('inwardModalTitle').textContent = pur ? 'Edit Purchase / Load Unloaded' : 'Record Purchase / Load Unloaded';
        document.getElementById('inwardSubmitBtn').textContent = pur ? 'Save Changes' : 'Add to Stock';
        if (pur && pur.materialId) {
            document.getElementById('inwardMaterialSelect').value = pur.materialId;
        }
        document.getElementById('inwardQty').value = pur ? pur.qty : '';
        document.getElementById('inwardPrice').value = pur ? (pur.price ?? 0) : '';
        document.getElementById('inwardDate').value = pur ? pur.date : getTodayIso();
        openModal('inwardModal');
    }

    function refreshMaterialLastInward(matId) {
        const mat = state.materials.find(m => m.id === matId);
        if (!mat) return;
        const latest = (state.materialPurchases || []).find(p => p.materialId === matId);
        if (!latest) {
            mat.lastInward = 'No inward load recorded yet';
            return;
        }
        const pricePart = latest.price > 0 ? ` (${fmtCurrency(latest.price)})` : '';
        mat.lastInward = `Last inward: ${latest.qty} ${mat.unit}${pricePart} on ${fmtDateDisplay(latest.date)}`;
    }

    function deletePurchaseEntry(purchaseId) {
        const pur = (state.materialPurchases || []).find(p => String(p.id) === String(purchaseId));
        if (!pur) return;
        if (!confirm(`Delete purchase "${pur.materialName} - ${pur.qty} ${pur.unit}" (${fmtCurrency(pur.price)})?`)) return;

        const mat = state.materials.find(m => m.id === pur.materialId);
        if (mat) {
            mat.qty = Math.max(0, Number((mat.qty - (Number(pur.qty) || 0)).toFixed(2)));
        }
        state.materialPurchases = state.materialPurchases.filter(p => String(p.id) !== String(purchaseId));
        refreshMaterialLastInward(pur.materialId);
        saveState();
        renderMaterials();
        renderOverview();
        showToast(`Deleted purchase entry for ${pur.materialName}.`);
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
                    <td>
                        <div class="worker-name-cell">
                            <strong>${esc(w.name)}</strong>
                            <div class="worker-inline-actions">
                                <button type="button" class="icon-mini-btn edit" data-edit-worker="${esc(w.id)}" title="Edit worker name / wage">
                                    <i class="fas fa-pen"></i>
                                </button>
                                <button type="button" class="icon-mini-btn delete" data-del-worker="${esc(w.id)}" title="Delete worker">
                                    <i class="fas fa-trash-alt"></i>
                                </button>
                            </div>
                        </div>
                    </td>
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

        attBody.querySelectorAll('[data-edit-worker]').forEach(btn => {
            btn.addEventListener('click', () => openWorkerModal(btn.dataset.editWorker));
        });

        attBody.querySelectorAll('[data-del-worker]').forEach(btn => {
            btn.addEventListener('click', () => deleteWorker(btn.dataset.delWorker));
        });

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

        const weekStart = weekDates[0];
        const hasWeekPayouts = (state.payouts || []).some(p => p.weekStart === weekStart);
        weeklyFoot.innerHTML = `
            <tr>
                <td>Totals</td>
                <td>${state.workers.length} Workers</td>
                <td>${fmtCurrency(sumGross)}</td>
                <td>${fmtCurrency(sumAdv)}</td>
                <td>${fmtCurrency(sumNet)}</td>
                <td>
                    <div class="table-actions">
                        ${sumNet > 0 ? `<button type="button" class="btn-table-pay" id="settleAllFooterBtn">Settle &amp; Pay All</button>` : ''}
                        ${hasWeekPayouts ? `<button type="button" class="btn-table-edit" id="undoSettleWeekBtn" title="Undo weekly wage settlement"><i class="fas fa-undo"></i> Undo Paid</button>` : ''}
                    </div>
                </td>
            </tr>
        `;

        const settleBtn = document.getElementById('settleAllFooterBtn');
        if (settleBtn) {
            settleBtn.addEventListener('click', handleSettleWeek);
        }
        const undoSettleBtn = document.getElementById('undoSettleWeekBtn');
        if (undoSettleBtn) {
            undoSettleBtn.addEventListener('click', handleUndoSettleWeek);
        }
    }

    function renderMonthlyWages() {
        const currentYm = getTodayIso().slice(0, 7);
        const prevYm = getPrevMonthYm(currentYm);
        const rows = computeMonthlyWagesSummary();

        const thisRow = rows.find(r => r.monthKey === currentYm);
        const prevRow = rows.find(r => r.monthKey === prevYm);

        const thisLbl = document.getElementById('monthlyThisLabel');
        const thisTot = document.getElementById('monthlyThisTotal');
        const prevLbl = document.getElementById('monthlyPrevLabel');
        const prevTot = document.getElementById('monthlyPrevTotal');
        if (thisLbl) thisLbl.textContent = fmtMonthDisplay(currentYm);
        if (thisTot) thisTot.textContent = fmtCurrency(thisRow ? thisRow.totalWages : 0);
        if (prevLbl) prevLbl.textContent = fmtMonthDisplay(prevYm);
        if (prevTot) prevTot.textContent = fmtCurrency(prevRow ? prevRow.totalWages : 0);

        const tbody = document.getElementById('monthlyWagesBody');
        const tfoot = document.getElementById('monthlyWagesFoot');
        if (!tbody || !tfoot) return;

        let allPlant = 0;
        let allLU = 0;
        let allTotal = 0;

        tbody.innerHTML = rows.map(r => {
            allPlant += r.plantWages;
            allLU += r.luWages;
            allTotal += r.totalWages;
            const isCurrent = r.monthKey === currentYm;
            return `
                <tr>
                    <td>
                        <strong>${esc(fmtMonthDisplay(r.monthKey))}</strong>
                        ${isCurrent ? `<span class="status-badge status-paid" style="margin-left:0.35rem;">Current</span>` : ''}
                    </td>
                    <td>${fmtCurrency(r.plantWages)}</td>
                    <td>${fmtCurrency(r.luWages)}</td>
                    <td><span class="monthly-total-highlight">${fmtCurrency(r.totalWages)}</span></td>
                    <td class="muted-note">${r.prodCount} prod &bull; ${r.dispatchCount} dispatch${r.dispatchCount === 1 ? '' : 'es'}</td>
                </tr>
            `;
        }).join('');

        tfoot.innerHTML = `
            <tr>
                <td>All Months Total</td>
                <td>${fmtCurrency(allPlant)}</td>
                <td>${fmtCurrency(allLU)}</td>
                <td>${fmtCurrency(allTotal)}</td>
                <td>${rows.length} month${rows.length === 1 ? '' : 's'}</td>
            </tr>
        `;
    }

    function renderExpenses() {
        const expenses = state.expenses || [];
        const todayIso = getTodayIso();
        const currentYm = todayIso.slice(0, 7);
        const todayTotal = expenses.filter(e => e.date === todayIso).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
        const grandTotal = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

        const todayEl = document.getElementById('expenseTodayTotal');
        const grandEl = document.getElementById('expenseGrandTotal');
        if (todayEl) todayEl.textContent = fmtCurrency(todayTotal);
        if (grandEl) grandEl.textContent = fmtCurrency(grandTotal);

        // Current month Vijay vs Vignesh split
        const thisMonthExp = expenses.filter(e => (e.date || '').slice(0, 7) === currentYm);
        const thisMonthVijay = thisMonthExp.filter(e => e.paidBy === 'Vijay').reduce((s, e) => s + (Number(e.amount) || 0), 0);
        const thisMonthVignesh = thisMonthExp.filter(e => e.paidBy === 'Vignesh').reduce((s, e) => s + (Number(e.amount) || 0), 0);
        const thisMonthTotal = thisMonthExp.reduce((s, e) => s + (Number(e.amount) || 0), 0);

        const splitLbl = document.getElementById('expenseMonthSplitLabel');
        const vijayEl = document.getElementById('expenseThisMonthVijay');
        const vigneshEl = document.getElementById('expenseThisMonthVignesh');
        const monthTotEl = document.getElementById('expenseThisMonthTotal');
        if (splitLbl) splitLbl.textContent = fmtMonthDisplay(currentYm);
        if (vijayEl) vijayEl.textContent = fmtCurrency(thisMonthVijay);
        if (vigneshEl) vigneshEl.textContent = fmtCurrency(thisMonthVignesh);
        if (monthTotEl) monthTotEl.textContent = fmtCurrency(thisMonthTotal);

        const filtered = expenses.filter(e => {
            const matchesCat = expenseCategoryFilter === 'All' || e.category === expenseCategoryFilter;
            const matchesBy = expensePaidByFilter === 'All' || (e.paidBy || '') === expensePaidByFilter;
            return matchesCat && matchesBy;
        });
        const tbody = document.getElementById('expensesLogBody');
        if (tbody) {
            if (filtered.length === 0) {
                tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#64748b;padding:1.5rem;">${expenses.length === 0 ? 'No petty cash or plant expenses recorded yet. Click "+ Add Expense" above.' : 'No matching expenses found.'}</td></tr>`;
            } else {
                tbody.innerHTML = filtered.map(exp => {
                    const who = exp.paidBy || 'Unassigned';
                    const whoCls = who === 'Vijay' ? 'cost-badge-vijay' : (who === 'Vignesh' ? 'cost-badge-vignesh' : '');
                    return `
                        <tr>
                            <td><span class="date-chip">${esc(fmtDateDisplay(exp.date))}</span></td>
                            <td><span class="cost-badge ${whoCls}">${esc(who)}</span></td>
                            <td><span class="status-badge status-partial">${esc(exp.category)}</span></td>
                            <td><strong>${esc(exp.note)}</strong></td>
                            <td><strong>${fmtCurrency(exp.amount)}</strong></td>
                            <td>
                                <div class="table-actions">
                                    <button type="button" class="btn-table-edit" data-edit-exp="${esc(exp.id)}">
                                        <i class="fas fa-pen"></i> Edit
                                    </button>
                                    <button type="button" class="btn-table-delete" data-del-exp="${esc(exp.id)}" title="Delete expense">
                                        <i class="fas fa-trash-alt"></i>
                                    </button>
                                </div>
                            </td>
                        </tr>
                    `;
                }).join('');

                tbody.querySelectorAll('[data-edit-exp]').forEach(btn => {
                    btn.addEventListener('click', () => openExpenseModal(btn.dataset.editExp));
                });
                tbody.querySelectorAll('[data-del-exp]').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const expId = btn.dataset.delExp;
                        const exp = (state.expenses || []).find(item => String(item.id) === String(expId));
                        if (!exp) return;
                        if (!confirm(`Delete "${exp.note}" (${fmtCurrency(exp.amount)})?`)) return;
                        state.expenses = state.expenses.filter(item => String(item.id) !== String(expId));
                        saveState();
                        renderAll();
                        showToast('Deleted expense entry.');
                    });
                });
            }
        }

        // Month-End Expense Tally (Vijay vs Vignesh)
        const monthMap = {};
        const ensureMonth = ym => {
            if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return null;
            if (!monthMap[ym]) {
                monthMap[ym] = { monthKey: ym, vijay: 0, vignesh: 0, total: 0, count: 0 };
            }
            return monthMap[ym];
        };
        ensureMonth(currentYm);
        expenses.forEach(exp => {
            const bucket = ensureMonth((exp.date || '').slice(0, 7));
            if (!bucket) return;
            const amt = Number(exp.amount) || 0;
            if (exp.paidBy === 'Vijay') bucket.vijay += amt;
            else if (exp.paidBy === 'Vignesh') bucket.vignesh += amt;
            bucket.total += amt;
            bucket.count += 1;
        });

        const monthRows = Object.values(monthMap).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
        const mBody = document.getElementById('expenseMonthlyTallyBody');
        const mFoot = document.getElementById('expenseMonthlyTallyFoot');
        if (mBody && mFoot) {
            let sumVijay = 0;
            let sumVignesh = 0;
            let sumTotal = 0;
            mBody.innerHTML = monthRows.map(r => {
                sumVijay += r.vijay;
                sumVignesh += r.vignesh;
                sumTotal += r.total;
                const isCurrent = r.monthKey === currentYm;
                return `
                    <tr>
                        <td>
                            <strong>${esc(fmtMonthDisplay(r.monthKey))}</strong>
                            ${isCurrent ? `<span class="status-badge status-paid" style="margin-left:0.35rem;">Current</span>` : ''}
                        </td>
                        <td><span class="cost-badge cost-badge-vijay">${fmtCurrency(r.vijay)}</span></td>
                        <td><span class="cost-badge cost-badge-vignesh">${fmtCurrency(r.vignesh)}</span></td>
                        <td><strong>${fmtCurrency(r.total)}</strong></td>
                        <td class="muted-note">${r.count} entr${r.count === 1 ? 'y' : 'ies'}</td>
                    </tr>
                `;
            }).join('');

            mFoot.innerHTML = `
                <tr>
                    <td>All Months Total</td>
                    <td>${fmtCurrency(sumVijay)}</td>
                    <td>${fmtCurrency(sumVignesh)}</td>
                    <td>${fmtCurrency(sumTotal)}</td>
                    <td>${monthRows.length} month${monthRows.length === 1 ? '' : 's'}</td>
                </tr>
            `;
        }
    }

    function openExpenseModal(expenseId) {
        const exp = expenseId ? (state.expenses || []).find(e => String(e.id) === String(expenseId)) : null;
        document.getElementById('expenseEditId').value = exp ? exp.id : '';
        document.getElementById('expenseModalTitle').textContent = exp ? 'Edit Plant / Petty Expense' : 'Add Plant / Petty Expense';
        document.getElementById('expenseSubmitBtn').textContent = exp ? 'Save Changes' : 'Save Expense';
        const paidBy = exp && exp.paidBy === 'Vignesh' ? 'Vignesh' : 'Vijay';
        document.querySelectorAll('input[name="expensePaidBy"]').forEach(radio => {
            const matched = radio.value === paidBy;
            radio.checked = matched;
            const pill = radio.closest('.radio-pill');
            if (pill) pill.classList.toggle('active', matched);
        });
        document.getElementById('expenseDate').value = exp ? exp.date : getTodayIso();
        document.getElementById('expenseCategory').value = exp ? exp.category : 'Diesel / Fuel';
        document.getElementById('expenseAmount').value = exp ? exp.amount : '';
        document.getElementById('expenseNote').value = exp ? exp.note : '';
        openModal('expenseModal');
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

        const quickPad = document.getElementById('kioskQuickSkus');
        if (quickPad) {
            quickPad.innerHTML = state.skus.map(sku => `
                <button type="button" class="quick-sku-chip" data-quick-sku="${esc(sku.id)}">
                    <strong>${esc(sku.shortName)}</strong>
                    <span>${fmtNum(sku.stock)} pcs &bull; ₹${fmtDecimal(sku.salePrice, 2)}/pc</span>
                </button>
            `).join('');
            quickPad.querySelectorAll('[data-quick-sku]').forEach(btn => {
                btn.addEventListener('click', () => quickSelectInvoiceSku(btn.dataset.quickSku));
            });
        }

        const filtered = state.invoices.filter(inv => {
            const matchesTab = ledgerFilter === 'All' || inv.status === ledgerFilter;
            const q = ledgerSearch.trim().toLowerCase();
            const matchesSearch = !q ||
                inv.customer.toLowerCase().includes(q) ||
                inv.id.toLowerCase().includes(q) ||
                inv.vehicleNo.toLowerCase().includes(q) ||
                inv.itemsSummary.toLowerCase().includes(q);
            const invDate = inv.date || '';
            const matchesFrom = !ledgerDateFrom || (invDate && invDate >= ledgerDateFrom);
            const matchesTo = !ledgerDateTo || (invDate && invDate <= ledgerDateTo);
            return matchesTab && matchesSearch && matchesFrom && matchesTo;
        });

        const sumLoad = filtered.reduce((s, i) => s + (i.loadingEnabled !== false ? (Number(i.loadingAmount) || 0) : 0), 0);
        const sumUnload = filtered.reduce((s, i) => s + (i.unloadingEnabled !== false ? (Number(i.unloadingAmount) || 0) : 0), 0);
        const sumTotalLU = filtered.reduce((s, i) => s + (Number(i.totalLUWages) || 0), 0);
        const sumDiesel = filtered.reduce((s, i) => s + (Number(i.dieselExpense) || 0), 0);

        const matchCountEl = document.getElementById('ledgerMatchCount');
        const sumLoadEl = document.getElementById('ledgerSumLoad');
        const sumUnloadEl = document.getElementById('ledgerSumUnload');
        const sumTotalLUEl = document.getElementById('ledgerSumTotalLU');
        const sumDieselEl = document.getElementById('ledgerSumDiesel');
        const clearDateBtn = document.getElementById('ledgerDateClearBtn');
        if (matchCountEl) matchCountEl.textContent = String(filtered.length);
        if (sumLoadEl) sumLoadEl.textContent = fmtCurrency(sumLoad);
        if (sumUnloadEl) sumUnloadEl.textContent = fmtCurrency(sumUnload);
        if (sumTotalLUEl) sumTotalLUEl.textContent = fmtCurrency(sumTotalLU);
        if (sumDieselEl) sumDieselEl.textContent = fmtCurrency(sumDiesel);
        if (clearDateBtn) clearDateBtn.style.display = (ledgerDateFrom || ledgerDateTo) ? 'inline-flex' : 'none';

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
                        <div class="ledger-cost-badges">
                            <span class="cost-badge">Load: ${inv.loadingEnabled !== false ? fmtCurrency(inv.loadingAmount || 0) : 'Off'}</span>
                            <span class="cost-badge">Unload: ${inv.unloadingEnabled !== false ? fmtCurrency(inv.unloadingAmount || 0) : 'Off'}</span>
                            <span class="cost-badge cost-badge-total">Total L&amp;U: ${fmtCurrency(inv.totalLUWages || 0)}</span>
                            <span class="cost-badge cost-badge-diesel">Diesel: ${fmtCurrency(inv.dieselExpense || 0)}</span>
                        </div>
                    </td>
                    <td>${esc(inv.vehicleNo || '-')}</td>
                    <td>${esc(inv.itemsSummary)}</td>
                    <td>
                        <strong>${fmtCurrency(inv.totalValue)}</strong><br>
                        <span class="muted-note">${taxTag}${balance > 0 ? ` &bull; Due ${fmtCurrency(balance)}` : ''}</span>
                    </td>
                    <td><span class="status-badge ${statusCls}">${esc(inv.status)}</span></td>
                    <td>
                        <div class="table-actions">
                            <button type="button" class="btn-table-edit" data-edit-inv="${esc(inv.id)}">
                                <i class="fas fa-pen"></i> Edit
                            </button>
                            <button type="button" class="btn-table-print" data-print-inv="${esc(inv.id)}">
                                <i class="fas fa-print"></i> Print
                            </button>
                            <button type="button" class="btn-table-whatsapp" data-wa-inv="${esc(inv.id)}">
                                <i class="fab fa-whatsapp"></i> WhatsApp
                            </button>
                            ${inv.status !== 'Paid' ? `<button type="button" class="btn-table-pay" data-pay-inv="${esc(inv.id)}">Mark Paid</button>` : ''}
                            <button type="button" class="btn-table-delete" data-del-inv="${esc(inv.id)}" title="Delete bill &amp; restore stock">
                                <i class="fas fa-trash-alt"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        tbody.querySelectorAll('[data-edit-inv]').forEach(btn => {
            btn.addEventListener('click', () => openEditInvoiceModal(btn.dataset.editInv));
        });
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
                showToast(`Marked ${inv.id} as Paid (use Edit to adjust if needed)`);
            });
        });
        tbody.querySelectorAll('[data-del-inv]').forEach(btn => {
            btn.addEventListener('click', () => deleteInvoice(btn.dataset.delInv));
        });
    }

    function quickSelectInvoiceSku(skuId) {
        const container = document.getElementById('invoiceLineItemsContainer');
        const rows = Array.from(container.querySelectorAll('.line-item-row'));
        const existingRow = rows.find(r => r.querySelector('.li-sku').value === skuId);
        if (existingRow) {
            const qtyInput = existingRow.querySelector('.li-qty');
            qtyInput.focus();
            qtyInput.select();
            return;
        }
        if (rows.length === 1 && !rows[0].querySelector('.li-qty').value) {
            const sel = rows[0].querySelector('.li-sku');
            sel.value = skuId;
            sel.dispatchEvent(new Event('change'));
            rows[0].querySelector('.li-qty').focus();
            return;
        }
        addInvoiceLineRow(skuId);
        const lastRow = container.lastElementChild;
        if (lastRow) {
            const qtyInput = lastRow.querySelector('.li-qty');
            if (qtyInput) qtyInput.focus();
        }
    }

    function deleteInvoice(invId) {
        const inv = state.invoices.find(i => i.id === invId);
        if (!inv) return;
        if (!confirm(`Delete bill ${inv.id} (${inv.customer}) and restore stock?`)) return;

        (inv.lineItems || []).forEach(li => {
            const sku = state.skus.find(s => s.id === li.skuId);
            if (sku) sku.stock += Number(li.qty) || 0;
        });
        state.invoices = state.invoices.filter(i => i.id !== invId);
        saveState();
        renderAll();
        showToast(`Deleted ${inv.id} and restored yard stock.`);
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
                    <input type="number" step="any" min="0" class="settings-inline-input" data-setting-wage="${sku.id}" value="${fmtDecimal(sku.wageRate, 2)}">
                </td>
                <td>
                    <input type="number" step="any" min="0" class="settings-inline-input" data-setting-price="${sku.id}" value="${fmtDecimal(sku.salePrice, 2)}">
                </td>
            </tr>
        `).join('');

        tbody.querySelectorAll('[data-setting-stock]').forEach(inp => {
            let timer = null;
            const applyStock = (showFeedback) => {
                const sku = state.skus.find(s => s.id === inp.dataset.settingStock);
                const val = parseInt(inp.value, 10);
                if (sku && !isNaN(val) && val >= 0) {
                    sku.stock = val;
                    saveState();
                    renderOverview();
                    renderProduction();
                    if (showFeedback) showToast(`Updated ${sku.shortName} stock to ${fmtNum(val)} pcs`);
                }
            };
            inp.addEventListener('input', () => {
                clearTimeout(timer);
                timer = setTimeout(() => applyStock(false), 350);
            });
            inp.addEventListener('change', () => {
                clearTimeout(timer);
                applyStock(true);
            });
        });

        tbody.querySelectorAll('[data-setting-wage]').forEach(inp => {
            let timer = null;
            const applyWage = (showFeedback) => {
                const sku = state.skus.find(s => s.id === inp.dataset.settingWage);
                const val = parseFloat(inp.value);
                if (sku && !isNaN(val) && val >= 0) {
                    sku.wageRate = val;
                    saveState();
                    renderProduction();
                    if (showFeedback) showToast(`Updated wage rate for ${sku.shortName}`);
                }
            };
            inp.addEventListener('input', () => {
                clearTimeout(timer);
                timer = setTimeout(() => applyWage(false), 350);
            });
            inp.addEventListener('change', () => {
                clearTimeout(timer);
                applyWage(true);
            });
        });

        tbody.querySelectorAll('[data-setting-price]').forEach(inp => {
            let timer = null;
            const applyPrice = (showFeedback) => {
                const sku = state.skus.find(s => s.id === inp.dataset.settingPrice);
                const val = parseFloat(inp.value);
                if (sku && !isNaN(val) && val >= 0) {
                    sku.salePrice = val;
                    saveState();
                    renderOverview();
                    if (showFeedback) showToast(`Updated sale price for ${sku.shortName}`);
                }
            };
            inp.addEventListener('input', () => {
                clearTimeout(timer);
                timer = setTimeout(() => applyPrice(false), 350);
            });
            inp.addEventListener('change', () => {
                clearTimeout(timer);
                applyPrice(true);
            });
        });

        const urlInp = document.getElementById('cloudSyncUrlInput');
        const roomInp = document.getElementById('cloudSyncRoomInput');
        const tokenInp = document.getElementById('cloudSyncTokenInput');
        const discBtn = document.getElementById('disconnectCloudSyncBtn');
        if (urlInp && document.activeElement !== urlInp) {
            urlInp.value = cloudConfig.url || '';
        }
        if (roomInp && document.activeElement !== roomInp) {
            roomInp.value = cloudConfig.url ? (cloudConfig.room || 'pin-enterprises-live') : '';
        }
        if (tokenInp && document.activeElement !== tokenInp) {
            tokenInp.value = cloudConfig.token || '';
        }
        if (discBtn) {
            discBtn.style.display = cloudConfig.url ? 'inline-flex' : 'none';
        }
        updateSyncStatusIndicators();
    }

    /* ================= INVOICE LINE ITEMS BUILDER ================= */
    const AUTO_LU_SKU_IDS = new Set(['interlock-6', 'interlock-8', 'solid-4', 'solid-6']);

    function getDefaultLURates(skuId) {
        if (AUTO_LU_SKU_IDS.has(skuId)) {
            return { loadingRate: '1.00', unloadingRate: '1.00' };
        }
        return { loadingRate: '', unloadingRate: '' };
    }

    function applyDefaultLURates(prefix, skuId, force) {
        const loadInp = document.getElementById(`${prefix}LoadingRate`);
        const unloadInp = document.getElementById(`${prefix}UnloadingRate`);
        const hintEl = document.getElementById(`${prefix}LUDefaultHint`);
        if (!loadInp || !unloadInp) return;
        const defaults = getDefaultLURates(skuId);
        if (hintEl) {
            hintEl.textContent = AUTO_LU_SKU_IDS.has(skuId)
                ? '₹1/pc Default (Editable)'
                : 'Manual Rate (Fly Ash)';
        }
        if (force || loadInp.dataset.manual !== '1') {
            loadInp.value = defaults.loadingRate;
            if (force) delete loadInp.dataset.manual;
        }
        if (force || unloadInp.dataset.manual !== '1') {
            unloadInp.value = defaults.unloadingRate;
            if (force) delete unloadInp.dataset.manual;
        }
    }

    function recalculateDispatchCosts(prefix, totalQty) {
        const loadChk = document.getElementById(`${prefix}LoadingEnabled`);
        const unloadChk = document.getElementById(`${prefix}UnloadingEnabled`);
        const loadInp = document.getElementById(`${prefix}LoadingRate`);
        const unloadInp = document.getElementById(`${prefix}UnloadingRate`);
        const dieselInp = document.getElementById(`${prefix}DieselExpense`);

        const loadingEnabled = loadChk ? loadChk.checked : true;
        const unloadingEnabled = unloadChk ? unloadChk.checked : true;

        if (loadInp) loadInp.disabled = !loadingEnabled;
        if (unloadInp) unloadInp.disabled = !unloadingEnabled;

        const loadingRate = loadingEnabled ? (parseFloat(loadInp && loadInp.value) || 0) : 0;
        const unloadingRate = unloadingEnabled ? (parseFloat(unloadInp && unloadInp.value) || 0) : 0;
        const loadingAmount = loadingEnabled ? Math.round(totalQty * loadingRate) : 0;
        const unloadingAmount = unloadingEnabled ? Math.round(totalQty * unloadingRate) : 0;
        const totalLUWages = loadingAmount + unloadingAmount;
        const dieselExpense = Math.max(0, Math.round(parseFloat(dieselInp && dieselInp.value) || 0));

        const loadAmtEl = document.getElementById(`${prefix}LoadingAmt`);
        const unloadAmtEl = document.getElementById(`${prefix}UnloadingAmt`);
        const totalLUEl = document.getElementById(`${prefix}TotalLU`);
        if (loadAmtEl) loadAmtEl.textContent = loadingEnabled ? fmtCurrency(loadingAmount) : 'Off';
        if (unloadAmtEl) unloadAmtEl.textContent = unloadingEnabled ? fmtCurrency(unloadingAmount) : 'Off';
        if (totalLUEl) totalLUEl.textContent = fmtCurrency(totalLUWages);

        return {
            loadingEnabled,
            loadingRate: parseFloat(loadInp && loadInp.value) || 0,
            loadingAmount,
            unloadingEnabled,
            unloadingRate: parseFloat(unloadInp && unloadInp.value) || 0,
            unloadingAmount,
            totalLUWages,
            dieselExpense
        };
    }

    function createInvoiceLineRow(container, options, onChange) {
        const opts = options || {};
        const sku = state.skus.find(s => s.id === opts.skuId) || state.skus[0];
        const row = document.createElement('div');
        row.className = 'line-item-row';
        const priceVal = opts.price !== undefined ? fmtDecimal(opts.price, 2) : fmtDecimal(sku.salePrice, 2);
        const qtyVal = opts.qty !== undefined && opts.qty !== '' ? opts.qty : '';
        row.innerHTML = `
            <select class="li-sku">
                ${state.skus.map(s => `<option value="${s.id}" ${s.id === sku.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
            </select>
            <input type="number" class="li-qty" min="1" step="1" placeholder="Qty" value="${esc(qtyVal)}">
            <input type="number" class="li-price" min="0" step="any" value="${esc(priceVal)}">
            <button type="button" class="remove-line-btn" title="Remove item"><i class="fas fa-trash-alt"></i></button>
        `;

        const skuSel = row.querySelector('.li-sku');
        const priceInp = row.querySelector('.li-price');
        const qtyInp = row.querySelector('.li-qty');

        skuSel.addEventListener('change', () => {
            const selected = state.skus.find(s => s.id === skuSel.value);
            if (selected) priceInp.value = fmtDecimal(selected.salePrice, 2);
            if (container.id === 'invoiceLineItemsContainer' && container.firstElementChild === row) {
                applyDefaultLURates('inv', skuSel.value, false);
            }
            onChange();
        });
        qtyInp.addEventListener('input', onChange);
        priceInp.addEventListener('input', onChange);
        row.querySelector('.remove-line-btn').addEventListener('click', () => {
            if (container.children.length > 1) {
                row.remove();
                if (container.id === 'invoiceLineItemsContainer' && container.firstElementChild) {
                    const firstSku = container.firstElementChild.querySelector('.li-sku').value;
                    applyDefaultLURates('inv', firstSku, false);
                }
                onChange();
            } else {
                showToast('At least one product line item is required.');
            }
        });

        container.appendChild(row);
        if (container.id === 'invoiceLineItemsContainer' && container.children.length === 1 && opts.skuId) {
            applyDefaultLURates('inv', sku.id, false);
        }
        onChange();
    }

    function recalculateTotalsUI(cfg) {
        const isGst = document.getElementById(cfg.gstToggleId).checked;
        document.getElementById(cfg.memoLabelId).classList.toggle('active', !isGst);
        document.getElementById(cfg.gstLabelId).classList.toggle('active', isGst);

        let subtotal = 0;
        let totalQty = 0;
        document.querySelectorAll(`#${cfg.containerId} .line-item-row`).forEach(row => {
            const qty = parseFloat(row.querySelector('.li-qty').value) || 0;
            const price = parseFloat(row.querySelector('.li-price').value) || 0;
            subtotal += qty * price;
            totalQty += qty;
        });

        const tax = isGst ? subtotal * 0.18 : 0;
        const total = subtotal + tax;
        const advance = parseFloat(document.getElementById(cfg.advanceId).value) || 0;
        const balance = Math.max(0, total - advance);

        document.getElementById(cfg.subtotalTaxId).textContent = `${fmtCurrency(subtotal)} (Tax: ${fmtCurrency(tax)})`;
        document.getElementById(cfg.totalId).textContent = fmtCurrency(total);
        document.getElementById(cfg.balanceId).textContent = fmtCurrency(balance);

        if (cfg.costPrefix) {
            recalculateDispatchCosts(cfg.costPrefix, totalQty);
        }
    }

    function collectInvoiceLineItems(containerId) {
        const lineItems = [];
        let subtotal = 0;
        let totalQty = 0;

        document.querySelectorAll(`#${containerId} .line-item-row`).forEach(row => {
            const skuId = row.querySelector('.li-sku').value;
            const qty = parseInt(row.querySelector('.li-qty').value, 10) || 0;
            const price = parseFloat(row.querySelector('.li-price').value) || 0;
            const sku = state.skus.find(s => s.id === skuId);
            if (sku && qty > 0) {
                lineItems.push({ skuId, name: sku.name, qty, price });
                subtotal += qty * price;
                totalQty += qty;
            }
        });

        return { lineItems, subtotal, totalQty };
    }

    function buildInvoiceSummaryFields(subtotal, totalQty, lineItems, isGst, advancePaid) {
        const gstAmount = isGst ? Math.round(subtotal * 0.18) : 0;
        const totalValue = Math.round(subtotal + gstAmount);
        const safeAdvance = Math.min(Math.max(0, advancePaid), totalValue);
        const status = advancePaid >= totalValue ? 'Paid' : (advancePaid > 0 ? 'Partially Paid' : 'Pending');
        const itemsSummary = lineItems.length === 1
            ? `${lineItems[0].name.split(' ')[0]} - ${fmtNum(lineItems[0].qty)} pcs`
            : `${lineItems.length} SKUs - ${fmtNum(totalQty)} pcs`;
        return { gstAmount, totalValue, advancePaid: safeAdvance, status, itemsSummary };
    }

    function addInvoiceLineRow(defaultSkuId) {
        const container = document.getElementById('invoiceLineItemsContainer');
        createInvoiceLineRow(container, { skuId: defaultSkuId }, recalculateInvoiceForm);
    }

    function recalculateInvoiceForm() {
        recalculateTotalsUI({
            containerId: 'invoiceLineItemsContainer',
            gstToggleId: 'invGstToggle',
            memoLabelId: 'lblMemoMode',
            gstLabelId: 'lblGstMode',
            subtotalTaxId: 'invSubtotalTax',
            totalId: 'invTotalAmount',
            advanceId: 'invAdvancePaid',
            balanceId: 'invBalanceDue',
            costPrefix: 'inv'
        });
    }

    function addEditInvoiceLineRow(options) {
        const container = document.getElementById('editInvoiceLineItemsContainer');
        createInvoiceLineRow(container, options, recalculateEditInvoiceForm);
    }

    function recalculateEditInvoiceForm() {
        recalculateTotalsUI({
            containerId: 'editInvoiceLineItemsContainer',
            gstToggleId: 'editInvGstToggle',
            memoLabelId: 'editLblMemoMode',
            gstLabelId: 'editLblGstMode',
            subtotalTaxId: 'editInvSubtotalTax',
            totalId: 'editInvTotalAmount',
            advanceId: 'editInvAdvancePaid',
            balanceId: 'editInvBalanceDue',
            costPrefix: 'editInv'
        });
    }

    function openEditInvoiceModal(invId) {
        const inv = state.invoices.find(i => i.id === invId);
        if (!inv) return;

        document.getElementById('editInvId').value = inv.id;
        document.getElementById('editInvBillBadge').textContent = `(${inv.id})`;
        document.getElementById('editInvDate').value = inv.date || getTodayIso();
        document.getElementById('editInvCustomer').value = inv.customer || '';
        document.getElementById('editInvPhone').value = inv.phone || '';
        document.getElementById('editInvVehicle').value = inv.vehicleNo || '';
        document.getElementById('editInvGstToggle').checked = Boolean(inv.isGst);
        document.getElementById('editInvAdvancePaid').value = inv.advancePaid ?? 0;

        document.getElementById('editInvLoadingEnabled').checked = inv.loadingEnabled !== false;
        document.getElementById('editInvUnloadingEnabled').checked = inv.unloadingEnabled !== false;
        document.getElementById('editInvLoadingRate').value = inv.loadingRate ? fmtDecimal(inv.loadingRate, 2) : '';
        document.getElementById('editInvUnloadingRate').value = inv.unloadingRate ? fmtDecimal(inv.unloadingRate, 2) : '';
        document.getElementById('editInvDieselExpense').value = inv.dieselExpense ? inv.dieselExpense : '';

        const container = document.getElementById('editInvoiceLineItemsContainer');
        container.innerHTML = '';
        const items = Array.isArray(inv.lineItems) && inv.lineItems.length > 0
            ? inv.lineItems
            : [{ skuId: state.skus[0].id, qty: '', price: state.skus[0].salePrice }];
        const editHintEl = document.getElementById('editInvLUDefaultHint');
        if (editHintEl) {
            editHintEl.textContent = AUTO_LU_SKU_IDS.has(items[0].skuId)
                ? '₹1/pc Default (Editable)'
                : 'Manual Rate (Fly Ash)';
        }
        items.forEach(li => addEditInvoiceLineRow({
            skuId: li.skuId,
            qty: li.qty,
            price: li.price
        }));

        recalculateEditInvoiceForm();
        openModal('editInvoiceModal');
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

    function openWorkerModal(workerId) {
        const w = workerId ? state.workers.find(item => item.id === workerId) : null;
        document.getElementById('editWorkerId').value = w ? w.id : '';
        document.getElementById('workerModalTitle').textContent = w ? 'Edit Worker' : 'Add New Worker';
        document.getElementById('workerSubmitBtn').textContent = w ? 'Save Changes' : 'Save Worker';
        document.getElementById('newWorkerName').value = w ? w.name : '';
        const type = w ? w.type : 'piece';
        document.getElementById('newWorkerType').value = type;
        document.getElementById('newWorkerDailyRate').value = w && w.type === 'daily' ? w.dailyRate : 650;
        document.getElementById('newWorkerDailyRateGroup').style.display = type === 'daily' ? 'flex' : 'none';
        openModal('addWorkerModal');
    }

    function deleteWorker(workerId) {
        const w = state.workers.find(item => item.id === workerId);
        if (!w) return;
        if (!confirm(`Delete worker "${w.name}" and their attendance / advance records?`)) return;

        state.workers = state.workers.filter(item => item.id !== workerId);
        Object.keys(state.attendanceByDate || {}).forEach(dateKey => {
            if (state.attendanceByDate[dateKey]) {
                delete state.attendanceByDate[dateKey][workerId];
            }
        });
        state.advances = (state.advances || []).filter(a => a.workerId !== workerId);
        state.payouts = (state.payouts || []).filter(p => p.workerId !== workerId);

        saveState();
        renderAll();
        showToast(`Deleted worker ${w.name}.`);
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

        if (!settledAny) {
            showToast('No pending weekly wages to settle.');
            return;
        }
        saveState();
        renderLabour();
        renderOverview();
        showToast('Weekly wages settled.');
    }

    function handleResetAdvances() {
        const unsettled = (state.advances || []).filter(a => !a.settled);
        if (unsettled.length === 0) {
            showToast('No pending advances to reset.');
            return;
        }
        if (!confirm('Reset / mark all pending cash advances as settled?')) {
            return;
        }
        state.advances.forEach(a => {
            if (!a.settled) a.settled = true;
        });
        saveState();
        renderLabour();
        renderOverview();
        showToast('All pending cash advances reset.');
    }

    function handleUndoSettleWeek() {
        const selectedDate = document.getElementById('labourDatePicker').value || getTodayIso();
        const weekDates = getWeekDates(selectedDate);
        const weekStart = weekDates[0];
        const hasPayouts = (state.payouts || []).some(p => p.weekStart === weekStart);
        if (!hasPayouts) {
            showToast('No settled payouts found for this week.');
            return;
        }
        if (!confirm(`Undo settled weekly wage payouts for week starting ${fmtDateDisplay(weekStart)}?`)) {
            return;
        }
        state.payouts = (state.payouts || []).filter(p => p.weekStart !== weekStart);
        saveState();
        renderLabour();
        renderOverview();
        showToast('Reverted weekly wage settlement.');
    }

    function setBillingKioskMode(enabled, persistPref) {
        document.body.classList.toggle('billing-kiosk-mode', enabled);
        const titleEl = document.getElementById('topbarBrandTitle');
        const subEl = document.getElementById('topbarBrandSubtitle');
        if (titleEl) {
            titleEl.textContent = enabled
                ? 'PIN Enterprises — Counter Billing POS'
                : 'PIN Enterprises — SSI Plant Manager';
        }
        if (subEl) {
            subEl.textContent = enabled
                ? 'Shop Counter Billing Terminal • Live Stock & Ledger Sync'
                : 'Small-Scale Industry Plant OS • Uthangarai, Krishnagiri, TN • S. Vijayakumar & S. Vignesh';
        }
        if (enabled) {
            switchTab('sales');
        }
        if (persistPref) {
            try {
                if (enabled) {
                    localStorage.setItem(BILLING_MODE_KEY, '1');
                } else {
                    localStorage.removeItem(BILLING_MODE_KEY);
                }
            } catch (_) {}
        }
    }

    function buildSyncShareUrl(billingOnly) {
        const basePath = billingOnly
            ? window.location.pathname.replace(/[^/]*$/, 'billing.html')
            : window.location.pathname;
        const url = new URL(basePath, window.location.origin);
        if (cloudConfig.url) {
            url.searchParams.set('syncUrl', cloudConfig.url);
            url.searchParams.set('syncRoom', cloudConfig.room || 'pin-enterprises-live');
            if (cloudConfig.token) {
                url.searchParams.set('syncToken', cloudConfig.token);
            }
        } else if (billingOnly) {
            url.searchParams.set('mode', 'billing');
        }
        return url.toString();
    }

    function copyTextWithFallback(text, successMsg) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(() => {
                window.prompt('Copy this link:', text);
            });
        } else {
            window.prompt('Copy this link:', text);
        }
    }

    function resetInvoiceBuilderForm() {
        const form = document.getElementById('invoiceForm');
        if (form) form.reset();
        const loadChk = document.getElementById('invLoadingEnabled');
        const unloadChk = document.getElementById('invUnloadingEnabled');
        if (loadChk) loadChk.checked = true;
        if (unloadChk) unloadChk.checked = true;
        applyDefaultLURates('inv', 'fly-ash', true);
        const container = document.getElementById('invoiceLineItemsContainer');
        if (container) {
            container.innerHTML = '';
            addInvoiceLineRow('fly-ash');
        }
    }

    function clearAllData() {
        if (!confirm('Clear all stored plant records (stock, production, materials, labour, invoices)?')) {
            return;
        }
        state = getEmptyState();
        saveState();
        renderAll();
        resetInvoiceBuilderForm();
        showToast('All plant data cleared.');
    }

    /* ================= EVENT BINDINGS ================= */
    document.addEventListener('DOMContentLoaded', () => {
        syncDefaultDateInputs();
        updateLiveClock();
        setInterval(updateLiveClock, 1000);

        // Bootstrap URL sync parameters (?syncUrl=...&syncRoom=...&syncToken=...&mode=billing)
        const urlParams = new URLSearchParams(window.location.search);
        const paramSyncUrl = urlParams.get('syncUrl');
        const paramSyncRoom = urlParams.get('syncRoom');
        const paramSyncToken = urlParams.get('syncToken');
        const paramMode = urlParams.get('mode');
        if (paramSyncUrl) {
            saveCloudConfig(paramSyncUrl, paramSyncRoom || cloudConfig.room, paramSyncToken !== null ? paramSyncToken : cloudConfig.token);
            urlParams.delete('syncUrl');
            urlParams.delete('syncRoom');
            urlParams.delete('syncToken');
            const cleanQs = urlParams.toString();
            const cleanUrl = window.location.pathname + (cleanQs ? '?' + cleanQs : '');
            try {
                window.history.replaceState({}, '', cleanUrl);
            } catch (_) {}
        }

        // Multi-tab & cross-device real-time sync
        window.addEventListener('storage', e => {
            if (e.key === STORAGE_KEY) {
                state = loadState();
                renderAll();
                updateSyncStatusIndicators();
            } else if (e.key === CLOUD_SYNC_KEY) {
                cloudConfig = readCloudConfig();
                initSyncEngines();
            }
        });
        if (syncChannel) {
            syncChannel.onmessage = ev => {
                const incomingTs = ev && ev.data ? Number(ev.data.updatedAt) || 0 : 0;
                if (!incomingTs || incomingTs !== state._updatedAt) {
                    state = loadState();
                    renderAll();
                    updateSyncStatusIndicators();
                }
            };
        }
        window.addEventListener('focus', pullActiveSyncSources);
        window.addEventListener('online', pullActiveSyncSources);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') pullActiveSyncSources();
        });
        initSyncEngines();

        // Tablet Billing POS Mode
        const initialKiosk = paramMode === 'billing' || (() => {
            try { return localStorage.getItem(BILLING_MODE_KEY) === '1'; } catch (_) { return false; }
        })();
        if (initialKiosk) {
            setBillingKioskMode(true, false);
        }
        document.getElementById('toggleBillingModeBtn').addEventListener('click', () => {
            setBillingKioskMode(true, true);
            showToast('Switched to Counter Tablet Billing Mode.');
        });
        document.getElementById('exitBillingModeBtn').addEventListener('click', () => {
            setBillingKioskMode(false, true);
            if (urlParams.get('mode') === 'billing') {
                urlParams.delete('mode');
                const cleanQs = urlParams.toString();
                try {
                    window.history.replaceState({}, '', window.location.pathname + (cleanQs ? '?' + cleanQs : ''));
                } catch (_) {}
            }
            showToast('Returned to Full Plant Dashboard.');
        });

        // Cloud Status Pill shortcut to Settings -> Cloud Sync
        const cloudPillBtn = document.getElementById('cloudStatusPill');
        if (cloudPillBtn) {
            cloudPillBtn.addEventListener('click', () => {
                if (document.body.classList.contains('billing-kiosk-mode')) {
                    showToast('Exit Tablet Billing mode (Full Dashboard) to configure Cloud Sync.');
                    return;
                }
                switchTab('settings');
                const card = document.getElementById('cloudSyncCard');
                if (card && card.scrollIntoView) {
                    setTimeout(() => card.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
                }
            });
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
                    openInwardModal();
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

        // Production & Expense Radio Pill styling + Live wage calculation
        document.querySelectorAll('input[name="prodShift"], input[name="editProdShift"], input[name="expensePaidBy"]').forEach(radio => {
            radio.addEventListener('change', () => {
                const group = radio.closest('.radio-pill-group');
                if (group) group.querySelectorAll('.radio-pill').forEach(p => p.classList.remove('active'));
                radio.closest('.radio-pill').classList.add('active');
            });
        });
        document.getElementById('prodSku').addEventListener('change', updateProductionWageHint);
        document.getElementById('prodQty').addEventListener('input', updateProductionWageHint);
        document.getElementById('editProdSku').addEventListener('change', updateEditProductionWageHint);
        document.getElementById('editProdQty').addEventListener('input', updateEditProductionWageHint);

        // Edit Yard Stock Submit
        document.getElementById('editStockForm').addEventListener('submit', e => {
            e.preventDefault();
            const skuId = document.getElementById('editStockSkuId').value;
            const sku = state.skus.find(s => s.id === skuId);
            if (!sku) return;

            const stock = parseInt(document.getElementById('editStockQty').value, 10);
            const wageRate = parseFloat(document.getElementById('editStockWage').value);
            const salePrice = parseFloat(document.getElementById('editStockPrice').value);

            if (isNaN(stock) || stock < 0 || isNaN(wageRate) || wageRate < 0 || isNaN(salePrice) || salePrice < 0) {
                showToast('Please enter valid non-negative stock and rate values.');
                return;
            }

            sku.stock = stock;
            sku.wageRate = wageRate;
            sku.salePrice = salePrice;
            saveState();
            renderAll();
            closeModal('editStockModal');
            showToast(`Updated ${sku.shortName} stock to ${fmtNum(stock)} pcs`);
        });

        // Edit Production Entry Submit
        document.getElementById('editProductionForm').addEventListener('submit', e => {
            e.preventDefault();
            const prodId = document.getElementById('editProdId').value;
            const entry = state.productionEntries.find(item => String(item.id) === String(prodId));
            if (!entry) return;

            const date = document.getElementById('editProdDate').value || entry.date || getTodayIso();
            const skuId = document.getElementById('editProdSku').value;
            const shiftRadio = document.querySelector('input[name="editProdShift"]:checked');
            const shift = shiftRadio ? shiftRadio.value : 'Day Shift';
            const qty = parseInt(document.getElementById('editProdQty').value, 10);
            const newSku = state.skus.find(s => s.id === skuId);
            if (!newSku || isNaN(qty) || qty <= 0) {
                showToast('Please enter a valid quantity.');
                return;
            }

            // Reconcile yard stock: subtract old entry qty from old SKU, add new qty to new SKU
            const oldSku = state.skus.find(s => s.id === entry.skuId);
            if (oldSku) {
                oldSku.stock = Math.max(0, oldSku.stock - (Number(entry.qty) || 0));
            }
            newSku.stock += qty;

            entry.date = date;
            entry.skuId = newSku.id;
            entry.product = newSku.name;
            entry.shift = shift;
            entry.qty = qty;
            entry.wages = Math.round(qty * newSku.wageRate);

            saveState();
            renderAll();
            closeModal('editProductionModal');
            showToast(`Updated ${newSku.shortName} production entry & synced yard stock!`);
        });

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
        document.getElementById('openInwardModalBtn').addEventListener('click', () => openInwardModal());
        document.getElementById('inwardMaterialForm').addEventListener('submit', e => {
            e.preventDefault();
            if (!Array.isArray(state.materialPurchases)) state.materialPurchases = [];
            const editId = document.getElementById('inwardEditId').value;
            const matId = document.getElementById('inwardMaterialSelect').value;
            const qty = parseFloat(document.getElementById('inwardQty').value);
            const price = parseFloat(document.getElementById('inwardPrice').value) || 0;
            const date = document.getElementById('inwardDate').value || getTodayIso();
            const mat = state.materials.find(m => m.id === matId);
            if (!mat || isNaN(qty) || qty <= 0 || price < 0) return;

            if (editId) {
                const existing = state.materialPurchases.find(p => String(p.id) === String(editId));
                if (existing) {
                    const oldMat = state.materials.find(m => m.id === existing.materialId);
                    if (oldMat) {
                        oldMat.qty = Math.max(0, Number((oldMat.qty - (Number(existing.qty) || 0)).toFixed(2)));
                    }
                    mat.qty = Number((mat.qty + qty).toFixed(2));
                    const prevMatId = existing.materialId;
                    existing.materialId = mat.id;
                    existing.materialName = mat.name;
                    existing.qty = qty;
                    existing.unit = mat.unit;
                    existing.price = Math.round(price);
                    existing.date = date;
                    refreshMaterialLastInward(prevMatId);
                    refreshMaterialLastInward(mat.id);
                    saveState();
                    renderMaterials();
                    renderOverview();
                    closeModal('inwardModal');
                    showToast(`Updated ${mat.name} purchase (${fmtCurrency(price)}).`);
                    return;
                }
            }

            mat.qty = Number((mat.qty + qty).toFixed(2));
            state.materialPurchases.unshift({
                id: 'pur' + Date.now(),
                date,
                materialId: mat.id,
                materialName: mat.name,
                qty,
                unit: mat.unit,
                price: Math.round(price)
            });
            refreshMaterialLastInward(mat.id);
            saveState();
            renderMaterials();
            renderOverview();
            closeModal('inwardModal');
            document.getElementById('inwardQty').value = '';
            document.getElementById('inwardPrice').value = '';
            showToast(`Added ${qty} ${mat.unit} to ${mat.name} (${fmtCurrency(price)}).`);
        });

        // Labour: Date Picker, Add/Edit Worker, Advance, Settle Week, Reset Advances
        document.getElementById('labourDatePicker').addEventListener('change', renderLabour);
        document.getElementById('openAddWorkerBtn').addEventListener('click', () => openWorkerModal());
        document.getElementById('newWorkerType').addEventListener('change', function () {
            document.getElementById('newWorkerDailyRateGroup').style.display = this.value === 'daily' ? 'flex' : 'none';
        });
        document.getElementById('addWorkerForm').addEventListener('submit', e => {
            e.preventDefault();
            const editWorkerId = document.getElementById('editWorkerId').value;
            const name = document.getElementById('newWorkerName').value.trim();
            const type = document.getElementById('newWorkerType').value;
            const dailyRate = parseInt(document.getElementById('newWorkerDailyRate').value, 10) || 650;
            if (!name) return;

            if (editWorkerId) {
                const existing = state.workers.find(w => w.id === editWorkerId);
                if (existing) {
                    existing.name = name;
                    existing.type = type;
                    existing.dailyRate = type === 'daily' ? dailyRate : 0;
                    saveState();
                    renderAll();
                    closeModal('addWorkerModal');
                    showToast(`Updated worker ${name}.`);
                    return;
                }
            }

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
        document.getElementById('resetAdvancesBtn').addEventListener('click', handleResetAdvances);

        // Sales & Billing: Invoice Builder
        document.getElementById('focusInvoiceFormBtn').addEventListener('click', () => {
            document.getElementById('invCustomer').focus();
        });
        document.getElementById('invGstToggle').addEventListener('change', recalculateInvoiceForm);
        document.getElementById('invAdvancePaid').addEventListener('input', recalculateInvoiceForm);
        document.getElementById('addLineItemBtn').addEventListener('click', () => addInvoiceLineRow());

        ['invLoadingEnabled', 'invUnloadingEnabled'].forEach(id => {
            document.getElementById(id).addEventListener('change', recalculateInvoiceForm);
        });
        ['invLoadingRate', 'invUnloadingRate'].forEach(id => {
            const el = document.getElementById(id);
            el.addEventListener('input', () => {
                el.dataset.manual = '1';
                recalculateInvoiceForm();
            });
        });
        document.getElementById('invDieselExpense').addEventListener('input', recalculateInvoiceForm);

        document.getElementById('invoiceForm').addEventListener('submit', e => {
            e.preventDefault();
            const customer = document.getElementById('invCustomer').value.trim();
            const phone = document.getElementById('invPhone').value.trim();
            const vehicleNo = document.getElementById('invVehicle').value.trim() || '-';
            const isGst = document.getElementById('invGstToggle').checked;
            const advancePaidInput = parseFloat(document.getElementById('invAdvancePaid').value) || 0;
            const todayIso = getTodayIso();

            const { lineItems, subtotal, totalQty } = collectInvoiceLineItems('invoiceLineItemsContainer');
            if (lineItems.length === 0) {
                showToast('Please enter a valid quantity for at least one line item.');
                return;
            }

            lineItems.forEach(li => {
                const sku = state.skus.find(s => s.id === li.skuId);
                if (sku) sku.stock = Math.max(0, sku.stock - li.qty);
            });

            const summary = buildInvoiceSummaryFields(subtotal, totalQty, lineItems, isGst, advancePaidInput);
            const dispatchCosts = recalculateDispatchCosts('inv', totalQty);
            const billPrefix = isGst ? `INV-${todayIso.slice(0, 4)}-` : 'EST-';
            const maxExistingNum = state.invoices.reduce((max, item) => {
                const parsedNum = parseInt(String(item.id || '').split('-').pop(), 10);
                return !isNaN(parsedNum) && parsedNum > max ? parsedNum : max;
            }, 0);
            const nextNum = String(maxExistingNum + 1).padStart(3, '0');

            state.invoices.unshift({
                id: `${billPrefix}${nextNum}`,
                date: todayIso,
                customer,
                phone,
                vehicleNo,
                isGst,
                itemsSummary: summary.itemsSummary,
                totalQty,
                subtotal: Math.round(subtotal),
                gstAmount: summary.gstAmount,
                totalValue: summary.totalValue,
                advancePaid: summary.advancePaid,
                status: summary.status,
                loadingEnabled: dispatchCosts.loadingEnabled,
                loadingRate: dispatchCosts.loadingRate,
                loadingAmount: dispatchCosts.loadingAmount,
                unloadingEnabled: dispatchCosts.unloadingEnabled,
                unloadingRate: dispatchCosts.unloadingRate,
                unloadingAmount: dispatchCosts.unloadingAmount,
                totalLUWages: dispatchCosts.totalLUWages,
                dieselExpense: dispatchCosts.dieselExpense,
                lineItems
            });

            saveState();
            renderAll();
            resetInvoiceBuilderForm();
            showToast(`Saved ${billPrefix}${nextNum} & updated yard stock!`);
        });

        // Sales & Billing: Edit Invoice Modal
        document.getElementById('editInvGstToggle').addEventListener('change', recalculateEditInvoiceForm);
        document.getElementById('editInvAdvancePaid').addEventListener('input', recalculateEditInvoiceForm);
        ['editInvLoadingEnabled', 'editInvUnloadingEnabled'].forEach(id => {
            document.getElementById(id).addEventListener('change', recalculateEditInvoiceForm);
        });
        ['editInvLoadingRate', 'editInvUnloadingRate', 'editInvDieselExpense'].forEach(id => {
            document.getElementById(id).addEventListener('input', recalculateEditInvoiceForm);
        });
        document.getElementById('editInvResetPaidBtn').addEventListener('click', () => {
            document.getElementById('editInvAdvancePaid').value = '0';
            recalculateEditInvoiceForm();
        });
        document.getElementById('editAddLineItemBtn').addEventListener('click', () => addEditInvoiceLineRow());

        document.getElementById('editInvoiceForm').addEventListener('submit', e => {
            e.preventDefault();
            const invId = document.getElementById('editInvId').value;
            const inv = state.invoices.find(i => i.id === invId);
            if (!inv) return;

            const date = document.getElementById('editInvDate').value || inv.date || getTodayIso();
            const customer = document.getElementById('editInvCustomer').value.trim();
            const phone = document.getElementById('editInvPhone').value.trim();
            const vehicleNo = document.getElementById('editInvVehicle').value.trim() || '-';
            const isGst = document.getElementById('editInvGstToggle').checked;
            const advancePaidInput = parseFloat(document.getElementById('editInvAdvancePaid').value) || 0;

            const { lineItems, subtotal, totalQty } = collectInvoiceLineItems('editInvoiceLineItemsContainer');
            if (lineItems.length === 0) {
                showToast('Please enter a valid quantity for at least one line item.');
                return;
            }

            // Reconcile yard stock by restoring prior line items before deducting updated ones
            (inv.lineItems || []).forEach(oldLi => {
                const sku = state.skus.find(s => s.id === oldLi.skuId);
                if (sku) sku.stock += Number(oldLi.qty) || 0;
            });
            lineItems.forEach(newLi => {
                const sku = state.skus.find(s => s.id === newLi.skuId);
                if (sku) sku.stock = Math.max(0, sku.stock - newLi.qty);
            });

            const summary = buildInvoiceSummaryFields(subtotal, totalQty, lineItems, isGst, advancePaidInput);
            const dispatchCosts = recalculateDispatchCosts('editInv', totalQty);

            inv.date = date;
            inv.customer = customer;
            inv.phone = phone;
            inv.vehicleNo = vehicleNo;
            inv.isGst = isGst;
            inv.itemsSummary = summary.itemsSummary;
            inv.totalQty = totalQty;
            inv.subtotal = Math.round(subtotal);
            inv.gstAmount = summary.gstAmount;
            inv.totalValue = summary.totalValue;
            inv.advancePaid = summary.advancePaid;
            inv.status = summary.status;
            inv.loadingEnabled = dispatchCosts.loadingEnabled;
            inv.loadingRate = dispatchCosts.loadingRate;
            inv.loadingAmount = dispatchCosts.loadingAmount;
            inv.unloadingEnabled = dispatchCosts.unloadingEnabled;
            inv.unloadingRate = dispatchCosts.unloadingRate;
            inv.unloadingAmount = dispatchCosts.unloadingAmount;
            inv.totalLUWages = dispatchCosts.totalLUWages;
            inv.dieselExpense = dispatchCosts.dieselExpense;
            inv.lineItems = lineItems;

            saveState();
            renderAll();
            closeModal('editInvoiceModal');
            showToast(`Updated ${inv.id} & synced ledger!`);
        });

        // Petty Cash & Plant Expenses
        document.getElementById('openAddExpenseBtn').addEventListener('click', () => openExpenseModal());
        document.querySelectorAll('#expenseCategoryTabs .filter-pill').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#expenseCategoryTabs .filter-pill').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                expenseCategoryFilter = btn.dataset.expCat;
                renderExpenses();
            });
        });
        document.querySelectorAll('#expensePaidByTabs .filter-pill').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#expensePaidByTabs .filter-pill').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                expensePaidByFilter = btn.dataset.expBy;
                renderExpenses();
            });
        });
        document.getElementById('expenseForm').addEventListener('submit', e => {
            e.preventDefault();
            if (!Array.isArray(state.expenses)) state.expenses = [];
            const editId = document.getElementById('expenseEditId').value;
            const paidByRadio = document.querySelector('input[name="expensePaidBy"]:checked');
            const paidBy = paidByRadio ? paidByRadio.value : 'Vijay';
            const date = document.getElementById('expenseDate').value || getTodayIso();
            const category = document.getElementById('expenseCategory').value;
            const amount = parseInt(document.getElementById('expenseAmount').value, 10);
            const note = document.getElementById('expenseNote').value.trim();

            if (!note || isNaN(amount) || amount <= 0) {
                showToast('Please enter a valid expense description and amount.');
                return;
            }

            if (editId) {
                const existing = state.expenses.find(item => String(item.id) === String(editId));
                if (existing) {
                    existing.paidBy = paidBy;
                    existing.date = date;
                    existing.category = category;
                    existing.amount = amount;
                    existing.note = note;
                    showToast(`Updated ${paidBy}'s expense: ${note} (${fmtCurrency(amount)})`);
                }
            } else {
                state.expenses.unshift({
                    id: 'exp' + Date.now(),
                    paidBy,
                    date,
                    category,
                    note,
                    amount
                });
                showToast(`Logged ${category} expense of ${fmtCurrency(amount)} (${paidBy}).`);
            }

            saveState();
            renderAll();
            closeModal('expenseModal');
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
        document.getElementById('ledgerDateFrom').addEventListener('change', function () {
            ledgerDateFrom = this.value;
            renderSales();
        });
        document.getElementById('ledgerDateTo').addEventListener('change', function () {
            ledgerDateTo = this.value;
            renderSales();
        });
        document.getElementById('ledgerDateClearBtn').addEventListener('click', () => {
            ledgerDateFrom = '';
            ledgerDateTo = '';
            document.getElementById('ledgerDateFrom').value = '';
            document.getElementById('ledgerDateTo').value = '';
            renderSales();
        });

        // Cross-Device Cloud Sync Settings
        document.getElementById('cloudSyncForm').addEventListener('submit', async e => {
            e.preventDefault();
            const rawUrl = document.getElementById('cloudSyncUrlInput').value;
            const rawRoom = document.getElementById('cloudSyncRoomInput').value;
            const tokenEl = document.getElementById('cloudSyncTokenInput');
            const rawToken = tokenEl ? tokenEl.value : '';
            const cleanUrl = sanitizeCloudUrl(rawUrl);
            if (!cleanUrl) {
                showToast('Enter a valid Cloudflare Worker URL (e.g. https://your-worker.workers.dev) or HTTPS Firebase URL.');
                return;
            }
            if (!String(rawRoom || '').trim()) {
                showToast('Enter a private Plant Sync ID (Shared Code) first.');
                return;
            }
            if (window.location.protocol === 'https:' && cleanUrl.startsWith('http://')) {
                showToast('This HTTPS page requires an HTTPS Worker URL (browsers block http:// from https://).');
                return;
            }
            saveCloudConfig(cleanUrl, rawRoom, rawToken);
            const ok = await pullStateFromCloud();
            if (ok) {
                connectCloudEvents();
                renderSettings();
                const storageName =
                    cloudStorageBackend === 'd1'
                        ? 'Cloudflare D1'
                        : cloudStorageBackend === 'kv'
                            ? 'Cloudflare KV'
                            : 'Cloud Sync';
                showToast(`${storageName} connected! Data now syncs across all devices.`);
            } else {
                renderSettings();
                showToast(cloudLastError ? `Sync failed: ${cloudLastError}` : 'Could not reach Cloud Sync URL. Check URL and bindings/rules.');
            }
        });

        document.getElementById('copyOwnerSyncLinkBtn').addEventListener('click', () => {
            copyTextWithFallback(buildSyncShareUrl(false), 'Copied Phone / Owner Sync Link!');
        });
        document.getElementById('copyTabletBillingLinkBtn').addEventListener('click', () => {
            copyTextWithFallback(buildSyncShareUrl(true), 'Copied Counter Tablet Billing Link!');
        });
        document.getElementById('disconnectCloudSyncBtn').addEventListener('click', () => {
            disconnectCloudStream();
            saveCloudConfig('', 'pin-enterprises-live', '');
            renderSettings();
            showToast('Disconnected Cloud Sync.');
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
