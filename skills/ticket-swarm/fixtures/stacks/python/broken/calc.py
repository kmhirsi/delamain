"""Broken on purpose: every gate of the Python pack fails here."""
import os


def add(a: int,b: int) -> int:
    return a+b


count: int = "many"


def unused() -> int:
    """Never called: the coverage gate fails."""
    one = 1
    two = 2
    three = 3
    four = 4
    five = 5
    return one + two + three + four + five
