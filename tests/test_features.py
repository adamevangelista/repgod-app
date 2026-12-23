import csv
import io
import os
import re

import pytest

from app import BodyWeight, Exercises, Presets, Sets, Users, Workouts, db
from tests.conftest import exercise_ids, log_workout, signup


def set_unit(client, unit):
    resp = client.put('/api/me/settings', json={'unit': unit})
    assert resp.status_code == 200
    return resp.get_json()


def test_me_reports_unit_and_settings_change_it(client):
    signup(client)
    assert client.get('/api/me').get_json()['unit'] == 'lb'
    body = set_unit(client, 'kg')
    assert body['unit'] == 'kg'
    assert set(body) == {'user_id', 'first_name', 'last_name', 'email', 'unit'}
    assert client.get('/api/me').get_json()['unit'] == 'kg'


@pytest.mark.parametrize('payload', [{'unit': 'stone'}, {'unit': 'KG'}, {}, {'unit': None}])
def test_settings_reject_unknown_units(client, payload):
    signup(client)
    resp = client.put('/api/me/settings', json=payload)
    assert resp.status_code == 400
    assert resp.get_json()['error'] == 'Unit must be lb or kg'


def test_weights_are_stored_in_pounds_and_shown_in_the_users_unit(app, client):
    signup(client)
    set_unit(client, 'kg')
    saved = log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 8}], date='2026-08-11').get_json()
    assert saved['exercises'][0]['sets'][0]['weight'] == 100.0
    stored = Sets.query.one().weight
    assert stored == pytest.approx(220.462262, rel=1e-6)

    ex_id = exercise_ids(client)['Squat']
    assert client.get(f'/api/exercises/{ex_id}/history').get_json()[0]['weight'] == 100.0
    last = client.get('/api/exercises/last?name=squat').get_json()
    assert last['sets'] == [{'weight': 100.0, 'reps': 8}]
    assert last['suggestion'] == 102.5

    assert client.post('/api/weight', json={'weight': 80, 'date': '2026-08-11'}).get_json() == {
        'date': '2026-08-11', 'weight': 80.0, 'unit': 'kg'}
    assert client.get('/api/weight').get_json()[0]['weight'] == 80.0

    set_unit(client, 'lb')
    assert client.get(f'/api/exercises/{ex_id}/history').get_json()[0]['weight'] == 220.46
    assert client.get('/api/weight').get_json()[0]['weight'] == 176.37
    assert client.get('/api/exercises/last?name=Squat').get_json()['suggestion'] == 225.46


def test_manual_set_in_kg_is_converted(client):
    signup(client)
    set_unit(client, 'kg')
    log_workout(client, [{'name': 'Row', 'weight': 60, 'reps': 10}])
    ex_id = exercise_ids(client)['Row']
    assert client.post(f'/api/exercises/{ex_id}/sets', json={'date': '2026-08-12', 'weight': 62.5, 'reps': 8}).status_code == 201
    weights = [r['weight'] for r in client.get(f'/api/exercises/{ex_id}/history').get_json()]
    assert weights == [60.0, 62.5]


@pytest.mark.parametrize('unit, reps, expected', [
    ('kg', 8, 102.5), ('kg', 5, 101.25), ('kg', 4, 100.0),
    ('lb', 8, 105.0), ('lb', 5, 102.5), ('lb', 4, 100.0),
])
def test_suggestion_steps_follow_the_unit(client, unit, reps, expected):
    signup(client)
    set_unit(client, unit)
    log_workout(client, [{'name': 'Press', 'weight': 100, 'reps': reps}])
    assert client.get('/api/exercises/last?name=Press').get_json()['suggestion'] == expected


def test_post_workout_returns_the_workout(client):
    signup(client)
    resp = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 8},
                                {'name': 'Row', 'weight': 95, 'reps': 10},
                                {'name': 'bench', 'weight': 145, 'reps': 6}], title='Upper')
    assert resp.status_code == 201
    body = resp.get_json()
    assert body['workout_id'] == body['id']
    assert body['title'] == 'Upper' and body['date'] == '2026-08-11'
    assert [e['name'] for e in body['exercises']] == ['Bench', 'Row']
    assert body['exercises'][0]['sets'] == [{'set_number': 1, 'weight': 135.0, 'reps': 8},
                                            {'set_number': 2, 'weight': 145.0, 'reps': 6}]


