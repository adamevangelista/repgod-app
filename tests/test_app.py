import os
import subprocess
import sys

import pytest

from sqlalchemy.pool import NullPool

from app import _database_url, _engine_options, db
from tests.conftest import exercise_ids, log_workout, signup

BENCH = [{'name': 'Bench Press', 'set': 1, 'weight': 135, 'reps': 8}]


def test_signup_returns_user_and_starts_session(client):
    resp = signup(client, email='  New.User@Example.com ')
    assert resp.status_code == 201
    body = resp.get_json()
    assert body['email'] == 'new.user@example.com'
    assert body['first_name'] == 'Adam'
    assert set(body) == {'user_id', 'first_name', 'last_name', 'email', 'unit'}
    assert body['unit'] == 'lb'
    assert client.get('/api/me').get_json()['user_id'] == body['user_id']


def test_signup_with_weight_logs_body_weight(client):
    signup(client, weight='180.5')
    weights = client.get('/api/weight').get_json()
    assert len(weights) == 1 and weights[0]['weight'] == 180.5


@pytest.mark.parametrize('overrides, message', [
    ({'email': 'not-an-email'}, 'valid email'),
    ({'password': 'short'}, 'at least 8'),
    ({'first_name': '  '}, 'First name'),
    ({'last_name': None}, 'Last name'),
    ({'weight': 'heavy'}, 'Weight'),
])
def test_signup_validation(client, overrides, message):
    resp = signup(client, **overrides)
    assert resp.status_code == 400
    assert message in resp.get_json()['error']


def test_signup_duplicate_email_is_case_insensitive(client, make_client):
    signup(client, email='dup@example.com')
    resp = signup(make_client(), email='DUP@example.com')
    assert resp.status_code == 409


def test_signup_rejects_non_json(client):
    resp = client.post('/api/auth/signup', data='nope', content_type='text/plain')
    assert resp.status_code == 400
    assert 'JSON' in resp.get_json()['error']


def test_signup_code_required_when_configured(app, client):
    assert client.get('/api/config').get_json() == {'signup_code_required': False}
    app.config['SIGNUP_CODE'] = 'gym-crew'
    assert client.get('/api/config').get_json() == {'signup_code_required': True}

    resp = signup(client)
    assert resp.status_code == 403
    assert resp.get_json()['error'] == 'Invalid signup code'
    assert signup(client, signup_code='wrong').status_code == 403
    assert signup(client, signup_code=' gym-crew ').status_code == 201


def test_login_logout_and_session_cookie_is_persistent(client, make_client):
    signup(client, email='login@example.com')
    other = make_client()
    resp = other.post('/api/auth/login', json={'email': ' LOGIN@example.com', 'password': 'password123'})
    assert resp.status_code == 200
    assert resp.get_json()['email'] == 'login@example.com'
    assert 'Expires=' in resp.headers['Set-Cookie']
    assert 'HttpOnly' in resp.headers['Set-Cookie']
    assert other.get('/api/me').status_code == 200

    assert other.post('/api/auth/logout').status_code == 200
    assert other.get('/api/me').status_code == 401


def test_login_failures(client):
    signup(client, email='who@example.com')
    assert client.post('/api/auth/login', json={'email': 'who@example.com', 'password': 'wrongpass'}).status_code == 401
    assert client.post('/api/auth/login', json={'email': 'nobody@example.com', 'password': 'password123'}).status_code == 401
    assert client.post('/api/auth/login', json={'email': 'who@example.com'}).status_code == 400


