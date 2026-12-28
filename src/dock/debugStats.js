/** Frame timing for the debug readout. Samples are only frames that were drawn. */

export function frameStats(timesMs) {
    if (!timesMs.length)
        return null;
    const sum = timesMs.reduce((total, time) => total + time, 0);
    const fps = timesMs.length / (sum / 1000);
    const sorted = [...timesMs].sort((a, b) => b - a);
    const count = Math.max(1, Math.ceil(sorted.length * 0.01));
    const worst = sorted.slice(0, count);
    const worstSum = worst.reduce((total, time) => total + time, 0);
    return {
        fps,
        low: 1000 / (worstSum / worst.length),
    };
}