def test_get_workouts_on_a_date(client):
    signup(client)
    first = log_workout(client, [{'name': 'Squat', 'weight': 225, 'reps': 5}], date='2026-08-11', title='AM').get_json()
    second = log_workout(client, [{'name': 'Curl', 'weight': 30, 'reps': 12}], date='2026-08-11', title='PM').get_json()
    log_workout(client, [{'name': 'Squat', 'weight': 230, 'reps': 5}], date='2026-08-12')

    day = client.get('/api/workouts?date=2026-08-11').get_json()
    assert [w['id'] for w in day] == [first['id'], second['id']]
    assert day[0]['exercises'][0]['exercise_id'] == exercise_ids(client)['Squat']
    assert client.get('/api/workouts?date=2026-08-10').get_json() == []
    assert client.get('/api/workouts').status_code == 400
    assert client.get('/api/workouts?date=tomorrow').status_code == 400


def test_get_one_workout(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Deadlift', 'weight': 315, 'reps': 3}]).get_json()
    resp = client.get(f"/api/workouts/{saved['id']}")
    assert resp.status_code == 200
    assert resp.get_json() == {k: v for k, v in saved.items() if k != 'workout_id'}
    assert client.get('/api/workouts/999999').status_code == 404


def test_update_workout_replaces_its_sets(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 8},
                                 {'name': 'Bench', 'weight': 135, 'reps': 7}], date='2026-08-11').get_json()
    resp = client.put(f"/api/workouts/{saved['id']}", json={
        'title': '  ', 'date': '2026-08-13',
        'sets': [{'name': 'BENCH', 'weight': 140, 'reps': 6}, {'name': '', 'weight': 1, 'reps': 1},
                 {'name': 'Dips', 'weight': 0, 'reps': 12}, {'name': 'bench', 'weight': 140, 'reps': 5}]})
    assert resp.status_code == 200
    body = resp.get_json()
    assert body['title'] == 'Workout' and body['date'] == '2026-08-13'
    assert [e['name'] for e in body['exercises']] == ['Bench', 'Dips']
    assert [(s['set_number'], s['weight'], s['reps']) for s in body['exercises'][0]['sets']] == [(1, 140.0, 6), (2, 140.0, 5)]
    assert client.get('/api/workouts/dates').get_json() == ['2026-08-13']
    assert set(exercise_ids(client)) == {'Bench', 'Dips'}
    assert Sets.query.count() == 3


@pytest.mark.parametrize('payload, message', [
    ({'title': 'x', 'date': '2026-08-11', 'sets': []}, 'at least one set'),
    ({'title': 'x', 'date': 'nope', 'sets': [{'name': 'A', 'weight': 1, 'reps': 1}]}, 'date'),
    ({'title': 'x', 'date': '2026-08-11', 'sets': [{'name': 'A', 'weight': 1, 'reps': 1},
                                                   {'name': 'New Lift', 'weight': 1, 'reps': 1.5}]}, 'whole number'),
])
def test_failed_update_changes_nothing(client, payload, message):
    signup(client)
    saved = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 8}]).get_json()
    resp = client.put(f"/api/workouts/{saved['id']}", json=payload)
    assert resp.status_code == 400
    assert message in resp.get_json()['error']
    after = client.get(f"/api/workouts/{saved['id']}").get_json()
    assert after == {k: v for k, v in saved.items() if k != 'workout_id'}
    assert set(exercise_ids(client)) == {'Bench'}


def test_update_in_kg(client):
    signup(client)
    set_unit(client, 'kg')
    saved = log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 5}]).get_json()
    body = client.put(f"/api/workouts/{saved['id']}", json={
        'title': 'Legs', 'date': '2026-08-11', 'sets': [{'name': 'Squat', 'weight': 102.5, 'reps': 5}]}).get_json()
    assert body['exercises'][0]['sets'][0]['weight'] == 102.5