@pytest.mark.parametrize('method, path', [
    ('get', '/api/me'), ('get', '/api/presets'), ('post', '/api/presets'), ('get', '/api/weight'),
    ('post', '/api/weight'), ('post', '/api/workouts'), ('get', '/api/workouts/dates'),
    ('get', '/api/exercises'), ('get', '/api/exercises/last?name=x'), ('get', '/api/exercises/1/history'),
    ('post', '/api/exercises/1/sets'), ('put', '/api/exercises/1'), ('delete', '/api/exercises/1'),
    ('put', '/api/presets/1'), ('delete', '/api/presets/1'),
    ('get', '/api/workouts?date=2026-08-11'), ('get', '/api/workouts/1'), ('put', '/api/workouts/1'),
    ('delete', '/api/workouts/1'), ('get', '/api/summary/week?start=2026-08-09'), ('put', '/api/me/settings'),
    ('put', '/api/me/password'), ('delete', '/api/me'), ('get', '/api/export/workouts.csv'),
    ('get', '/api/export/bodyweight.csv'),
])
def test_protected_routes_require_login(client, method, path):
    resp = getattr(client, method)(path, json={})
    assert resp.status_code == 401
    assert resp.get_json() == {'error': 'Authentication required'}


def test_old_routes_are_gone(client):
    signup(client)
    assert client.post('/api/log', json={}).status_code in (404, 405)
    assert client.get('/api/presets/1').status_code in (404, 405)
    assert client.get('/api/history/1/1').status_code == 404
    assert client.get('/api/nope').get_json() == {'error': 'Not found'}


def test_presets_crud_and_validation(client):
    signup(client)
    resp = client.post('/api/presets', json={'name': ' Push Day ', 'exercises': [' Bench ', '', 'Dips']})
    assert resp.status_code == 201
    preset = resp.get_json()
    assert preset['name'] == 'Push Day' and preset['exercises'] == ['Bench', 'Dips']

    assert client.get('/api/presets').get_json() == [preset]

    resp = client.put(f"/api/presets/{preset['id']}", json={'name': 'Push A', 'exercises': ['Bench']})
    assert resp.status_code == 200
    assert resp.get_json() == {'id': preset['id'], 'name': 'Push A', 'exercises': ['Bench']}

    assert client.post('/api/presets', json={'name': 'x', 'exercises': []}).status_code == 400
    assert client.post('/api/presets', json={'name': '', 'exercises': ['a']}).status_code == 400
    assert client.post('/api/presets', json={'name': 'x', 'exercises': 'a,b'}).status_code == 400

    assert client.delete(f"/api/presets/{preset['id']}").status_code == 200
    assert client.get('/api/presets').get_json() == []
    assert client.delete(f"/api/presets/{preset['id']}").status_code == 404


def test_presets_of_other_users_are_invisible(client, make_client):
    signup(client, email='owner@example.com')
    preset_id = client.post('/api/presets', json={'name': 'Mine', 'exercises': ['Bench']}).get_json()['id']

    other = make_client()
    signup(other, email='intruder@example.com')
    assert other.get('/api/presets').get_json() == []
    assert other.put(f'/api/presets/{preset_id}', json={'name': 'Hacked', 'exercises': ['x']}).status_code == 404
    assert other.delete(f'/api/presets/{preset_id}').status_code == 404
    assert client.get('/api/presets').get_json()[0]['name'] == 'Mine'


def test_weight_log_and_history_order(client):
    signup(client)
    assert client.post('/api/weight', json={'weight': 180, 'date': '2026-01-01'}).status_code == 201
    resp = client.post('/api/weight', json={'weight': '178.5', 'date': '2026-02-01'})
    assert resp.get_json() == {'date': '2026-02-01', 'weight': 178.5, 'unit': 'lb'}
    assert client.post('/api/weight', json={'weight': 177}).status_code == 201
    history = client.get('/api/weight').get_json()
    assert [w['weight'] for w in history][-2:] == [178.5, 180]
    assert history[0]['weight'] == 177

    for _ in range(12):
        client.post('/api/weight', json={'weight': 170, 'date': '2025-01-01'})
    assert len(client.get('/api/weight').get_json()) == 10

    assert client.post('/api/weight', json={'weight': -5}).status_code == 400
    assert client.post('/api/weight', json={'weight': 0}).status_code == 400
    assert client.post('/api/weight', json={'weight': 180, 'date': '01/02/2026'}).status_code == 400


