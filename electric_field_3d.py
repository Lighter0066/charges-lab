#!/usr/bin/env python3
"""
electric_field_3d.py -- electric field of point charges in full 3D space.

For point charges q_i at positions r_i, the field at observation point r is

    E(r) = k * SUM_i  q_i * (r - r_i) / |r - r_i|^3 ,   k = 8.9875517923e9 N m^2/C^2

Every charge and observation point has an x, y AND z coordinate. The script
reports the vector components (Ex, Ey, Ez), the magnitude |E| and can print a
text arrow map of an xy slice, or draw a 3D quiver plot if numpy + matplotlib
are installed.

Usage examples
--------------
  # Field of a z-oriented dipole at two observation points
  python3 electric_field_3d.py --charge 1e-9,0,0,-1,+Q --charge -1e-9,0,0,1,-Q \
      --point 0,0,0 --point 0,0,2

  # Arrow map of the xy plane at z = 0
  python3 electric_field_3d.py --charge 1e-9,0,0,0 --charge 1e-9,2,0,0 --ascii

  # Save a 3D quiver plot
  python3 electric_field_3d.py --charge 1e-9,-1,0,0 --charge -1e-9,1,0,0 \
      --plot --save field_3d.png

  # No arguments: interactive prompts (falls back to a demo if non-interactive)
  python3 electric_field_3d.py
"""

from __future__ import annotations

import argparse
import math
import sys
from dataclasses import dataclass
from typing import Iterable, Sequence

K = 8.987_551_792_3e9  # Coulomb constant, N*m^2/C^2

ARROWS_8 = "→↗↑↖←↙↓↘"  # indexed counter-clockwise from East (xy slice)


# --------------------------------------------------------------------------- #
# Core physics
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class Charge:
    """A point charge: magnitude q [C] at (x, y, z) [m]."""
    q: float
    x: float
    y: float
    z: float = 0.0
    name: str = ""

    @property
    def sign(self) -> str:
        return "+" if self.q >= 0 else "-"

    def __str__(self) -> str:
        label = f"{self.name} " if self.name else ""
        return f"{label}q={self.q:+.3e} C at ({self.x:g}, {self.y:g}, {self.z:g}) m"


@dataclass(frozen=True)
class FieldVector:
    """Electric field vector [N/C] with magnitude helper."""
    Ex: float
    Ey: float
    Ez: float

    @property
    def magnitude(self) -> float:
        return math.sqrt(self.Ex * self.Ex + self.Ey * self.Ey + self.Ez * self.Ez)

    @property
    def is_zero(self) -> bool:
        return self.Ex == 0.0 and self.Ey == 0.0 and self.Ez == 0.0

    @property
    def theta_deg(self) -> float:
        """Polar angle from +z axis, in [0, 180]."""
        if self.magnitude == 0.0:
            return float("nan")
        return math.degrees(math.acos(max(-1.0, min(1.0, self.Ez / self.magnitude))))

    @property
    def phi_deg(self) -> float:
        """Azimuthal angle of the xy projection from +x, in [0, 360)."""
        return math.degrees(math.atan2(self.Ey, self.Ex)) % 360.0


def electric_field(
    x: float, y: float, z: float, charges: Iterable[Charge], k: float = K
) -> FieldVector:
    """Return the total electric field at (x, y, z) produced by all charges."""
    Ex = Ey = Ez = 0.0
    for charge in charges:
        dx, dy, dz = x - charge.x, y - charge.y, z - charge.z
        r2 = dx * dx + dy * dy + dz * dz
        if r2 == 0.0:
            continue  # field undefined at the charge itself
        r3 = r2 * math.sqrt(r2)
        scale = k * charge.q / r3
        Ex += scale * dx
        Ey += scale * dy
        Ez += scale * dz
    return FieldVector(Ex, Ey, Ez)


def potential(x: float, y: float, z: float, charges: Iterable[Charge], k: float = K) -> float:
    """Electric potential [V] at (x, y, z); handy as a cross-check."""
    v = 0.0
    for charge in charges:
        r = math.sqrt((x - charge.x) ** 2 + (y - charge.y) ** 2 + (z - charge.z) ** 2)
        if r:
            v += k * charge.q / r
    return v


# --------------------------------------------------------------------------- #
# Bounds / grids
# --------------------------------------------------------------------------- #
def auto_bounds(
    charges: Sequence[Charge], pad: float = 0.6
) -> tuple[float, float, float, float, float, float]:
    """Return (xmin, xmax, ymin, ymax, zmin, zmax) enclosing all charges."""
    xs, ys, zs = [c.x for c in charges], [c.y for c in charges], [c.z for c in charges]
    centers = [(min(v) + max(v)) / 2 for v in (xs, ys, zs)]
    span = max(max(v) - min(v) for v in (xs, ys, zs)) or 1.0
    half = span * (0.5 + pad)
    return (
        centers[0] - half, centers[0] + half,
        centers[1] - half, centers[1] + half,
        centers[2] - half, centers[2] + half,
    )