def test_delete_workout_keeps_exercises(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 8}]).get_json()
    other = log_workout(client, [{'name': 'Bench', 'weight': 140, 'reps': 8}], date='2026-08-12').get_json()
    resp = client.delete(f"/api/workouts/{saved['id']}")
    assert resp.status_code == 200 and resp.get_json() == {'message': 'Deleted'}
    assert client.get(f"/api/workouts/{saved['id']}").status_code == 404
    assert client.get(f"/api/workouts/{other['id']}").status_code == 200
    assert client.get('/api/workouts/dates').get_json() == ['2026-08-12']
    client.delete(f"/api/workouts/{other['id']}")
    assert set(exercise_ids(client)) == {'Bench'}
    assert client.get(f"/api/exercises/{exercise_ids(client)['Bench']}/history").get_json() == []
    assert Sets.query.count() == 0
    assert client.delete(f"/api/workouts/{saved['id']}").status_code == 404


def test_other_users_workouts_are_404(client, make_client):
    signup(client, email='owner@example.com')
    saved = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 8}]).get_json()
    intruder = make_client()
    signup(intruder, email='intruder@example.com')
    wid = saved['id']
    assert intruder.get(f'/api/workouts/{wid}').status_code == 404
    assert intruder.put(f'/api/workouts/{wid}', json={
        'title': 'x', 'date': '2026-08-11', 'sets': [{'name': 'A', 'weight': 1, 'reps': 1}]}).status_code == 404
    assert intruder.delete(f'/api/workouts/{wid}').status_code == 404
    assert intruder.get('/api/workouts?date=2026-08-11').get_json() == []
    assert client.get(f'/api/workouts/{wid}').get_json()['exercises'][0]['sets'][0]['weight'] == 135.0


def test_unchanged_weights_survive_an_edit_in_kg(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 5},
                                 {'name': 'Bench', 'weight': 140, 'reps': 5}], date='2026-12-21').get_json()
    set_unit(client, 'kg')
    shown = client.get(f"/api/workouts/{saved['id']}").get_json()['exercises'][0]['sets']
    assert [s['weight'] for s in shown] == [61.23, 63.5]
    resp = client.put(f"/api/workouts/{saved['id']}", json={
        'title': 'Renamed', 'date': '2026-12-21',
        'sets': [{'name': 'Bench', 'weight': 61.23, 'reps': 5}, {'name': 'Bench', 'weight': 63.5, 'reps': 5}]})
    assert resp.status_code == 200
    set_unit(client, 'lb')
    weights = [s['weight'] for s in client.get(f"/api/workouts/{saved['id']}").get_json()['exercises'][0]['sets']]
    assert weights == [135.0, 140.0]
    assert Sets.query.order_by(Sets.set_number).first().weight == 135.0
    assert week(client, '2026-12-20')['volume'] == 1375.0


def test_reordered_unchanged_weights_are_kept(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 5},
                                 {'name': 'Bench', 'weight': 225, 'reps': 3}]).get_json()
    set_unit(client, 'kg')
    client.put(f"/api/workouts/{saved['id']}", json={
        'title': 'x', 'date': '2026-08-11',
        'sets': [{'name': 'bench', 'weight': 102.06, 'reps': 3}, {'name': 'Bench', 'weight': 61.23, 'reps': 5}]})
    assert sorted(s.weight for s in Sets.query.all()) == [135.0, 225.0]


def test_changed_weights_still_convert_after_an_edit_in_kg(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 5}]).get_json()
    set_unit(client, 'kg')
    client.put(f"/api/workouts/{saved['id']}", json={
        'title': 'x', 'date': '2026-08-11', 'sets': [{'name': 'Bench', 'weight': 62.5, 'reps': 5}]})
    assert Sets.query.one().weight == pytest.approx(62.5 / 0.45359237)
    assert client.get(f"/api/workouts/{saved['id']}").get_json()['exercises'][0]['sets'][0]['weight'] == 62.5


def week(client, start):
    resp = client.get(f'/api/summary/week?start={start}')
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()


