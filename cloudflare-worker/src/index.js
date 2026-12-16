/**
 * PIN Enterprises — Serverless Plant Sync Worker (Cloudflare D1 primary, KV fallback)
 * Free ₹0 tier, always-on edge API with strong consistency on Cloudflare D1.
 */

const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Sync-Token',
    'Access-Control-Max-Age': '86400'
};

const MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;

function jsonResponse(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            ...CORS_HEADERS
        }
    });
}

function sanitizeRoom(raw) {
    const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    return cleaned || 'pin-enterprises-live';
}

function detectStorageKind(env) {
    if (env && env.DB && typeof env.DB.prepare === 'function') return 'd1';
    if (env && env.PLANT_KV && typeof env.PLANT_KV.get === 'function') return 'kv';
    return 'none';
}

async function verifySecret(provided, expected) {
    const encoder = new TextEncoder();
    const [providedHash, expectedHash] = await Promise.all([
        crypto.subtle.digest('SHA-256', encoder.encode(provided)),
        crypto.subtle.digest('SHA-256', encoder.encode(expected))
    ]);
    if (crypto && crypto.subtle && typeof crypto.subtle.timingSafeEqual === 'function') {
        return crypto.subtle.timingSafeEqual(providedHash, expectedHash);
    }
    const a = new Uint8Array(providedHash);
    const b = new Uint8Array(expectedHash);
    let diff = a.length ^ b.length;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
        diff |= a[i] ^ b[i];
    }
    return diff === 0;
}

async function isAuthorized(request, env, url) {
    const secret = env && env.SYNC_SECRET ? String(env.SYNC_SECRET).trim() : '';
    if (!secret) return true;
    const authHeader = request.headers.get('Authorization') || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const tokenHeader = (request.headers.get('X-Sync-Token') || '').trim();
    const queryToken = (url.searchParams.get('token') || '').trim();
    const candidate = bearer || tokenHeader || queryToken;
    if (!candidate) return false;
    return verifySecret(candidate, secret);
}

async function ensureD1Schema(db) {
    await db
        .prepare(
            `CREATE TABLE IF NOT EXISTS plant_states (
                room TEXT PRIMARY KEY,
                state_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL DEFAULT 0,
                updated_iso TEXT NOT NULL DEFAULT '',
                prev_state_json TEXT,
                prev_updated_at INTEGER NOT NULL DEFAULT 0
            )`
        )
        .run();
}

async function withD1SchemaRetry(db, fn) {
    try {
        return await fn();
    } catch (err) {
        const msg = err && err.message ? err.message : '';
        if (/no such table/i.test(msg)) {
            await ensureD1Schema(db);
            return await fn();
        }
        throw err;
    }
}

function validatePlantState(stateObj) {
    if (!stateObj || typeof stateObj !== 'object') {
        return 'Missing plant state object.';
    }
    if (!Array.isArray(stateObj.skus) || stateObj.skus.length === 0) {
        return 'Invalid plant state: skus array is required.';
    }
    if (!Array.isArray(stateObj.materials) || stateObj.materials.length === 0) {
        return 'Invalid plant state: materials array is required.';
    }
    return '';
}

async function readRoomVersion(env, storageKind, room) {
    if (storageKind === 'd1') {
        const row = await withD1SchemaRetry(env.DB, () =>
            env.DB.prepare('SELECT updated_at, updated_iso FROM plant_states WHERE room = ?')
                .bind(room)
                .first()
        );
        return {
            updatedAt: row ? Number(row.updated_at) || 0 : 0,
            updatedIso: row ? row.updated_iso || '' : ''
        };
    }
    const raw = await env.PLANT_KV.get(`plant:${room}`, 'json');
    return {
        updatedAt: raw ? Number(raw.updatedAt) || 0 : 0,
        updatedIso: raw ? raw.updatedIso || '' : ''
    };
}

async function readRoomState(env, storageKind, room) {
    if (storageKind === 'd1') {
        const row = await withD1SchemaRetry(env.DB, () =>
            env.DB.prepare('SELECT state_json, updated_at, updated_iso FROM plant_states WHERE room = ?')
                .bind(room)
                .first()
        );
        if (!row) {
            return { state: null, updatedAt: 0, updatedIso: '' };
        }
        return {
            state: JSON.parse(row.state_json),
            updatedAt: Number(row.updated_at) || 0,
            updatedIso: row.updated_iso || ''
        };
    }
    const raw = await env.PLANT_KV.get(`plant:${room}`, 'json');
    if (!raw) {
        return { state: null, updatedAt: 0, updatedIso: '' };
    }
    return {
        state: raw.state || null,
        updatedAt: Number(raw.updatedAt) || 0,
        updatedIso: raw.updatedIso || ''
    };
}

