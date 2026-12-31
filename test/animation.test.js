import {readFileSync} from 'node:fs';
import {describe, it} from 'node:test';
import assert from 'node:assert/strict';

import {compileAnimation, gpuShaderSource} from '../engine/anim/compile.js';
import {affinePose, animationChoice, animationValues, BASE_ANIMATIONS,
    compilePreset, readAnimation} from '../src/animationPresets.js';

function load(name, values) {
    const file = BASE_ANIMATIONS[name].file;
    const source = readFileSync(new URL(`../animations/${file}.anim`, import.meta.url), 'utf8');
    return compilePreset(source, name, 450, values);
}

/** Lab v6 Bézier. Dip and approach stay in source pixels. */
function genieLikeSpec(px, py, width, height, frame, slot, progress) {
    const boxX = frame.x * width;
    const boxY = frame.y * height;
    const boxW = frame.w * width;
    const boxH = frame.h * height;
    const rowTy = Math.min(1, Math.max(0, (py - boxY) / boxH));
    const rowStart = Math.pow(1 - rowTy, 1) * 0.21;
    const u = Math.min(1, Math.max(0, (progress - rowStart) / 0.79));
    const weight = u * u * u * (u * (u * 6 - 15) + 10);
    const scale = Math.min(slot.width / boxW, slot.height / boxH);
    const thumbX = slot.x + (slot.width - boxW * scale) / 2;
    const thumbY = slot.y + (slot.height - boxH * scale) / 2;
    const startBottomX = boxX + boxW / 2;
    const startBottomY = boxY + boxH;
    const endBottomX = thumbX + boxW * scale / 2;
    const endBottomY = thumbY + boxH * scale;
    const p0x = startBottomX;
    const p0y = startBottomY;
    const p1x = p0x + (endBottomX - p0x) * 1;
    const p1y = p0y - 40;
    const p3x = endBottomX;
    const p3y = endBottomY;
    const p2x = p3x;
    const p2y = p3y - 220;
    const q = Math.pow(weight, 1.5);
    const iq = 1 - q;
    const shrinkPhase = weight * weight * (3 - 2 * weight);
    const shrink = Math.pow(shrinkPhase, 1);
    const c0 = iq * iq * iq;
    const c1 = 3 * iq * iq * q;
    const c2 = 3 * iq * q * q;
    const c3 = q * q * q;
    const centerX = c0 * p0x + c1 * p1x + c2 * p2x + c3 * p3x;
    const centerY = c0 * p0y + c1 * p1y + c2 * p2y + c3 * p3y;
    const liveScale = 1 + (scale - 1) * shrink;
    return {
        x: centerX + (px - startBottomX) * liveScale,
        y: centerY + (py - startBottomY) * liveScale,
    };
}

function inputs(px, py, width, height, frame, slot, progress) {
    return {
        tx: px / width,
        ty: py / height,
        width,
        height,
        progress,
        slotX: slot.x,
        slotY: slot.y,
        slotWidth: slot.width,
        slotHeight: slot.height,
        frameX: frame.x,
        frameY: frame.y,
        frameW: frame.w,
        frameH: frame.h,
    };
}

