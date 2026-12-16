#!/usr/bin/env python3
"""
electric_field_2d.py -- electric field of point charges in 2D space.

For point charges q_i at positions r_i, the field at observation point r is

    E(r) = k * SUM_i  q_i * (r - r_i) / |r - r_i|^3 ,   k = 8.9875517923e9 N m^2/C^2

The script reports the vector components (Ex, Ey), the magnitude |E| and the
direction (angle from +x and compass name). It can also draw a text-based
arrow map, or a real plot if numpy + matplotlib are installed.

Usage examples
--------------
  # Compute the field of a dipole at two observation points
  python3 electric_field_2d.py --charge 1e-9,-1,0,+Q --charge -1e-9,1,0,-Q --point 0,0 --point 0,2

  # Text arrow map with automatic bounds
  python3 electric_field_2d.py --charge 1e-9,0,0 --charge 1e-9,2,0 --ascii

  # Save a publication-style plot
  python3 electric_field_2d.py --charge 1e-9,-1,0 --charge -1e-9,1,0 --plot --save field.png

  # No arguments: interactive prompts (falls back to a demo if non-interactive)
  python3 electric_field_2d.py
"""

from __future__ import annotations

import argparse
import math
import sys
from dataclasses import dataclass
from typing import Iterable, Sequence

K = 8.987_551_792_3e9  # Coulomb constant, N*m^2/C^2

COMPASS_16 = (
    "E", "ENE", "NE", "NNE", "N", "NNW", "NW", "WNW",
    "W", "WSW", "SW", "SSW", "S", "SSE", "SE", "ESE",
)
ARROWS_8 = "→↗↑↖←↙↓↘"  # indexed counter-clockwise from East


# --------------------------------------------------------------------------- #
# Core physics
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class Charge:
    """A point charge: magnitude q [C] at (x, y) [m]."""
    q: float
    x: float
    y: float
    name: str = ""

    @property
    def sign(self) -> str:
        return "+" if self.q >= 0 else "-"

    def __str__(self) -> str:
        label = f"{self.name} " if self.name else ""
        return f"{label}q={self.q:+.3e} C at ({self.x:g}, {self.y:g}) m"


@dataclass(frozen=True)
class FieldVector:
    """Electric field vector [N/C] with magnitude and direction helpers."""
    Ex: float
    Ey: float

    @property
    def magnitude(self) -> float:
        return math.hypot(self.Ex, self.Ey)

    @property
    def angle_deg(self) -> float:
        """Direction in degrees counter-clockwise from the +x axis, in [0, 360)."""
        return math.degrees(math.atan2(self.Ey, self.Ex)) % 360.0

    @property
    def compass(self) -> str:
        if self.magnitude == 0.0:
            return "undefined (zero field)"
        index = round(self.angle_deg / 22.5) % 16
        return COMPASS_16[index]

    @property
    def is_zero(self) -> bool:
        return self.Ex == 0.0 and self.Ey == 0.0


def electric_field(x: float, y: float, charges: Iterable[Charge], k: float = K) -> FieldVector:
    """Return the total electric field at (x, y) produced by all charges.

    The field of a charge is undefined at its exact position; such a charge is
    simply skipped so that grid/plot calculations stay finite.
    """
    Ex = Ey = 0.0
    for charge in charges:
        dx, dy = x - charge.x, y - charge.y
        r2 = dx * dx + dy * dy
        if r2 == 0.0:
            continue
        r3 = r2 * math.sqrt(r2)
        scale = k * charge.q / r3
        Ex += scale * dx
        Ey += scale * dy
    return FieldVector(Ex, Ey)


def potential(x: float, y: float, charges: Iterable[Charge], k: float = K) -> float:
    """Electric potential [V] at (x, y); handy as a cross-check."""
    v = 0.0
    for charge in charges:
        r = math.hypot(x - charge.x, y - charge.y)
        if r:
            v += k * charge.q / r
    return v


# --------------------------------------------------------------------------- #
# Bounds / grids
# --------------------------------------------------------------------------- #
def auto_bounds(charges: Sequence[Charge], pad: float = 0.6) -> tuple[float, float, float, float]:
    """Return (xmin, xmax, ymin, ymax) enclosing all charges with padding."""
    xs = [c.x for c in charges]
    ys = [c.y for c in charges]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    span = max(max(xs) - min(xs), max(ys) - min(ys), 1.0)
    half = span * (0.5 + pad)
    return cx - half, cx + half, cy - half, cy + half


def linspace(lo: float, hi: float, n: int) -> list[float]:
    if n < 2:
        return [lo]
    step = (hi - lo) / (n - 1)
    return [lo + i * step for i in range(n)]