async function writeRoomState(env, storageKind, room, stateObj) {
    const incomingTs = Number(stateObj._updatedAt) || Date.now();
    const nowIso = new Date().toISOString();

    if (storageKind === 'd1') {
        return withD1SchemaRetry(env.DB, async () => {
            const existing = await env.DB.prepare(
                'SELECT state_json, updated_at FROM plant_states WHERE room = ?'
            )
                .bind(room)
                .first();

            const existingTs = existing ? Number(existing.updated_at) || 0 : 0;
            const nextTs = Math.max(incomingTs, existingTs > 0 ? existingTs + 1 : 0) || Date.now();
            stateObj._updatedAt = nextTs;
            const serialized = JSON.stringify(stateObj);

            if (serialized.length > MAX_PAYLOAD_BYTES) {
                throw new Error('Payload exceeds 2 MB limit.');
            }

            await env.DB.prepare(
                `INSERT INTO plant_states (room, state_json, updated_at, updated_iso, prev_state_json, prev_updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(room) DO UPDATE SET
                    prev_state_json = plant_states.state_json,
                    prev_updated_at = plant_states.updated_at,
                    state_json = excluded.state_json,
                    updated_at = excluded.updated_at,
                    updated_iso = excluded.updated_iso`
            )
                .bind(
                    room,
                    serialized,
                    nextTs,
                    nowIso,
                    existing ? existing.state_json : null,
                    existingTs
                )
                .run();

            return { updatedAt: nextTs, updatedIso: nowIso };
        });
    }

    const existing = await env.PLANT_KV.get(`plant:${room}`, 'json');
    const existingTs = existing ? Number(existing.updatedAt) || 0 : 0;
    const nextTs = Math.max(incomingTs, existingTs > 0 ? existingTs + 1 : 0) || Date.now();
    stateObj._updatedAt = nextTs;
    const kvRecord = JSON.stringify({
        state: stateObj,
        updatedAt: nextTs,
        updatedIso: nowIso
    });
    if (kvRecord.length > MAX_PAYLOAD_BYTES) {
        throw new Error('Payload exceeds 2 MB limit.');
    }
    await env.PLANT_KV.put(`plant:${room}`, kvRecord);
    return { updatedAt: nextTs, updatedIso: nowIso };
}

export default {
    async fetch(request, env) {
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: CORS_HEADERS });
        }

        const url = new URL(request.url);
        const path = url.pathname.replace(/\/+$/, '') || '/';
        const storageKind = detectStorageKind(env);

        if (request.method === 'GET' && (path === '/' || path === '/api/health' || path === '/health')) {
            return jsonResponse({
                ok: storageKind !== 'none',
                service: 'pin-enterprises-plant-sync',
                storage: storageKind,
                protected: Boolean(env && env.SYNC_SECRET && String(env.SYNC_SECRET).trim()),
                message:
                    storageKind === 'none'
                        ? 'Storage binding missing: bind a Cloudflare D1 database as DB (recommended) or KV namespace as PLANT_KV.'
                        : `Ready using Cloudflare ${storageKind.toUpperCase()}.`
            });
        }

        if (storageKind === 'none') {
            return jsonResponse(
                {
                    ok: false,
                    error: 'Storage binding missing: bind a Cloudflare D1 database as DB or KV namespace as PLANT_KV.'
                },
                503
            );
        }

        if (!(await isAuthorized(request, env, url))) {
            return jsonResponse({ ok: false, error: 'Unauthorized: invalid sync passcode.' }, 401);
        }

        const queryRoom = url.searchParams.get('room');

        if (request.method === 'GET' && (path === '/api/version' || path === '/version')) {
            try {
                const room = sanitizeRoom(queryRoom);
                const ver = await readRoomVersion(env, storageKind, room);
                return jsonResponse({
                    ok: true,
                    room,
                    storage: storageKind,
                    updatedAt: ver.updatedAt,
                    updatedIso: ver.updatedIso
                });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'Failed to read version.';
                console.error(JSON.stringify({ message: 'version read failed', error: msg }));
                return jsonResponse({ ok: false, error: msg }, 500);
            }
        }

        if (request.method === 'GET' && (path === '/api/state' || path === '/state')) {
            try {
                const room = sanitizeRoom(queryRoom);
                const data = await readRoomState(env, storageKind, room);
                return jsonResponse({
                    ok: true,
                    room,
                    storage: storageKind,
                    state: data.state,
                    updatedAt: data.updatedAt,
                    updatedIso: data.updatedIso
                });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'Failed to read state.';
                console.error(JSON.stringify({ message: 'state read failed', error: msg }));
                return jsonResponse({ ok: false, error: msg }, 500);
            }
        }

        if ((request.method === 'POST' || request.method === 'PUT') && (path === '/api/state' || path === '/state')) {
            try {
                const rawText = await request.text();
                if (rawText.length > MAX_PAYLOAD_BYTES) {
                    return jsonResponse({ ok: false, error: 'Payload too large (max 2 MB).' }, 413);
                }
                const parsed = JSON.parse(rawText || '{}');
                const room = sanitizeRoom(queryRoom || (parsed && parsed.room));
                const stateObj = parsed && parsed.state ? parsed.state : parsed;
                const validationErr = validatePlantState(stateObj);
                if (validationErr) {
                    return jsonResponse({ ok: false, error: validationErr }, 400);
                }

                const saved = await writeRoomState(env, storageKind, room, stateObj);
                return jsonResponse({
                    ok: true,
                    room,
                    storage: storageKind,
                    updatedAt: saved.updatedAt,
                    updatedIso: saved.updatedIso
                });
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'Failed to save state.';
                const status = /Payload exceeds|JSON/i.test(msg) ? 400 : 500;
                console.error(JSON.stringify({ message: 'state write failed', error: msg, status }));
                return jsonResponse({ ok: false, error: msg }, status);
            }
        }

        return jsonResponse({ ok: false, error: 'Not found' }, 404);
    }
};
