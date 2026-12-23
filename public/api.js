(function () {
    const AUTH_PAGES = ['/login', '/signup'];

    function onAuthPage() {
        const path = window.location.pathname;
        return AUTH_PAGES.some(p => path === p || path.startsWith(p + '.') || path.startsWith(p + '/'));
    }

    class ApiError extends Error {
        constructor(message, status, data) {
            super(message);
            this.name = 'ApiError';
            this.status = status;
            this.data = data;
        }
    }

    let redirecting = false;
    let loggingOut = false;
    const inFlight = new Set();
    const protectedInFlight = new Set();

    function goToLogin() {
        if (redirecting) return;
        redirecting = true;
        setTimeout(() => { window.location.href = '/login'; }, 0);
    }

    function never() {
        return new Promise(() => {});
    }

    function beginLogout() {
        loggingOut = true;
        inFlight.forEach(controller => controller.abort());
        inFlight.clear();
        const pending = Array.from(protectedInFlight);
        if (!pending.length) return Promise.resolve();
        const limit = new Promise(resolve => setTimeout(resolve, 10000));
        return Promise.race([Promise.allSettled(pending), limit]);
    }

    function request(method, url, body, options = {}) {
        if (loggingOut && !options.duringLogout) return never();
        const promise = send(method, url, body, options);
        if (options.keepOnLogout) {
            protectedInFlight.add(promise);
            promise.then(() => protectedInFlight.delete(promise), () => protectedInFlight.delete(promise));
        }
        return promise;
    }

    async function send(method, url, body, options) {
        const shielded = options.duringLogout || options.keepOnLogout;
        const controller = new AbortController();
        const init = {
            method,
            credentials: 'same-origin',
            headers: { 'Accept': 'application/json' },
            signal: controller.signal
        };
        if (body !== undefined) {
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }

        if (!shielded) inFlight.add(controller);
        const timer = options.duringLogout ? setTimeout(() => controller.abort(), 8000) : null;
        let response;
        let text;
        try {
            response = await fetch(url, init);
            text = await response.text();
        } catch (e) {
            if (!shielded && (controller.signal.aborted || loggingOut)) return never();
            throw new ApiError('Could not reach the server. Check your connection and try again.', 0, null);
        } finally {
            inFlight.delete(controller);
            if (timer) clearTimeout(timer);
        }
        if (loggingOut && !shielded) return never();

        let data = null;
        if (text) {
            try { data = JSON.parse(text); } catch (e) { data = null; }
        }

        if (!response.ok) {
            if (response.status === 401 && !options.noRedirect && !onAuthPage()) goToLogin();
            const message = (data && data.error) || `Something went wrong (${response.status}).`;
            throw new ApiError(message, response.status, data);
        }
        return data;
    }

    function escapeHtml(str) {
        return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function today() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function formatDate(iso, shortYear = false) {
        const parts = String(iso || '').split('-');
        if (parts.length !== 3) return String(iso || '');
        const [y, m, d] = parts;
        return `${m}/${d}/${shortYear ? y.slice(-2) : y}`;
    }

    const FLASH_KEY = 'repgodFlash';

    function flash(message, kind = 'success') {
        try { sessionStorage.setItem(FLASH_KEY, JSON.stringify({ message, kind })); } catch (e) {}
    }

    function showFlash() {
        let item = null;
        try {
            item = JSON.parse(sessionStorage.getItem(FLASH_KEY));
            sessionStorage.removeItem(FLASH_KEY);
        } catch (e) {}
        if (item && item.message) toast(item.message, item.kind);
    }

    function formatNumber(value) {
        const n = Number(value);
        if (!Number.isFinite(n)) return String(value);
        return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
    }

    let toastTimer = null;
    function toast(message, kind = 'success') {
        let el = document.getElementById('app-toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'app-toast';
            el.setAttribute('role', 'status');
            el.setAttribute('aria-live', 'polite');
            document.body.appendChild(el);
        }
        el.textContent = message;
        el.className = `app-toast app-toast-${kind} app-toast-show`;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.classList.remove('app-toast-show'); }, kind === 'error' ? 5000 : 2500);
    }

    window.api = {
        get: (url, options) => request('GET', url, undefined, options),
        post: (url, body, options) => request('POST', url, body === undefined ? {} : body, options),
        put: (url, body, options) => request('PUT', url, body === undefined ? {} : body, options),
        del: (url, options) => request('DELETE', url, options && options.body !== undefined ? options.body : undefined, options),
        ApiError,
        escapeHtml,
        today,
        formatDate,
        toast,
        flash,
        formatNumber,
        beginLogout,
        onAuthPage
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showFlash);
    else showFlash();
})();