def test_weight_is_per_user(client, make_client):
    signup(client, email='a@example.com')
    client.post('/api/weight', json={'weight': 180})
    other = make_client()
    signup(other, email='b@example.com')
    assert other.get('/api/weight').get_json() == []


def test_log_workout_round_trip(client):
    signup(client)
    resp = log_workout(client, [
        {'name': 'Bench Press', 'set': 1, 'weight': 135, 'reps': 8},
        {'name': 'Bench Press', 'set': 2, 'weight': '145', 'reps': '6'},
        {'name': '  ', 'set': 1, 'weight': None, 'reps': None},
        {'name': 'Dips', 'set': 1, 'weight': 0, 'reps': 12},
    ])
    assert resp.status_code == 201
    assert isinstance(resp.get_json()['workout_id'], int)

    ids = exercise_ids(client)
    assert set(ids) == {'Bench Press', 'Dips'}
    history = client.get(f"/api/exercises/{ids['Bench Press']}/history").get_json()
    assert history == [
        {'workout_date': '2026-08-11', 'set_number': 1, 'weight': 135, 'reps': 8},
        {'workout_date': '2026-08-11', 'set_number': 2, 'weight': 145, 'reps': 6},
    ]
    assert client.get('/api/workouts/dates').get_json() == ['2026-08-11']


def test_log_workout_reuses_exercise_regardless_of_case(client):
    signup(client)
    log_workout(client, BENCH)
    log_workout(client, [{'name': 'bench press', 'set': 1, 'weight': 140, 'reps': 5}], date='2026-08-12')
    assert list(exercise_ids(client)) == ['Bench Press']


@pytest.mark.parametrize('payload, message', [
    ({'title': 'x', 'date': '2026-08-11', 'sets': []}, 'at least one set'),
    ({'title': 'x', 'date': '2026-08-11', 'sets': [{'name': ' ', 'weight': 1, 'reps': 1}]}, 'at least one set'),
    ({'title': 'x', 'date': 'yesterday', 'sets': BENCH}, 'YYYY-MM-DD'),
    ({'title': 'x', 'sets': BENCH}, 'YYYY-MM-DD'),
    ({'title': 'x', 'date': '2026-08-11', 'sets': 'nope'}, 'list'),
    ({'title': 'x', 'date': '2026-08-11', 'sets': [{'name': 'Row', 'weight': '', 'reps': 5}]}, 'weight and reps'),
    ({'title': 'x', 'date': '2026-08-11', 'sets': [{'name': 'Row', 'weight': 'abc', 'reps': 5}]}, 'Weight for Row'),
    ({'title': 'x', 'date': '2026-08-11', 'sets': [{'name': 'Row', 'weight': 50, 'reps': 2.5}]}, 'whole number'),
    ({'title': 'x', 'date': '2026-08-11', 'sets': [{'name': 'Row', 'weight': -1, 'reps': 5}]}, 'out of range'),
])
def test_log_workout_validation(client, payload, message):
    signup(client)
    resp = client.post('/api/workouts', json=payload)
    assert resp.status_code == 400
    assert message in resp.get_json()['error']


def test_failed_workout_save_leaves_nothing_behind(client):
    signup(client)
    resp = log_workout(client, [
        {'name': 'Bench', 'set': 1, 'weight': 100, 'reps': 5},
        {'name': 'Row', 'set': 1},
    ])
    assert resp.status_code == 400
    assert client.get('/api/workouts/dates').get_json() == []
    assert client.get('/api/exercises').get_json() == []


def test_blank_title_defaults(client):
    signup(client)
    assert log_workout(client, BENCH, title='   ').status_code == 201


