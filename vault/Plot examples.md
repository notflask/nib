# Plot examples

## Slope and area

Compare the tangent at 1 with the secant between 0 and 2. Increase the rectangle count to see the sum approach the integral.

```plot
title: A parabola and its tangent
x: -2..3
y: -2..5
legend: on
f(x) = x^2/2 {label: "$f(x)$"}
tangent f at 1 {dash, label: "Slope 1"}
segment (0,0) - (2,2)
area f from 0 to 2 {opacity: .6}
riemann f from 0 to 2 n 8 left
point (1,.5) "A"
```

## Waves and poles

```plot
x: -2pi..2pi
y: -2..2
sin(x)
cos(x) {color: #e8590c, dash}
tan(x) {width: 1}
hline 1
vline pi
```

## Rotation around the origin

The arrows follow the circular level sets. Compare the unit circle with the cardioid.

```plot
aspect: equal
x: -3..3
y: -3..3
field (-y, x) n 12 {opacity: .5, width: 1}
x^2 + y^2 = 4
(cos(t),sin(t)) t in 0..tau
polar r = 1 + cos(t)
vector (0,0) -> (1,1)
text (1,1) "$\\alpha$"
```

## Slices through a surface

```plot
title: A sinusoidal surface
x: -3..3
y: -3..3
z: -2..2
z = sin(x)*cos(y) {colormap: viridis, opacity: .9}
plane 2x - y + z = 1 {color: #4c9be8, opacity: .5}
plane point (0,0,0) normal (0,0,1) {hidden}
plane through (0,0,0) (1,0,0) (0,1,1) {hidden}
```

## A helix and its axis

```plot
dim: 3
z: -1..7
x: -2..2
y: -2..2
curve (cos(t), sin(t), t/3) t in 0..6pi
line (0,0,0) + t*(0,0,1)
point (1,0,0) "P"
vector (0,0,0) -> (1,0,0)
```

## A sphere in spherical coordinates

```plot
aspect: equal
x: -1.3..1.3
y: -1.3..1.3
z: -1.3..1.3
surface (cos(u)*sin(v), sin(u)*sin(v), cos(v)) u in 0..2pi v in 0..pi {colormap: coolwarm}
```

## Solids

```plot
aspect: equal
sphere (-2,-2,0) r 1
cylinder (2,-2,-1) r 1 h 2
cone (-2,2,-1) r 1 h 2
cuboid (1,1,-1) size (2,2,2)
```
