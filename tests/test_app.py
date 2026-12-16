from app import app as flask_app
from tests.conftest import signup


def test_signup_sets_session(client):
    resp = signup(client)
    assert resp.status_code == 201
    with client.session_transaction() as sess:
        assert sess['user_id'] == 1


def test_login_sets_session(client):
    signup(client, email='login@example.com')
    with client.session_transaction() as sess:
        sess.clear()

    resp = client.post('/api/login', json={'email': 'login@example.com', 'password': 'password123'})
    assert resp.status_code == 200
    with client.session_transaction() as sess:
        assert sess['user_id'] == resp.get_json()['user_id']


def test_protected_route_requires_session(client):
    resp = client.get('/api/weight/1')
    assert resp.status_code == 401


def test_protected_route_rejects_mismatched_user_id(client):
    signup(client, email='a@example.com')  # user_id 1, session set to 1

    other = flask_app.test_client()
    signup(other, email='b@example.com')  # user_id 2, session set to 2

    resp = other.get('/api/weight/1')
    assert resp.status_code == 403


def test_preset_update_rejects_non_owner(client):
    signup(client, email='owner@example.com')  # user_id 1
    resp = client.post('/api/presets', json={'name': 'Push Day', 'exercises': ['Bench']})
    assert resp.status_code == 201
    preset_id = client.get('/api/presets/1').get_json()[0]['id']

    other = flask_app.test_client()
    signup(other, email='intruder@example.com')  # user_id 2

    resp = other.put(f'/api/presets/{preset_id}', json={'name': 'Hacked', 'exercises': []})
    assert resp.status_code == 403

    resp = other.delete(f'/api/presets/{preset_id}')
    assert resp.status_code == 403


def test_log_workout_and_read_history_round_trip(client):
    signup(client, email='lifter@example.com')  # user_id 1

    resp = client.post('/api/log', json={
        'title': 'Push Day',
        'date': '2026-08-11',
        'sets': [{'name': 'Bench Press', 'set': 1, 'weight': 135, 'reps': 8}]
    })
    assert resp.status_code == 201

    exercises = client.get('/api/exercises/1').get_json()
    assert len(exercises) == 1
    exercise_id = exercises[0]['id']

    history = client.get(f'/api/history/1/{exercise_id}').get_json()
    assert len(history) == 1
    assert history[0]['weight'] == 135
    assert history[0]['reps'] == 8


def test_delete_exercise_with_sets_does_not_violate_fk_constraint(client):
    signup(client, email='deleter@example.com')  # user_id 1

    resp = client.post('/api/log', json={
        'title': 'Push Day',
        'date': '2026-08-11',
        'sets': [{'name': 'Bench Press', 'set': 1, 'weight': 135, 'reps': 8}]
    })
    assert resp.status_code == 201
    exercise_id = client.get('/api/exercises/1').get_json()[0]['id']

    resp = client.delete(f'/api/exercise/1/{exercise_id}')
    assert resp.status_code == 200

    assert client.get('/api/exercises/1').get_json() == []


def test_workout_date_disappears_after_its_only_exercise_is_deleted(client):
    signup(client, email='calendar@example.com')  # user_id 1

    resp = client.post('/api/log', json={
        'title': 'Push Day',
        'date': '2026-08-11',
        'sets': [{'name': 'Bench Press', 'set': 1, 'weight': 135, 'reps': 8}]
    })
    assert resp.status_code == 201
    assert client.get('/api/workout-dates/1').get_json() == ['2026-08-11']

    exercise_id = client.get('/api/exercises/1').get_json()[0]['id']
    resp = client.delete(f'/api/exercise/1/{exercise_id}')
    assert resp.status_code == 200

    assert client.get('/api/workout-dates/1').get_json() == []


def _log_bench(client):
    return client.post('/api/log', json={
        'title': 'Push Day',
        'date': '2026-08-11',
        'sets': [{'name': 'Bench Press', 'set': 1, 'weight': 135, 'reps': 8}]
    })


def test_login_cookie_is_persistent_so_ios_home_screen_app_stays_logged_in(client):
    resp = signup(client, email='persist@example.com')
    cookie = resp.headers.get('Set-Cookie', '')
    assert 'Expires=' in cookie

    resp = client.post('/api/login', json={'email': 'persist@example.com', 'password': 'password123'})
    assert 'Expires=' in resp.headers.get('Set-Cookie', '')


def test_postgres_url_scheme_is_normalised(monkeypatch):
    from app import _database_url
    monkeypatch.setenv('DATABASE_URL', 'postgres://u:p@host:5432/db')
    assert _database_url() == 'postgresql://u:p@host:5432/db'


def test_cannot_add_set_to_another_users_exercise(client):
    signup(client, email='victim@example.com')
    _log_bench(client)
    exercise_id = client.get('/api/exercises/1').get_json()[0]['id']

    other = flask_app.test_client()
    signup(other, email='attacker@example.com')
    resp = other.post('/api/sets', json={'exercise_id': exercise_id, 'date': '2026-08-12', 'weight': 1, 'reps': 1})
    assert resp.status_code == 404


def test_cannot_merge_another_users_exercise_into_your_own(client):
    signup(client, email='victim2@example.com')
    _log_bench(client)
    victim_ex = client.get('/api/exercises/1').get_json()[0]['id']

    other = flask_app.test_client()
    signup(other, email='attacker2@example.com')
    other.post('/api/log', json={'title': 'x', 'date': '2026-08-11',
                                 'sets': [{'name': 'Squat', 'set': 1, 'weight': 1, 'reps': 1}]})
    resp = other.put(f'/api/exercise/2/{victim_ex}', json={'name': 'Squat', 'force_merge': True})
    assert resp.status_code == 404
    assert len(client.get(f'/api/history/1/{victim_ex}').get_json()) == 1


def test_merge_own_exercises_still_works(client):
    signup(client, email='merger@example.com')
    client.post('/api/log', json={'title': 'x', 'date': '2026-08-11', 'sets': [
        {'name': 'Bench', 'set': 1, 'weight': 100, 'reps': 5},
        {'name': 'Bench Press', 'set': 1, 'weight': 110, 'reps': 5}]})
    ex = {e['name']: e['id'] for e in client.get('/api/exercises/1').get_json()}
    resp = client.put(f"/api/exercise/1/{ex['Bench']}", json={'name': 'Bench Press', 'force_merge': True})
    assert resp.status_code == 200
    assert len(client.get(f"/api/history/1/{ex['Bench Press']}").get_json()) == 2


def test_failed_workout_save_leaves_nothing_behind(client):
    signup(client, email='partial@example.com')
    resp = client.post('/api/log', json={'title': 'x', 'date': '2026-08-11', 'sets': [
        {'name': 'Bench', 'set': 1, 'weight': 100, 'reps': 5},
        {'name': 'Row', 'set': 1}]})
    assert resp.status_code == 500
    assert client.get('/api/workout-dates/1').get_json() == []
    assert client.get('/api/exercises/1').get_json() == []