def test_last_performance_and_suggestion(client):
    signup(client)
    log_workout(client, [{'name': 'Squat', 'set': 1, 'weight': 200, 'reps': 5}], date='2026-08-01')
    log_workout(client, [
        {'name': 'Squat', 'set': 1, 'weight': 225, 'reps': 8},
        {'name': 'Squat', 'set': 2, 'weight': 225, 'reps': 6},
    ], date='2026-08-08')

    resp = client.get('/api/exercises/last', query_string={'name': 'squat'})
    assert resp.status_code == 200
    body = resp.get_json()
    assert body['date'] == '2026-08-08'
    assert body['sets'] == [{'weight': 225, 'reps': 8}, {'weight': 225, 'reps': 6}]
    assert body['suggestion'] == 230

    log_workout(client, [{'name': 'Curl', 'set': 1, 'weight': 30, 'reps': 6}])
    assert client.get('/api/exercises/last?name=Curl').get_json()['suggestion'] == 32.5
    log_workout(client, [{'name': 'Deadlift', 'set': 1, 'weight': 315, 'reps': 3}])
    assert client.get('/api/exercises/last?name=Deadlift').get_json()['suggestion'] == 315

    assert client.get('/api/exercises/last?name=Unknown').status_code == 404
    assert client.get('/api/exercises/last').status_code == 400


def test_add_set_manually(client):
    signup(client)
    log_workout(client, BENCH)
    ex_id = exercise_ids(client)['Bench Press']

    assert client.post(f'/api/exercises/{ex_id}/sets', json={'date': '2026-08-11', 'weight': 140, 'reps': 6}).status_code == 201
    assert client.post(f'/api/exercises/{ex_id}/sets', json={'date': '2026-08-20', 'weight': 145, 'reps': 5}).status_code == 201

    history = client.get(f'/api/exercises/{ex_id}/history').get_json()
    assert [(h['workout_date'], h['set_number'], h['weight']) for h in history] == [
        ('2026-08-11', 1, 135), ('2026-08-11', 2, 140), ('2026-08-20', 1, 145),
    ]
    assert client.get('/api/workouts/dates').get_json() == ['2026-08-11', '2026-08-20']

    assert client.post(f'/api/exercises/{ex_id}/sets', json={'date': '2026-08-20', 'weight': 'x', 'reps': 5}).status_code == 400
    assert client.post('/api/exercises/9999/sets', json={'date': '2026-08-20', 'weight': 1, 'reps': 1}).status_code == 404


def test_cannot_touch_another_users_exercise(client, make_client):
    signup(client, email='victim@example.com')
    log_workout(client, BENCH)
    victim_ex = exercise_ids(client)['Bench Press']

    other = make_client()
    signup(other, email='attacker@example.com')
    log_workout(other, [{'name': 'Squat', 'set': 1, 'weight': 1, 'reps': 1}])

    assert other.get(f'/api/exercises/{victim_ex}/history').status_code == 404
    assert other.post(f'/api/exercises/{victim_ex}/sets', json={'date': '2026-08-12', 'weight': 1, 'reps': 1}).status_code == 404
    assert other.put(f'/api/exercises/{victim_ex}', json={'name': 'Squat', 'force_merge': True}).status_code == 404
    assert other.delete(f'/api/exercises/{victim_ex}').status_code == 404
    assert other.get('/api/exercises/last?name=Bench Press').status_code == 404
    assert len(client.get(f'/api/exercises/{victim_ex}/history').get_json()) == 1


def test_rename_exercise(client):
    signup(client)
    log_workout(client, BENCH)
    ex_id = exercise_ids(client)['Bench Press']

    resp = client.put(f'/api/exercises/{ex_id}', json={'name': ' Flat Bench '})
    assert resp.status_code == 200
    assert exercise_ids(client) == {'Flat Bench': ex_id}

    assert client.put(f'/api/exercises/{ex_id}', json={'name': 'flat bench'}).status_code == 200
    assert exercise_ids(client) == {'flat bench': ex_id}

    assert client.put(f'/api/exercises/{ex_id}', json={'name': ''}).status_code == 400