def test_week_summary_counts_and_volume(client):
    signup(client)
    log_workout(client, [{'name': 'Bench', 'weight': 100, 'reps': 10}, {'name': 'Bench', 'weight': 100, 'reps': 8}],
                date='2026-12-20')
    log_workout(client, [{'name': 'Squat', 'weight': 200, 'reps': 5}], date='2026-12-26')
    log_workout(client, [{'name': 'Squat', 'weight': 500, 'reps': 5}], date='2026-12-27')
    log_workout(client, [{'name': 'Squat', 'weight': 500, 'reps': 5}], date='2026-12-19')
    body = week(client, '2026-12-20')
    assert body['start'] == '2026-12-20' and body['end'] == '2026-12-26'
    assert body['workouts'] == 2 and body['sets'] == 3
    assert body['volume'] == 2800.0 and body['unit'] == 'lb'

    set_unit(client, 'kg')
    body = week(client, '2026-12-20')
    assert body['unit'] == 'kg' and body['volume'] == round(2800 * 0.45359237, 2)


def test_week_summary_empty_and_validation(client):
    signup(client)
    assert week(client, '2026-12-20') == {
        'start': '2026-12-20', 'end': '2026-12-26', 'workouts': 0, 'sets': 0, 'volume': 0.0,
        'unit': 'lb', 'streak_weeks': 0, 'prs': []}
    assert client.get('/api/summary/week').status_code == 400
    assert client.get('/api/summary/week?start=12/20/2026').status_code == 400


def test_streak_counts_back_from_this_week(client):
    signup(client)
    for day in ('2026-12-22', '2026-12-14', '2026-12-08', '2026-11-24'):
        log_workout(client, [{'name': 'Bench', 'weight': 100, 'reps': 5}], date=day)
    assert week(client, '2026-12-20')['streak_weeks'] == 3


def test_streak_keeps_last_weeks_count_while_this_week_is_empty(client):
    signup(client)
    for day in ('2026-12-19', '2026-12-08'):
        log_workout(client, [{'name': 'Bench', 'weight': 100, 'reps': 5}], date=day)
    log_workout(client, [{'name': 'Bench', 'weight': 100, 'reps': 5}], date='2027-01-05')
    body = week(client, '2026-12-20')
    assert body['workouts'] == 0
    assert body['streak_weeks'] == 2
    assert week(client, '2026-12-27')['streak_weeks'] == 0


def test_personal_records_this_week(client):
    signup(client)
    log_workout(client, [{'name': 'Bench', 'weight': 185, 'reps': 5}, {'name': 'Squat', 'weight': 225, 'reps': 5},
                         {'name': 'Curl', 'weight': 30, 'reps': 10}], date='2026-12-10')
    log_workout(client, [{'name': 'Bench', 'weight': 190, 'reps': 3}, {'name': 'Bench', 'weight': 190, 'reps': 4},
                         {'name': 'Squat', 'weight': 225, 'reps': 8}, {'name': 'Curl', 'weight': 25, 'reps': 15},
                         {'name': 'Press', 'weight': 95, 'reps': 5}], date='2026-12-21')
    log_workout(client, [{'name': 'Bench', 'weight': 190, 'reps': 4}], date='2026-12-23')
    prs = week(client, '2026-12-20')['prs']
    assert prs == [{'exercise': 'Bench', 'weight': 190.0, 'reps': 4, 'date': '2026-12-21'}]


def test_personal_records_are_sorted_and_capped(client):
    signup(client)
    names = [f'Lift {chr(ord("L") - i)}' for i in range(12)]
    log_workout(client, [{'name': n, 'weight': 100, 'reps': 5} for n in names], date='2026-12-01')
    log_workout(client, [{'name': n.lower(), 'weight': 110, 'reps': 5} for n in names], date='2026-12-21')
    prs = week(client, '2026-12-20')['prs']
    assert len(prs) == 10
    assert [p['exercise'] for p in prs] == sorted(names)[:10]


def test_no_false_record_when_weights_look_equal_in_kg(client):
    signup(client)
    log_workout(client, [{'name': 'Squat', 'weight': 220.46, 'reps': 5}], date='2026-12-10')
    set_unit(client, 'kg')
    log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 5}], date='2026-12-21')
    assert week(client, '2026-12-20')['prs'] == []
    log_workout(client, [{'name': 'Squat', 'weight': 100.01, 'reps': 5}], date='2026-12-22')
    assert week(client, '2026-12-20')['prs'][0]['weight'] == 100.01


