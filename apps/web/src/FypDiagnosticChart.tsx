export const diagnosticColors = ['#6eb5ff', '#ffbe70', '#bd9cff', '#70dfbf'];
const fmt = (value: number, digits = 1) => value.toFixed(digits);

export function Series({ times, series, domain, endTime, cursor, stepped = false, labels }: {
    times: number[];
    series: { name: string; values: number[] }[];
    domain: [number, number];
    endTime?: number;
    cursor?: number;
    stepped?: boolean;
    labels?: string[];
}) {
    const [low, high] = domain;
    const duration = Math.max(.01, endTime ?? Math.max(...times));
    const x = (time: number) => 36 + time * 314 / duration;
    const y = (value: number) => 105 - (value - low) * 94 / (high - low);
    const ticks = labels ? labels.map((_, index) => index) : [low, (low + high) / 2, high];
    const points = (values: number[]) => {
        const points = values.flatMap((value, index) => {
            const current = `${x(times[index])},${y(value)}`;
            return stepped && index ? [`${x(times[index])},${y(values[index - 1])}`, current] : [current];
        });
        if (stepped && values.length) points.push(`${x(duration)},${y(values[values.length - 1])}`);
        return points.join(' ');
    };
    return <svg className="fyp-diagnostic-chart" viewBox="0 0 360 135" role="img" aria-label={series.map(s=>s.name).join(', ')}>
        {ticks.map(v => <g key={v}><line x1="36" x2="350" y1={y(v)} y2={y(v)} stroke="currentColor" opacity=".12"/>
            <text x="31" y={y(v) + 4} textAnchor="end" fill="currentColor" fontSize={labels ? 7 : 9}>{labels?.[v] ?? fmt(v,0)}</text></g>)}
        {series.map((item, index) => <polyline key={item.name} points={points(item.values)} fill="none"
            stroke={diagnosticColors[index % diagnosticColors.length]} strokeWidth="1.6"/>)}
        {cursor !== undefined && <line x1={x(cursor)} x2={x(cursor)} y1="7" y2="108" stroke="currentColor" opacity=".55" />}
        <text x="36" y="126" fill="currentColor" fontSize="10">0s</text><text x="350" y="126" textAnchor="end" fill="currentColor" fontSize="10">{fmt(duration,2)}s</text>
    </svg>;
}