def test_merge_requires_confirmation_then_merges_and_renumbers(client):
    signup(client)
    log_workout(client, [
        {'name': 'Bench', 'set': 1, 'weight': 100, 'reps': 5},
        {'name': 'Bench Press', 'set': 1, 'weight': 110, 'reps': 5},
    ])
    ids = exercise_ids(client)

    resp = client.put(f"/api/exercises/{ids['Bench']}", json={'name': 'bench press'})
    assert resp.status_code == 409
    assert resp.get_json() == {'error': 'Merge needed', 'target_id': ids['Bench Press']}
    assert set(exercise_ids(client)) == {'Bench', 'Bench Press'}

    resp = client.put(f"/api/exercises/{ids['Bench']}", json={'name': 'bench press', 'force_merge': True})
    assert resp.status_code == 200
    assert exercise_ids(client) == {'Bench Press': ids['Bench Press']}
    history = client.get(f"/api/exercises/{ids['Bench Press']}/history").get_json()
    assert sorted(h['set_number'] for h in history) == [1, 2]
    assert sorted(h['weight'] for h in history) == [100, 110]


def test_delete_exercise_removes_sets_and_empty_workouts(client):
    signup(client)
    log_workout(client, BENCH, date='2026-08-11')
    log_workout(client, [
        {'name': 'Bench Press', 'set': 1, 'weight': 140, 'reps': 5},
        {'name': 'Dips', 'set': 1, 'weight': 0, 'reps': 10},
    ], date='2026-08-12')
    ids = exercise_ids(client)

    assert client.delete(f"/api/exercises/{ids['Bench Press']}").status_code == 200
    assert exercise_ids(client) == {'Dips': ids['Dips']}
    assert client.get('/api/workouts/dates').get_json() == ['2026-08-12']
    assert client.get(f"/api/exercises/{ids['Bench Press']}/history").status_code == 404


def test_workout_dates_are_per_user(client, make_client):
    signup(client, email='a@example.com')
    log_workout(client, BENCH)
    other = make_client()
    signup(other, email='b@example.com')
    assert other.get('/api/workouts/dates').get_json() == []
    assert other.get('/api/exercises').get_json() == []


def test_exercises_sorted_case_insensitively(client):
    signup(client)
    log_workout(client, [
        {'name': 'squat', 'set': 1, 'weight': 1, 'reps': 1},
        {'name': 'Bench', 'set': 1, 'weight': 1, 'reps': 1},
        {'name': 'curl', 'set': 1, 'weight': 1, 'reps': 1},
    ])
    assert list(exercise_ids(client)) == ['Bench', 'curl', 'squat']


def test_health(client):
    resp = client.get('/api/health')
    assert resp.status_code == 200
    body = resp.get_json()
    assert body['ok'] is True
    assert body['database'] in ('sqlite', 'postgresql')


def test_live_does_not_touch_the_database(client, monkeypatch):
    def fail(*args, **kwargs):
        raise AssertionError("database was queried")
    monkeypatch.setattr(db.session, 'execute', fail)
    resp = client.get('/api/live')
    assert resp.status_code == 200
    assert resp.get_json() == {'ok': True}
    assert resp.headers['Cache-Control'] == 'no-store'


def test_cache_headers(client):
    page = client.get('/log')
    assert page.status_code == 200
    assert page.headers['Cache-Control'] == 'no-cache'
    script = client.get('/app.js')
    assert script.status_code == 200
    assert script.headers['Cache-Control'] == 'no-cache'
    assert client.get('/api/health').headers['Cache-Control'] == 'no-store'


def test_pages_are_served(client):
    for path in ('/', '/dashboard', '/log', '/history', '/login', '/signup'):
        resp = client.get(path)
        assert resp.status_code == 200
        assert 'text/html' in resp.content_type


def test_api_errors_do_not_leak_internals(app, client, monkeypatch):
    def boom():
        raise RuntimeError('secret internal detail')

    monkeypatch.setitem(app.view_functions, 'health', boom)
    resp = client.get('/api/health')
    assert resp.status_code == 500
    assert 'secret' not in resp.get_data(as_text=True)


