/**
 * One compositor frame clock for a dock scene.
 * It samples input, steps the scene, and stops when the caller says
 * the scene is idle and no pointer tracking is required.
 */

export function attachFrameClock({Clutter, actor, onFrame, needed}) {
    let timeline = null;
    let failures = 0;

    function stop() {
        if (!timeline)
            return;
        const current = timeline;
        timeline = null;
        try {
            current.stop();
        } catch {
            // already stopped
        }
    }

    function ensure() {
        if (timeline || !actor)
            return;
        timeline = Clutter.Timeline.new_for_actor(actor, 3600 * 1000);
        timeline.set_repeat_count(-1);
        timeline.connect('new-frame', () => {
            if (!timeline)
                return;
            // Physics keeps the clamped step. The raw delta is only for the
            // debug readout, which should see a hitch the stepper ignores.
            const raw = (timeline.get_delta?.() ?? 16) / 1000;
            const dt = Math.min(raw, 1 / 30);
            try {
                onFrame(dt, raw);
            } catch (error) {
                // A frame that throws usually throws every frame; keep the journal readable.
                failures++;
                if (failures === 1)
                    console.error('GnomeX Dock: frame failed', error);
                else if (failures % 600 === 0)
                    console.error(`GnomeX Dock: frame failed ${failures} times`, error?.message ?? error);
            }
            if (!needed())
                stop();
        });
        timeline.start();
    }

    return {
        ensure,
        stop,
        destroy: stop,
    };
}
