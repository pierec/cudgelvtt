"""Line geometry the steps check the render list against ([UI-17], [UI-16d], [UI-54]).

The centripetal Catmull-Rom curve is computed here with the Barry-Goldman pyramid, independently of the
client's Bézier form, so a step can tell whether a drawn path lies on the curve the spec names.
"""

import math

Point = tuple[float, float]

SAMPLES_PER_SPAN = 400


def distance(a: Point, b: Point) -> float:
    return math.hypot(b[0] - a[0], b[1] - a[1])


def mirrored(through: Point, point: Point) -> Point:
    return (2 * through[0] - point[0], 2 * through[1] - point[1])


def _mix(a: Point, b: Point, ta: float, tb: float, t: float) -> Point:
    if tb - ta < 1e-12:
        return a
    u = (t - ta) / (tb - ta)
    return (a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u)


def span_points(p0: Point, p1: Point, p2: Point, p3: Point, samples: int = SAMPLES_PER_SPAN) -> list[Point]:
    """Points of the centripetal (alpha 0.5) Catmull-Rom span from `p1` to `p2`, both included."""
    t0 = 0.0
    t1 = t0 + math.sqrt(distance(p0, p1))
    t2 = t1 + math.sqrt(distance(p1, p2))
    t3 = t2 + math.sqrt(distance(p2, p3))
    if t2 - t1 < 1e-12:
        return [p1, p2]

    points: list[Point] = []
    for step in range(samples + 1):
        t = t1 + (t2 - t1) * step / samples
        a1 = _mix(p0, p1, t0, t1, t)
        a2 = _mix(p1, p2, t1, t2, t)
        a3 = _mix(p2, p3, t2, t3, t)
        b1 = _mix(a1, a2, t0, t2, t)
        b2 = _mix(a2, a3, t1, t3, t)
        points.append(_mix(b1, b2, t1, t2, t))
    return points


def spline(knots: list[Point]) -> list[Point]:
    """The curve through `knots` as a dense polyline, each end's missing neighbour mirrored through that end."""
    curve: list[Point] = []
    for index in range(len(knots) - 1):
        start, end = knots[index], knots[index + 1]
        before = knots[index - 1] if index > 0 else mirrored(start, end)
        after = knots[index + 2] if index + 2 < len(knots) else mirrored(end, start)
        piece = span_points(before, start, end, after)
        curve.extend(piece if not curve else piece[1:])
    return curve


def distance_to_segment(point: Point, a: Point, b: Point) -> float:
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = dx * dx + dy * dy
    if length < 1e-18:
        return distance(point, a)
    u = max(0.0, min(1.0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length))
    return distance(point, (a[0] + u * dx, a[1] + u * dy))


def distance_to_path(point: Point, path: list[Point]) -> float:
    if len(path) == 1:
        return distance(point, path[0])
    return min(distance_to_segment(point, path[i], path[i + 1]) for i in range(len(path) - 1))


def length(path: list[Point]) -> float:
    return sum(distance(path[i], path[i + 1]) for i in range(len(path) - 1))


def point_along(path: list[Point], at: float) -> Point:
    walked = 0.0
    for i in range(len(path) - 1):
        step = distance(path[i], path[i + 1])
        if walked + step >= at and step > 0:
            u = (at - walked) / step
            return (path[i][0] + (path[i + 1][0] - path[i][0]) * u, path[i][1] + (path[i + 1][1] - path[i][1]) * u)
        walked += step
    return path[-1]


def split_at(path: list[Point], knots: list[Point]) -> list[list[Point]]:
    """The drawn path cut at the vertex nearest each knot, in order: one piece per span."""
    pieces: list[list[Point]] = []
    start = 0
    for knot in knots:
        cut = min(range(start, len(path)), key=lambda i: distance(path[i], knot))
        pieces.append(path[start : cut + 1])
        start = cut
    pieces.append(path[start:])
    return pieces


def span_middles(path: list[Point], bends: list[Point]) -> list[Point]:
    """The middle, by length, of the drawn part of each span between consecutive knots ([UI-54])."""
    return [point_along(piece, length(piece) / 2) if len(piece) > 1 else piece[0] for piece in split_at(path, bends)]


def _projection(point: Point, a: Point, b: Point) -> tuple[float, Point]:
    """Where along `a`–`b`, as a fraction, the point nearest `point` lies, and that point."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    span = dx * dx + dy * dy
    u = 0.0 if span < 1e-18 else max(0.0, min(1.0, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / span))
    return u, (a[0] + u * dx, a[1] + u * dy)


def side_of_path(point: Point, path: list[Point]) -> tuple[float, int]:
    """The distance from `point` to `path` and the side it lies on: 1 left of the path's direction, -1 right, 0 on it."""
    best: tuple[float, int] = (math.inf, 0)
    for i in range(len(path) - 1):
        a, b = path[i], path[i + 1]
        _, nearest = _projection(point, a, b)
        gap = distance(point, nearest)
        if gap < best[0]:
            cross = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])
            best = (gap, 0 if abs(cross) < 1e-12 else (1 if cross > 0 else -1))
    return best


def crossing(a: Point, b: Point, path: list[Point]) -> tuple[float, float] | None:
    """Where segment `a`–`b` crosses `path`: the arc length along the path, and the angle in degrees between the
    segment and the path there; None when they do not cross."""
    walked = 0.0
    for i in range(len(path) - 1):
        p, q = path[i], path[i + 1]
        rx_, ry_ = q[0] - p[0], q[1] - p[1]
        sx, sy = b[0] - a[0], b[1] - a[1]
        denominator = rx_ * sy - ry_ * sx
        step = distance(p, q)
        if abs(denominator) > 1e-12:
            t = ((a[0] - p[0]) * sy - (a[1] - p[1]) * sx) / denominator
            u = ((a[0] - p[0]) * ry_ - (a[1] - p[1]) * rx_) / denominator
            if -1e-9 <= t <= 1 + 1e-9 and -1e-9 <= u <= 1 + 1e-9:
                cosine = abs(rx_ * sx + ry_ * sy) / (math.hypot(rx_, ry_) * math.hypot(sx, sy))
                return walked + t * step, math.degrees(math.acos(min(1.0, cosine)))
        walked += step
    return None