@pytest.mark.parametrize('given, expected', [
    ('postgres://u:p@host:5432/db', 'postgresql+psycopg://u:p@host:5432/db'),
    ('postgresql://u:p@host:5432/db', 'postgresql+psycopg://u:p@host:5432/db'),
    ('postgresql+psycopg://u:p@host:5432/db', 'postgresql+psycopg://u:p@host:5432/db'),
    ('postgresql://neondb_owner:pa%24%24@ep-x-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require',
     'postgresql+psycopg://neondb_owner:pa%24%24@ep-x-pooler.us-east-2.aws.neon.tech/neondb?channel_binding=require&sslmode=require'),
    ('sqlite:///liftlogic.db', 'sqlite:///liftlogic.db'),
])
def test_database_url_uses_psycopg3_driver(monkeypatch, given, expected):
    monkeypatch.setenv('DATABASE_URL', given)
    assert _database_url() == expected


def test_neon_url_parses_with_installed_driver(monkeypatch):
    from sqlalchemy import create_engine
    monkeypatch.setenv('DATABASE_URL', 'postgres://u:p@ep-x.neon.tech/neondb?sslmode=require&channel_binding=require')
    engine = create_engine(_database_url(), **_engine_options(_database_url(), True))
    assert engine.dialect.driver == 'psycopg'
    assert isinstance(engine.pool, NullPool)
    assert engine.url.query == {'sslmode': 'require', 'channel_binding': 'require'}


def test_engine_options():
    assert _engine_options('sqlite:///:memory:', True) == {}
    assert _engine_options('postgresql+psycopg://h/db', True) == {'poolclass': NullPool}
    assert _engine_options('postgresql+psycopg://h/db', False) == {'pool_pre_ping': True, 'pool_recycle': 300}


