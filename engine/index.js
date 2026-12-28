/**
 * Public facade of Fluidity, the scene, motion and actor framework.
 * Feature code imports this module (and engine/adapters/ for actor writes).
 * Deeper files are internal. The directory stays `engine/`: that is its role,
 * and Fluidity is its name.
 */

/** The framework's name. The directory that holds it is `engine/`. */
export const fluidityName = 'Fluidity';

export {createScene} from './scene.js';
export {
    stageToParent,
    rectContains,
    interpolate,
    unionRects,
    slotAtPoint,
    worldEdges,
    worldAnchor,
    childWorldRect,
    cornerWorldRect,
    scaledFromBottom,
    heldRect,
    insetRect,
} from './geometry.js';
export {gridFromRect, sampleGrid, resampleGrid, tessellate} from './mesh.js';
export {DEFAULT_SPRING, criticalSpring, easeInOut} from './motion/spring.js';
export {compileAnimation, gpuShaderSource} from './anim/compile.js';