# --------------------------------------------------------------------------- #
# Output modes
# --------------------------------------------------------------------------- #
def print_points(charges: Sequence[Charge], points: Sequence[tuple[float, float]]) -> None:
    print("Charges:")
    for charge in charges:
        print(f"  {charge}")
    print("\nElectric field at observation points:")
    header = f"{'point (m)':>18} | {'Ex (N/C)':>13} | {'Ey (N/C)':>13} | {'|E| (N/C)':>13} | {'angle':>7} | direction"
    print(header)
    print("-" * len(header))
    for x, y in points:
        field = electric_field(x, y, charges)
        angle = "  n/a " if field.is_zero else f"{field.angle_deg:6.1f}°"
        print(
            f"({x:8.3g},{y:8.3g}) | {field.Ex:13.5e} | {field.Ey:13.5e} | "
            f"{field.magnitude:13.5e} | {angle} | {field.compass}"
        )


def print_ascii_map(
    charges: Sequence[Charge],
    bounds: tuple[float, float, float, float],
    nx: int = 61,
    ny: int = 31,
) -> None:
    """Draw a text arrow map; arrow direction = field direction, blanks = weak field."""
    xmin, xmax, ymin, ymax = bounds
    xs = linspace(xmin, xmax, nx)
    ys = linspace(ymin, ymax, ny)

    grid = []
    for y in reversed(ys):  # print the highest y row first
        row = []
        for x in xs:
            field = electric_field(x, y, charges)
            row.append((field.angle_deg, field.magnitude))
        grid.append(row)

    peak = max((m for _, m in row for row in grid), default=0.0)
    threshold = peak * 1e-4

    # Snap each charge to the nearest grid cell so its marker is always visible.
    markers: dict[tuple[int, int], str] = {}
    for charge in charges:
        col = min(range(nx), key=lambda i: abs(xs[i] - charge.x))
        row = min(range(ny), key=lambda i: abs(ys[i] - charge.y))
        markers[(ny - 1 - row, col)] = charge.sign

    print(f"Arrow map: x=[{xmin:g}, {xmax:g}] m, y=[{ymin:g}, {ymax:g}] m")
    print(f"Arrow = field direction; blank = |E| < {peak * 1e-4:.3g} N/C; + / - = charge locations\n")
    for row_index, row in enumerate(grid):
        line = []
        for col_index, (angle, magnitude) in enumerate(row):
            marker = markers.get((row_index, col_index))
            if marker:
                line.append(marker)
            elif magnitude < threshold:
                line.append(" ")
            else:
                line.append(ARROWS_8[round(angle / 45.0) % 8])
        print("".join(line))
    print("\n           + = positive charge,  - = negative charge")


def plot_field(
    charges: Sequence[Charge],
    bounds: tuple[float, float, float, float],
    save_path: str | None = None,
) -> None:
    """Plot field lines coloured by log10|E| (requires numpy and matplotlib)."""
    try:
        import numpy as np
        import matplotlib.pyplot as plt
    except ImportError:
        print("Plotting needs numpy and matplotlib. Install with:\n  pip install numpy matplotlib")
        return

    xmin, xmax, ymin, ymax = bounds
    xs = np.linspace(xmin, xmax, 300)
    ys = np.linspace(ymin, ymax, 300)
    X, Y = np.meshgrid(xs, ys)
    Ex = np.zeros_like(X)
    Ey = np.zeros_like(Y)

    softening = 0.002 * max(xmax - xmin, ymax - ymin, 1.0)
    for charge in charges:
        dx, dy = X - charge.x, Y - charge.y
        r2 = np.maximum(dx * dx + dy * dy, softening**2)
        scale = K * charge.q / (r2 * np.sqrt(r2))
        Ex += scale * dx
        Ey += scale * dy

    log_mag = np.log10(np.hypot(Ex, Ey) + 1e-30)

    fig, ax = plt.subplots(figsize=(8, 8))
    stream = ax.streamplot(X, Y, Ex, Ey, color=log_mag, cmap="viridis", linewidth=1.0)
    fig.colorbar(stream.lines, ax=ax, label="log10 |E|  (N/C)")

    max_q = max((abs(c.q) for c in charges), default=1.0) or 1.0
    for charge in charges:
        color = "crimson" if charge.q >= 0 else "dodgerblue"
        size = 90 + 160 * abs(charge.q) / max_q
        ax.scatter([charge.x], [charge.y], s=size, c=color, edgecolors="black", zorder=5)
        ax.annotate(f"  {charge.name or f'q={charge.q:+.1e} C'}", (charge.x, charge.y), fontsize=9)

    ax.set(
        xlabel="x (m)",
        ylabel="y (m)",
        title="Electric field of point charges in 2D",
        xlim=(xmin, xmax),
        ylim=(ymin, ymax),
    )
    ax.set_aspect("equal", adjustable="box")
    ax.grid(alpha=0.2)
    fig.tight_layout()

    if save_path:
        fig.savefig(save_path, dpi=200)
        print(f"Saved plot to {save_path}")
    else:
        plt.show()


