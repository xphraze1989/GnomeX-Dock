/**
 * One animation formula, compiled for the CPU mesh and the GPU vertex shader.
 *
 * A .anim file is a forward map: a point on the window goes to a bent point.
 * The text is written once. JavaScript evaluates it per vertex. The same
 * statements are emitted as GLSL for the vertex shader.
 */

const INPUTS = new Set([
    'tx', 'ty', 'width', 'height', 'progress',
    'slotX', 'slotY', 'slotWidth', 'slotHeight',
    'frameX', 'frameY', 'frameW', 'frameH',
    'pi',
]);

const FUNCS = {
    min: 2,
    max: 2,
    clamp: 3,
    abs: 1,
    sin: 1,
    cos: 1,
    pow: 2,
    sqrt: 1,
    floor: 1,
    fract: 1,
    mix: 3,
    smoothstep: 3,
    smootherstep: 1,
};

const JS_FUNCS = {
    min: Math.min,
    max: Math.max,
    clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
    abs: Math.abs,
    sin: Math.sin,
    cos: Math.cos,
    pow: Math.pow,
    sqrt: Math.sqrt,
    floor: Math.floor,
    fract: x => x - Math.floor(x),
    mix: (a, b, t) => a * (1 - t) + b * t,
    smoothstep: (e0, e1, x) => {
        const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
        return t * t * (3 - 2 * t);
    },
    smootherstep: u => {
        const t = Math.min(1, Math.max(0, u));
        return t * t * t * (t * (t * 6 - 15) + 10);
    },
};

export function compileAnimation(source, id = 'animation') {
    const parsed = parseAnimation(source, id);
    return {
        id,
        name: parsed.name,
        roles: parsed.roles,
        evaluate: compileEvaluator(parsed.statements),
        glsl: emitGlsl(parsed.statements),
    };
}

export function parseAnimation(source, id = 'animation') {
    const lines = String(source).split('\n');
    let name = id;
    let roles = [];
    const statements = [];
    const defined = new Set();
    let body = false;
    for (let i = 0; i < lines.length; i++) {
        const lineNo = i + 1;
        const raw = stripComment(lines[i]);
        if (!raw)
            continue;
        if (!body && !raw.includes('=')) {
            const header = raw.match(/^([A-Za-z_][\w]*)\s*:\s*(.*)$/);
            if (!header)
                throw error(id, lineNo, 'expected a header or an assignment');
            const key = header[1];
            const value = header[2].trim();
            if (key === 'name')
                name = value || name;
            else if (key === 'role')
                roles = value.split(/\s+/).filter(Boolean);
            else
                throw error(id, lineNo, `unknown header ${key}`);
            continue;
        }
        body = true;
        statements.push(parseStatement(raw, id, lineNo, defined));
    }
    if (!roles.length)
        throw error(id, 1, 'role is required, for example "role: minimize unminimize"');
    for (const role of roles) {
        if (role !== 'minimize' && role !== 'unminimize')
            throw error(id, 1, `unknown role ${role}`);
    }
    const outs = new Set(statements.filter(s => s.output).map(s => s.output));
    if (!outs.has('x') || !outs.has('y'))
        throw error(id, lines.length, 'position.x and position.y are required');
    return {name, roles, statements};
}

/** GLSL for one compiled animation, without the surrounding uniforms. */
export function emitGlsl(statements) {
    return statements.map(statement => {
        if (statement.output)
            return `position.${statement.output} = ${emitExpr(statement.expr, true)};`;
        return `float ${statement.name} = ${emitExpr(statement.expr, true)};`;
    }).join('\n');
}

/**
 * Fragment shader for a pair of animations. One quad, no vertex grid.
 * genie_which < 0.5 runs minimize. For each output pixel the forward
 * formula is searched for the window pixel that lands there.
 */