def linspace(lo: float, hi: float, n: int) -> list[float]:
    if n < 2:
        return [lo]
    step = (hi - lo) / (n - 1)
    return [lo + i * step for i in range(n)]


# --------------------------------------------------------------------------- #
# Output modes
# --------------------------------------------------------------------------- #
def print_points(
    charges: Sequence[Charge], points: Sequence[tuple[float, float, float]]
) -> None:
    print("Charges:")
    for charge in charges:
        print(f"  {charge}")
    print("\nElectric field at observation points:")
    header = (
        f"{'point (m)':>22} | {'Ex (N/C)':>12} | {'Ey (N/C)':>12} | {'Ez (N/C)':>12} | "
        f"{'|E| (N/C)':>12} | {'theta':>6} | {'phi':>6}"
    )
    print(header)
    print("-" * len(header))
    for x, y, z in points:
        f = electric_field(x, y, z, charges)
        theta = "   n/a" if math.isnan(f.theta_deg) else f"{f.theta_deg:6.1f}"
        print(
            f"({x:7.3g},{y:7.3g},{z:7.3g}) | {f.Ex:12.5e} | {f.Ey:12.5e} | "
            f"{f.Ez:12.5e} | {f.magnitude:12.5e} | {theta} | {f.phi_deg:6.1f}"
        )


def print_ascii_map(
    charges: Sequence[Charge],
    bounds: tuple[float, float, float, float, float, float],
    z_plane: float,
    nx: int = 61,
    ny: int = 31,
) -> None:
    """Draw a text arrow map of the xy slice at z = z_plane."""
    xmin, xmax, ymin, ymax, _, _ = bounds
    xs = linspace(xmin, xmax, nx)
    ys = linspace(ymin, ymax, ny)

    grid = []
    for y in reversed(ys):  # highest y printed first
        row = []
        for x in xs:
            f = electric_field(x, y, z_plane, charges)
            angle = math.degrees(math.atan2(f.Ey, f.Ex)) % 360.0
            row.append((angle, f.magnitude))
        grid.append(row)

    peak = max((m for _, m in row for row in grid), default=0.0)
    threshold = peak * 1e-4

    markers: dict[tuple[int, int], str] = {}
    for charge in charges:
        if abs(charge.z - z_plane) > (xmax - xmin) / nx:
            continue
        col = min(range(nx), key=lambda i: abs(xs[i] - charge.x))
        row = min(range(ny), key=lambda i: abs(ys[i] - charge.y))
        markers[(ny - 1 - row, col)] = charge.sign

    print(f"Arrow map: x=[{xmin:g}, {xmax:g}] m, y=[{ymin:g}, {ymax:g}] m, z={z_plane:g} m")
    print(f"Arrow = xy field direction; blank = |E| < {threshold:.3g} N/C; + / - = charge locations\n")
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
    bounds: tuple[float, float, float, float, float, float],
    samples: int,
    save_path: str | None = None,
) -> None:
    """Plot a 3D quiver of the field coloured by log10|E| (needs numpy + matplotlib)."""
    try:
        import numpy as np
        import matplotlib.pyplot as plt
    except ImportError:
        print("Plotting needs numpy and matplotlib. Install with:\n  pip install numpy matplotlib")
        return

    xmin, xmax, ymin, ymax, zmin, zmax = bounds
    n = max(4, min(samples, 12))
    xs = np.linspace(xmin, xmax, n)
    ys = np.linspace(ymin, ymax, n)
    zs = np.linspace(zmin, zmax, max(4, n // 2))
    X, Y, Z = np.meshgrid(xs, ys, zs, indexing="ij")
    Ex = np.zeros_like(X)
    Ey = np.zeros_like(Y)
    Ez = np.zeros_like(Z)

    softening = 0.002 * max(xmax - xmin, ymax - ymin, zmax - zmin, 1.0)
    for charge in charges:
        dx, dy, dz = X - charge.x, Y - charge.y, Z - charge.z
        r2 = np.maximum(dx * dx + dy * dy + dz * dz, softening**2)
        scale = K * charge.q / (r2 * np.sqrt(r2))
        Ex += scale * dx
        Ey += scale * dy
        Ez += scale * dz

    mag = np.sqrt(Ex * Ex + Ey * Ey + Ez * Ez)
    log_mag = np.log10(mag + 1e-30)
    norm = (log_mag - log_mag.min()) / max(log_mag.max() - log_mag.min(), 1e-12)
    colors = plt.cm.viridis(norm).reshape(-1, 4)

    fig = plt.figure(figsize=(9, 8))
    ax = fig.add_subplot(111, projection="3d")
    ax.quiver(
        X.ravel(), Y.ravel(), Z.ravel(),
        Ex.ravel(), Ey.ravel(), Ez.ravel(),
        colors=colors, normalize=True, length=0.5 * max(xmax - xmin, ymax - ymin, zmax - zmin) / n,
        arrow_length_ratio=0.35, linewidth=1.0,
    )

    max_q = max((abs(c.q) for c in charges), default=1.0) or 1.0
    for charge in charges:
        color = "crimson" if charge.q >= 0 else "dodgerblue"
        size = 40 + 120 * abs(charge.q) / max_q
        ax.scatter([charge.x], [charge.y], [charge.z], s=size, c=color, edgecolors="black")
        ax.text(charge.x, charge.y, charge.z, f"  {charge.name or f'q={charge.q:+.1e}'}", fontsize=8)

    ax.set(xlabel="x (m)", ylabel="y (m)", zlabel="z (m)", title="Electric field of point charges in 3D")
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
    if len(parts) not in (4, 5):
        raise argparse.ArgumentTypeError("use q,x,y,z[,name] e.g. 1e-9,-1,0,0,+Q")
    try:
        q, x, y, z = map(float, parts[:4])
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"invalid number in {text!r}") from exc
    return Charge(q, x, y, z, parts[4] if len(parts) == 5 else "")


def parse_point(text: str) -> tuple[float, float, float]:
    parts = [p.strip() for p in text.split(",")]
    if len(parts) != 3:
        raise argparse.ArgumentTypeError("use x,y,z e.g. 0,2,1")
    try:
        return float(parts[0]), float(parts[1]), float(parts[2])
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"invalid number in {text!r}") from exc