# --------------------------------------------------------------------------- #
# Input helpers
# --------------------------------------------------------------------------- #
def parse_charge(text: str) -> Charge:
    parts = [p.strip() for p in text.split(",")]
    if len(parts) not in (3, 4):
        raise argparse.ArgumentTypeError("use q,x,y[,name] e.g. 1e-9,-1,0,+Q")
    try:
        q, x, y = map(float, parts[:3])
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"invalid number in {text!r}") from exc
    return Charge(q, x, y, parts[3] if len(parts) == 4 else "")


def parse_point(text: str) -> tuple[float, float]:
    parts = [p.strip() for p in text.split(",")]
    if len(parts) != 2:
        raise argparse.ArgumentTypeError("use x,y e.g. 0,2")
    try:
        return float(parts[0]), float(parts[1])
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"invalid number in {text!r}") from exc


def interactive_input() -> tuple[list[Charge], list[tuple[float, float]]]:
    print("Interactive mode")
    print("---------------")
    print("Enter each charge as  q,x,y[,name]   (q in coulombs, x/y in meters).")
    print("Press Enter on an empty line when done.\n")
    charges: list[Charge] = []
    while True:
        text = input("  charge> ").strip()
        if not text:
            break
        try:
            charges.append(parse_charge(text))
        except argparse.ArgumentTypeError as exc:
            print(f"  Invalid: {exc}")
    if not charges:
        print("No charges entered; using a demo dipole (+Q at -1 m, -Q at +1 m).")
        charges = [Charge(1e-9, -1, 0, "+Q"), Charge(-1e-9, 1, 0, "-Q")]

    print("\nEnter observation points as  x,y  (empty line to finish).\n")
    points: list[tuple[float, float]] = []
    while True:
        text = input("  point> ").strip()
        if not text:
            break
        try:
            points.append(parse_point(text))
        except argparse.ArgumentTypeError as exc:
            print(f"  Invalid: {exc}")
    return charges, points


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Calculate the electric field (magnitude and direction) of point charges in 2D.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__.split("Usage examples")[-1],
    )
    parser.add_argument("--charge", action="append", type=parse_charge, default=[], metavar="q,x,y[,name]",
                        help="a point charge; repeat for multiple charges")
    parser.add_argument("--point", action="append", type=parse_point, default=[], metavar="x,y",
                        help="observation point; repeat for multiple points")
    parser.add_argument("--ascii", action="store_true", help="print an arrow map of the field")
    parser.add_argument("--plot", action="store_true", help="plot field lines (needs numpy + matplotlib)")
    parser.add_argument("--save", metavar="FILE", help="with --plot, save the figure instead of showing it")
    parser.add_argument("--bounds", type=parse_point, nargs=2, metavar=("X,Y", "X,Y"),
                        help="lower-left and upper-right corners of the map/plot (default: auto)")
    parser.add_argument("--nx", type=int, default=61, help="columns of the ASCII map (default: 61)")
    parser.add_argument("--ny", type=int, default=31, help="rows of the ASCII map (default: 31)")
    args = parser.parse_args(argv)

    charges = list(args.charge)
    points = list(args.point)
    if not charges:
        if sys.stdin.isatty():
            charges, points = interactive_input()
        else:
            charges = [Charge(1e-9, -1, 0, "+Q"), Charge(-1e-9, 1, 0, "-Q")]
            points = [(0, 0), (0, 1), (2, 0)]
            print("No charges given and no terminal: running the built-in dipole demo.\n")

    if points:
        print_points(charges, points)

    needs_bounds = args.ascii or args.plot
    bounds = None
    if needs_bounds:
        if args.bounds:
            (xmin, ymin), (xmax, ymax) = args.bounds
            bounds = (xmin, xmax, ymin, ymax)
        else:
            bounds = auto_bounds(charges)
        print()

    if args.ascii:
        print_ascii_map(charges, bounds, args.nx, args.ny)
    if args.plot:
        print()
        plot_field(charges, bounds, args.save)
    if not (points or args.ascii or args.plot):
        print("\nNothing to output: add --point, --ascii or --plot (or run with no arguments).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