def test_no_false_record_when_weights_look_equal_in_lb(client):
    signup(client)
    log_workout(client, [{'name': 'Squat', 'weight': 220.46, 'reps': 5}], date='2026-12-10')
    set_unit(client, 'kg')
    log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 5}], date='2026-12-21')
    set_unit(client, 'lb')
    assert Sets.query.order_by(Sets.set_id.desc()).first().weight > 220.46
    assert week(client, '2026-12-20')['prs'] == []


def test_personal_records_in_kg(client):
    signup(client)
    set_unit(client, 'kg')
    log_workout(client, [{'name': 'Bench', 'weight': 80, 'reps': 5}], date='2026-12-10')
    log_workout(client, [{'name': 'Bench', 'weight': 82.5, 'reps': 5}], date='2026-12-21')
    assert week(client, '2026-12-20')['prs'][0]['weight'] == 82.5


def test_change_password(client, make_client):
    signup(client, email='pw@example.com')
    other = make_client()
    assert other.post('/api/auth/login', json={'email': 'pw@example.com', 'password': 'password123'}).status_code == 200

    resp = client.put('/api/me/password', json={'current_password': 'password123', 'new_password': 'newpassword456'})
    assert resp.status_code == 200 and resp.get_json() == {'message': 'Password changed'}
    assert client.get('/api/me').status_code == 200
    assert other.get('/api/me').status_code == 401

    fresh = make_client()
    assert fresh.post('/api/auth/login', json={'email': 'pw@example.com', 'password': 'password123'}).status_code == 401
    assert fresh.post('/api/auth/login', json={'email': 'pw@example.com', 'password': 'newpassword456'}).status_code == 200


def test_change_password_errors(client):
    signup(client)
    wrong = client.put('/api/me/password', json={'current_password': 'nope-nope', 'new_password': 'newpassword456'})
    assert wrong.status_code == 403 and wrong.get_json()['error'] == 'Current password is wrong'
    short = client.put('/api/me/password', json={'current_password': 'password123', 'new_password': 'short'})
    assert short.status_code == 400 and 'at least 8' in short.get_json()['error']
    assert client.put('/api/me/password', json={'current_password': 'password123'}).status_code == 400
    assert client.get('/api/me').status_code == 200


def _row_counts(user_id):
    return {
        'users': Users.query.filter_by(user_id=user_id).count(),
        'workouts': Workouts.query.filter_by(user_id=user_id).count(),
        'exercises': Exercises.query.filter_by(user_id=user_id).count(),
        'presets': Presets.query.filter_by(user_id=user_id).count(),
        'weights': BodyWeight.query.filter_by(user_id=user_id).count(),
        'sets': Sets.query.join(Workouts, Workouts.workout_id == Sets.workout_id)
                          .filter(Workouts.user_id == user_id).count(),
    }


def test_delete_account_removes_everything(client, make_client):
    user_id = signup(client, email='gone@example.com', weight='180').get_json()['user_id']
    log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 8}])
    client.post('/api/presets', json={'name': 'Push', 'exercises': ['Bench']})
    keeper = make_client()
    keeper_id = signup(keeper, email='keeper@example.com', weight='150').get_json()['user_id']
    log_workout(keeper, [{'name': 'Bench', 'weight': 95, 'reps': 8}])

    wrong = client.delete('/api/me', json={'password': 'not-it'})
    assert wrong.status_code == 403
    assert _row_counts(user_id)['sets'] == 1

    resp = client.delete('/api/me', json={'password': 'password123'})
    assert resp.status_code == 200 and resp.get_json() == {'message': 'Account deleted'}
    assert _row_counts(user_id) == {k: 0 for k in _row_counts(user_id)}
    assert Sets.query.count() == 1
    assert client.get('/api/me').status_code == 401
    assert make_client().post('/api/auth/login', json={'email': 'gone@example.com', 'password': 'password123'}).status_code == 401
    assert _row_counts(keeper_id) == {'users': 1, 'workouts': 1, 'exercises': 1, 'presets': 0, 'weights': 1, 'sets': 1}
    assert signup(make_client(), email='gone@example.com').status_code == 201


