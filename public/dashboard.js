document.addEventListener('DOMContentLoaded', () => {
    const api = window.api;

    const saveWeightBtn = document.getElementById('save-weight-btn');
    const weightInput = document.getElementById('new-weight-input');
    const currentWeightDisplay = document.getElementById('current-weight-display');

    const presetManager = window.initPresetManager();
    window.initSettingsModal({
        onOpen: () => { loadWeight(); presetManager.load(); },
        onClose: () => presetManager.reset()
    });

    let weightUnit = window.currentUnit();

    function showWeightUnit() {
        if (!weightInput || weightInput.value !== '') return;
        weightUnit = window.currentUnit();
        weightInput.placeholder = weightUnit;
        weightInput.setAttribute('aria-label', `Body weight in ${weightUnit}`);
    }

    if (weightInput) {
        showWeightUnit();
        weightInput.addEventListener('input', () => { if (weightInput.value === '') showWeightUnit(); });
    }

    async function loadWeight() {
        try {
            const data = await api.get('/api/weight');
            if (currentWeightDisplay) currentWeightDisplay.textContent = data.length > 0 ? api.formatNumber(data[0].weight) : '--';
        } catch (e) {
            if (e.status !== 401) console.error(e);
        }
    }

    if (saveWeightBtn) {
        saveWeightBtn.addEventListener('click', async () => {
            const raw = weightInput.value.trim();
            const badInput = weightInput.validity && weightInput.validity.badInput;
            if (raw === '' && !badInput) {
                api.toast('Enter your body weight first.', 'error');
                return;
            }
            const weight = Number(raw);
            if (badInput || !Number.isFinite(weight) || weight <= 0) {
                api.toast('Body weight must be more than 0.', 'error');
                return;
            }
            try {
                await api.post('/api/weight', { weight, date: api.today(), unit: weightUnit });
                weightInput.value = '';
                showWeightUnit();
                loadWeight();
                api.toast('Weight saved');
            } catch (e) { api.toast(e.message, 'error'); }
        });
    }

    function isoOf(d) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function parseISO(iso) {
        const [y, m, d] = iso.split('-').map(Number);
        return new Date(y, m - 1, d);
    }

    function weekStart() {
        const d = new Date();
        d.setHours(12, 0, 0, 0);
        d.setDate(d.getDate() - d.getDay());
        return isoOf(d);
    }

    function shortRange(startIso, endIso) {
        const a = parseISO(startIso);
        const b = parseISO(endIso);
        const month = d => d.toLocaleDateString('en-US', { month: 'short' });
        if (a.getMonth() === b.getMonth()) return `${month(a)} ${a.getDate()}–${b.getDate()}`;
        return `${month(a)} ${a.getDate()} – ${month(b)} ${b.getDate()}`;
    }

    function compactVolume(v) {
        const n = Number(v) || 0;
        if (n >= 100000) return `${Math.round(n / 1000)}k`;
        if (n >= 10000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
        return api.formatNumber(Math.round(n));
    }

    const weekEls = {
        range: document.getElementById('week-summary-range'),
        workouts: document.getElementById('week-workouts'),
        sets: document.getElementById('week-sets'),
        volume: document.getElementById('week-volume'),
        streak: document.getElementById('week-streak'),
        prs: document.getElementById('week-prs'),
        message: document.getElementById('week-summary-message')
    };

    async function loadSummary() {
        if (!weekEls.workouts) return;
        try {
            const s = await api.get(`/api/summary/week?start=${weekStart()}`);
            if (weekEls.message) weekEls.message.textContent = '';
            if (weekEls.range) weekEls.range.textContent = shortRange(s.start, s.end);
            weekEls.workouts.textContent = String(s.workouts);
            weekEls.sets.textContent = String(s.sets);
            weekEls.volume.textContent = compactVolume(s.volume);
            weekEls.volume.title = `${api.formatNumber(s.volume)} ${s.unit || window.currentUnit()}`;
            const streak = Number(s.streak_weeks) || 0;
            const thisWeek = Number(s.workouts) || 0;
            if (weekEls.streak) {
                let text;
                if (thisWeek > 0) {
                    text = streak > 1
                        ? `${streak}-week streak. Keep it going.`
                        : 'You trained this week. Come back next week to start a streak.';
                } else if (streak > 0) {
                    text = `${streak}-week streak. Log a workout this week to keep it going.`;
                } else {
                    text = 'No workouts yet this week.';
                }
                weekEls.streak.textContent = text;
            }
            renderPRs(s.prs || [], s.unit || window.currentUnit());
        } catch (e) {
            if (e.status !== 401 && weekEls.message) weekEls.message.textContent = 'Could not load this week’s summary.';
        }
    }

    function renderPRs(prs, unit) {
        if (!weekEls.prs) return;
        if (!prs.length) {
            weekEls.prs.replaceChildren();
            return;
        }
        const title = document.createElement('p');
        title.className = 'week-prs-title';
        title.textContent = prs.length === 1 ? 'New personal record' : `${prs.length} new personal records`;
        const list = document.createElement('ul');
        const visible = 3;
        prs.forEach((pr, i) => {
            const li = document.createElement('li');
            const name = document.createElement('span');
            name.className = 'week-pr-name';
            name.textContent = pr.exercise;
            const value = document.createElement('span');
            value.className = 'week-pr-value';
            value.textContent = `${api.formatNumber(pr.weight)} ${unit} × ${pr.reps}`;
            li.append(name, value);
            if (i >= visible) li.hidden = true;
            list.appendChild(li);
        });
        const parts = [title, list];
        if (prs.length > visible) {
            const more = document.createElement('button');
            more.type = 'button';
            more.className = 'btn-tertiary week-prs-more';
            more.setAttribute('aria-expanded', 'false');
            more.textContent = `Show all ${prs.length}`;
            more.addEventListener('click', () => {
                const open = more.getAttribute('aria-expanded') !== 'true';
                list.querySelectorAll('li').forEach((li, i) => { if (i >= visible) li.hidden = !open; });
                more.setAttribute('aria-expanded', open ? 'true' : 'false');
                more.textContent = open ? 'Show fewer' : `Show all ${prs.length}`;
            });
            parts.push(more);
        }
        weekEls.prs.replaceChildren(...parts);
    }

    const monthYearStr = document.getElementById('month-year-str');
    const calendarGrid = document.getElementById('calendar-grid');
    const daysHeader = document.getElementById('calendar-days');
    const prevMonthBtn = document.getElementById('prev-month-btn');
    const nextMonthBtn = document.getElementById('next-month-btn');

    const now = new Date();
    let viewYear = now.getFullYear();
    let viewMonth = now.getMonth();
    let workoutDates = new Set();

    if (daysHeader) {
        daysHeader.replaceChildren(...['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => {
            const el = document.createElement('div');
            el.className = 'calendar-day-name';
            el.textContent = day;
            return el;
        }));
    }

    async function fetchWorkoutDates() {
        try {
            workoutDates = new Set(await api.get('/api/workouts/dates'));
        } catch (e) {
            if (e.status !== 401) console.error(e);
        }
    }

    function longDate(iso) {
        return parseISO(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
    }

    function renderCalendar() {
        if (!calendarGrid || !monthYearStr) return;
        const todayStr = api.today();
        monthYearStr.textContent = new Date(viewYear, viewMonth, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        const firstDay = new Date(viewYear, viewMonth, 1).getDay();
        const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

        const cells = [];
        for (let i = 0; i < firstDay; i++) cells.push(document.createElement('div'));
        for (let day = 1; day <= daysInMonth; day++) {
            const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const hasWorkout = workoutDates.has(dateStr);
            const cell = document.createElement(hasWorkout ? 'button' : 'div');
            cell.className = 'calendar-day';
            cell.textContent = String(day);
            if (hasWorkout) {
                cell.type = 'button';
                cell.classList.add('workout-day');
                cell.dataset.date = dateStr;
                cell.setAttribute('aria-label', `Workouts on ${longDate(dateStr)}`);
                cell.addEventListener('click', () => openDay(dateStr));
            }
            if (dateStr === todayStr) cell.classList.add('today');
            cells.push(cell);
        }
        calendarGrid.replaceChildren(...cells);
    }

    function shiftMonth(delta) {
        const d = new Date(viewYear, viewMonth + delta, 1);
        viewYear = d.getFullYear();
        viewMonth = d.getMonth();
        renderCalendar();
    }

    if (prevMonthBtn) prevMonthBtn.addEventListener('click', () => shiftMonth(-1));
    if (nextMonthBtn) nextMonthBtn.addEventListener('click', () => shiftMonth(1));

    const dayModal = document.getElementById('day-modal');
    const dayTitle = document.getElementById('day-modal-title');
    const dayList = document.getElementById('day-workouts');
    const dayMessage = document.getElementById('day-modal-message');
    const closeDayBtn = document.getElementById('close-day-modal-btn');
    let openDate = null;
    let lastFocus = null;

    function setDayMessage(text) {
        if (dayMessage) dayMessage.textContent = text || '';
    }

    function closeDay() {
        if (!dayModal) return;
        dayModal.style.display = 'none';
        dayModal.setAttribute('aria-hidden', 'true');
        openDate = null;
        if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
    }

    async function openDay(dateStr) {
        if (!dayModal) return;
        lastFocus = document.activeElement;
        openDate = dateStr;
        if (dayTitle) dayTitle.textContent = longDate(dateStr);
        setDayMessage('');
        const loading = document.createElement('p');
        loading.className = 'muted-text';
        loading.textContent = 'Loading…';
        dayList.replaceChildren(loading);
        dayModal.style.display = 'flex';
        dayModal.setAttribute('aria-hidden', 'false');
        if (closeDayBtn) closeDayBtn.focus();
        await loadDay(dateStr);
    }

    async function loadDay(dateStr) {
        let workouts;
        try {
            workouts = await api.get(`/api/workouts?date=${encodeURIComponent(dateStr)}&unit=${encodeURIComponent(window.currentUnit())}`);
        } catch (e) {
            if (openDate !== dateStr) return;
            dayList.replaceChildren();
            if (e.status !== 401) setDayMessage(e.message);
            return;
        }
        if (openDate !== dateStr) return;
        if (!workouts.length) {
            const empty = document.createElement('p');
            empty.className = 'muted-text';
            empty.textContent = 'No workouts on this day.';
            dayList.replaceChildren(empty);
            return;
        }
        dayList.replaceChildren(...workouts.map(renderWorkoutCard));
    }

    function renderWorkoutCard(w) {
        const unit = w.unit || window.currentUnit();
        const card = document.createElement('article');
        card.className = 'day-workout';

        const title = document.createElement('h4');
        title.className = 'day-workout-title';
        title.textContent = w.title || 'Workout';

        const list = document.createElement('ul');
        list.className = 'day-workout-exercises';
        (w.exercises || []).forEach(ex => {
            const li = document.createElement('li');
            const name = document.createElement('span');
            name.className = 'day-ex-name';
            name.textContent = ex.name;
            const sets = document.createElement('span');
            sets.className = 'day-ex-sets';
            sets.textContent = (ex.sets || []).map(s => `${api.formatNumber(s.weight)}×${s.reps}`).join(', ') + ` ${unit}`;
            li.append(name, sets);
            list.appendChild(li);
        });

        const actions = document.createElement('div');
        actions.className = 'day-workout-actions';
        const edit = document.createElement('a');
        edit.className = 'btn-secondary day-edit-btn';
        edit.href = `/log#edit-${w.id}`;
        edit.textContent = 'Edit';
        edit.setAttribute('aria-label', `Edit ${w.title || 'workout'}`);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'day-delete-btn';
        del.textContent = 'Delete';
        del.setAttribute('aria-label', `Delete ${w.title || 'workout'}`);
        del.addEventListener('click', () => deleteWorkout(w, del));
        actions.append(edit, del);

        card.append(title, list, actions);
        return card;
    }

    async function deleteWorkout(w, button) {
        if (!confirm(`Delete "${w.title || 'this workout'}"?\nIts sets will be permanently removed.`)) return;
        button.disabled = true;
        try {
            await api.del(`/api/workouts/${w.id}`);
            api.toast('Workout deleted');
            await Promise.all([fetchWorkoutDates(), loadSummary()]);
            renderCalendar();
            if (openDate && workoutDates.has(openDate)) await loadDay(openDate);
            else closeDay();
        } catch (e) {
            button.disabled = false;
            setDayMessage(e.message);
        }
    }

    if (closeDayBtn) closeDayBtn.addEventListener('click', closeDay);
    if (dayModal) dayModal.addEventListener('click', (e) => { if (e.target === dayModal) closeDay(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && dayModal && dayModal.style.display === 'flex') closeDay();
    });

    function refreshAll() {
        fetchWorkoutDates().then(renderCalendar);
        loadSummary();
        loadWeight();
    }

    document.addEventListener('repgod:unitchange', () => {
        showWeightUnit();
        loadSummary();
        loadWeight();
        if (openDate) loadDay(openDate);
    });
    window.addEventListener('pageshow', (e) => { if (e.persisted) refreshAll(); });

    renderCalendar();
    refreshAll();
});
