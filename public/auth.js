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
    return { user_id: id, first_name: localStorage.getItem('repgodFirstName') || '' };
};

function cacheUser(user) {
    localStorage.setItem('repgodUserId', String(user.user_id));
    localStorage.setItem('repgodFirstName', user.first_name || '');
}

function clearCachedUser() {
    localStorage.removeItem('repgodUserId');
    localStorage.removeItem('repgodFirstName');
}

window.cacheUser = cacheUser;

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

    const logoutBtn = document.getElementById('logout-btn');
    if (logoutBtn) logoutBtn.addEventListener('click', () => window.logout());

    const nameEls = ['welcome-message', 'user-name-display'].map(id => document.getElementById(id)).filter(Boolean);
    if (nameEls.length) {
        const cached = window.cachedUser();
        nameEls.forEach(el => { el.textContent = (cached && cached.first_name) || ''; });
        window.repgodUser.then(user => {
            if (user) nameEls.forEach(el => { el.textContent = user.first_name || ''; });
        });
    }
});
