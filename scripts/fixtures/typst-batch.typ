#set page(width: auto, height: auto, margin: 0pt, fill: none)
#set text(size: 16pt, fill: rgb("#222222"))
#set par(leading: 0pt, spacing: 0pt)
#let ul(body) = underline(body)
#box(width: 0.2pt, height: 0.2pt, fill: rgb("#010203"), baseline: 0pt)#h(-0.2pt)$integral_0^1 x^2 dif x$
#pagebreak()
$ mat(1, 2; 3, 4) cancel(x) arrow(v) $
#pagebreak()
#box(width: 0.2pt, height: 0.2pt, fill: rgb("#010203"), baseline: 0pt)#h(-0.2pt)$ul(y) + #text(fill: gradient.linear(red, blue))[g] + #box(clip: true, width: 4pt)[clipped]$
