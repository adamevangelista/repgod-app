import pytest

from app import BodyWeight, Sets
from tests.conftest import exercise_ids, log_workout, signup


def set_unit(client, unit):
    assert client.put('/api/me/settings', json={'unit': unit}).status_code == 200


def test_post_workout_in_lb_while_setting_is_kg(client):
    signup(client)
    set_unit(client, 'kg')
    resp = client.post('/api/workouts', json={
        'title': 'Legs', 'date': '2026-12-21', 'unit': 'lb',
        'sets': [{'name': 'Squat', 'weight': 200, 'reps': 5}]})
    assert resp.status_code == 201
    body = resp.get_json()
    assert body['unit'] == 'lb'
    assert body['exercises'][0]['sets'][0]['weight'] == 200.0
    assert Sets.query.one().weight == 200.0
    shown = client.get(f"/api/workouts/{body['id']}").get_json()
    assert shown['unit'] == 'kg'
    assert shown['exercises'][0]['sets'][0]['weight'] == 90.72


def test_put_in_lb_keeps_exact_pounds_while_setting_is_kg(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Row', 'weight': 145, 'reps': 8},
                                 {'name': 'Curl', 'weight': 33.07, 'reps': 10}], date='2026-12-21').get_json()
    set_unit(client, 'kg')
    resp = client.put(f"/api/workouts/{saved['id']}", json={
        'title': 'Pull', 'date': '2026-12-21', 'unit': 'lb',
        'sets': [{'name': 'Row', 'weight': 145, 'reps': 9}, {'name': 'Curl', 'weight': 33.07, 'reps': 10}]})
    assert resp.status_code == 200
    assert resp.get_json()['unit'] == 'lb'
    stored = {s.reps: s.weight for s in Sets.query.all()}
    assert stored == {9: 145.0, 10: 33.07}


def test_put_in_request_unit_keeps_unchanged_pounds(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Bench', 'weight': 135, 'reps': 5}]).get_json()
    resp = client.put(f"/api/workouts/{saved['id']}", json={
        'title': 'x', 'date': '2026-08-11', 'unit': 'kg',
        'sets': [{'name': 'Bench', 'weight': 61.23, 'reps': 5}]})
    assert resp.status_code == 200
    assert Sets.query.one().weight == 135.0


def test_manual_set_and_body_weight_use_the_request_unit(client):
    signup(client)
    log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 5}])
    ex_id = exercise_ids(client)['Squat']
    resp = client.post(f'/api/exercises/{ex_id}/sets', json={'date': '2026-08-12', 'weight': 100, 'reps': 5, 'unit': 'kg'})
    assert resp.status_code == 201
    assert max(s.weight for s in Sets.query.all()) == pytest.approx(100 / 0.45359237)

    set_unit(client, 'kg')
    resp = client.post('/api/weight', json={'weight': 180, 'date': '2026-08-12', 'unit': 'lb'})
    assert resp.status_code == 201
    assert resp.get_json() == {'date': '2026-08-12', 'weight': 180.0, 'unit': 'lb'}
    assert BodyWeight.query.one().weight == 180.0