def test_production_requires_secret_key():
    env = {k: v for k, v in os.environ.items() if k != 'SECRET_KEY'}
    env['FLASK_ENV'] = 'production'
    env['DATABASE_URL'] = 'sqlite:///:memory:'
    result = subprocess.run([sys.executable, '-c', 'import app'], env=env, capture_output=True, text=True,
                            cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    assert result.returncode != 0
    assert 'SECRET_KEY must be set' in result.stderr


def _session_cookie(resp):
    for header in resp.headers.getlist('Set-Cookie'):
        if header.startswith('session='):
            return header.split(';', 1)[0].split('=', 1)[1]
    return None


def test_logout_invalidates_a_copied_cookie(client):
    signup(client, email='replay@example.com')
    stolen = _session_cookie(client.get('/api/me'))
    assert stolen

    assert client.post('/api/auth/logout').status_code == 200
    client.set_cookie('session', stolen)
    resp = client.get('/api/me')
    assert resp.status_code == 401
    assert client.get('/api/exercises').status_code == 401


def test_late_response_after_logout_cannot_log_the_user_back_in(client):
    signup(client, email='race@example.com')
    log_workout(client, BENCH)
    late_cookie = _session_cookie(client.get('/api/exercises/last?name=Bench%20Press'))
    assert late_cookie

    client.post('/api/auth/logout')
    client.set_cookie('session', late_cookie)
    assert client.get('/api/me').status_code == 401
    assert _session_cookie(client.get('/api/me')) in (None, '')


def test_login_after_logout_works_and_old_cookie_stays_dead(client, make_client):
    signup(client, email='again@example.com')
    old = _session_cookie(client.get('/api/me'))
    client.post('/api/auth/logout')

    resp = client.post('/api/auth/login', json={'email': 'again@example.com', 'password': 'password123'})
    assert resp.status_code == 200
    assert client.get('/api/me').status_code == 200

    other = make_client()
    other.set_cookie('session', old)
    assert other.get('/api/me').status_code == 401


def test_logout_without_session_is_harmless(client):
    assert client.post('/api/auth/logout').status_code == 200


def test_merge_appends_moved_sets_after_existing_sets(client):
    signup(client, email='order@example.com')
    log_workout(client, [
        {'name': 'Bench Press', 'weight': 135, 'reps': 8},
        {'name': 'Bench Press', 'weight': 155, 'reps': 4},
        {'name': 'Overhead Press', 'weight': 95, 'reps': 10},
    ], date='2026-12-17')
    ids = exercise_ids(client)
    resp = client.put(f"/api/exercises/{ids['Overhead Press']}", json={'name': 'bench press', 'force_merge': True})
    assert resp.status_code == 200
    assert resp.get_json()['message'] == 'Merged into Bench Press'

    history = client.get(f"/api/exercises/{ids['Bench Press']}/history").get_json()
    assert [(h['set_number'], h['weight'], h['reps']) for h in history] == [
        (1, 135, 8), (2, 155, 4), (3, 95, 10)]


def test_signup_weight_uses_the_date_sent_by_the_phone(client):
    resp = signup(client, email='tz@example.com', weight='200', date='2026-01-02')
    assert resp.status_code == 201
    assert client.get('/api/weight').get_json() == [{'date': '2026-01-02', 'weight': 200.0}]


def test_signup_rejects_a_bad_weight_date(client):
    resp = signup(client, email='baddate@example.com', weight='200', date='12/16/2026')
    assert resp.status_code == 400
    assert 'YYYY-MM-DD' in resp.get_json()['error']


def test_exercise_names_are_unique_per_user_ignoring_case_in_the_database(app, client):
    from app import Exercises, db
    from sqlalchemy.exc import IntegrityError

    signup(client, email='unique@example.com')
    log_workout(client, [{'name': 'Case Move', 'weight': 10, 'reps': 5}])
    log_workout(client, [{'name': '  case move ', 'weight': 12, 'reps': 5}], date='2026-08-12')
    assert list(exercise_ids(client)) == ['Case Move']

    user_id = client.get('/api/me').get_json()['user_id']
    db.session.add(Exercises(user_id=user_id, exercise_name='CASE MOVE'))
    with pytest.raises(IntegrityError):
        db.session.commit()
    db.session.rollback()


def test_rename_keeps_case_insensitive_key_in_sync(client):
    signup(client, email='rekey@example.com')
    log_workout(client, [{'name': 'squat', 'weight': 100, 'reps': 5}])
    ex_id = exercise_ids(client)['squat']
    assert client.put(f'/api/exercises/{ex_id}', json={'name': 'Back Squat'}).status_code == 200

    log_workout(client, [{'name': 'BACK SQUAT', 'weight': 110, 'reps': 5}], date='2026-08-12')
    assert exercise_ids(client) == {'Back Squat': ex_id}
    assert client.get('/api/exercises/last?name=back%20squat').get_json()['sets'] == [{'weight': 110, 'reps': 5}]

    log_workout(client, [{'name': 'Squat', 'weight': 90, 'reps': 5}], date='2026-08-13')
    assert set(exercise_ids(client)) == {'Back Squat', 'Squat'}


@pytest.mark.skipif(not (os.environ.get('TEST_DATABASE_URL') or '').startswith('postgres'),
                    reason='needs a real Postgres server for concurrent transactions')
def test_concurrent_saves_with_a_new_exercise_name_never_fail_or_duplicate(client, make_client):
    import threading

    signup(client, email='concurrent@example.com')
    clients = []
    for _ in range(12):
        c = make_client()
        assert c.post('/api/auth/login', json={'email': 'concurrent@example.com',
                                                'password': 'password123'}).status_code == 200
        clients.append(c)

    names = ['Race Lift', 'race lift', 'RACE LIFT', 'Race Lift ']
    barrier = threading.Barrier(len(clients))
    statuses = []

    def save(c, name):
        barrier.wait()
        statuses.append(log_workout(c, [{'name': name, 'weight': 50, 'reps': 5}]).status_code)

    threads = [threading.Thread(target=save, args=(c, names[i % len(names)])) for i, c in enumerate(clients)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert statuses == [201] * len(clients)
    exercises = client.get('/api/exercises').get_json()
    assert len(exercises) == 1
    history = client.get(f"/api/exercises/{exercises[0]['id']}/history").get_json()
    assert len(history) == len(clients)
