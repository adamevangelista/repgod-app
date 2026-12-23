(function applyTheme() {
    const saved = localStorage.getItem('liftLogicTheme');
    if (saved === 'dark' || saved === 'light') {
        document.documentElement.setAttribute('data-theme', saved);
    }
})();

['liftLogicUserID', 'liftLogicFirstName', 'liftLogicUserName'].forEach(k => localStorage.removeItem(k));

window.cachedUser = function () {
    const id = parseInt(localStorage.getItem('repgodUserId'));
    if (!id) return null;
    return {
        user_id: id,
        first_name: localStorage.getItem('repgodFirstName') || '',
        unit: localStorage.getItem('repgodUnit') === 'kg' ? 'kg' : 'lb'
    };
};

window.currentUnit = function () {
    return localStorage.getItem('repgodUnit') === 'kg' ? 'kg' : 'lb';
};

window.applyUnitLabels = function (root = document) {
    const unit = window.currentUnit();
    window.shownUnit = unit;
    root.querySelectorAll('[data-unit-text]').forEach(el => { el.textContent = unit; });
    root.querySelectorAll('[data-unit-placeholder]').forEach(el => {
        el.placeholder = el.dataset.unitPlaceholder.replace('{unit}', unit);
    });
};

function cacheUser(user) {
    const before = window.currentUnit();
    localStorage.setItem('repgodUserId', String(user.user_id));
    localStorage.setItem('repgodFirstName', user.first_name || '');
    localStorage.setItem('repgodUnit', user.unit === 'kg' ? 'kg' : 'lb');
    if (window.currentUnit() !== before) {
        window.applyUnitLabels();
        document.dispatchEvent(new CustomEvent('repgod:unitchange', { detail: { unit: window.currentUnit(), from: before } }));
    }
}

function clearCachedUser() {
    localStorage.removeItem('repgodUserId');
    localStorage.removeItem('repgodFirstName');
    localStorage.removeItem('repgodUnit');
}

window.cacheUser = cacheUser;
window.clearCachedUser = clearCachedUser;

window.addEventListener('storage', (e) => {
    if (e.key !== 'repgodUnit' || e.newValue === null) return;
    const from = e.oldValue === 'kg' ? 'kg' : 'lb';
    const to = window.currentUnit();
    if (from === to) return;
    window.applyUnitLabels();
    document.dispatchEvent(new CustomEvent('repgod:unitchange', { detail: { unit: to, from } }));
});

let lastUserCheck = Date.now();
document.addEventListener('visibilitychange', async () => {
    if (document.hidden || window.api.onAuthPage() || !window.cachedUser()) return;
    if (Date.now() - lastUserCheck < 5000) return;
    lastUserCheck = Date.now();
    try {
        const user = await window.api.get('/api/me', { noRedirect: true });
        if (user) cacheUser(user);
    } catch (e) {}
});

window.repgodUser = (async function loadUser() {
    if (window.api.onAuthPage()) return null;
    try {
        const user = await window.api.get('/api/me');
        cacheUser(user);
        return user;
    } catch (e) {
        if (e.status === 401) {
            clearCachedUser();
            return new Promise(() => {});
        }
        const cached = window.cachedUser();
        if (cached) return cached;
        window.location.href = '/login';
        return new Promise(() => {});
    }
})();

let loggingOut = false;
window.logout = async function () {
    if (loggingOut) return;
    loggingOut = true;
    await window.api.beginLogout();
    try { await window.api.post('/api/auth/logout', {}, { noRedirect: true, duringLogout: true }); } catch (e) {}
    clearCachedUser();
    window.location.replace('/login');
};

document.addEventListener('DOMContentLoaded', () => {
    const toggleBtn = document.getElementById('theme-toggle-btn');
    if (toggleBtn) {
        toggleBtn.addEventListener('click', () => {
            const current = document.documentElement.getAttribute('data-theme') || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
            const next = current === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-theme', next);
            localStorage.setItem('liftLogicTheme', next);
        });
    }

    window.applyUnitLabels();

    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', () => window.logout());

    const nameEls = ['welcome-message', 'user-name-display'].map(id => document.getElementById(id)).filter(Boolean);
    if (nameEls.length) {
        const cached = window.cachedUser();
        nameEls.forEach(el => { el.textContent = (cached && cached.first_name) || 'Account'; });
        window.repgodUser.then(user => {
            if (user) nameEls.forEach(el => { el.textContent = user.first_name || 'Account'; });
        });
    }
});