def interactive_input() -> tuple[list[Charge], list[tuple[float, float, float]]]:
    print("Interactive mode (3D)")
    print("--------------------")
    print("Enter each charge as  q,x,y,z[,name]   (q in coulombs, x/y/z in meters).")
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
        print("No charges entered; using a demo z-dipole (+Q at z=-1 m, -Q at z=+1 m).")
        charges = [Charge(1e-9, 0, 0, -1, "+Q"), Charge(-1e-9, 0, 0, 1, "-Q")]

    print("\nEnter observation points as  x,y,z  (empty line to finish).\n")
    points: list[tuple[float, float, float]] = []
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
        description="Calculate the electric field (magnitude and direction) of point charges in 3D.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__.split("Usage examples")[-1],
    )
    parser.add_argument("--charge", action="append", type=parse_charge, default=[], metavar="q,x,y,z[,name]",
                        help="a point charge; repeat for multiple charges")
    parser.add_argument("--point", action="append", type=parse_point, default=[], metavar="x,y,z",
                        help="observation point; repeat for multiple points")
    parser.add_argument("--ascii", action="store_true", help="print an arrow map of an xy slice")
    parser.add_argument("--z-plane", type=float, default=0.0, metavar="Z",
                        help="height of the xy slice shown by --ascii (default: 0)")
    parser.add_argument("--plot", action="store_true", help="plot a 3D quiver (needs numpy + matplotlib)")
    parser.add_argument("--samples", type=int, default=8, help="quiver samples per axis (default: 8)")
    parser.add_argument("--save", metavar="FILE", help="with --plot, save the figure instead of showing it")
    parser.add_argument("--bounds", type=parse_point, nargs=2, metavar=("X,Y,Z", "X,Y,Z"),
                        help="lower and upper corners of the map/plot (default: auto)")
    parser.add_argument("--nx", type=int, default=61, help="columns of the ASCII map (default: 61)")
    parser.add_argument("--ny", type=int, default=31, help="rows of the ASCII map (default: 31)")
    args = parser.parse_args(argv)

    charges = list(args.charge)
    points = list(args.point)
    if not charges:
        if sys.stdin.isatty():
            charges, points = interactive_input()
        else:
            charges = [Charge(1e-9, 0, 0, -1, "+Q"), Charge(-1e-9, 0, 0, 1, "-Q")]
            points = [(0, 0, 0), (0, 0, 2), (2, 0, 0)]
            print("No charges given and no terminal: running the built-in z-dipole demo.\n")

    if points:
        print_points(charges, points)

    needs_bounds = args.ascii or args.plot
    bounds = None
    if needs_bounds:
        if args.bounds:
            bounds = (*args.bounds[0], *args.bounds[1])
        else:
            bounds = auto_bounds(charges)
        print()

    if args.ascii:
        print_ascii_map(charges, bounds, args.z_plane, args.nx, args.ny)
    if args.plot:
        print()
        plot_field(charges, bounds, args.samples, args.save)
    if not (points or args.ascii or args.plot):
        print("\nNothing to output: add --point, --ascii or --plot (or run with no arguments).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
