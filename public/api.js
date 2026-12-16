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

    function goToLogin() {
        if (redirecting) return;
        redirecting = true;
        setTimeout(() => { window.location.href = '/login'; }, 0);
    }

    async function request(method, url, body, options = {}) {
        const init = {
            method,
            credentials: 'same-origin',
            headers: { 'Accept': 'application/json' }
        };
        if (body !== undefined) {
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body);
        }

        let response;
        try {
            response = await fetch(url, init);
        } catch (e) {
            throw new ApiError('Could not reach the server. Check your connection and try again.', 0, null);
        }

        let data = null;
        const text = await response.text();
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
        del: (url, options) => request('DELETE', url, undefined, options),
        ApiError,
        escapeHtml,
        today,
        toast,
        onAuthPage
    };
})();
