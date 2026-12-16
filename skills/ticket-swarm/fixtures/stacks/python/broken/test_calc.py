from calc import add


def test_covered_adds() -> None:
    assert add(2, 3) == 5


def test_fails_adds_wrongly() -> None:
    assert add(2, 2) == 5