export function gpuShaderSource(minimize, unminimize) {
    const decl = `
uniform float genie_progress;
uniform vec2 genie_actor;
uniform vec4 genie_slot;
uniform vec4 genie_frame;
uniform vec4 genie_rigid;
uniform vec4 genie_box;
uniform vec4 genie_uv;
uniform float genie_which;

float smootherstep(float u) {
  float t = clamp(u, 0.0, 1.0);
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

vec2 anim_at(float tx_in, float ty_in) {
  float tx = tx_in;
  float ty = ty_in;
  float width = max(genie_actor.x, 1.0);
  float height = max(genie_actor.y, 1.0);
  float progress = genie_progress;
  float slotX = genie_slot.x;
  float slotY = genie_slot.y;
  float slotWidth = genie_slot.z;
  float slotHeight = genie_slot.w;
  float frameX = genie_frame.x;
  float frameY = genie_frame.y;
  float frameW = max(genie_frame.z, 0.001);
  float frameH = max(genie_frame.w, 0.001);
  float pi = 3.141592653589793;
  vec2 position = vec2(0.0);
  if (genie_which < 0.5) {
${indent(minimize.glsl)}
  } else {
${indent(unminimize.glsl)}
  }
  return position;
}
`;
    const replace = `
vec2 local = genie_box.xy + cogl_tex_coord.st * genie_box.zw;
float rsx = abs(genie_rigid.x) > 0.00001 ? genie_rigid.x : 1.0;
float rsy = abs(genie_rigid.y) > 0.00001 ? genie_rigid.y : 1.0;
vec2 bent = vec2(rsx * local.x + genie_rigid.z, rsy * local.y + genie_rigid.w);
float y0 = anim_at(0.0, 0.0).y;
float y1 = anim_at(0.0, 1.0).y;
float y_min = min(y0, y1);
float y_max = max(y0, y1);
// A whole pixel of slack repeats the edge texel past the window, so the
// GPU picture is a pixel larger than the real window on every side.
float y_pad = 0.05;
if (bent.y < y_min - y_pad || bent.y > y_max + y_pad) {
  cogl_texel = vec4(0.0);
} else {
  float lo = 0.0;
  float hi = 1.0;
  bool up = y1 >= y0;
  for (int i = 0; i < 16; i++) {
    float mid = 0.5 * (lo + hi);
    float y = anim_at(0.0, mid).y;
    if ((up && y < bent.y) || (!up && y > bent.y))
      lo = mid;
    else
      hi = mid;
  }
  float ty = 0.5 * (lo + hi);
  vec2 left_pt = anim_at(0.0, ty);
  vec2 right_pt = anim_at(1.0, ty);
  float span = right_pt.x - left_pt.x;
  float tx = abs(span) > 0.00001 ? (bent.x - left_pt.x) / span : 0.5;
  float x_pad = 0.05 / max(abs(span), 1.0);
  if (tx < -x_pad || tx > 1.0 + x_pad) {
    cogl_texel = vec4(0.0);
  } else {
    vec2 uv = clamp(vec2(tx, ty), 0.0, 1.0) * genie_uv.xy + genie_uv.zw;
    cogl_texel = texture2D(cogl_sampler, uv);
  }
}
`;
    return {decl, replace};
}

/**
 * The parsed statements as a tree of closures over one numeric slot array.
 * No source text is generated or evaluated.
 */
function compileEvaluator(statements) {
    const slotOf = new Map();
    const inputNames = [...INPUTS].filter(name => name !== 'pi');
    for (const name of [...INPUTS, ...statements.filter(s => !s.output).map(s => s.name)])
        slotOf.set(name, slotOf.size);
    const PI_SLOT = slotOf.get('pi');
    const X_SLOT = slotOf.size;
    const Y_SLOT = slotOf.size + 1;
    const inputSlots = inputNames.map(name => [name, slotOf.get(name)]);

    const steps = statements.map(statement => {
        const expr = compileExpr(statement.expr, slotOf);
        const target = statement.output === 'x' ? X_SLOT
            : statement.output === 'y' ? Y_SLOT
            : slotOf.get(statement.name);
        return env => {
            env[target] = expr(env);
        };
    });

    const env = new Float64Array(slotOf.size + 2);
    return function evaluate(input) {
        env.fill(0);
        for (const [name, slot] of inputSlots)
            env[slot] = +input[name];
        env[PI_SLOT] = Math.PI;
        for (const step of steps)
            step(env);
        return {x: env[X_SLOT], y: env[Y_SLOT]};
    };
}

function compileExpr(node, slotOf) {
    if (node.type === 'num') {
        const value = node.value;
        return () => value;
    }
    if (node.type === 'var') {
        const slot = slotOf.get(node.name);
        return env => env[slot];
    }
    if (node.type === 'unary') {
        const inner = compileExpr(node.expr, slotOf);
        return env => -inner(env);
    }
    if (node.type === 'bin') {
        const left = compileExpr(node.left, slotOf);
        const right = compileExpr(node.right, slotOf);
        switch (node.op) {
        case '+': return env => left(env) + right(env);
        case '-': return env => left(env) - right(env);
        case '*': return env => left(env) * right(env);
        case '/': return env => left(env) / right(env);
        }
    }
    if (node.type === 'call') {
        const fn = JS_FUNCS[node.name];
        const args = node.args.map(arg => compileExpr(arg, slotOf));
        if (args.length === 1) {
            const [a] = args;
            return env => fn(a(env));
        }
        if (args.length === 2) {
            const [a, b] = args;
            return env => fn(a(env), b(env));
        }
        const [a, b, c] = args;
        return env => fn(a(env), b(env), c(env));
    }
    throw new Error('bad expression');
}

function emitExpr(node, glsl) {
    if (node.type === 'num')
        return glsl ? glslNum(node.value) : String(node.value);
    if (node.type === 'var')
        return node.name;
    if (node.type === 'unary')
        return `(-${emitExpr(node.expr, glsl)})`;
    if (node.type === 'bin')
        return `(${emitExpr(node.left, glsl)} ${node.op} ${emitExpr(node.right, glsl)})`;
    if (node.type === 'call')
        return `${node.name}(${node.args.map(arg => emitExpr(arg, glsl)).join(', ')})`;
    throw new Error('bad expression');
}