def test_reads_can_ask_for_a_unit(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Squat', 'weight': 225, 'reps': 8}], date='2026-08-11').get_json()
    client.post('/api/weight', json={'weight': 200, 'date': '2026-08-11'})
    ex_id = exercise_ids(client)['Squat']

    one = client.get(f"/api/workouts/{saved['id']}?unit=kg").get_json()
    assert one['unit'] == 'kg' and one['exercises'][0]['sets'][0]['weight'] == 102.06
    day = client.get('/api/workouts?date=2026-08-11&unit=kg').get_json()
    assert day[0]['unit'] == 'kg' and day[0]['exercises'][0]['sets'][0]['weight'] == 102.06
    assert client.get(f'/api/exercises/{ex_id}/history?unit=kg').get_json()[0]['weight'] == 102.06
    assert client.get('/api/weight?unit=kg').get_json()[0]['weight'] == 90.72

    set_unit(client, 'kg')
    back = client.get(f"/api/workouts/{saved['id']}?unit=lb").get_json()
    assert back['unit'] == 'lb' and back['exercises'][0]['sets'][0]['weight'] == 225.0
    assert client.get('/api/weight?unit=lb').get_json()[0]['weight'] == 200.0


def test_last_performance_suggestion_follows_the_requested_unit(client):
    signup(client)
    client.post('/api/workouts', json={'title': 'x', 'date': '2026-08-11', 'unit': 'kg',
                                       'sets': [{'name': 'Squat', 'weight': 100, 'reps': 8}]})
    kg = client.get('/api/exercises/last?name=squat&unit=kg').get_json()
    assert kg['unit'] == 'kg'
    assert kg['sets'] == [{'weight': 100.0, 'reps': 8}]
    assert kg['suggestion'] == 102.5
    lb = client.get('/api/exercises/last?name=squat').get_json()
    assert lb['unit'] == 'lb'
    assert lb['suggestion'] == 225.46


def test_unit_is_reported_in_users_setting_by_default(client):
    signup(client)
    saved = log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 5}]).get_json()
    assert saved['unit'] == 'lb'
    assert client.get(f"/api/workouts/{saved['id']}").get_json()['unit'] == 'lb'
    assert client.get('/api/workouts?date=2026-08-11').get_json()[0]['unit'] == 'lb'
    assert client.get('/api/exercises/last?name=Squat').get_json()['unit'] == 'lb'
    set_unit(client, 'kg')
    assert client.get(f"/api/workouts/{saved['id']}").get_json()['unit'] == 'kg'


@pytest.mark.parametrize('bad', ['stone', 'KG', '', 5])
def test_invalid_body_units_are_rejected(client, bad):
    signup(client)
    saved = log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 5}]).get_json()
    ex_id = exercise_ids(client)['Squat']
    sets = [{'name': 'Squat', 'weight': 100, 'reps': 5}]
    calls = [
        client.post('/api/workouts', json={'title': 'x', 'date': '2026-08-12', 'sets': sets, 'unit': bad}),
        client.put(f"/api/workouts/{saved['id']}", json={'title': 'x', 'date': '2026-08-11', 'sets': sets, 'unit': bad}),
        client.post(f'/api/exercises/{ex_id}/sets', json={'date': '2026-08-12', 'weight': 1, 'reps': 1, 'unit': bad}),
        client.post('/api/weight', json={'weight': 180, 'unit': bad}),
    ]
    for resp in calls:
        assert resp.status_code == 400
        assert resp.get_json()['error'] == 'Unit must be lb or kg'
    assert Sets.query.count() == 1
    assert BodyWeight.query.count() == 0


@pytest.mark.parametrize('bad', ['stone', 'KG', ''])
def test_invalid_query_units_are_rejected(client, bad):
    signup(client)
    saved = log_workout(client, [{'name': 'Squat', 'weight': 100, 'reps': 5}]).get_json()
    ex_id = exercise_ids(client)['Squat']
    for url in (f"/api/workouts/{saved['id']}?unit={bad}",
                f'/api/workouts?date=2026-08-11&unit={bad}',
                f'/api/exercises/last?name=Squat&unit={bad}',
                f'/api/exercises/{ex_id}/history?unit={bad}',
                f'/api/weight?unit={bad}'):
        resp = client.get(url)
        assert resp.status_code == 400, url
        assert resp.get_json()['error'] == 'Unit must be lb or kg'


def test_null_unit_falls_back_to_the_setting(client):
    signup(client)
    set_unit(client, 'kg')
    resp = client.post('/api/workouts', json={'title': 'x', 'date': '2026-08-11', 'unit': None,
                                              'sets': [{'name': 'Squat', 'weight': 100, 'reps': 5}]})
    assert resp.status_code == 201
    assert resp.get_json()['unit'] == 'kg'
    assert Sets.query.one().weight == pytest.approx(100 / 0.45359237)


def test_request_unit_does_not_leak_into_the_next_request(client):
    signup(client)
    set_unit(client, 'kg')
    client.post('/api/workouts', json={'title': 'x', 'date': '2026-08-11', 'unit': 'lb',
                                       'sets': [{'name': 'Squat', 'weight': 220.46, 'reps': 5}]})
    assert client.get('/api/workouts?date=2026-08-11').get_json()[0]['unit'] == 'kg'
    assert client.get('/api/me').get_json()['unit'] == 'kg'