def _csv(resp):
    return list(csv.reader(io.StringIO(resp.get_data(as_text=True))))


def test_workouts_csv(client):
    signup(client)
    log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 8}, {'name': 'Bench', 'weight': 137.5, 'reps': 6}],
                date='2026-08-11', title='Push, "heavy" day')
    log_workout(client, [{'name': '=HYPERLINK("x")', 'weight': 0, 'reps': 12}], date='2026-08-01', title='+cmd')
    resp = client.get('/api/export/workouts.csv')
    assert resp.status_code == 200
    assert resp.headers['Content-Type'] == 'text/csv; charset=utf-8'
    assert re.fullmatch(r'attachment; filename="repgod-workouts-\d{4}-\d{2}-\d{2}\.csv"', resp.headers['Content-Disposition'])
    assert resp.headers['Cache-Control'] == 'no-store'
    assert _csv(resp) == [
        ['date', 'workout', 'exercise', 'set', 'weight', 'reps', 'unit'],
        ['2026-08-01', "'+cmd", '\'=HYPERLINK("x")', '1', '0', '12', 'lb'],
        ['2026-08-11', 'Push, "heavy" day', 'Bench', '1', '135', '8', 'lb'],
        ['2026-08-11', 'Push, "heavy" day', 'Bench', '2', '137.5', '6', 'lb'],
    ]
    assert '"Push, ""heavy"" day"' in resp.get_data(as_text=True)


def test_csv_uses_the_users_unit(client):
    signup(client, weight='200', date='2026-08-10')
    set_unit(client, 'kg')
    log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 5}])
    rows = _csv(client.get('/api/export/workouts.csv'))
    assert rows[1][4:] == ['100', '5', 'kg']
    body = client.get('/api/export/bodyweight.csv')
    assert re.fullmatch(r'attachment; filename="repgod-bodyweight-\d{4}-\d{2}-\d{2}\.csv"', body.headers['Content-Disposition'])
    assert _csv(body) == [['date', 'weight', 'unit'], ['2026-08-10', '90.72', 'kg']]


def test_bodyweight_csv_oldest_first(client):
    signup(client)
    client.post('/api/weight', json={'weight': 181, 'date': '2026-08-12'})
    client.post('/api/weight', json={'weight': 182.25, 'date': '2026-08-01'})
    assert _csv(client.get('/api/export/bodyweight.csv'))[1:] == [['2026-08-01', '182.25', 'lb'], ['2026-08-12', '181', 'lb']]


@pytest.mark.parametrize('path,name', [('/api/export/workouts.csv', 'workouts'),
                                       ('/api/export/bodyweight.csv', 'bodyweight')])
def test_csv_filename_uses_the_phones_date(client, path, name):
    signup(client)
    resp = client.get(f'{path}?today=2031-01-02')
    assert resp.headers['Content-Disposition'] == f'attachment; filename="repgod-{name}-2031-01-02.csv"'
    for bad in ('2031-13-40', '01/02/2031', '2031-01-02"; x=y', ''):
        header = client.get(path, query_string={'today': bad}).headers['Content-Disposition']
        assert re.fullmatch(rf'attachment; filename="repgod-{name}-\d{{4}}-\d{{2}}-\d{{2}}\.csv"', header)
        assert '2031-01-02' not in header


def test_csv_requires_login(client):
    for path in ('/api/export/workouts.csv', '/api/export/bodyweight.csv'):
        resp = client.get(path)
        assert resp.status_code == 401
        assert resp.get_json() == {'error': 'Authentication required'}


def test_csv_only_has_your_own_data(client, make_client):
    signup(client, email='a@example.com')
    log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 8}])
    other = make_client()
    signup(other, email='b@example.com')
    assert _csv(other.get('/api/export/workouts.csv')) == [['date', 'workout', 'exercise', 'set', 'weight', 'reps', 'unit']]


def test_account_page_route(client):
    exists = os.path.exists(os.path.join(os.path.dirname(__file__), '..', 'public', 'account.html'))
    resp = client.get('/account')
    if exists:
        assert resp.status_code == 200 and 'text/html' in resp.content_type
    else:
        assert resp.status_code == 404