function glslNum(value) {
    if (Number.isInteger(value))
        return `${value}.0`;
    return String(value);
}

function parseStatement(line, id, lineNo, defined) {
    const out = line.match(/^position\s*\.\s*([xy])\s*=\s*(.+)$/);
    if (out) {
        return {
            output: out[1],
            expr: parseExpr(out[2], id, lineNo, defined),
        };
    }
    const assign = line.match(/^([A-Za-z_][\w]*)\s*=\s*(.+)$/);
    if (!assign)
        throw error(id, lineNo, 'expected an assignment');
    const name = assign[1];
    if (INPUTS.has(name) || FUNCS[name])
        throw error(id, lineNo, `${name} cannot be assigned`);
    if (defined.has(name))
        throw error(id, lineNo, `${name} is already defined`);
    const expr = parseExpr(assign[2], id, lineNo, defined);
    defined.add(name);
    return {name, expr};
}

function parseExpr(text, id, lineNo, defined) {
    const tokens = tokenize(text, id, lineNo);
    let i = 0;
    function peek() {
        return tokens[i];
    }
    function take() {
        return tokens[i++];
    }
    function parseAdd() {
        let node = parseMul();
        while (peek() && (peek().v === '+' || peek().v === '-')) {
            const op = take().v;
            node = {type: 'bin', op, left: node, right: parseMul()};
        }
        return node;
    }
    function parseMul() {
        let node = parseUnary();
        while (peek() && (peek().v === '*' || peek().v === '/')) {
            const op = take().v;
            node = {type: 'bin', op, left: node, right: parseUnary()};
        }
        return node;
    }
    function parseUnary() {
        if (peek()?.v === '-') {
            take();
            return {type: 'unary', expr: parseUnary()};
        }
        return parsePrimary();
    }
    function parsePrimary() {
        const tok = take();
        if (!tok)
            throw error(id, lineNo, 'unexpected end of expression');
        if (tok.k === 'num')
            return {type: 'num', value: tok.v};
        if (tok.k === 'id') {
            if (peek()?.v === '(') {
                const arity = FUNCS[tok.v];
                if (!arity)
                    throw error(id, lineNo, `unknown function ${tok.v}`);
                take();
                const args = [];
                if (peek()?.v !== ')') {
                    args.push(parseAdd());
                    while (peek()?.v === ',') {
                        take();
                        args.push(parseAdd());
                    }
                }
                if (take()?.v !== ')')
                    throw error(id, lineNo, 'expected )');
                if (args.length !== arity)
                    throw error(id, lineNo, `${tok.v} takes ${arity} arguments`);
                return {type: 'call', name: tok.v, args};
            }
            if (!INPUTS.has(tok.v) && !defined.has(tok.v))
                throw error(id, lineNo, `unknown name ${tok.v}`);
            return {type: 'var', name: tok.v};
        }
        if (tok.v === '(') {
            const node = parseAdd();
            if (take()?.v !== ')')
                throw error(id, lineNo, 'expected )');
            return node;
        }
        throw error(id, lineNo, `unexpected ${tok.v}`);
    }
    const node = parseAdd();
    if (i !== tokens.length)
        throw error(id, lineNo, `unexpected ${tokens[i].v}`);
    return node;
}

function tokenize(text, id, lineNo) {
    const tokens = [];
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === ' ' || c === '\t') {
            i++;
            continue;
        }
        if ('+-*/(),='.includes(c)) {
            tokens.push({k: 'op', v: c});
            i++;
            continue;
        }
        if ((c >= '0' && c <= '9') || (c === '.' && text[i + 1] >= '0' && text[i + 1] <= '9')) {
            let j = i + 1;
            while (j < text.length && ((text[j] >= '0' && text[j] <= '9') || text[j] === '.'))
                j++;
            const value = Number(text.slice(i, j));
            if (!Number.isFinite(value))
                throw error(id, lineNo, `bad number ${text.slice(i, j)}`);
            tokens.push({k: 'num', v: value});
            i = j;
            continue;
        }
        if (/[A-Za-z_]/.test(c)) {
            let j = i + 1;
            while (j < text.length && /[\w]/.test(text[j]))
                j++;
            tokens.push({k: 'id', v: text.slice(i, j)});
            i = j;
            continue;
        }
        throw error(id, lineNo, `unexpected ${c}`);
    }
    return tokens;
}

function stripComment(line) {
    const slashed = line.split('//')[0];
    const trimmed = slashed.trim();
    if (trimmed.startsWith('#'))
        return '';
    return trimmed;
}

function indent(text) {
    return text.split('\n').map(line => `  ${line}`).join('\n');
}

function error(id, line, message) {
    return new Error(`${id}.anim:${line}: ${message}`);
}
