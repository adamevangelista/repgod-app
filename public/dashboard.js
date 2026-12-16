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

    async function loadWeight() {
        try {
            const data = await api.get('/api/weight');
            if (currentWeightDisplay) currentWeightDisplay.textContent = data.length > 0 ? String(data[0].weight) : '--';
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
                await api.post('/api/weight', { weight, date: api.today() });
                if (currentWeightDisplay) currentWeightDisplay.textContent = String(weight);
                weightInput.value = '';
                api.toast('Weight saved');
            } catch (e) { api.toast(e.message, 'error'); }
        });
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

    function renderCalendar() {
        if (!calendarGrid || !monthYearStr) return;
        const todayStr = api.today();
        monthYearStr.textContent = new Date(viewYear, viewMonth, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        const firstDay = new Date(viewYear, viewMonth, 1).getDay();
        const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

        const cells = [];
        for (let i = 0; i < firstDay; i++) cells.push(document.createElement('div'));
        for (let day = 1; day <= daysInMonth; day++) {
            const cell = document.createElement('div');
            cell.className = 'calendar-day';
            cell.textContent = String(day);
            const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            if (workoutDates.has(dateStr)) cell.classList.add('workout-day');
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

    renderCalendar();
    fetchWorkoutDates().then(renderCalendar);
    loadWeight();
});
