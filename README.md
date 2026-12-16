# Electric Field 2D + 3D view

This is the **3D edition** (a copy of `electric-field-2d`, which is left unchanged).
It has all the original 2D tools plus a rotatable 3D surface view in the web UI.

Two tools for exploring the electric field of point charges in 2D:

## 1. Web UI (real-time, interactive)

Files: `web/index.html`, `web/style.css`, `web/app.js` — vanilla JS + Canvas, no build step, no dependencies.

Open `web/index.html` directly in a browser, or serve it:

```bash
python3 -m http.server 8000 --directory web
# then open http://localhost:8000
```

Controls:
- Choose **+** or **−** and a magnitude (0.1–30 nC), then click the canvas to place a charge.
- Drag a charge to move it; right-click it (or select + Delete) to remove it.
- Shift+drag pans, mouse wheel zooms, `F` resets the view.
- Charges live in full 3D space: each has **x, y and z** coordinates. Use the **z (m)** field in the charge panel to edit height, and the **z plane** slider to pick which horizontal slice the 2D views sample and where new charges are dropped.
- Use **Fullscreen** (or **Shift+F**) to expand the canvas to the whole screen; press **Esc** or the on-canvas *Exit fullscreen* button to return.
- Switch between **Arrows**, **Field lines** (with animated flow dots), **Heatmap**, and **3D**.
- In **3D** mode the camera has three independent rotation axes: left-drag orbits with **yaw** (horizontal) and **pitch** (full vertical tilt, including viewing from below), and **Alt+drag** or the **Roll** slider rolls the camera about the viewing axis. Scroll to zoom, click empty space to add a charge, drag a charge to move it, right-click a charge to delete it.
- To **roam/pan** the 3D camera: switch the left-drag control to **Pan / roam**, or hold **Shift**, or use the **middle mouse button**, or **right-drag** anywhere. Panning keeps the rotation and zoom; `F` / Reset view recenters it. Five 3D views:
  - **Potential** — rotatable landscape with height = log-compressed electric potential V
  - **|E|** — rotatable landscape with height = log₁₀|E|
  - **E vectors** — a 3D vector field: arrows float above the ground plane, pointing along E, colored and sized by field strength
  - **Field lines** — streamlines traced through the 3D scene, colored by |E|, with animated flow dots
  - **Heatmap** — a colored |E| map painted on the 3D ground plane
- Presets: dipole, two like charges, quadrupole, z-dipole (charges separated along z).
- Hover anywhere to read the cursor x, y, z plus Ex, Ey, Ez, |E| and the field direction live.

## 2. Command-line scripts

`electric_field_3d.py` — pure Python, full x/y/z support for numeric results, xy-slice arrow maps and 3D quiver plots:

```bash
python3 electric_field_3d.py \
  --charge 1e-9,0,0,-1,+Q --charge -1e-9,0,0,1,-Q \
  --point 0,0,0 --point 0,0,2

python3 electric_field_3d.py --charge 1e-9,0,0,0 --charge 1e-9,2,0,0 \
  --ascii --z-plane 0

python3 electric_field_3d.py --charge 1e-9,-1,0,0 --charge -1e-9,1,0,0 \
  --plot --save field_3d.png
```

Charges are `q,x,y,z[,name]` and points are `x,y,z`. `--plot` needs `numpy` and `matplotlib`.

The original `electric_field_2d.py` is also included for flat 2D calculations and plots.

```bash
python3 electric_field_2d.py \
  --charge 1e-9,-1,0,+Q --charge -1e-9,1,0,-Q \
  --point 0,0 --point 0,2

python3 electric_field_2d.py --charge 1e-9,0,0 --charge 1e-9,2,0 --ascii

python3 electric_field_2d.py --charge 1e-9,-1,0 --charge -1e-9,1,0 \
  --plot --save field_dipole.png
```

`--plot` needs `numpy` and `matplotlib`; the numeric table and `--ascii` map do not.
Sample outputs: `field_dipole.png`, `field_like.png`.

## Physics

E(r) = k · Σ qᵢ (r − rᵢ) / |r − rᵢ|³, with k = 8.9875517923×10⁹ N·m²/C².
Charges are in coulombs (CLI) or nanocoulombs (web UI); distances in meters; field in N/C.
A small softening radius is used near charges so values stay finite.
