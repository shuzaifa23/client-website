const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 3000;
const ROOT_DIR = __dirname;
const DATA_FILE = path.join(ROOT_DIR, 'plant-data.json');
const TEMP_FILE = path.join(ROOT_DIR, 'plant-data.json.tmp');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff'
};

const sseClients = new Set();

function readStoredState() {
    try {
        if (!fs.existsSync(DATA_FILE)) return null;
        const raw = fs.readFileSync(DATA_FILE, 'utf8');
        if (!raw.trim()) return null;
        return JSON.parse(raw);
    } catch (err) {
        console.warn('Failed to read plant-data.json:', err.message);
        return null;
    }
}

function writeStoredState(payload) {
    fs.writeFileSync(TEMP_FILE, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(TEMP_FILE, DATA_FILE);
}

function broadcastEvent(eventName, data) {
    const msg = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
        try {
            res.write(msg);
        } catch (_) {
            sseClients.delete(res);
        }
    }
}

function sendJson(res, statusCode, body) {
    const json = JSON.stringify(body);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
    });
    res.end(json);
}

function collectRequestBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on('data', chunk => {
            size += chunk.length;
            if (size > 5 * 1024 * 1024) {
                reject(new Error('Payload too large'));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

function serveStaticFile(reqPath, res) {
    const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
    const resolved = path.resolve(ROOT_DIR, '.' + cleanPath);
    if (!resolved.startsWith(ROOT_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
    }

    fs.stat(resolved, (err, stats) => {
        if (err || !stats.isFile()) {
            res.writeHead(404);
            res.end('Not found');
            return;
        }
        const ext = path.extname(resolved).toLowerCase();
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, {
            'Content-Type': mime,
            'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-store' : 'public, max-age=3600'
        });
        fs.createReadStream(resolved).pipe(res);
    });
}

const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/api/version' && req.method === 'GET') {
        const data = readStoredState();
        sendJson(res, 200, {
            ok: true,
            updatedAt: data ? Number(data._updatedAt) || 0 : 0,
            storage: 'local-file'
        });
        return;
    }

    if (pathname === '/api/state' && req.method === 'GET') {
        const data = readStoredState();
        sendJson(res, 200, { ok: true, state: data });
        return;
    }

    if (pathname === '/api/state' && req.method === 'POST') {
        try {
            const rawBody = await collectRequestBody(req);
            const parsed = JSON.parse(rawBody);
            const stateObj = parsed && parsed.state ? parsed.state : parsed;
            if (!stateObj || !Array.isArray(stateObj.skus) || !Array.isArray(stateObj.materials)) {
                sendJson(res, 400, { ok: false, error: 'Invalid plant state payload' });
                return;
            }
            stateObj._updatedAt = Number(stateObj._updatedAt) || Date.now();
            writeStoredState(stateObj);
            broadcastEvent('state-updated', { updatedAt: stateObj._updatedAt });
            sendJson(res, 200, { ok: true, updatedAt: stateObj._updatedAt });
        } catch (err) {
            sendJson(res, 400, { ok: false, error: err.message });
        }
        return;
    }

    if (pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive'
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
        sseClients.add(res);

        const keepAlive = setInterval(() => {
            try {
                res.write(': ping\n\n');
            } catch (_) {
                clearInterval(keepAlive);
                sseClients.delete(res);
            }
        }, 20000);

        req.on('close', () => {
            clearInterval(keepAlive);
            sseClients.delete(res);
        });
        return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        res.end('Method not allowed');
        return;
    }

    serveStaticFile(pathname, res);
});

server.listen(PORT, '0.0.0.0', () => {
    console.log(`PIN Enterprises local server running at http://localhost:${PORT}/dashboard.html`);
    const nets = os.networkInterfaces();
    for (const ifaces of Object.values(nets)) {
        for (const net of ifaces || []) {
            if (net.family === 'IPv4' && !net.internal) {
                console.log(`LAN sync URL: http://${net.address}:${PORT}/dashboard.html`);
            }
        }
    }
});