describe('animation files', () => {
    it('uses GenieLike for retired or unavailable choices, without mutating a base', () => {
        for (const id of ['classic', 'warp', 'gone'])
            assert.equal(animationChoice(id, []).base, 'GenieLike');
        const item = {v: 1, id: 'copy', base: 'Arc', name: 'My arc', values: {liftPixels: 250}};
        assert.deepEqual(animationChoice('copy', [readAnimation(JSON.stringify(item))]), item);
        assert.equal(readAnimation('invalid'), null);
        assert.equal(readAnimation(JSON.stringify({...item, base: 'warp'})), null);
        assert.equal(readAnimation(JSON.stringify({...item, id: 'Glide'})), null);
        assert.equal(animationValues('Arc', 850).liftPixels, 120);
        assert.deepEqual(animationValues('Arc', 850, {duration: -1, easing: 9, liftPixels: '0; bad()'}),
            animationValues('Arc', 850));
    });

    it('Glide and Arc stay rectangular, respect frame margins and land at the live slot', () => {
        const frame = {x: 0.05, y: 0.05, w: 0.9, h: 0.9};
        for (const base of ['Glide', 'Arc']) {
            const anim = load(base, {easing: 0, liftPixels: 180});
            assert.equal(anim.affine, true);
            for (const progress of [0, 0.3, 0.5, 0.9, 0.7, 1]) {
                const slot = {x: 120 + 30 * progress, y: 650, width: 80, height: 60};
                const pose = affinePose(anim, 800, 600, frame, slot, progress);
                assert.ok(Math.abs(pose.sx - pose.sy) < 1e-8);
                const lift = base === 'Arc' ? 4 * progress * (1 - progress) * 180 : 0;
                for (const [px, py] of [[40, 30], [760, 570], [400, 300], [80, 221]]) {
                    const point = anim.evaluate(inputs(px, py, 800, 600, frame, slot, progress));
                    assert.ok(Math.abs(point.x - (pose.tx + px * pose.sx)) < 1e-6);
                    assert.ok(Math.abs(point.y - (pose.ty + py * pose.sy)) < 1e-6);
                    const x = px + (slot.x + (px - 40) / 9 - px) * progress;
                    const y = py + (slot.y + (py - 30) / 9 - py) * progress - lift;
                    assert.ok(Math.abs(point.x - x) < 1e-6 && Math.abs(point.y - y) < 1e-6);
                }
            }
        }
    });

    it('custom GenieLike changes the actual CPU and shader formulas without losing endpoints', () => {
        const original = load('GenieLike');
        const custom = load('GenieLike', {rowDelay: 0.38, approachHeightPixels: 150, duration: 900});
        assert.equal(custom.duration, 900);
        assert.match(custom.glsl, /float rowDelay = 0\.38;/);
        const at = p => inputs(100, 0, 800, 600, {x: 0, y: 0, w: 1, h: 1},
            {x: 0, y: 600, width: 80, height: 60}, p);
        assert.deepEqual(custom.evaluate(at(0)), original.evaluate(at(0)));
        assert.notDeepEqual(custom.evaluate(at(0.5)), original.evaluate(at(0.5)));
        assert.deepEqual(custom.evaluate(at(1)), original.evaluate(at(1)));
        assert.equal(original.duration, 450);
    });

    it('compiles GenieLike to the lab v6 Bézier', () => {
        const anim = load('GenieLike');
        assert.equal(anim.name, 'GenieLike');
        assert.deepEqual(anim.roles, ['minimize', 'unminimize']);
        const cases = [
            {
                width: 455,
                height: 310,
                frame: {x: 0, y: 0, w: 1, h: 1},
                slot: {x: 80, y: 400, width: 130, height: 92},
            },
            {
                width: 900,
                height: 500,
                frame: {x: 0.02, y: 0.03, w: 0.94, h: 0.9},
                slot: {x: -40, y: 700, width: 64, height: 64},
            },
        ];
        for (const {width, height, frame, slot} of cases) {
            for (const progress of [0, 0.21, 0.5, 0.79, 1]) {
                for (let iy = 0; iy <= 4; iy++) {
                    for (let ix = 0; ix <= 2; ix++) {
                        const px = width * ix / 2;
                        const py = height * iy / 4;
                        const got = anim.evaluate(inputs(px, py, width, height, frame, slot, progress));
                        const want = genieLikeSpec(px, py, width, height, frame, slot, progress);
                        assert.ok(Math.abs(got.x - want.x) < 1e-6, `x ${got.x} ${want.x} p=${progress}`);
                        assert.ok(Math.abs(got.y - want.y) < 1e-6, `y ${got.y} ${want.y} p=${progress}`);
                    }
                }
            }
        }
        const rested = anim.evaluate(inputs(227.5, 310, 455, 310, {x: 0, y: 0, w: 1, h: 1}, {x: 80, y: 400, width: 130, height: 92}, 0));
        assert.ok(Math.abs(rested.x - 227.5) < 1e-6);
        assert.ok(Math.abs(rested.y - 310) < 1e-6);
    });

    it('puts both formulas in one generated fragment shader', () => {
        const shader = gpuShaderSource(load('GenieLike'), load('Glide'));
        assert.match(shader.decl, /genie_which/);
        assert.match(shader.decl, /anim_at/);
        assert.match(shader.replace, /cogl_texel/);
        assert.match(shader.replace, /texture2D/);
        assert.match(shader.decl, /float rowDelay/);
        assert.match(shader.decl, /float easing/);
        assert.match(shader.decl, /smootherstep/);
        assert.equal(shader.pre, undefined);
    });

    it('rejects a formula that never writes a position', () => {
        assert.throws(() => compileAnimation('name: Bad\nrole: minimize\npx = tx\n', 'bad'));
    });

    it('rejects a name that is assigned twice', () => {
        assert.throws(
            () => compileAnimation('role: minimize\na = tx\na = ty\nposition.x = a\nposition.y = a\n', 'twice'),
            /twice\.anim:3: a is already defined/);
    });

    it('evaluates every function and operator like plain JavaScript', () => {
        const anim = compileAnimation([
            'role: minimize',
            'a = min(tx, ty) + max(tx, ty) * clamp(progress, 0, 1)',
            'b = abs(-sin(pi * tx)) - cos(ty) / pow(2, 3) + sqrt(width)',
            'c = floor(height / 7) + fract(slotX / 3) + mix(slotY, slotWidth, progress)',
            'd = smoothstep(0, 1, tx) + smootherstep(ty) - -frameW * frameH',
            'position.x = a + b',
            'position.y = c + d + frameX - frameY + slotHeight',
        ].join('\n'), 'all');
        const input = {
            tx: 0.3, ty: 0.7, width: 640, height: 480, progress: 0.4,
            slotX: 100, slotY: 900, slotWidth: 48, slotHeight: 48,
            frameX: 0.1, frameY: 0.2, frameW: 0.8, frameH: 0.6,
        };
        const {tx, ty, width, height, progress, slotX, slotY, slotWidth, slotHeight,
            frameX, frameY, frameW, frameH} = input;
        const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
        const a = Math.min(tx, ty) + Math.max(tx, ty) * clamp(progress, 0, 1);
        const b = Math.abs(-Math.sin(Math.PI * tx)) - Math.cos(ty) / Math.pow(2, 3) + Math.sqrt(width);
        const c = Math.floor(height / 7) + (slotX / 3 - Math.floor(slotX / 3)) +
            (slotY * (1 - progress) + slotWidth * progress);
        const s = clamp(tx, 0, 1);
        const u = clamp(ty, 0, 1);
        const d = s * s * (3 - 2 * s) + u * u * u * (u * (u * 6 - 15) + 10) + frameW * frameH;
        const out = anim.evaluate(input);
        assert.ok(Math.abs(out.x - (a + b)) < 1e-12);
        assert.ok(Math.abs(out.y - (c + d + frameX - frameY + slotHeight)) < 1e-12);
        assert.deepEqual(anim.evaluate(input), out, 'a second call saw state from the first');
    });
});
