document.addEventListener('DOMContentLoaded', () => {
    const api = window.api;

    const exerciseListContainer = document.getElementById('exercise-list-container');
    const resultsArea = document.getElementById('results-area');
    const chartTitle = document.getElementById('chart-title');
    const chartContainer = document.querySelector('.chart-container');
    const tableContainer = document.getElementById('history-table-container');
    const messageArea = document.getElementById('message-area');

    const addDataBtn = document.getElementById('open-add-data-btn');
    const dataModal = document.getElementById('add-data-modal');
    const closeDataModalBtn = document.getElementById('close-data-modal-btn');
    const saveDataBtn = document.getElementById('save-data-btn');
    const dataDateInput = document.getElementById('add-data-date');
    const dataWeightInput = document.getElementById('add-data-weight');
    const dataRepsInput = document.getElementById('add-data-reps');
    const dataExNameDisplay = document.getElementById('add-data-ex-name');
    const searchInput = document.getElementById('exercise-search');
    const clearSearchBtn = document.getElementById('clear-search-btn');
    const menuBtn = document.getElementById('exercise-menu-btn');
    const menu = document.getElementById('exercise-menu');
    const renameBtn = document.getElementById('rename-exercise-btn');
    const deleteBtn = document.getElementById('delete-exercise-btn');

    const CHART_SRC = 'https://cdn.jsdelivr.net/npm/chart.js@4';
    const CHART_TIMEOUT_MS = 8000;
    const dataMessage = document.getElementById('add-data-message');

    let myChart = null;
    let exercises = [];
    let presets = [];
    let current = null;
    let pendingGraph = null;
    let chartState = typeof window.Chart !== 'undefined' ? 'ready' : 'loading';

    function loadChartLibrary() {
        if (chartState === 'ready') return;
        const script = document.createElement('script');
        script.src = CHART_SRC;
        script.async = true;
        const timer = setTimeout(() => {
            if (chartState === 'loading') chartFailed();
        }, CHART_TIMEOUT_MS);
        script.onload = () => {
            clearTimeout(timer);
            if (typeof window.Chart === 'undefined') { chartFailed(); return; }
            chartState = 'ready';
            if (pendingGraph) renderChart(pendingGraph);
        };
        script.onerror = () => {
            clearTimeout(timer);
            chartFailed();
        };
        document.head.appendChild(script);
    }

    function chartFailed() {
        chartState = 'failed';
        if (chartContainer) chartContainer.style.display = 'none';
    }

    function setDataMessage(text) {
        if (dataMessage) dataMessage.textContent = text || '';
    }

    function showMessage(text) {
        if (messageArea) messageArea.textContent = text || '';
    }

    let dataUnit = window.currentUnit();
    let shownUnit = window.currentUnit();

    function closeDataModal() {
        if (dataModal) dataModal.style.display = 'none';
    }

    if (addDataBtn) {
        addDataBtn.addEventListener('click', () => {
            if (!current) return;
            if (dataExNameDisplay) dataExNameDisplay.textContent = current.name;
            if (dataDateInput) dataDateInput.value = api.today();
            dataUnit = window.currentUnit();
            if (dataWeightInput) {
                dataWeightInput.value = '';
                dataWeightInput.placeholder = `Weight (${dataUnit})`;
                dataWeightInput.setAttribute('aria-label', `Weight in ${dataUnit}`);
            }
            if (dataRepsInput) dataRepsInput.value = '';
            setDataMessage('');
            if (dataModal) dataModal.style.display = 'flex';
        });
    }
    if (closeDataModalBtn) closeDataModalBtn.addEventListener('click', closeDataModal);
    if (dataModal) dataModal.addEventListener('click', (e) => { if (e.target === dataModal) closeDataModal(); });

    if (saveDataBtn) {
        saveDataBtn.addEventListener('click', async () => {
            if (!current) return;
            const date = dataDateInput.value;
            const weightRaw = dataWeightInput.value;
            const repsRaw = dataRepsInput.value;
            setDataMessage('');
            if (!date || weightRaw === '' || repsRaw === '') {
                setDataMessage('Fill in the date, weight and reps.');
                return;
            }
            const weight = Number(weightRaw);
            const reps = Number(repsRaw);
            if (!Number.isFinite(weight) || weight < 0) {
                setDataMessage('Weight can’t be negative.');
                return;
            }
            if (!Number.isInteger(reps) || reps < 0) {
                setDataMessage('Reps must be a whole number, like 8.');
                return;
            }
            try {
                await api.post(`/api/exercises/${current.id}/sets`, { date, weight, reps, unit: dataUnit });
                closeDataModal();
                api.toast('Set added');
                loadExerciseHistory(current);
            } catch (e) { setDataMessage(e.message); }
        });
    }

    async function loadAllExercises(selectId) {
        if (!exerciseListContainer) return;
        const presetsRequest = api.get('/api/presets').catch(() => []);
        try {
            exercises = await api.get('/api/exercises');
        } catch (e) {
            if (e.status !== 401) showMessage(e.message);
            return;
        }
        presets = await presetsRequest;
        renderExerciseList();
        if (exercises.length === 0) {
            current = null;
            if (resultsArea) resultsArea.style.display = 'none';
            return;
        }
        const pick = exercises.find(ex => ex.id === selectId) || exercises[0];
        loadExerciseHistory(pick);
    }

    const keyOf = name => String(name || '').trim().toLowerCase();

    function exerciseButton(ex) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = ex.name;
        button.className = 'btn-secondary exercise-btn';
        button.dataset.id = String(ex.id);
        if (current && current.id === ex.id) button.classList.add('active');
        button.setAttribute('aria-pressed', current && current.id === ex.id ? 'true' : 'false');
        button.addEventListener('click', () => loadExerciseHistory(ex, { scroll: true }));
        return button;
    }

    function groupSection(title, list) {
        const section = document.createElement('section');
        section.className = 'exercise-group';
        const heading = document.createElement('h4');
        heading.className = 'exercise-group-title';
        heading.textContent = title;
        const items = document.createElement('div');
        items.className = 'exercise-group-list';
        items.append(...list.map(exerciseButton));
        section.append(heading, items);
        return section;
    }

    function groupedExercises() {
        const byKey = new Map(exercises.map(ex => [keyOf(ex.name), ex]));
        const placed = new Set();
        const groups = [];
        presets.forEach(p => {
            const members = [];
            (p.exercises || []).forEach(name => {
                const ex = byKey.get(keyOf(name));
                if (ex && !placed.has(ex.id)) {
                    placed.add(ex.id);
                    members.push(ex);
                }
            });
            if (members.length) groups.push([p.name, members]);
        });
        const others = exercises.filter(ex => !placed.has(ex.id));
        if (others.length) {
            const otherLabel = groups.length ? 'Not in a preset' : 'All exercises';
            const existing = groups.find(([name]) => name.trim().toLowerCase() === otherLabel.toLowerCase());
            if (existing) existing[1].push(...others);
            else groups.push([otherLabel, others]);
        }
        return groups;
    }

    function renderExerciseList() {
        if (!exerciseListContainer) return;
        const query = searchInput ? searchInput.value.trim().toLowerCase() : '';
        if (clearSearchBtn) clearSearchBtn.hidden = !query;
        if (exercises.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'muted-text';
            empty.textContent = 'No exercises yet. Log a workout to see your history here.';
            exerciseListContainer.replaceChildren(empty);
            return;
        }
        if (query) {
            const matches = exercises.filter(ex => ex.name.toLowerCase().includes(query));
            if (!matches.length) {
                const none = document.createElement('p');
                none.className = 'muted-text';
                none.textContent = `No exercises match “${searchInput.value.trim()}”.`;
                exerciseListContainer.replaceChildren(none);
                return;
            }
            const list = document.createElement('div');
            list.className = 'exercise-group-list';
            list.append(...matches.map(exerciseButton));
            exerciseListContainer.replaceChildren(list);
            return;
        }
        exerciseListContainer.replaceChildren(...groupedExercises().map(([title, list]) => groupSection(title, list)));
    }

    if (searchInput) {
        searchInput.addEventListener('input', renderExerciseList);
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const first = exerciseListContainer.querySelector('.exercise-btn');
                if (first) first.click();
            }
            if (e.key === 'Escape' && searchInput.value) {
                searchInput.value = '';
                renderExerciseList();
            }
        });
    }
    if (clearSearchBtn) {
        clearSearchBtn.addEventListener('click', () => {
            searchInput.value = '';
            renderExerciseList();
            searchInput.focus();
        });
    }

    function markActive(id) {
        document.querySelectorAll('.exercise-btn').forEach(b => {
            const on = b.dataset.id === String(id);
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
    }

    function setMenu(open) {
        if (!menu || !menuBtn) return;
        menu.hidden = !open;
        menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) {
            const first = menu.querySelector('[role="menuitem"]');
            if (first) first.focus();
        }
    }

    if (menuBtn) {
        menuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            setMenu(menu.hidden);
        });
    }
    if (menu) {
        menu.addEventListener('focusout', (e) => {
            const next = e.relatedTarget;
            if (!menu.hidden && next && !menu.contains(next) && next !== menuBtn) setMenu(false);
        });
        menu.addEventListener('keydown', (e) => {
            const items = [...menu.querySelectorAll('[role="menuitem"]')];
            const i = items.indexOf(document.activeElement);
            if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
            if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
        });
    }
    document.addEventListener('click', (e) => {
        if (menu && !menu.hidden && !menu.contains(e.target) && e.target !== menuBtn) setMenu(false);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && menu && !menu.hidden) {
            setMenu(false);
            if (menuBtn) menuBtn.focus();
        }
    });
    if (renameBtn) renameBtn.addEventListener('click', () => { setMenu(false); if (current) renameExercise(current); });
    if (deleteBtn) deleteBtn.addEventListener('click', () => { setMenu(false); if (current) deleteExercise(current); });

    async function loadExerciseHistory(ex, { scroll = false } = {}) {
        showMessage('');
        current = ex;
        markActive(ex.id);
        setMenu(false);
        if (menuBtn) menuBtn.setAttribute('aria-label', `More actions for ${ex.name}`);
        let history;
        try {
            shownUnit = window.currentUnit();
            history = await api.get(`/api/exercises/${ex.id}/history?unit=${encodeURIComponent(shownUnit)}`);
        } catch (e) {
            if (e.status !== 401) showMessage(e.message);
            return;
        }
        if (current !== ex) return;
        if (resultsArea) resultsArea.style.display = 'block';
        if (chartTitle) chartTitle.textContent = `Progress for ${ex.name}`;
        renderTable(history);
        if (scroll && resultsArea) resultsArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (history.length === 0) {
            pendingGraph = null;
            if (myChart) { myChart.destroy(); myChart = null; }
            if (chartContainer) chartContainer.style.display = 'none';
            return;
        }
        renderChart(processDataForGraph(history));
    }

    async function renameExercise(ex) {
        const input = prompt(`Enter a new name for "${ex.name}":`, ex.name);
        if (input === null) return;
        const newName = input.trim();
        if (!newName || newName === ex.name) return;
        try {
            await api.put(`/api/exercises/${ex.id}`, { name: newName });
            api.toast('Exercise renamed');
            loadAllExercises(ex.id);
        } catch (e) {
            if (e.status === 409 && e.data && e.data.target_id) {
                const target = exercises.find(x => x.id === e.data.target_id);
                const targetName = target ? target.name : newName;
                if (!confirm(`"${targetName}" already exists. Merge "${ex.name}" into it? All sets move over.`)) return;
                try {
                    await api.put(`/api/exercises/${ex.id}`, { name: newName, force_merge: true });
                    api.toast(`Merged into ${targetName}`);
                    loadAllExercises(e.data.target_id);
                } catch (err) { api.toast(err.message, 'error'); }
                return;
            }
            api.toast(e.message, 'error');
        }
    }

    async function deleteExercise(ex) {
        if (!confirm(`Delete "${ex.name}"?\nAll logged sets for this exercise will be permanently lost.`)) return;
        try {
            await api.del(`/api/exercises/${ex.id}`);
            api.toast('Exercise deleted');
            loadAllExercises(current && current.id !== ex.id ? current.id : undefined);
        } catch (e) { api.toast(e.message, 'error'); }
    }

    function calculateOneRepMax(weight, reps) {
        if (reps <= 1) return weight;
        return weight * (1 + reps / 30);
    }

    function processDataForGraph(history) {
        const dailyMaxes = {};
        for (const set of history) {
            const e1rm = calculateOneRepMax(set.weight, set.reps);
            dailyMaxes[set.workout_date] = Math.max(dailyMaxes[set.workout_date] || 0, e1rm);
        }
        const labels = Object.keys(dailyMaxes).sort();
        return { labels, data: labels.map(d => Math.round(dailyMaxes[d] * 10) / 10) };
    }

    function renderChart(graphData) {
        pendingGraph = graphData;
        if (chartState !== 'ready' || typeof window.Chart === 'undefined') {
            if (chartContainer) chartContainer.style.display = 'none';
            return;
        }
        if (chartContainer) chartContainer.style.display = '';
        const canvas = document.getElementById('progress-chart');
        if (!canvas) return;
        if (myChart) myChart.destroy();
        myChart = new window.Chart(canvas.getContext('2d'), {
            type: 'line',
            data: {
                labels: graphData.labels,
                datasets: [{
                    label: 'Est. 1-Rep Max',
                    data: graphData.data,
                    backgroundColor: 'rgba(0, 122, 255, 0.1)',
                    borderColor: 'rgba(0, 122, 255, 1)',
                    borderWidth: 2,
                    tension: 0.3
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: { beginAtZero: false, title: { display: true, text: `Est. 1RM (${shownUnit})` } },
                    x: { title: { display: true, text: 'Date' } }
                }
            }
        });
    }

    function computePRFlags(history) {
        let runningMax = -Infinity;
        return history.map(set => {
            const e1rm = calculateOneRepMax(set.weight, set.reps);
            const isPR = e1rm > runningMax;
            if (isPR) runningMax = e1rm;
            return isPR;
        });
    }

    function cell(tag, text) {
        const el = document.createElement(tag);
        el.textContent = text;
        return el;
    }

    function renderTable(history) {
        const table = document.createElement('table');
        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        const unit = shownUnit;
        [['Date', ''], ['#', 'Set number'], [unit, `Weight in ${unit === 'kg' ? 'kilograms' : 'pounds'}`], ['Reps', ''], ['e1RM', `Estimated one-rep max in ${unit}`]].forEach(([h, title]) => {
            const th = cell('th', h);
            if (title) th.title = title;
            headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        const tbody = document.createElement('tbody');

        if (history.length === 0) {
            const row = document.createElement('tr');
            const td = cell('td', 'No sets found.');
            td.colSpan = 5;
            td.style.textAlign = 'center';
            row.appendChild(td);
            tbody.appendChild(row);
        } else {
            const prFlags = computePRFlags(history);
            for (let i = history.length - 1; i >= 0; i--) {
                const set = history[i];
                const row = document.createElement('tr');
                if (prFlags[i]) row.className = 'pr-row';
                row.append(
                    cell('td', api.formatDate(set.workout_date, true)),
                    cell('td', String(set.set_number)),
                    cell('td', api.formatNumber(set.weight)),
                    cell('td', String(set.reps))
                );
                const e1rmCell = cell('td', calculateOneRepMax(set.weight, set.reps).toFixed(1));
                e1rmCell.className = 'e1rm-cell';
                if (prFlags[i]) {
                    e1rmCell.append(' ');
                    e1rmCell.appendChild(Object.assign(document.createElement('span'), { className: 'pr-badge', textContent: 'PR' }));
                }
                row.appendChild(e1rmCell);
                tbody.appendChild(row);
            }
        }
        table.append(thead, tbody);
        tableContainer.replaceChildren(table);
    }

    document.addEventListener('repgod:unitchange', () => { if (current) loadExerciseHistory(current); });
    window.addEventListener('pageshow', (e) => { if (e.persisted) loadAllExercises(current ? current.id : undefined); });

    loadAllExercises();
    loadChartLibrary();
});
