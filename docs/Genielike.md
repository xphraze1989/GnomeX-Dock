// Genie Warp Lab v3 — cubic Bézier: horizontal first, vertical entry
// tx and ty are normalized [0,1] coordinates in the original window.
// All coordinates use top-left origin, X to the right, Y downward.

scaleX = slotWidth / width
scaleY = slotHeight / height
scale = min(scaleX, scaleY)
scaleX = scale
scaleY = scale

start.x = tx * width
start.y = ty * height

thumbnail.x = slotX + (slotWidth - width * scaleX) / 2
thumbnail.y = slotY + (slotHeight - height * scaleY) / 2

end.x = thumbnail.x + start.x * scaleX
end.y = thumbnail.y + start.y * scaleY

staggerBase = 1 - ty
rowStart = pow(staggerBase, staggerExponent) * rowDelay
u = clamp((progress - rowStart) / rowDuration, 0, 1)
weight = u * u * u * (u * (u * 6 - 15) + 10)  // easing = smootherstep

// Follow the bottom-center of the window; deform each row independently.
startBottom.x = width / 2
startBottom.y = height

endBottom.x = thumbnail.x + width * scaleX / 2
endBottom.y = thumbnail.y + height * scaleY

// Cubic Bézier control points. P2.x == P3.x ensures vertical arrival.
P0 = startBottom
P1.x = P0.x + (endBottom.x - P0.x) * horizontalLead
P1.y = P0.y + initialDip
P2.x = endBottom.x
P2.y = endBottom.y - approachHeight
P3 = endBottom

// Curve advancement and independent smooth width/height shrink.
q = pow(weight, travelExponent)
inverseQ = 1 - q
shrinkPhase = weight * weight * (3 - 2 * weight)
shrink = pow(shrinkPhase, shrinkExponent)

center.x = inverseQ^3 * P0.x
         + 3 * inverseQ^2 * q * P1.x
         + 3 * inverseQ * q^2 * P2.x
         + q^3 * P3.x

center.y = inverseQ^3 * P0.y
         + 3 * inverseQ^2 * q * P1.y
         + 3 * inverseQ * q^2 * P2.y
         + q^3 * P3.y

liveScaleX = 1 + (scaleX - 1) * shrink
liveScaleY = 1 + (scaleY - 1) * shrink

position.x = center.x + (start.x - startBottom.x) * liveScaleX
position.y = center.y + (start.y - startBottom.y) * liveScaleY

// At q=1, center=P3 and the path tangent is 3*(P3-P2): straight down.
// End shrink has zero slope, avoiding sideways drift near the target.
// Renderer display-only offset: (48, 42) pixels.
// Mesh: 20 columns × 20 rows.
