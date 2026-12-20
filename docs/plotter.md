# Plotter

Enable **Plotter** in **Settings → Extensions**. Write a fenced `plot` block in a note and open the Markdown preview. Once the extension has loaded, **Insert plot** in the command palette adds a starter block. See **Plot examples** in the vault for seven experiments.

```plot
title: Slope and area
x: -pi..pi
y: -2..2
xlabel: $x$
legend: on
f(x) = sin(x) {label: "$f(x)$"}
tangent f at 0 {dash}
area f from 0 to pi {color: #20a486}
riemann f from 0 to pi n 8 left {opacity: .6}
```

The tangent at zero has slope one. Move it to `pi/2` and compare the slope with `cos(x)`. Plotter estimates derivatives using a centered difference. At a corner or a discontinuity, check the one-sided slopes yourself. Increase the rectangle count or compare `left`, `mid` and `right` to investigate approximation error.

## Reading and editing a plot

- In 2D, move the pointer for coordinates. Drag to pan. Use the wheel or pinch to zoom around a point.
- In 3D, drag to orbit. Right-drag or Shift-drag to pan. Use the wheel or pinch to zoom. Focus the graph and use the arrow keys to rotate. **Wireframe** reveals the sampling grid. **Auto-rotate** starts off by default. Reduced motion suppresses automatic startup.
- In either view, double-click, press **0** or choose **Reset** to return to the initial view. Use **+** and **−** to zoom. **Grid** changes the current view. **Expand** opens a larger window. Press Escape to return.
- Open **Layers** to show or hide items with the eye, pick colors, adjust opacity or choose a surface color map. These edits update the style on the corresponding line in your note after a short delay. Undo works through the editor. Picking a surface color switches to solid shading.
- **Copy PNG** and **Save PNG** capture the graph. **Copy SVG** copies 2D vector markup as text. Exported math labels use the original formula text. The toolbar, title and legend sit outside the snapshot. Print the note to include the title and legend.

## Syntax

Write one option or item per line. Blank lines and comments beginning with `#` or `//` are ignored. A malformed line gets a line number in the preview. Other lines still render.

| Option | Values |
| --- | --- |
| `title`, `xlabel`, `ylabel`, `zlabel` | Plain text with optional inline math such as `$\\theta$` |
| `x`, `y`, `z` | Increasing ranges such as `-2pi..2pi`. Each defaults to `-5..5`. |
| `dim` | `2` or `3`. A 3D item automatically selects 3D. |
| `grid`, `axes`, `legend` | `on` or `off`. The legend starts off. |
| `aspect` | `auto` fits each axis separately. `equal` preserves lengths and angles. |
| `height` | Pixels, clamped to 160–1200. Settings offer 260, 360 or 500. |
| `samples` | Base subdivisions for curves or grid resolution for surfaces. Start with 60 for surfaces. |
| `background` | `auto` follows the theme, `none` is transparent, or use a hex color. |

Settings also control the starting grid, axes, layers panel, surface color map and auto-rotation. Block options override defaults.

Append styles in braces, for example `{color: #e8590c, width: 2, dash, opacity: .6, label: "$f(x)$", hidden}`. Colors take three or six hex digits. Opacity runs from 0 to 1. Width controls SVG strokes from 0 to 20 pixels. Use `{colormap: viridis}` on a surface. Choices are `viridis`, `plasma`, `turbo`, `coolwarm`, `grayscale` and `solid`. Gradients encode height within the z range.

### Expressions

Use decimal numbers, `pi`, `tau`, `e`, `phi`, parentheses, `+ - * / ^`, `**` and absolute values such as `|x|`. Multiplication can be implicit in `2x`, `xy`, `2(x+1)` and `x sin(x)`. Angles are in radians. Variables depend on the item. Named functions such as `f(x) = x^2` can be referenced by name in later tangent, area and sum commands.

Functions include `sin cos tan asin acos atan atan2 sinh cosh tanh sqrt cbrt abs exp ln log log2 log10 floor ceil round sign min max pow mod`. Both `ln` and `log` use base e. Use commas between arguments. Typst-like `sqrt(x^2)` and `abs(x)` work directly. The LaTeX subset includes `\\frac{a}{b}`, `\\sqrt{x}`, `\\sin x`, `\\cdot`, `\\pi`, `x^{2}` and `\\left( ... \\right)`. Put dollar signs around math in labels only.

### Curves, fields and geometry

```plot
aspect: equal
field (-y,x) n 12 {opacity: .5}
x^2 + y^2 = 4
(cos(t), sin(t)) t in 0..2pi
polar r = 1 + cos(t)
point (1,2) "A"
text (1,1) "Angle $\\alpha$"
vector (0,0) -> (2,1)
segment (0,0) - (3,4)
line (0,0) + t*(1,1)
polygon (-2,0) (-1,1) (-1,0)
angle (0,0) (1,0) (1,1)
hline 1
vline 2
```

Plot a function directly with `sin(x)`. For a level set, put expressions in x and y on either side of an equals sign. In this example the vector field is tangent to the circular level sets. Arrow lengths are normalized. Polar curves accept `t` or `theta` and an optional `t in a..b` interval, defaulting to one full turn. The first point of an angle is its vertex. A line uses a starting point and direction.

### Planes, surfaces and solids

```plot
dim: 3
x: -3..3
y: -3..3
z: -2..2
z = sin(x)*cos(y) {colormap: plasma}
plane 2x - y + z = 1 {opacity: .45}
plane point (0,0,0) normal (0,0,1) {hidden}
plane through (0,0,0) (1,0,0) (0,1,1) {hidden}
curve (cos(t), sin(t), t/3) t in 0..6pi
point (1,2,1) "P"
vector (0,0,0) -> (1,2,1)
line (0,0,0) + t*(1,1,1)
```

Use a linear equation, a point and nonzero normal, or three noncollinear points for a plane. Toggle the horizontal plane to inspect the zero level set. Increase the upper z limit to see the entire helix.

```plot
aspect: equal
surface (cos(u)*sin(v),sin(u)*sin(v),cos(v)) u in 0..tau v in 0..pi
sphere (3,0,0) r 1
cylinder (-3,0,-1) r 1 h 2
cone (0,3,-1) r 1 h 2
cuboid (-1,-4,-1) size (2,2,2)
```

The parametric surface uses longitude and polar angle to reproduce a unit sphere. Try reducing the upper bound of v to `pi/2` for a hemisphere. `patch` is an alias for `surface`. Cylinders and cones start at the base center and extend along z. A cuboid starts at a corner.

Plots are numerical approximations. Narrow features can disappear between samples. Zoom in or adjust the ranges and sample count. Each block accepts 100 items. Surface grids share 120,000 vertices with up to 180 per side. WebGL 2 is required for 3D.
